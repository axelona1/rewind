import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams, type SpotId } from '../engine';
import { metricsFromGhosts, sampleGhostSpecs, simulateGhostSpec } from './ghosts';
import type { PersonaId } from './personas';
import type {
  GhostMetrics,
  GhostRequest,
  GhostResult,
  GhostSpec,
  GhostWorkerRequest,
  GhostWorkerResponse,
} from './types';

export interface GhostPoolOptions {
  /** Clamped to 2..4 workers. */
  workerCount?: number;
  /** Force the main-thread path (useful in tests and non-worker environments). */
  forceFallback?: boolean;
  /** Ghosts per worker message. */
  chunkSize?: number;
}

interface GhostPlan {
  request: GhostRequest;
  specs: GhostSpec[];
}

interface GhostJob {
  jobId: number;
  planIndex: number;
  specs: GhostSpec[];
}

const DEFAULT_CHUNK_SIZE = 25;
const WORKER_MIN = 2;
const WORKER_MAX = 4;

function clampWorkerCount(count: number): number {
  return Math.max(WORKER_MIN, Math.min(WORKER_MAX, Math.floor(count) || WORKER_MIN));
}

function defaultWorkerCount(): number {
  const cores =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : WORKER_MIN;
  return clampWorkerCount(Math.floor(cores / 2) || WORKER_MIN);
}

function runPlansSync(plans: readonly GhostPlan[]): GhostMetrics[] {
  return plans.map((plan) => {
    const ghosts = plan.specs.map((spec) =>
      simulateGhostSpec(plan.request.spotId, plan.request.params, spec),
    );
    return metricsFromGhosts(plan.request, ghosts);
  });
}

function runPlansWithWorkers(
  plans: readonly GhostPlan[],
  workerCountInput: number,
  chunkSizeInput: number,
): Promise<GhostMetrics[]> {
  return new Promise((resolve, reject) => {
    const chunkSize = Math.max(1, Math.floor(chunkSizeInput) || DEFAULT_CHUNK_SIZE);
    const jobs: GhostJob[] = [];

    for (let planIndex = 0; planIndex < plans.length; planIndex += 1) {
      const specs = plans[planIndex].specs;
      for (let start = 0; start < specs.length; start += chunkSize) {
        jobs.push({
          jobId: jobs.length,
          planIndex,
          specs: specs.slice(start, start + chunkSize),
        });
      }
    }

    if (jobs.length === 0) {
      resolve(plans.map((plan) => metricsFromGhosts(plan.request, [])));
      return;
    }

    const workerCount = clampWorkerCount(workerCountInput);
    const workers: Worker[] = [];
    const resultsByPlan: GhostResult[][] = plans.map((plan) =>
      new Array<GhostResult>(plan.specs.length),
    );
    let completed = 0;
    let settled = false;

    const cleanup = (): void => {
      for (const worker of workers) {
        worker.terminate();
      }
    };

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    try {
      for (let index = 0; index < workerCount; index += 1) {
        workers.push(new Worker(new URL('./ghost.worker.ts', import.meta.url), { type: 'module' }));
      }

      workers.forEach((worker) => {
        worker.onmessage = (event: MessageEvent<GhostWorkerResponse>) => {
          if (settled) {
            return;
          }

          const data = event.data;
          if (!data || data.type !== 'result') {
            fail(
              new Error(
                data && data.type === 'error'
                  ? data.message
                  : 'Ghost worker returned an invalid message',
              ),
            );
            return;
          }

          const job = jobs[data.jobId];
          if (!job) {
            fail(new Error('Ghost worker returned an unknown job'));
            return;
          }
          if (!Array.isArray(data.ghosts) || data.ghosts.length !== job.specs.length) {
            fail(new Error('Ghost worker returned the wrong result count'));
            return;
          }

          const target = resultsByPlan[job.planIndex];
          for (const ghost of data.ghosts) {
            if (
              !Number.isInteger(ghost.index) ||
              ghost.index < 0 ||
              ghost.index >= target.length
            ) {
              fail(new Error('Ghost worker returned an invalid ghost index'));
              return;
            }
            target[ghost.index] = ghost;
          }

          completed += 1;
          if (completed === jobs.length) {
            const complete = resultsByPlan.every(
              (results, planIndex) =>
                results.length === plans[planIndex].specs.length &&
                results.every((ghost) => ghost !== undefined),
            );
            if (!complete) {
              fail(new Error('Ghost workers returned incomplete results'));
              return;
            }

            settled = true;
            cleanup();
            try {
              resolve(
                plans.map((plan, planIndex) =>
                  metricsFromGhosts(plan.request, resultsByPlan[planIndex]),
                ),
              );
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          }
        };

        worker.onerror = (event) => {
          fail(new Error(event.message || 'Ghost worker failed'));
        };
        worker.onmessageerror = () => {
          fail(new Error('Ghost worker message could not be deserialized'));
        };
      });

      for (const job of jobs) {
        const worker = workers[job.jobId % workers.length];
        const message: GhostWorkerRequest = {
          type: 'simulate',
          jobId: job.jobId,
          spotId: plans[job.planIndex].request.spotId,
          params: plans[job.planIndex].request.params,
          specs: job.specs,
        };
        worker.postMessage(message);
      }
    } catch (error) {
      fail(error);
    }
  });
}

/**
 * Run N ghosts x K param candidates in parallel with a 2-4 Web Worker pool.
 * Specs are sampled on the main thread and results are merged by index, so the
 * metrics are identical regardless of worker count or scheduling. Falls back
 * to the main thread if workers are unavailable or fail.
 */
export async function runGhostBatch(
  requests: readonly GhostRequest[],
  options: GhostPoolOptions = {},
): Promise<GhostMetrics[]> {
  if (requests.length === 0) {
    return [];
  }

  const plans: GhostPlan[] = requests.map((request) => ({
    request,
    specs: sampleGhostSpecs(request.spotId, request.persona, request.n, request.seed),
  }));

  const workersAvailable =
    !options.forceFallback && typeof window !== 'undefined' && typeof Worker !== 'undefined';

  if (!workersAvailable) {
    return runPlansSync(plans);
  }

  try {
    return await runPlansWithWorkers(
      plans,
      options.workerCount ?? defaultWorkerCount(),
      options.chunkSize ?? DEFAULT_CHUNK_SIZE,
    );
  } catch {
    // Workers failed (CSP, load error, crash, bad message): compute everything here.
    return runPlansSync(plans);
  }
}

export async function runGhostsAsync(
  spotId: SpotId,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  persona: PersonaId = 'average',
  n = 300,
  seed = 1,
  options: GhostPoolOptions = {},
): Promise<GhostMetrics> {
  const [metrics] = await runGhostBatch([{ spotId, params, persona, n, seed }], options);
  return metrics;
}
