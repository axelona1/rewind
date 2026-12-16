import type { MechanicsParams, Run, SimEvent, SpotId } from '../engine';
import {
  applyPatchParams,
  averagePersonaSuccess,
  evaluateContracts,
  metricsKey,
  paramSchemaForNexus,
  patchChangeSize,
  selectBestEvaluation,
  type FixPatch,
  type FixProposal,
  type PatchEvaluation,
} from '../sim/evaluate';
import { runGhostBatch, runRunGhostBatch } from '../sim/ghostPool';
import { PERSONA_IDS, type PersonaId } from '../sim/personas';
import { replayRealPlayerDeaths } from '../sim/realPlayers';
import { resolvePatchTune } from '../sim/tune';
import {
  summarizeRegression,
  type RegressionCheck,
  type RegressionTestSpec,
} from '../sim/regression';
import type { GhostMetrics, RunGhostMetrics } from '../sim/types';
import {
  ACCESS_CODE_HEADER,
  ACCESS_MESSAGE,
  clearAccessCode,
  getAccessCode,
} from './accessCode';
import { buildAfterVerdict, type AfterVerdict } from './afterVerdict';
import type { DeathReview } from './deathReview';
import type { CandidateSummary, FixOutcome } from './fixTypes';
import { simulateSplitReplaySide } from './game';
import type { SidePanelHandle } from './panels';
import type { RunStore, SavedTest } from './runStore';
import { measureLedgeJump, type LedgeJumpBracket } from './timeline';

export const FIX_LOOP_GHOST_COUNT = 300;
export const FIX_LOOP_SEED = 20261216;
export const FIX_LOOP_MAX_ROUNDS = 3;
export const FIX_LOOP_BUDGET_MS = 40_000;
export const FIX_LOOP_CALL_TIMEOUT_MS = 20_000;
/** After round 2, only start a third refine call if the loop is still fast. */
export const FIX_LOOP_ROUND3_SOFT_LIMIT_MS = 8_000;

interface NexusMeta {
  servedModel: string;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
}

interface DiagnoseResponse extends NexusMeta {
  diagnosis: string;
  feelTerms: string[];
}

interface ProposeResponse extends NexusMeta, FixProposal {}

export interface FixLoopOptions {
  runStore: RunStore;
  panel: SidePanelHandle;
  getCurrentParams: () => MechanicsParams;
  applyCurrentParams: (params: MechanicsParams) => void;
  onSplit: (outcome: FixOutcome) => void;
  onStopSplit: () => void;
  onAccessDenied?: () => void;
}

export interface FixLoopHandle {
  submit(review: DeathReview, request: string): void;
  tryAgain(): void;
  accept(): void;
  revert(): void;
  cancel(): void;
  destroy(): void;
}

class CancelledError extends Error {}

class TimeoutError extends Error {}

class AccessDeniedError extends Error {}

let fallbackLoopCounter = 0;

function createLoopId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the timestamp/counter id.
  }
  fallbackLoopCounter += 1;
  return `loop-${Date.now().toString(36)}-${fallbackLoopCounter}`;
}

function findDeathSpot(run: Run): SpotId | null {
  if (run.deathSpotId) {
    return run.deathSpotId;
  }
  for (let index = run.events.length - 1; index >= 0; index -= 1) {
    const event = run.events[index];
    if (event.type === 'died' && event.spotId) {
      return event.spotId;
    }
  }
  return null;
}

/** Saved Runs as regression test specs, labelled like the Saved tests list. */
function buildRegressionTests(tests: readonly SavedTest[]): RegressionTestSpec[] {
  return tests.map((test, index) => {
    const spotId = findDeathSpot(test.run);
    const origin = test.origin === 'real' ? 'real' : 'synthetic';
    const suffix = spotId ? ` · ${spotId}` : ' · goal run';
    const originTag = origin === 'real' ? ' · REAL' : '';
    return {
      id: test.run.id,
      label: `Test ${tests.length - index}${originTag}${suffix}`,
      spotId,
      run: test.run,
      origin,
    };
  });
}

function formatEvent(event: SimEvent): string {
  switch (event.type) {
    case 'left_ground':
      return `left_ground@${event.frame} x=${event.x.toFixed(1)}`;
    case 'died':
      return `died@${event.frame} cause=${event.cause} spot=${event.spotId ?? 'none'}`;
    case 'reached_goal':
      return `reached_goal@${event.frame}`;
    default:
      return `${event.type}@${event.frame}`;
  }
}

