import type { Run, SpotId } from '../engine';
import { formatPercent, type RegressionCheck } from './evaluate';
import type { TestOrigin } from './realPlayers';

/**
 * A saved Run used as a regression test: every patch must keep its spot and its
 * recorded replay clear. Drop limit is 5 points (fractions of success rate).
 */
export const REGRESSION_DROP_LIMIT = 0.05;

export interface RegressionTestSpec {
  id: string;
  label: string;
  spotId: SpotId | null;
  run: Run;
  origin?: TestOrigin;
}

export type { RegressionCheck };

export interface RegressionInput {
  test: RegressionTestSpec;
  /**
   * Death spot the user's request is about. Saved tests on this spot are judged
   * only by the AI-written contracts, so the drop guard does not apply to them.
   */
  targetSpotId?: SpotId | null;
  /** Average-persona ghost success on the test's spot trial, before the patch. */
  spotBefore: number | null;
  /** Average-persona ghost success on the test's spot trial, after the patch. */
  spotAfter: number | null;
  /** Average-persona ghost success replaying the recorded Run, before the patch. */
  replayBefore: number;
  /** Average-persona ghost success replaying the recorded Run, after the patch. */
  replayAfter: number;
  /** Exact recorded inputs (no timing shift) clear the spot, before the patch. */
  exactBefore: boolean;
  /** Exact recorded inputs (no timing shift) clear the spot, after the patch. */
  exactAfter: boolean;
}

const EPSILON = 1e-9;

function exceedsLimit(drop: number): boolean {
  return drop > REGRESSION_DROP_LIMIT + EPSILON;
}

/**
 * Compare one saved test against a candidate patch. The test fails when the
 * spot-trial success rate or the recorded-run ghost replay success rate drops
 * more than REGRESSION_DROP_LIMIT (5 points). The target spot (the death spot
 * the request is about) is excluded: it is judged only by the contracts.
 */
export function summarizeRegression(input: RegressionInput): RegressionCheck {
  const { test } = input;
  const spotDrop =
    input.spotBefore !== null && input.spotAfter !== null ? input.spotBefore - input.spotAfter : 0;
  const replayDrop = input.replayBefore - input.replayAfter;
  const drop = Math.max(spotDrop, replayDrop);
  const targetSpot = input.targetSpotId != null && test.spotId === input.targetSpotId;
  const passed = targetSpot || (!exceedsLimit(spotDrop) && !exceedsLimit(replayDrop));
  const spotName = test.spotId ?? test.label;

  let message: string;
  if (targetSpot) {
    message = 'target spot: judged by contracts';
  } else if (passed) {
    if (input.spotBefore !== null && input.spotAfter !== null) {
      message = `${spotName}: ${formatPercent(input.spotBefore)} → ${formatPercent(input.spotAfter)}`;
    } else {
      message = `${test.label}: ${formatPercent(input.replayBefore)} → ${formatPercent(
        input.replayAfter,
      )}`;
    }
  } else if (exceedsLimit(spotDrop)) {
    message = `breaks ${spotName}: ${formatPercent(input.spotBefore as number)} → ${formatPercent(
      input.spotAfter as number,
    )}`;
  } else {
    message = `breaks replay of ${test.label}: ${formatPercent(input.replayBefore)} → ${formatPercent(
      input.replayAfter,
    )}`;
  }

  return {
    testId: test.id,
    label: test.label,
    spotId: test.spotId,
    spotBefore: input.spotBefore,
    spotAfter: input.spotAfter,
    replayBefore: input.replayBefore,
    replayAfter: input.replayAfter,
    exactBefore: input.exactBefore,
    exactAfter: input.exactAfter,
    drop,
    passed,
    targetSpot,
    origin: test.origin === 'real' ? 'real' : 'synthetic',
    message,
  };
}
