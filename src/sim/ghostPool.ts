import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams, type SpotId } from '../engine';
import {
  metricsFromGhosts,
  replayExactRun,
  runMetricsFromGhosts,
  sampleGhostSpecs,
  sampleRunGhostSpecs,
  simulateGhostSpec,
  simulateRunGhostSpec,
} from './ghosts';
import type { PersonaId } from './personas';
import type {
  GhostMetrics,
  GhostRequest,
  GhostResult,
  GhostSpec,
  GhostWorkerRequest,
  RunGhostMetrics,
  RunGhostRequest,
} from './types';

export interface GhostPoolOptions {
  /** Clamped to 2..4 workers. */
  workerCount?: number;
  /** Force the main-thread path (useful in tests and non-worker environments). */
  forceFallback?: boolean;
  /** Ghosts per worker message. */
  chunkSize?: number;
}

/** One plan of sampled specs plus how to run it on a worker or the main thread. */
interface SpecPlan {
  specs: GhostSpec[];
  messageFor: (jobId: number, specs: GhostSpec[]) => GhostWorkerRequest;
  runSync: (specs: GhostSpec[]) => GhostResult[];
}

interface GhostJob {
  jobId: number;
  planIndex: number;
  message: GhostWorkerRequest;
  expectedCount: number;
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

function runSpecPlansSync(plans: readonly SpecPlan[]): GhostResult[][] {
  return plans.map((plan) => plan.runSync(plan.specs));
}

function runSpecPlansWithWorkers(
  plans: readonly SpecPlan[],
  workerCountInput: number,
  chunkSizeInput: number,
): Promise<GhostResult[][]> {
  return new Promise((resolve, reject) => {
    const chunkSize = Math.max(1, Math.floor(chunkSizeInput) || DEFAULT_CHUNK_SIZE);
    const jobs: GhostJob[] = [];

    for (let planIndex = 0; planIndex < plans.length; planIndex += 1) {
      const specs = plans[planIndex].specs;
      for (let start = 0; start < specs.length; start += chunkSize) {
        const chunk = specs.slice(start, start + chunkSize);
        const jobId = jobs.length;
        jobs.push({
          jobId,
          planIndex,
          message: plans[planIndex].messageFor(jobId, chunk),
          expectedCount: chunk.length,
        });
      }
    }

    if (jobs.length === 0) {
      resolve(plans.map(() => []));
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
        worker.onmessage = (event: MessageEvent<{ type: string } & Record<string, unknown>>) => {
          if (settled) {
            return;
          }

          const data = event.data;
          if (!data || data.type !== 'result') {
            fail(
              new Error(
                data && data.type === 'error'
                  ? String(data.message)
                  : 'Ghost worker returned an invalid message',
              ),
            );
            return;
          }

          const jobId = Number(data.jobId);
          const job = jobs[jobId];
          if (!job) {
            fail(new Error('Ghost worker returned an unknown job'));
            return;
          }
          const ghosts = data.ghosts;
          if (!Array.isArray(ghosts) || ghosts.length !== job.expectedCount) {
            fail(new Error('Ghost worker returned the wrong result count'));
            return;
          }

          const target = resultsByPlan[job.planIndex];
          for (const ghost of ghosts as GhostResult[]) {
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
            resolve(resultsByPlan);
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
        worker.postMessage(job.message);
      }
    } catch (error) {
      fail(error);
    }
  });
}

/**
 * Run sampled spec plans with the worker pool, or on the main thread when
 * workers are unavailable or fail. Results are merged by ghost index, so the
 * metrics are identical regardless of worker count or scheduling.
 */
async function dispatchSpecPlans<T>(
  plans: readonly SpecPlan[],
  options: GhostPoolOptions,
  finalize: (resultsByPlan: GhostResult[][]) => T,
): Promise<T> {
  const workersAvailable =
    !options.forceFallback && typeof window !== 'undefined' && typeof Worker !== 'undefined';

  if (!workersAvailable) {
    return finalize(runSpecPlansSync(plans));
  }

  try {
    const results = await runSpecPlansWithWorkers(
      plans,
      options.workerCount ?? defaultWorkerCount(),
      options.chunkSize ?? DEFAULT_CHUNK_SIZE,
    );
    return finalize(results);
  } catch {
    // Workers failed (CSP, load error, crash, bad message): compute everything here.
    return finalize(runSpecPlansSync(plans));
  }
}

/**
 * Run N ghosts x K param candidates in parallel with a 2-4 Web Worker pool.
 * Specs are sampled on the main thread and results are merged by index, so the
 * metrics are identical regardless of worker count or scheduling.
 */
export async function runGhostBatch(
  requests: readonly GhostRequest[],
  options: GhostPoolOptions = {},
): Promise<GhostMetrics[]> {
  if (requests.length === 0) {
    return [];
  }

  const plans: SpecPlan[] = requests.map((request) => ({
    specs: sampleGhostSpecs(request.spotId, request.persona, request.n, request.seed),
    messageFor: (jobId, specs) => ({
      type: 'simulate',
      jobId,
      spotId: request.spotId,
      params: request.params,
      specs,
    }),
    runSync: (specs) => specs.map((spec) => simulateGhostSpec(request.spotId, request.params, spec)),
  }));

  return dispatchSpecPlans(plans, options, (results) =>
    results.map((ghosts, index) => metricsFromGhosts(requests[index], ghosts)),
  );
}

/**
 * Replay each recorded Run with persona-sampled ghosts (plus one exact-input
 * replay) for K param candidates, in the same worker pool as spot trials.
 */
export async function runRunGhostBatch(
  requests: readonly RunGhostRequest[],
  options: GhostPoolOptions = {},
): Promise<RunGhostMetrics[]> {
  if (requests.length === 0) {
    return [];
  }

  const exactSuccess = requests.map((request) => replayExactRun(request.run, request.params).success);
  const plans: SpecPlan[] = requests.map((request) => ({
    specs: sampleRunGhostSpecs(request.persona, request.n, request.seed),
    messageFor: (jobId, specs) => ({
      type: 'simulate-run',
      jobId,
      run: request.run,
      params: request.params,
      specs,
    }),
    runSync: (specs) => specs.map((spec) => simulateRunGhostSpec(request.run, request.params, spec)),
  }));

  return dispatchSpecPlans(plans, options, (results) =>
    results.map((ghosts, index) => runMetricsFromGhosts(requests[index], ghosts, exactSuccess[index])),
  );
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
