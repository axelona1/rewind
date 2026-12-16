import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  EMPTY_INPUT,
  INPUT,
  LEVEL,
  PLAYER_HEIGHT,
  createInitialState,
  createRunRecorder,
  hashState,
  simulateRun,
  stateAtFrame,
  step,
  type MechanicsParams,
  type Run,
  type SimEvent,
  type SimState,
} from './index';

function recordLateGapDeath(pressAfterLeaving: number, id = 'late-death'): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, id);

  while (recorder.state.grounded) {
    recorder.step(INPUT.RIGHT);
  }

  // pressAfterLeaving = 1 presses jump on the first frame after leaving.
  for (let i = 1; i < pressAfterLeaving; i += 1) {
    recorder.step(INPUT.RIGHT);
  }

  // Hold jump from the late press until death. With default params it never
  // starts; with coyote time it becomes a full jump.
  while (recorder.state.status === 'running') {
    recorder.step(INPUT.RIGHT | INPUT.JUMP);
  }

  const run = recorder.toRun();
  if (!run) {
    throw new Error('Expected the late-gap run to be finished');
  }
  return run;
}

function recordGoalRun(id = 'goal-run'): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, id);
  let jumpHold = 0;
  let nextJump: 'late' | 'long' | 'low' | 'dash' | 'done' = 'late';
  let dashed = false;

  for (let frame = 0; frame < 600; frame += 1) {
    const state = recorder.state;
    let input: number = INPUT.RIGHT;

    if (nextJump === 'late' && state.grounded && state.x >= 72 && state.x < 90) {
      nextJump = 'long';
      jumpHold = 30;
    } else if (
      nextJump === 'long' &&
      state.grounded &&
      state.x >= 280 &&
      state.x < 300 &&
      state.y === 360
    ) {
      nextJump = 'low';
      jumpHold = 30;
    } else if (
      nextJump === 'low' &&
      state.grounded &&
      state.x >= 475 &&
      state.x < 480 &&
      state.y === 300
    ) {
      nextJump = 'dash';
      jumpHold = 30;
    }

    if (jumpHold > 0) {
      input |= INPUT.JUMP;
      jumpHold -= 1;
    }

    if (nextJump === 'dash' && !dashed && !state.grounded && state.x >= 720 && state.x < 760) {
      input |= INPUT.DASH;
      dashed = true;
    }

    const next = recorder.step(input);
    if (next.status !== 'running') {
      break;
    }
  }

  const run = recorder.toRun();
  if (!run) {
    throw new Error('Expected the goal run to be finished');
  }
  return run;
}

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