function buildMeasuredFacts(
  review: DeathReview,
  bracket: LedgeJumpBracket | null,
  spotId: SpotId,
): string[] {
  const facts: string[] = [];
  const cause = review.cause ?? 'fall';
  facts.push(`Died at ${spotId} on frame ${review.deathFrame} (cause: ${cause}).`);

  if (bracket) {
    facts.push(
      `Timeline: left_ground at frame ${bracket.leftGroundFrame}, jump_pressed at frame ${bracket.jumpPressedFrame} — ${bracket.label}.`,
    );
  } else {
    let leftGroundFrame: number | null = null;
    for (const event of review.run.events) {
      if (event.type === 'left_ground' && event.frame <= review.deathFrame) {
        leftGroundFrame = event.frame;
      }
    }
    if (leftGroundFrame !== null) {
      facts.push(
        `Timeline: last left_ground at frame ${leftGroundFrame}; no jump press after leaving the ledge before death.`,
      );
    }
  }

  const jumpStarts = review.run.events
    .filter(
      (event): event is Extract<SimEvent, { type: 'jump_started' }> =>
        event.type === 'jump_started' && event.frame <= review.deathFrame,
    )
    .map((event) => event.frame);
  if (jumpStarts.length === 0) {
    facts.push('No jump_started event occurred before death.');
  } else {
    facts.push(
      `jump_started at frame${jumpStarts.length === 1 ? '' : 's'} ${jumpStarts.join(', ')}.`,
    );
  }

  const died = review.run.events.find(
    (event): event is Extract<SimEvent, { type: 'died' }> =>
      event.type === 'died' && event.frame <= review.deathFrame,
  );
  if (died) {
    facts.push(`died event at frame ${died.frame}.`);
  }

  const startFrame = Math.max(0, review.deathFrame - 179);
  const recent = review.run.events.filter(
    (event) => event.frame >= startFrame && event.frame <= review.deathFrame,
  );
  facts.push(
    `Last 3 s timeline (frames ${startFrame}..${review.deathFrame}) contains ${recent.length} event${
      recent.length === 1 ? '' : 's'
    }.`,
  );

  return facts;
}

function buildBaselineMetrics(cache: Map<string, GhostMetrics>, spotId: SpotId): unknown {
  const personas: Record<string, unknown> = {};
  for (const persona of PERSONA_IDS) {
    const metric = cache.get(metricsKey(spotId, persona));
    if (!metric) {
      continue;
    }
    personas[persona] = {
      persona,
      n: metric.n,
      seed: metric.seed,
      successRate: metric.successRate,
      timingWindow: metric.timingWindow,
      maxJumpHeight: metric.maxJumpHeight,
      timeToLand: metric.timeToLand,
      deaths: metric.deaths,
    };
  }

  const average = cache.get(metricsKey(spotId, 'average'));
  const all = PERSONA_IDS.map((persona) => cache.get(metricsKey(spotId, persona))).filter(
    (metric): metric is GhostMetrics => metric !== undefined,
  );

  return {
    spotId,
    n: FIX_LOOP_GHOST_COUNT,
    seed: FIX_LOOP_SEED,
    successRate: average?.successRate ?? 0,
    timingWindow: average?.timingWindow ?? { offsets: [], width: 0 },
    maxJumpHeight: all.length > 0 ? Math.max(...all.map((metric) => metric.maxJumpHeight)) : 0,
    timeToLand: average?.timeToLand ?? 0,
    deaths: average?.deaths ?? {},
    personas,
  };
}

