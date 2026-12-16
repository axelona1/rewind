import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  createRunRecorder,
  stateAtFrame,
  type MechanicsParams,
  type Run,
} from '../engine';
import { replayExactRun, simulateRunGhostSpec } from './ghosts';

function recordLateGapDeath(pressAfterLeaving: number): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, 'parent');

  while (recorder.state.grounded) {
    recorder.step(INPUT.RIGHT);
  }
  for (let index = 1; index < pressAfterLeaving; index += 1) {
    recorder.step(INPUT.RIGHT);
  }
  while (recorder.state.status === 'running') {
    recorder.step(INPUT.RIGHT | INPUT.JUMP);
  }

  const run = recorder.toRun();
  if (!run) {
    throw new Error('Expected a finished death run');
  }
  return run;
}

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

describe('branch runs in ghost replay', () => {
  it('replays a branch run from its restored state and clears the gap with a late jump', () => {
    const parent = recordLateGapDeath(2);
    const died = parent.events.find((event) => event.type === 'died');
    const branchFrame = Math.max(0, (died?.frame ?? 40) - 20);
    const patched = withParams({ coyoteFrames: 4 });
    const branchStart = stateAtFrame(parent, patched, LEVEL, branchFrame);

    const recorder = createRunRecorder(LEVEL, patched, 'branch', {
      initialState: branchStart,
      parentRunId: parent.id,
      branchFrame,
    });

    // Press jump 2 frames after the restored frame; with coyote time it starts.
    // After landing past the gap, stop jumping and run off the next gap to finish.
    recorder.step(INPUT.RIGHT);
    recorder.step(INPUT.RIGHT);
    for (let index = 0; index < 400 && recorder.state.status === 'running'; index += 1) {
      const state = recorder.state;
      const landedPastGap = state.grounded && state.x > 180;
      recorder.step(landedPastGap ? INPUT.RIGHT : INPUT.RIGHT | INPUT.JUMP);
    }

    const branch = recorder.toRun();
    expect(branch).not.toBeNull();
    expect(branch?.parentRunId).toBe(parent.id);
    expect(branch?.branchFrame).toBe(branchFrame);
    expect(branch?.branchState).toEqual(branchStart);
    expect(branch?.result).toBe('died');
    expect(branch?.events.some((event) => event.type === 'landed')).toBe(true);

    // The branch cleared late-gap (landed event) and later died at a different spot.
    expect(branch?.deathSpotId).toBeDefined();
    expect(branch?.deathSpotId).not.toBe('late-gap');

    const exact = replayExactRun(branch as Run, patched);
    expect(exact.trail[0]).toEqual({
      x: branchStart.x + PLAYER_WIDTH / 2,
      y: branchStart.y + PLAYER_HEIGHT / 2,
    });
    expect(exact.status).toBe('dead');
    expect(exact.deathSpotId).toBe(branch?.deathSpotId);

    const shiftedZero = simulateRunGhostSpec(branch as Run, patched, {
      index: 0,
      offset: 0,
      earlyRelease: false,
      jumpHoldFrames: null,
    });
    expect(shiftedZero).toEqual(exact);
  });
});