describe('recording and replay', () => {
  it('replays the same recorded Run 10 times with identical state hash and event log', () => {
    const run = recordGoalRun();

    expect(run.result).toBe('goal');
    expect(run.levelId).toBe(LEVEL.id);
    expect(run.inputs.length).toBeGreaterThan(0);
    expect(run.deathSpotId).toBeUndefined();
    expect(run.events[run.events.length - 1]).toEqual({
      type: 'reached_goal',
      frame: run.inputs.length,
    });

    const eventTypes = new Set(run.events.map((event) => event.type));
    expect(eventTypes.has('left_ground')).toBe(true);
    expect(eventTypes.has('jump_pressed')).toBe(true);
    expect(eventTypes.has('jump_started')).toBe(true);
    expect(eventTypes.has('landed')).toBe(true);
    expect(eventTypes.has('dash_started')).toBe(true);
    expect(eventTypes.has('reached_goal')).toBe(true);

    const first = simulateRun(run, run.params, LEVEL);
    expect(first.result).toBe('goal');
    expect(first.events).toEqual(run.events);
    expect(first.finalState.status).toBe('won');
    expect(first.finalState.frame).toBe(run.inputs.length);

    const firstEventsJson = JSON.stringify(first.events);

    for (let replay = 0; replay < 10; replay += 1) {
      const again = simulateRun(run, run.params, LEVEL);
      expect(again.finalState).toEqual(first.finalState);
      expect(again.stateHash).toBe(first.stateHash);
      expect(again.events).toEqual(first.events);
      expect(JSON.stringify(again.events)).toBe(firstEventsJson);
      expect(again.result).toBe('goal');
    }
  });

  it("reproduces the original result and death frame with the Run's own params", () => {
    const run = recordLateGapDeath(1);

    expect(run.result).toBe('died');
    expect(run.deathSpotId).toBe('late-gap');
    expect(run.inputs.length).toBeGreaterThan(20);
    expect(run.events.map((event) => event.type)).toEqual([
      'left_ground',
      'jump_pressed',
      'died',
    ]);

    const leftGround = run.events[0] as Extract<SimEvent, { type: 'left_ground' }>;
    const died = run.events[2] as Extract<SimEvent, { type: 'died' }>;
    expect(leftGround.x).toBeGreaterThanOrEqual(90);
    expect(died.frame).toBe(run.inputs.length);
    expect(died.cause).toBe('fall');
    expect(died.spotId).toBe('late-gap');

    const replay = simulateRun(run, run.params, LEVEL);
    expect(replay.result).toBe('died');
    expect(replay.finalState.status).toBe('dead');
    expect(replay.finalState.frame).toBe(run.inputs.length);
    expect(replay.finalState.frame).toBe(died.frame);
    expect(replay.events).toEqual(run.events);
    expect(replay.stateHash).toBe(hashState(replay.finalState));
  });

  it('reaches past late-gap when replaying that death with coyoteFrames: 4', () => {
    const run = recordLateGapDeath(2);
    const patched = withParams({ ...run.params, coyoteFrames: 4 });

    expect(run.result).toBe('died');
    expect(run.deathSpotId).toBe('late-gap');

    const replay = simulateRun(run, patched, LEVEL);
    const types = replay.events.map((event) => event.type);

    expect(replay.result).toBe('running');
    expect(replay.finalState.status).toBe('running');
    expect(types).toContain('jump_pressed');
    expect(types).toContain('jump_started');
    expect(types).not.toContain('died');
    expect(replay.finalState.x).toBeGreaterThan(180);
    expect(replay.finalState.y).toBeLessThan(390 - PLAYER_HEIGHT);
    expect(replay.finalState.vy).toBeLessThan(0);

    const own = simulateRun(run, run.params, LEVEL);
    expect(own.result).toBe('died');
  });

  it('stateAtFrame returns the exact state at any frame and clamps out-of-range frames', () => {
    const run = recordGoalRun('state-at-frame');
    const final = simulateRun(run, run.params, LEVEL).finalState;

    expect(stateAtFrame(run, run.params, LEVEL, 0)).toEqual(createInitialState(LEVEL));
    expect(stateAtFrame(run, run.params, LEVEL, run.inputs.length)).toEqual(final);
    expect(stateAtFrame(run, run.params, LEVEL, run.inputs.length + 50)).toEqual(final);
    expect(stateAtFrame(run, run.params, LEVEL, -5)).toEqual(createInitialState(LEVEL));

    for (const frame of [1, 12, 25, 44, 60, 100, 160, 190, run.inputs.length - 1]) {
      let expected: SimState = createInitialState(LEVEL);
      for (let i = 0; i < frame; i += 1) {
        expected = step(expected, run.inputs[i], run.params, LEVEL);
      }
      expect(stateAtFrame(run, run.params, LEVEL, frame)).toEqual(expected);
    }

    // With patched params, stateAtFrame must use those params too.
    const patched = withParams({ ...run.params, coyoteFrames: 4 });
    const lateRun = recordLateGapDeath(2, 'late-state');
    const frameNearDeath = lateRun.inputs.length - 1;
    expect(stateAtFrame(lateRun, patched, LEVEL, frameNearDeath).status).toBe('running');
    expect(stateAtFrame(lateRun, lateRun.params, LEVEL, frameNearDeath).status).toBe('running');
    expect(stateAtFrame(lateRun, patched, LEVEL, lateRun.inputs.length).x).toBeGreaterThan(180);
  });

  it('recorder stops accepting frames after the run ends and snapshots are independent', () => {
    const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, 'snapshot');
    expect(recorder.toRun()).toBeNull();

    while (recorder.state.status === 'running') {
      recorder.step(INPUT.RIGHT);
    }

    const run = recorder.toRun();
    expect(run).not.toBeNull();
    expect(run?.result).toBe('died');
    expect(run?.inputs).toHaveLength(recorder.state.frame);
    expect(run?.events).toHaveLength(recorder.events.length);

    const inputsBefore = run?.inputs.length ?? 0;
    recorder.step(EMPTY_INPUT);
    expect(recorder.inputs).toHaveLength(inputsBefore);

    if (run) {
      run.inputs.push(999);
      run.events.length = 0;
    }
    const again = recorder.toRun();
    expect(again?.inputs).toHaveLength(inputsBefore);
    expect(again?.events.length).toBeGreaterThan(0);
  });
});

