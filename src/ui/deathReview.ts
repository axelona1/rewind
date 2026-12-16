import type { DeathCause, Run, SimEvent, SpotId } from '../engine';

/** Facts about a finished death run, used by the Inspector and Timeline. */
export interface DeathReview {
  run: Run;
  deathFrame: number;
  deathSpotId: SpotId | null;
  cause: DeathCause | null;
}

/** Absolute end frame of a run (handles branch runs that start mid-level). */
export function runEndFrame(run: Run): number {
  const startFrame = run.branchFrame ?? run.branchState?.frame ?? 0;
  const last = run.events[run.events.length - 1];
  return last ? last.frame : startFrame + run.inputs.length;
}

export function createDeathReview(run: Run): DeathReview | null {
  if (run.result !== 'died') {
    return null;
  }

  const died = run.events.find(
    (event): event is Extract<SimEvent, { type: 'died' }> => event.type === 'died',
  );

  const startFrame = run.branchFrame ?? run.branchState?.frame ?? 0;

  return {
    run,
    deathFrame: died?.frame ?? startFrame + run.inputs.length,
    deathSpotId: died?.spotId ?? run.deathSpotId ?? null,
    cause: died?.cause ?? null,
  };
}
