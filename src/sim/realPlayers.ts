import type { MechanicsParams, Run, SpotId } from '../engine';
import { replayExactRun } from './ghosts';

export type TestOrigin = 'real' | 'synthetic';

/** Minimal shape shared by SavedTest and regression test specs. */
export interface OriginTaggedRun {
  run: Run;
  origin?: TestOrigin;
}

export interface RealDeathReplay {
  runId: string;
  spotId: SpotId;
  clearedBefore: boolean;
  clearedAfter: boolean;
}

export interface RealDeathSummary {
  spotId: SpotId;
  total: number;
  beforeCleared: number;
  afterCleared: number;
  runs: RealDeathReplay[];
  message: string;
}

export function deathSpotForRun(run: Run): SpotId | null {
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

/** Real human death runs at a spot (never synthetic saved tests). */
export function realDeathsAtSpot(
  tests: readonly OriginTaggedRun[],
  spotId: SpotId,
): Run[] {
  return tests
    .filter(
      (test) =>
        test.origin === 'real' &&
        test.run.result === 'died' &&
        deathSpotForRun(test.run) === spotId,
    )
    .map((test) => test.run);
}

/**
 * Deterministically replay every imported real death at the target spot with
 * the exact recorded inputs under BEFORE and AFTER params. No ghosts, no
 * sampling, and synthetic saved tests are never counted.
 */
export function replayRealPlayerDeaths(
  tests: readonly OriginTaggedRun[],
  spotId: SpotId,
  beforeParams: MechanicsParams,
  afterParams: MechanicsParams,
): RealDeathSummary {
  const deaths = realDeathsAtSpot(tests, spotId);
  const runs: RealDeathReplay[] = deaths.map((run) => ({
    runId: run.id,
    spotId,
    clearedBefore: replayExactRun(run, beforeParams).success,
    clearedAfter: replayExactRun(run, afterParams).success,
  }));
  const beforeCleared = runs.filter((entry) => entry.clearedBefore).length;
  const afterCleared = runs.filter((entry) => entry.clearedAfter).length;
  const total = runs.length;
  return {
    spotId,
    total,
    beforeCleared,
    afterCleared,
    runs,
    message: `Real players: ${afterCleared} of ${total} recorded deaths at ${spotId} now clear with the new rules`,
  };
}