describe('rewind branch runs', () => {
  it('restores the exact state at the branch frame and replays a branch identically', () => {
    const parent = recordLateGapDeath(2, 'parent-run');
    const died = parent.events.find(
      (event): event is Extract<SimEvent, { type: 'died' }> => event.type === 'died',
    );
    expect(died).toBeDefined();
    const branchFrame = Math.max(0, (died?.frame ?? 0) - 60);
    const patched = withParams({ ...parent.params, coyoteFrames: 4 });
    const branchStart = stateAtFrame(parent, patched, LEVEL, branchFrame);
    expect(branchStart.status).toBe('running');

    const recorder = createRunRecorder(LEVEL, patched, 'branch-run', {
      initialState: branchStart,
      parentRunId: parent.id,
      branchFrame,
    });
    expect(recorder.state).toEqual(branchStart);

    let guard = 0;
    while (recorder.state.status === 'running' && guard < 3000) {
      const input = INPUT.RIGHT | (recorder.state.grounded ? 0 : INPUT.JUMP);
      recorder.step(input);
      guard += 1;
    }

    const branch = recorder.toRun();
    expect(branch).not.toBeNull();
    expect(branch?.parentRunId).toBe(parent.id);
    expect(branch?.branchFrame).toBe(branchFrame);
    expect(branch?.branchState).toEqual(branchStart);
    expect(branch?.params).toEqual(patched);
    expect(branch?.events.every((event) => event.frame > branchFrame)).toBe(true);
    expect((branch?.inputs.length ?? 0)).toBeGreaterThan(0);

    // The branch starts from the restored frame, never from spawn.
    expect(stateAtFrame(branch as Run, branch?.params, LEVEL, branchFrame)).toEqual(branchStart);
    expect(stateAtFrame(branch as Run, branch?.params, LEVEL, branchFrame - 25)).toEqual(
      branchStart,
    );

    // Frame-by-frame stateAtFrame matches stepping the branch inputs by hand.
    let manual: SimState = branchStart;
    for (let index = 0; index < 5; index += 1) {
      manual = step(manual, branch!.inputs[index], branch!.params, LEVEL);
    }
    expect(stateAtFrame(branch as Run, branch?.params, LEVEL, branchFrame + 5)).toEqual(manual);

    // Replaying the branch reproduces its exact states and event log 10 times.
    const first = simulateRun(branch as Run, branch?.params, LEVEL);
    expect(first.events).toEqual(branch?.events);
    expect(first.finalState.status).toBe(branch?.result === 'goal' ? 'won' : 'dead');
    const eventsJson = JSON.stringify(first.events);

    for (let replay = 0; replay < 10; replay += 1) {
      const again = simulateRun(branch as Run, branch?.params, LEVEL);
      expect(again.finalState).toEqual(first.finalState);
      expect(again.stateHash).toBe(first.stateHash);
      expect(again.events).toEqual(first.events);
      expect(JSON.stringify(again.events)).toBe(eventsJson);
      expect(again.result).toBe(first.result);
    }
  });
});

describe('hashState', () => {
  it('hashes every state field and is stable across key insertion order', () => {
    const base = createInitialState(LEVEL);
    const baseHash = hashState(base);

    expect(baseHash).toMatch(/^[0-9a-f]{16}$/);
    expect(hashState({ ...base })).toBe(baseHash);

    const reversed = Object.fromEntries(
      Object.entries(base).reverse(),
    ) as unknown as SimState;
    expect(hashState(reversed)).toBe(baseHash);

    for (const key of Object.keys(base) as (keyof SimState)[]) {
      const modified = { ...base } as Record<string, unknown>;
      const value = base[key];

      if (key === 'status') {
        modified[key] = 'dead';
      } else if (key === 'facing' || key === 'dashDir') {
        modified[key] = -1;
      } else if (typeof value === 'boolean') {
        modified[key] = !value;
      } else if (typeof value === 'number') {
        modified[key] = value + 1;
      } else {
        modified[key] = `${String(value)}!`;
      }

      expect(hashState(modified as unknown as SimState)).not.toBe(baseHash);
    }
  });
});