function toRefineResult(evaluation: PatchEvaluation, patchIndex: number): unknown {
  return {
    patchIndex,
    name: evaluation.patch.name,
    changes: evaluation.patch.changes,
    passed: evaluation.passed,
    averageSuccess: evaluation.averageSuccess,
    personaSuccess: Object.fromEntries(
      PERSONA_IDS.map((persona) => [persona, evaluation.personaMetrics[persona].successRate]),
    ),
    maxJumpHeight: Math.max(
      ...PERSONA_IDS.map((persona) => evaluation.personaMetrics[persona].maxJumpHeight),
    ),
    timingWindow: evaluation.personaMetrics.average.timingWindow,
    contracts: evaluation.contracts.map((contract) => ({
      label: contract.label,
      passed: contract.passed,
      actual: contract.actual,
      actualText: contract.actualText,
      detail: contract.detail,
    })),
    failedContracts: evaluation.contracts
      .filter((contract) => !contract.passed)
      .map((contract) => `${contract.label}: ${contract.actualText} (${contract.detail})`),
    changeSize: evaluation.changeSize,
    regressions: evaluation.regressions.map((regression) => ({
      testId: regression.testId,
      label: regression.label,
      spotId: regression.spotId,
      passed: regression.passed,
      spotBefore: regression.spotBefore,
      spotAfter: regression.spotAfter,
      replayBefore: regression.replayBefore,
      replayAfter: regression.replayAfter,
      drop: regression.drop,
      targetSpot: regression.targetSpot,
      origin: regression.origin,
      message: regression.message,
    })),
    failedRegressions: evaluation.regressions
      .filter((regression) => !regression.passed)
      .map((regression) => regression.message),
    tune: evaluation.tune ?? null,
  };
}

