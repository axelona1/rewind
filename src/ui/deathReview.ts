import type { DeathCause, Run, SimEvent, SpotId } from '../engine';

/** Facts about a finished death run, used by the Inspector and Timeline. */
export interface DeathReview {
  run: Run;
  deathFrame: number;
  deathSpotId: SpotId | null;
  cause: DeathCause | null;
}

export function createDeathReview(run: Run): DeathReview | null {
  if (run.result !== 'died') {
    return null;
  }

  const died = run.events.find(
    (event): event is Extract<SimEvent, { type: 'died' }> => event.type === 'died',
  );

  return {
    run,
    deathFrame: died?.frame ?? run.inputs.length,
    deathSpotId: died?.spotId ?? run.deathSpotId ?? null,
    cause: died?.cause ?? null,
  };
}
