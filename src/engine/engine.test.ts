import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  EMPTY_INPUT,
  INPUT,
  LEVEL,
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  PLAYER_HEIGHT,
  createInitialState,
  isWithinParamRange,
  step,
  type MechanicsParams,
  type SimState,
} from './index';

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

function simulateJump(holdFrames: number) {
  let state = createInitialState(LEVEL);
  const startY = state.y;
  let minY = state.y;
  let landedFrame = -1;

  for (let frame = 0; frame < 120; frame += 1) {
    const input = frame < holdFrames ? INPUT.JUMP : EMPTY_INPUT;
    state = step(state, input, DEFAULT_MECHANICS_PARAMS, LEVEL);
    minY = Math.min(minY, state.y);
    if (frame > 2 && state.grounded && landedFrame < 0) {
      landedFrame = state.frame;
    }
  }

  return { apexHeight: startY - minY, landedFrame, final: state };
}

function runLateGap(pressAfterLeaving: number, params: MechanicsParams) {
  let state = createInitialState(LEVEL);

  while (state.grounded) {
    state = step(state, INPUT.RIGHT, params, LEVEL);
  }
  const leaveFrame = state.frame;

  // pressAfterLeaving = 1 means jump is pressed on the very next frame.
  for (let i = 1; i < pressAfterLeaving; i += 1) {
    state = step(state, INPUT.RIGHT, params, LEVEL);
  }

  let jumped = false;
  for (let i = 0; i < 80; i += 1) {
    const input = i < 24 ? INPUT.RIGHT | INPUT.JUMP : INPUT.RIGHT;
    state = step(state, input, params, LEVEL);
    if (state.vy < -5) {
      jumped = true;
    }
    if (state.status !== 'running') {
      break;
    }
    if (state.grounded && state.x >= 180) {
      break;
    }
  }

  return { jumped, status: state.status, grounded: state.grounded, x: state.x, leaveFrame };
}

function canCrossDashGap(
  overrides: Partial<MechanicsParams>,
  options: { allowDash?: boolean } = {},
): boolean {
  const params = withParams(overrides);
  const allowDash = options.allowDash ?? true;
  const jumpFrames = [-1, ...Array.from({ length: 40 }, (_, i) => i)];
  const jumpHolds = [1, 4, 30];
  const dashDelays = allowDash ? Array.from({ length: 51 }, (_, i) => i) : [-1];

  for (const jumpFrame of jumpFrames) {
    for (const jumpHold of jumpHolds) {
      for (const dashDelay of dashDelays) {
        let state: SimState = {
          ...createInitialState(LEVEL),
          x: 662,
          y: 390 - PLAYER_HEIGHT,
          grounded: true,
        };

        for (let frame = 0; frame < 300; frame += 1) {
          let input: number = INPUT.RIGHT;
          if (allowDash && frame === dashDelay) {
            input |= INPUT.DASH;
          }
          if (jumpFrame >= 0 && frame >= jumpFrame && frame < jumpFrame + jumpHold) {
            input |= INPUT.JUMP;
          }
          state = step(state, input, params, LEVEL);
          if (state.status !== 'running') {
            break;
          }
        }

        if (state.status === 'won') {
          return true;
        }
      }
    }
  }

  return false;
}