export function createFixLoopController(options: FixLoopOptions): FixLoopHandle {
  let runToken = 0;
  let activeAbort: AbortController | null = null;
  let timerId: number | null = null;
  let lastOutcome: FixOutcome | null = null;
  let lastReview: DeathReview | null = null;
  let lastRequest = '';

  function stopTimer(): void {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  async function postNexus<T extends NexusMeta>(
    step: string,
    endpoint: string,
    body: unknown,
    deadline: number,
    token: number,
    loopId: string,
  ): Promise<T> {
    const started = performance.now();
    const callDeadline = Math.min(deadline, started + FIX_LOOP_CALL_TIMEOUT_MS);
    const remaining = callDeadline - started;
    if (remaining <= 0) {
      throw new TimeoutError('Fix loop exceeded its time budget.');
    }

    const controller = new AbortController();
    activeAbort = controller;
    let timedOut = false;
    let traceAdded = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, remaining);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Loop-Id': loopId,
    };
    const accessCode = getAccessCode();
    if (accessCode) {
      headers[ACCESS_CODE_HEADER] = accessCode;
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      let data: unknown = null;
      try {
        data = text ? (JSON.parse(text) as unknown) : null;
      } catch {
        data = null;
      }

      if (!response.ok) {
        const errorBody = data as {
          error?: string;
          code?: string;
          details?: string;
          servedModel?: string;
          latencyMs?: number;
          promptTokens?: number;
          completionTokens?: number;
        } | null;
        const isAccessError =
          response.status === 401 ||
          response.status === 403 ||
          errorBody?.code === 'ACCESS_CODE_REQUIRED';
        if (isAccessError) {
          if (token === runToken) {
            traceAdded = true;
            clearAccessCode();
            options.panel.setAccessNotice(true);
            options.onAccessDenied?.();
          }
          throw new AccessDeniedError(ACCESS_MESSAGE);
        }
        const message = errorBody?.error
          ? `${errorBody.error}${errorBody.details ? ` (${errorBody.details})` : ''}`
          : `Request failed with status ${response.status}`;
        if (token === runToken) {
          traceAdded = true;
          options.panel.addRouterTrace({
            step,
            servedModel: errorBody?.servedModel ?? 'error',
            latencyMs:
              typeof errorBody?.latencyMs === 'number'
                ? errorBody.latencyMs
                : performance.now() - started,
            ...(typeof errorBody?.promptTokens === 'number'
              ? { promptTokens: errorBody.promptTokens }
              : {}),
            ...(typeof errorBody?.completionTokens === 'number'
              ? { completionTokens: errorBody.completionTokens }
              : {}),
          });
        }
        if (response.status === 504 || /timed out/i.test(message)) {
          throw new TimeoutError(message);
        }
        throw new Error(message);
      }

      if (!data || typeof data !== 'object') {
        throw new Error('Server returned an invalid JSON response.');
      }

      const result = data as T;
      if (typeof result.servedModel !== 'string' || typeof result.latencyMs !== 'number') {
        throw new Error('Server response is missing router metadata.');
      }

      if (token === runToken) {
        traceAdded = true;
        options.panel.addRouterTrace({
          step,
          servedModel: result.servedModel,
          latencyMs: result.latencyMs,
          ...(typeof result.promptTokens === 'number'
            ? { promptTokens: result.promptTokens }
            : {}),
          ...(typeof result.completionTokens === 'number'
            ? { completionTokens: result.completionTokens }
            : {}),
        });
      }

      return result;
    } catch (error) {
      if (token !== runToken) {
        throw new CancelledError();
      }
      if (timedOut) {
        if (!traceAdded) {
          options.panel.addRouterTrace({
            step,
            servedModel: 'error',
            latencyMs: performance.now() - started,
          });
        }
        throw new TimeoutError('Nexus timed out after 20 seconds.');
      }
      if (!traceAdded) {
        options.panel.addRouterTrace({
          step,
          servedModel: 'error',
          latencyMs: performance.now() - started,
        });
      }
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      window.clearTimeout(timer);
      if (activeAbort === controller) {
        activeAbort = null;
      }
    }
  }

  async function run(review: DeathReview, request: string): Promise<void> {
    runToken += 1;
    const token = runToken;
    activeAbort?.abort();
    activeAbort = null;
    stopTimer();

    const start = performance.now();
    const deadline = start + FIX_LOOP_BUDGET_MS;
    const beforeParams: MechanicsParams = { ...options.getCurrentParams() };
    const runData = review.run;
    const deathSpotId = review.deathSpotId ?? findDeathSpot(runData);

    lastReview = review;
    lastRequest = request;
    lastOutcome = null;
    options.onStopSplit();
    options.panel.clearFixResult();
    options.panel.setFixApplied('none');
    options.panel.setRequestRunning(true);

    if (!getAccessCode()) {
      options.panel.setRequestRunning(false);
      options.panel.setAccessNotice(true);
      options.panel.setFixCounter(null);
      options.panel.showFixError(ACCESS_MESSAGE);
      return;
    }

    if (!deathSpotId) {
      options.panel.setRequestRunning(false);
      options.panel.setFixProgress('This run has no recorded death spot to fix.', 'error');
      return;
    }

    const loopId = createLoopId();

    const savedTests = options.runStore.listTests();
    const regressionTests = buildRegressionTests(savedTests);
    const regressionSpots = [
      ...new Set(
        regressionTests
          .map((test) => test.spotId)
          .filter((spotId): spotId is SpotId => spotId !== null),
      ),
    ];
    const bracket = measureLedgeJump(runData.events, review.deathFrame);
    const jumpLateFrames = bracket?.deltaFrames ?? null;
    const baselineCache = new Map<string, GhostMetrics>();
    const runBaselineCache = new Map<string, RunGhostMetrics>();
    let simulations = 0;
    let round = 1;
    let roundsRun = 0;
    const allEvaluations: Array<{ evaluation: PatchEvaluation; round: number }> = [];
    let diagnosisText = '';
    let feelTerms: string[] = [];
    let aiMs = 0;
    let aiStartedAt: number | null = null;

    options.panel.setFixProgress(null);

    const counterText = (roundValue: number, elapsedMs: number, aiTotalMs: number): string => {
      const total = Math.max(0, elapsedMs);
      const ai = Math.max(0, Math.min(total, aiTotalMs));
      const simulation = Math.max(0, total - ai);
      return `Round ${roundValue} · ${simulations.toLocaleString('en-US')} simulations · ${(
        total / 1000
      ).toFixed(1)} s\nAI ${(ai / 1000).toFixed(1)} s · simulation ${(simulation / 1000).toFixed(1)} s`;
    };

    const updateCounter = (): void => {
      if (token !== runToken) {
        return;
      }
      const now = performance.now();
      const activeAiMs =
        aiMs + (aiStartedAt !== null ? Math.max(0, now - aiStartedAt) : 0);
      options.panel.setFixCounter(counterText(round, now - start, activeAiMs));
    };

    const callNexus = async <T extends NexusMeta>(
      step: string,
      endpoint: string,
      body: unknown,
    ): Promise<T> => {
      const attempt = async (shortPrompt: boolean): Promise<T> => {
        aiStartedAt = performance.now();
        try {
          const payload =
            shortPrompt && typeof body === 'object' && body !== null
              ? { ...(body as Record<string, unknown>), shortPrompt: true }
              : body;
          return await postNexus<T>(
            shortPrompt ? `${step} (short retry)` : step,
            endpoint,
            payload,
            deadline,
            token,
            loopId,
          );
        } finally {
          if (aiStartedAt !== null) {
            aiMs += performance.now() - aiStartedAt;
            aiStartedAt = null;
          }
          updateCounter();
        }
      };

      try {
        return await attempt(false);
      } catch (error) {
        const retryable =
          error instanceof TimeoutError ||
          (error instanceof Error && /truncated|did not contain text content|empty response/i.test(error.message));
        if (
          retryable &&
          token === runToken &&
          deadline - performance.now() > 1_000
        ) {
          options.panel.setFixProgress(
            `Nexus timed out on ${step} — retrying once with a shorter prompt…`,
          );
          return await attempt(true);
        }
        throw error;
      }
    };

    updateCounter();
    timerId = window.setInterval(updateCounter, 100);

    const checkAlive = (): void => {
      if (token !== runToken) {
        throw new CancelledError();
      }
    };

    const checkDeadline = (): void => {
      if (performance.now() >= deadline) {
        throw new TimeoutError('Fix loop exceeded its time budget.');
      }
    };

    const ensureBaseline = async (
      entries: ReadonlyArray<{ spotId: SpotId; persona: PersonaId }>,
    ): Promise<void> => {
      const missing = new Map<string, { spotId: SpotId; persona: PersonaId }>();
      for (const entry of entries) {
        const key = metricsKey(entry.spotId, entry.persona);
        if (!baselineCache.has(key) && !missing.has(key)) {
          missing.set(key, entry);
        }
      }
      if (missing.size === 0) {
        return;
      }

      const list = [...missing.values()];
      const requests = list.map((entry) => ({
        spotId: entry.spotId,
        params: beforeParams,
        persona: entry.persona,
        n: FIX_LOOP_GHOST_COUNT,
        seed: FIX_LOOP_SEED,
      }));
      const metrics = await runGhostBatch(requests);
      checkAlive();
      list.forEach((entry, index) => {
        baselineCache.set(metricsKey(entry.spotId, entry.persona), metrics[index]);
      });
    };

    const ensureRunBaseline = async (tests: readonly RegressionTestSpec[]): Promise<void> => {
      const missing = tests.filter((test) => !runBaselineCache.has(test.id));
      if (missing.length === 0) {
        return;
      }
      const metrics = await runRunGhostBatch(
        missing.map((test) => ({
          runId: test.id,
          run: test.run,
          params: beforeParams,
          persona: 'average' as const,
          n: FIX_LOOP_GHOST_COUNT,
          seed: FIX_LOOP_SEED,
        })),
      );
      checkAlive();
      missing.forEach((test, index) => {
        runBaselineCache.set(test.id, metrics[index]);
      });
    };

    const evaluatePatch = async (
      patch: FixPatch,
      proposal: FixProposal,
      onTuneStep?: (simulatedGhosts: number) => void,
    ): Promise<PatchEvaluation> => {
      const resolved = await resolvePatchTune({
        patch,
        contracts: proposal.contracts,
        deathSpotId,
        baseParams: beforeParams,
        baseMetrics: (spotId, persona) => baselineCache.get(metricsKey(spotId, persona)),
        measureTrial: async (spotId, params, persona, n, seed) => {
          checkAlive();
          checkDeadline();
          const [metrics] = await runGhostBatch([{ spotId, params, persona, n, seed }]);
          checkAlive();
          return metrics;
        },
        n: FIX_LOOP_GHOST_COUNT,
        seed: FIX_LOOP_SEED,
        onSearchStep: (count) => {
          checkAlive();
          onTuneStep?.(count);
        },
      });
      const effectivePatch = resolved.patch;
      const params = applyPatchParams(beforeParams, effectivePatch.changes);
      const entries = new Map<string, { spotId: SpotId; persona: PersonaId }>();

      for (const persona of PERSONA_IDS) {
        entries.set(metricsKey(deathSpotId, persona), { spotId: deathSpotId, persona });
      }
      for (const contract of proposal.contracts) {
        const spotId: SpotId = contract.spotId ?? deathSpotId;
        if (spotId !== deathSpotId) {
          const personas: PersonaId[] = contract.persona ? [contract.persona] : ['average'];
          for (const persona of personas) {
            entries.set(metricsKey(spotId, persona), { spotId, persona });
          }
        }
      }
      for (const spotId of regressionSpots) {
        if (spotId !== deathSpotId) {
          entries.set(metricsKey(spotId, 'average'), { spotId, persona: 'average' });
        }
      }

      const list = [...entries.values()];
      checkAlive();
      checkDeadline();
      await ensureBaseline(list);
      await ensureRunBaseline(regressionTests);
      checkAlive();
      checkDeadline();

      const requests = list.map((entry) => ({
        spotId: entry.spotId,
        params,
        persona: entry.persona,
        n: FIX_LOOP_GHOST_COUNT,
        seed: FIX_LOOP_SEED,
      }));
      const runRequests = regressionTests.map((test) => ({
        runId: test.id,
        run: test.run,
        params,
        persona: 'average' as const,
        n: FIX_LOOP_GHOST_COUNT,
        seed: FIX_LOOP_SEED,
      }));
      const [metricsList, runMetricsList] = await Promise.all([
        runGhostBatch(requests),
        runRunGhostBatch(runRequests),
      ]);
      checkAlive();

      const candidateMap = new Map<string, GhostMetrics>();
      list.forEach((entry, index) => {
        candidateMap.set(metricsKey(entry.spotId, entry.persona), metricsList[index]);
      });
      const candidateRunMap = new Map<string, RunGhostMetrics>();
      regressionTests.forEach((test, index) => {
        candidateRunMap.set(test.id, runMetricsList[index]);
      });

      const getCandidate = (spotId: SpotId, persona: PersonaId) =>
        candidateMap.get(metricsKey(spotId, persona));
      const getBaseline = (spotId: SpotId, persona: PersonaId) =>
        baselineCache.get(metricsKey(spotId, persona));

      const contracts = evaluateContracts(
        proposal.contracts,
        deathSpotId,
        getCandidate,
        getBaseline,
      );
      const regressions: RegressionCheck[] = regressionTests.map((test) => {
        const spotBefore =
          test.spotId !== null ? (getBaseline(test.spotId, 'average')?.successRate ?? null) : null;
        const spotAfter =
          test.spotId !== null ? (getCandidate(test.spotId, 'average')?.successRate ?? null) : null;
        const beforeRun = runBaselineCache.get(test.id);
        const afterRun = candidateRunMap.get(test.id);
        return summarizeRegression({
          test,
          targetSpotId: deathSpotId,
          spotBefore,
          spotAfter,
          replayBefore: beforeRun?.successRate ?? 0,
          replayAfter: afterRun?.successRate ?? 0,
          exactBefore: beforeRun?.exactSuccess ?? false,
          exactAfter: afterRun?.exactSuccess ?? false,
        });
      });
      const personaMetrics = Object.fromEntries(
        PERSONA_IDS.map((persona) => [
          persona,
          candidateMap.get(metricsKey(deathSpotId, persona)) as GhostMetrics,
        ]),
      ) as Record<PersonaId, GhostMetrics>;
      const averageSuccess = averagePersonaSuccess(personaMetrics);
      const changeSize = patchChangeSize(beforeParams, effectivePatch.changes);
      const passed =
        contracts.every((contract) => contract.passed) &&
        regressions.every((regression) => regression.passed);

      return {
        patch: effectivePatch,
        params,
        patchNotes: proposal.patchNotes,
        personaMetrics,
        averageSuccess,
        changeSize,
        contracts,
        regressions,
        passed,
        tune: resolved.result,
        simulatedGhosts:
          resolved.searchSimulations +
          requests.reduce((sum, entry) => sum + entry.n, 0) +
          runRequests.reduce((sum, entry) => sum + entry.n, 0),
      };
    };

    const buildOutcome = (
      evaluation: PatchEvaluation,
      roundsCount: number,
      elapsedMs: number,
    ): FixOutcome => {
      const beforeMetrics = Object.fromEntries(
        PERSONA_IDS.map((persona) => [
          persona,
          baselineCache.get(metricsKey(deathSpotId, persona)) as GhostMetrics,
        ]),
      ) as Record<PersonaId, GhostMetrics>;

      const splitAfter = simulateSplitReplaySide(runData, evaluation.params, deathSpotId);
      const afterVerdict: AfterVerdict = buildAfterVerdict({
        success: splitAfter.success,
        spotId: deathSpotId,
        stopFrame: splitAfter.stopFrame,
        jumpLateFrames,
        averageGhostSuccess: evaluation.personaMetrics.average.successRate,
      });
      const candidates: CandidateSummary[] = allEvaluations.map((entry) => ({
        round: entry.round,
        patchName: entry.evaluation.patch.name,
        passed: entry.evaluation.passed,
        changeSize: entry.evaluation.changeSize,
        averageSuccess: entry.evaluation.averageSuccess,
        failedContracts: entry.evaluation.contracts
          .filter((contract) => !contract.passed)
          .map((contract) => `${contract.label}: ${contract.actualText}`),
        regressions: entry.evaluation.regressions,
        tune: entry.evaluation.tune,
        selected: entry.evaluation === evaluation,
      }));
      const aiTotalMs = Math.max(0, Math.min(elapsedMs, aiMs));
      const simTotalMs = Math.max(0, elapsedMs - aiTotalMs);
      const realPlayers = replayRealPlayerDeaths(
        options.runStore.listTests(),
        deathSpotId,
        beforeParams,
        evaluation.params,
      );

      return {
        run: runData,
        request,
        diagnosis: diagnosisText,
        feelTerms,
        patchName: evaluation.patch.name,
        patchRationale: evaluation.patch.rationale,
        patchNotes: evaluation.patchNotes,
        patchChanges: evaluation.patch.changes,
        beforeParams,
        afterParams: evaluation.params,
        contracts: evaluation.contracts,
        regressions: evaluation.regressions,
        candidates,
        beforeMetrics,
        afterMetrics: evaluation.personaMetrics,
        passed: evaluation.passed,
        changeSize: evaluation.changeSize,
        tune: evaluation.tune,
        afterVerdict,
        realPlayers,
        rounds: roundsCount,
        simulations,
        elapsedMs,
        aiMs: aiTotalMs,
        simMs: simTotalMs,
        spotId: deathSpotId,
      };
    };

    let selected: PatchEvaluation | null = null;

    try {
      const measuredFacts = buildMeasuredFacts(review, bracket, deathSpotId);
      const startFrame = Math.max(0, review.deathFrame - 179);
      const eventSummary = runData.events
        .filter((event) => event.frame >= startFrame && event.frame <= review.deathFrame)
        .map(formatEvent);

      options.panel.setFixProgress('Calling /api/diagnose…');
      const diagnose = await callNexus<DiagnoseResponse>('diagnose', '/api/diagnose', {
        request,
        spotId: deathSpotId,
        cause: review.cause ?? 'fall',
        measuredFacts,
        eventSummary,
        params: beforeParams,
      });
      checkAlive();
      diagnosisText = diagnose.diagnosis;
      feelTerms = Array.isArray(diagnose.feelTerms) ? diagnose.feelTerms : [];
      options.panel.setFixProgress(`Diagnosed: ${diagnosisText}`);

      // Baseline ghost run (sequential so AI wait and simulation time partition wall time).
      await ensureBaseline(PERSONA_IDS.map((persona) => ({ spotId: deathSpotId, persona })));
      checkAlive();
      checkDeadline();

      options.panel.setFixProgress('Calling /api/propose…');
      let proposal = await callNexus<ProposeResponse>('propose', '/api/propose', {
        request,
        diagnosis: diagnosisText,
        params: beforeParams,
        paramSchema: paramSchemaForNexus(),
        spotId: deathSpotId,
        baselineMetrics: buildBaselineMetrics(baselineCache, deathSpotId),
      });
      checkAlive();

      while (true) {
        updateCounter();
        options.panel.setFixProgress(
          `Round ${round}: simulating ${proposal.patches.length} patches…`,
        );
        const roundEvaluations: PatchEvaluation[] = [];

        for (let index = 0; index < proposal.patches.length; index += 1) {
          checkAlive();
          checkDeadline();
          let countedSearchSimulations = 0;
          const evaluation = await evaluatePatch(proposal.patches[index], proposal, (count) => {
            countedSearchSimulations += count;
            simulations += count;
            updateCounter();
          });
          checkAlive();
          simulations += evaluation.simulatedGhosts - countedSearchSimulations;
          updateCounter();
          roundEvaluations.push(evaluation);
          allEvaluations.push({ evaluation, round });
          options.panel.setFixProgress(
            `Round ${round}: tested ${index + 1}/${proposal.patches.length} patches · ${
              evaluation.patch.name
            }`,
          );
        }

        roundsRun = round;
        updateCounter();
        options.panel.pulseFixCounter();
        const passing = roundEvaluations.filter((evaluation) => evaluation.passed);
        if (passing.length > 0) {
          selected = selectBestEvaluation(passing);
          break;
        }

        if (round >= FIX_LOOP_MAX_ROUNDS || performance.now() >= deadline) {
          selected = selectBestEvaluation(allEvaluations.map((entry) => entry.evaluation));
          break;
        }

        if (
          round >= 2 &&
          performance.now() - start > FIX_LOOP_ROUND3_SOFT_LIMIT_MS
        ) {
          selected = selectBestEvaluation(allEvaluations.map((entry) => entry.evaluation));
          break;
        }

        const nextRound = round + 1;
        checkDeadline();
        options.panel.setFixProgress(`Round ${round}: no patch passed — calling /api/refine…`);
        proposal = await callNexus<ProposeResponse>('refine', '/api/refine', {
          request,
          previousPatches: proposal.patches,
          results: roundEvaluations.map((evaluation, index) => toRefineResult(evaluation, index)),
          round: nextRound,
          paramSchema: paramSchemaForNexus(),
          baselineMetrics: buildBaselineMetrics(baselineCache, deathSpotId),
        });
        checkAlive();
        round = nextRound;
        updateCounter();
      }

      if (!selected) {
        throw new Error('No patches were evaluated.');
      }

      const elapsedMs = performance.now() - start;
      stopTimer();
      aiStartedAt = null;
      options.panel.setFixCounter(counterText(roundsRun, elapsedMs, aiMs));
      options.panel.setFixProgress(null);
      options.panel.setRequestRunning(false);

      const outcome = buildOutcome(selected, roundsRun, elapsedMs);
      lastOutcome = outcome;
      options.panel.showFixResult(outcome);
      options.panel.setFixApplied('none');
      options.onSplit(outcome);
    } catch (error) {
      if (token !== runToken || error instanceof CancelledError) {
        return;
      }

      const elapsedMs = performance.now() - start;
      stopTimer();
      options.panel.setRequestRunning(false);
      aiStartedAt = null;
      options.panel.setFixCounter(counterText(round, elapsedMs, aiMs));

      const isTimeout =
        error instanceof TimeoutError ||
        (error instanceof Error && /timed out|20 s|30 s|40 s|time budget/i.test(error.message));
      const isAccessDenied = error instanceof AccessDeniedError;

      let message: string;
      if (isAccessDenied) {
        message = ACCESS_MESSAGE;
        options.panel.setAccessNotice(true);
        options.onAccessDenied?.();
      } else if (isTimeout) {
        message =
          'Nexus timed out (20 s per call, even after one short-prompt retry) or the loop timed out. No live result was shown — press Retry.';
      } else {
        const detail = (error instanceof Error ? error.message : String(error)).replace(/\.+$/, '');
        message = `Nexus failed: ${detail}. No live result was shown — press Retry.`;
      }

      lastOutcome = null;
      options.panel.setFixProgress(null);
      options.panel.clearFixResult();
      options.panel.showFixError(message);
    }
  }

  function cancel(): void {
    runToken += 1;
    activeAbort?.abort();
    activeAbort = null;
    stopTimer();
    options.panel.setRequestRunning(false);
  }

  return {
    submit(review: DeathReview, request: string): void {
      void run(review, request);
    },
    tryAgain(): void {
      if (!lastReview || !lastRequest) {
        return;
      }
      void run(lastReview, lastRequest);
    },
    accept(): void {
      if (!lastOutcome) {
        return;
      }
      options.applyCurrentParams(lastOutcome.afterParams);
      options.panel.setFixApplied('accepted');
    },
    revert(): void {
      if (!lastOutcome) {
        return;
      }
      options.applyCurrentParams(lastOutcome.beforeParams);
      options.panel.setFixApplied('reverted');
    },
    cancel,
    destroy(): void {
      cancel();
    },
  };
}