function runScriptedPlaythrough(): SimState {
  let state = createInitialState(LEVEL);
  let jumpHold = 0;
  let nextJump: 'late' | 'long' | 'low' | 'dash' | 'done' = 'late';
  let dashed = false;

  for (let frame = 0; frame < 600; frame += 1) {
    let input: number = INPUT.RIGHT;

    if (nextJump === 'late' && state.grounded && state.x >= 72 && state.x < 90) {
      nextJump = 'long';
      jumpHold = 30;
    } else if (
      nextJump === 'long' &&
      state.grounded &&
      state.y === 360 &&
      state.x >= 280 &&
      state.x < 300
    ) {
      nextJump = 'low';
      jumpHold = 30;
    } else if (
      nextJump === 'low' &&
      state.grounded &&
      state.y === 300 &&
      state.x >= 475 &&
      state.x < 480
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

    state = step(state, input, DEFAULT_MECHANICS_PARAMS, LEVEL);
    if (state.status !== 'running') {
      break;
    }
  }

  return state;
}

describe('level', () => {
  it('is a 32x18 tile grid with start, goal and the four problem spots', () => {
    expect(LEVEL.columns).toBe(32);
    expect(LEVEL.rows).toBe(18);
    expect(LEVEL.tiles).toHaveLength(LEVEL.rows);
    for (const row of LEVEL.tiles) {
      expect(row).toHaveLength(LEVEL.columns);
    }

    expect(LEVEL.spots.map((spot) => spot.id)).toEqual([
      'late-gap',
      'long-gap',
      'low-ceiling',
      'dash-gap',
    ]);
    for (const spot of LEVEL.spots) {
      expect(spot.trigger.width).toBeGreaterThan(0);
      expect(spot.trigger.height).toBeGreaterThan(0);
    }

    expect(LEVEL.start.x).toBeGreaterThanOrEqual(0);
    expect(LEVEL.start.x + 18).toBeLessThanOrEqual(LEVEL.pixelWidth);
    expect(LEVEL.goal.x + LEVEL.goal.width).toBeLessThanOrEqual(LEVEL.pixelWidth);
  });
});

describe('mechanics params', () => {
  it('keeps all 13 tunables in one range table with coyote and buffer defaulting to 0', () => {
    expect(MECHANICS_PARAM_KEYS).toHaveLength(13);

    for (const key of MECHANICS_PARAM_KEYS) {
      const spec = MECHANICS_PARAMS[key];
      expect(spec.min).toBeLessThan(spec.max);
      expect(spec.default).toBeGreaterThanOrEqual(spec.min);
      expect(spec.default).toBeLessThanOrEqual(spec.max);
      expect(isWithinParamRange(key, spec.default)).toBe(true);
      expect(isWithinParamRange(key, spec.min - 1)).toBe(false);
      expect(isWithinParamRange(key, spec.max + 1)).toBe(false);
    }

    expect(DEFAULT_MECHANICS_PARAMS.coyoteFrames).toBe(0);
    expect(DEFAULT_MECHANICS_PARAMS.jumpBufferFrames).toBe(0);
  });
});

describe('player movement', () => {
  it('lands on the floor and stays grounded while idle', () => {
    let state = createInitialState(LEVEL);
    expect(state.grounded).toBe(true);
    expect(state.y + PLAYER_HEIGHT).toBe(390);

    for (let frame = 0; frame < 120; frame += 1) {
      state = step(state, EMPTY_INPUT, DEFAULT_MECHANICS_PARAMS, LEVEL);
    }

    expect(state.frame).toBe(120);
    expect(state.status).toBe('running');
    expect(state.grounded).toBe(true);
    expect(state.vy).toBe(0);
    expect(state.x).toBe(LEVEL.start.x);
    expect(state.y).toBe(LEVEL.start.y);
  });

  it('reaches the expected apex height on a full held jump and lands back on the floor', () => {
    const full = simulateJump(60);

    expect(full.apexHeight).toBeCloseTo(119.5, 1);
    expect(full.landedFrame).toBe(44);
    expect(full.final.grounded).toBe(true);
    expect(full.final.vy).toBe(0);
    expect(full.final.y).toBe(LEVEL.start.y);
    expect(full.final.status).toBe('running');
  });

  it('cuts the jump short when jump is released early', () => {
    const full = simulateJump(60);
    const cut = simulateJump(1);

    expect(cut.apexHeight).toBeLessThan(full.apexHeight - 40);
    expect(cut.apexHeight).toBeGreaterThan(10);
    expect(cut.final.grounded).toBe(true);
    expect(cut.final.y).toBe(LEVEL.start.y);
  });

  it('remembers a jump pressed just before landing only when jumpBufferFrames is set', () => {
    const fallFromMidair = () => ({
      ...createInitialState(LEVEL),
      y: 300,
      vy: 0,
      grounded: false,
    });

    let probe = fallFromMidair();
    let landingFrame = -1;
    for (let frame = 1; frame <= 40; frame += 1) {
      probe = step(probe, EMPTY_INPUT, DEFAULT_MECHANICS_PARAMS, LEVEL);
      if (probe.grounded) {
        landingFrame = probe.frame;
        break;
      }
    }
    expect(landingFrame).toBeGreaterThan(3);

    const runWithPressBeforeLanding = (params: MechanicsParams) => {
      let state = fallFromMidair();
      const pressFrame = landingFrame - 2;
      let jumpedAfterLanding = false;

      for (let frame = 1; frame <= landingFrame + 4; frame += 1) {
        const holdingBufferedPress = frame >= pressFrame && frame <= landingFrame + 1;
        const input = holdingBufferedPress ? INPUT.JUMP : EMPTY_INPUT;
        state = step(state, input, params, LEVEL);
        if (frame > landingFrame && state.vy < -5) {
          jumpedAfterLanding = true;
        }
      }

      return { jumpedAfterLanding, state };
    };

    const withoutBuffer = runWithPressBeforeLanding(DEFAULT_MECHANICS_PARAMS);
    expect(withoutBuffer.jumpedAfterLanding).toBe(false);
    expect(withoutBuffer.state.grounded).toBe(true);

    const withBuffer = runWithPressBeforeLanding(withParams({ jumpBufferFrames: 4 }));
    expect(withBuffer.jumpedAfterLanding).toBe(true);
    expect(withBuffer.state.grounded).toBe(false);
  });

  it('is deterministic and never mutates the previous state', () => {
    const run = () => {
      let state = createInitialState(LEVEL);
      for (let frame = 0; frame < 180; frame += 1) {
        let input: number = INPUT.RIGHT;
        if (frame >= 10 && frame < 30) input |= INPUT.JUMP;
        if (frame >= 40 && frame < 52) input |= INPUT.DASH;
        if (frame >= 70 && frame < 74) input |= INPUT.LEFT;
        state = step(state, input, DEFAULT_MECHANICS_PARAMS, LEVEL);
      }
      return state;
    };

    expect(run()).toEqual(run());

    const initial = createInitialState(LEVEL);
    const snapshot = structuredClone(initial);
    step(initial, INPUT.RIGHT | INPUT.JUMP, DEFAULT_MECHANICS_PARAMS, LEVEL);
    expect(initial).toEqual(snapshot);
  });
});

describe('late-gap tuning', () => {
  it('fails late jumps 1-3 frames after leaving the ledge by default, and saves them with coyoteFrames 4', () => {
    for (const pressAfterLeaving of [1, 2, 3]) {
      const withDefaults = runLateGap(pressAfterLeaving, DEFAULT_MECHANICS_PARAMS);
      expect(withDefaults.jumped).toBe(false);
      expect(withDefaults.status).toBe('dead');

      const withCoyote = runLateGap(pressAfterLeaving, withParams({ coyoteFrames: 4 }));
      expect(withCoyote.jumped).toBe(true);
      expect(withCoyote.status).toBe('running');
      expect(withCoyote.grounded).toBe(true);
      expect(withCoyote.x).toBeGreaterThanOrEqual(180);
    }
  });
});

describe('dash-gap tuning', () => {
  it('needs almost the full default dash: a shorter dash or stronger gravity breaks it', () => {
    expect(canCrossDashGap({})).toBe(true);
    expect(canCrossDashGap({}, { allowDash: false })).toBe(false);
    expect(canCrossDashGap({ dashDistance: 122 })).toBe(false);
    expect(canCrossDashGap({ gravityDown: 0.92 })).toBe(false);
  });
});

describe('full level', () => {
  it('can be completed from spawn with jump, dash and right', () => {
    const final = runScriptedPlaythrough();
    expect(final.status).toBe('won');
    expect(final.grounded).toBe(true);
  });
});
