import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  createRunRecorder,
  type MechanicsParams,
  type Run,
  type SpotId,
} from '../engine';
import {
  PERSONA_IDS,
  PERSONAS,
  getReferenceFrame,
  ghostsFromRun,
  runGhostBatch,
  runGhosts,
  runRunGhostBatch,
  shiftRunInputs,
  simulateTrialGhost,
  timingWindow,
  type GhostMetrics,
} from './index';

const SPOTS: readonly SpotId[] = ['late-gap', 'long-gap', 'low-ceiling', 'dash-gap'];

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

function recordLateGapDeath(pressAfterLeaving: number, id = 'late-death'): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, id);

  while (recorder.state.grounded) {
    recorder.step(INPUT.RIGHT);
  }
  for (let i = 1; i < pressAfterLeaving; i += 1) {
    recorder.step(INPUT.RIGHT);
  }
  while (recorder.state.status === 'running') {
    recorder.step(INPUT.RIGHT | INPUT.JUMP);
  }

  const run = recorder.toRun();
  if (!run) {
    throw new Error('Expected the late-gap death run to finish');
  }
  return run;
}

function successSummary(metrics: GhostMetrics) {
  return {
    successRate: metrics.successRate,
    maxJumpHeight: metrics.maxJumpHeight,
    timeToLand: metrics.timeToLand,
    deaths: metrics.deaths,
    timingWindow: metrics.timingWindow,
  };
}

describe('personas config', () => {
  it('defines novice, average and expert distributions in one config', () => {
    expect(PERSONA_IDS).toEqual(['novice', 'average', 'expert']);
    expect(PERSONAS.novice).toMatchObject({ offsetMean: 2, offsetSd: 4 });
    expect(PERSONAS.average).toMatchObject({ offsetMean: 1, offsetSd: 2 });
    expect(PERSONAS.expert).toMatchObject({ offsetMean: 0, offsetSd: 0.7 });
    expect(PERSONAS.novice.earlyReleaseChance).toBeGreaterThan(0);
    expect(PERSONAS.expert.earlyReleaseChance).toBe(0);
  });
});

describe('spot trials and timing windows', () => {
  it('uses the ideal moment as the reference frame for each spot', () => {
    expect(getReferenceFrame('late-gap', DEFAULT_MECHANICS_PARAMS)).toBe(18);
    expect(getReferenceFrame('long-gap', DEFAULT_MECHANICS_PARAMS)).toBe(33);
    expect(getReferenceFrame('low-ceiling', DEFAULT_MECHANICS_PARAMS)).toBe(12);
    expect(getReferenceFrame('dash-gap', DEFAULT_MECHANICS_PARAMS)).toBe(23);
  });

  it('late-gap timing window is wider with coyoteFrames: 4 than with defaults', () => {
    const defaults = timingWindow('late-gap', DEFAULT_MECHANICS_PARAMS);
    const coyote = timingWindow('late-gap', withParams({ coyoteFrames: 4 }));

    expect(defaults.offsets).toEqual([-12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0]);
    expect(defaults.width).toBe(13);
    expect(coyote.offsets).toEqual([-12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4]);
    expect(coyote.width).toBe(17);
    expect(coyote.width).toBeGreaterThan(defaults.width);
  });

  it('dash-gap keeps its 7-frame window and still needs almost the full dash', () => {
    const dash = timingWindow('dash-gap', DEFAULT_MECHANICS_PARAMS);
    expect(dash.offsets).toEqual([-3, -2, -1, 0, 1, 2, 3]);
    expect(dash.width).toBe(7);

    const shorterDash = timingWindow('dash-gap', withParams({ dashDistance: 120 }));
    expect(shorterDash.width).toBe(0);
    expect(shorterDash.offsets).toEqual([]);

    const strongerGravity = timingWindow('dash-gap', withParams({ gravityDown: 0.92 }));
    expect(strongerGravity.width).toBe(0);
    expect(strongerGravity.offsets).toEqual([]);
  });

  it('long-gap is a real 150 px pit with a 5-8 frame window that needs a near-full jump', () => {
    const window = timingWindow('long-gap', DEFAULT_MECHANICS_PARAMS);
    expect(window.offsets).toEqual([-6, -5, -4, -3, -2, -1, 0]);
    expect(window.width).toBeGreaterThanOrEqual(5);
    expect(window.width).toBeLessThanOrEqual(8);

    for (const offset of window.offsets) {
      const full = simulateTrialGhost('long-gap', DEFAULT_MECHANICS_PARAMS, offset);
      expect(full.success).toBe(true);
      expect(full.maxJumpHeight).toBeCloseTo(119.5, 1);

      const early = simulateTrialGhost('long-gap', DEFAULT_MECHANICS_PARAMS, offset, {
        earlyRelease: true,
        jumpHoldFrames: 2,
      });
      expect(early.success).toBe(false);
    }

    expect(simulateTrialGhost('long-gap', DEFAULT_MECHANICS_PARAMS, 1).success).toBe(false);
    expect(simulateTrialGhost('long-gap', DEFAULT_MECHANICS_PARAMS, -7).success).toBe(false);
  });

  it('low-ceiling passes with defaults but fails with jumpVelocity about 10% higher', () => {
    const defaults = timingWindow('low-ceiling', DEFAULT_MECHANICS_PARAMS);
    expect(defaults.offsets).toEqual([-1, 0]);
    expect(defaults.width).toBe(2);

    for (const offset of defaults.offsets) {
      expect(simulateTrialGhost('low-ceiling', DEFAULT_MECHANICS_PARAMS, offset).success).toBe(true);
    }

    const higherJump = withParams({ jumpVelocity: 12.1 });
    const tooHigh = timingWindow('low-ceiling', higherJump);
    expect(tooHigh.offsets).toEqual([]);
    expect(tooHigh.width).toBe(0);

    for (const offset of defaults.offsets) {
      const ghost = simulateTrialGhost('low-ceiling', higherJump, offset);
      expect(ghost.success).toBe(false);
      expect(ghost.deathSpotId).toBe('low-ceiling');
    }
  });
});

describe('ghost runs', () => {
  it('the same seed always gives identical metrics and ghost results', () => {
    for (const spotId of ['late-gap', 'dash-gap'] as const) {
      const first = runGhosts(spotId, DEFAULT_MECHANICS_PARAMS, 'novice', 300, 424242);
      const second = runGhosts(spotId, DEFAULT_MECHANICS_PARAMS, 'novice', 300, 424242);

      expect(first.ghosts).toHaveLength(300);
      expect(second).toEqual(first);
      expect(successSummary(second)).toEqual(successSummary(first));
      expect(JSON.stringify(second.ghosts)).toBe(JSON.stringify(first.ghosts));
    }

    const differentSeed = runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 7);
    const baseSeed = runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 424242);
    expect(differentSeed.ghosts.map((ghost) => ghost.offset)).not.toEqual(
      baseSeed.ghosts.map((ghost) => ghost.offset),
    );
  });

  it('returns success rate, timing window, jump/land metrics, deaths and ghost results', () => {
    const metrics = runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 12345);
    const successes = metrics.ghosts.filter((ghost) => ghost.success).length;

    expect(metrics.spotId).toBe('late-gap');
    expect(metrics.persona).toBe('novice');
    expect(metrics.n).toBe(300);
    expect(metrics.seed).toBe(12345);
    expect(metrics.successRate).toBeCloseTo(successes / 300, 10);
    expect(metrics.timingWindow).toEqual(timingWindow('late-gap', DEFAULT_MECHANICS_PARAMS));
    expect(metrics.maxJumpHeight).toBeGreaterThan(0);
    expect(metrics.timeToLand).toBeGreaterThan(0);
    expect(metrics.deaths['late-gap']).toBe(300 - successes);
    expect(metrics.ghosts.every((ghost) => ghost.trail.length > 1)).toBe(true);
    expect(
      metrics.ghosts
        .filter((ghost) => !ghost.success)
        .every((ghost) => ghost.deathSpotId === 'late-gap'),
    ).toBe(true);
  });

  it('expert success rate >= novice success rate on every spot with default params', () => {
    for (const spotId of SPOTS) {
      const expert = runGhosts(spotId, DEFAULT_MECHANICS_PARAMS, 'expert', 300, 12345);
      const novice = runGhosts(spotId, DEFAULT_MECHANICS_PARAMS, 'novice', 300, 12345);
      expect(expert.successRate).toBeGreaterThanOrEqual(novice.successRate);
    }

    // The two real pits show a clear separation, not just equality.
    const expertLate = runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'expert', 300, 12345);
    const noviceLate = runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 12345);
    expect(expertLate.successRate).toBeGreaterThan(noviceLate.successRate);

    const expertDash = runGhosts('dash-gap', DEFAULT_MECHANICS_PARAMS, 'expert', 300, 12345);
    const noviceDash = runGhosts('dash-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 12345);
    expect(expertDash.successRate).toBeGreaterThan(noviceDash.successRate);
  });

  it('runGhostBatch runs N ghosts x K candidates and matches the sync metrics', async () => {
    const requests = [
      {
        spotId: 'late-gap' as const,
        params: DEFAULT_MECHANICS_PARAMS,
        persona: 'novice' as const,
        n: 300,
        seed: 99,
      },
      {
        spotId: 'late-gap' as const,
        params: withParams({ coyoteFrames: 4 }),
        persona: 'novice' as const,
        n: 300,
        seed: 99,
      },
    ];

    const batch = await runGhostBatch(requests, { forceFallback: true, workerCount: 2 });
    expect(batch).toHaveLength(2);
    expect(batch[0]).toEqual(
      runGhosts('late-gap', DEFAULT_MECHANICS_PARAMS, 'novice', 300, 99),
    );
    expect(batch[1]).toEqual(
      runGhosts('late-gap', withParams({ coyoteFrames: 4 }), 'novice', 300, 99),
    );
    expect(batch[1].successRate).toBeGreaterThan(batch[0].successRate);
  });
});

describe('ghosts from a recorded Run', () => {
  it('shifts jump press/release frames while keeping other inputs in place', () => {
    const inputs = [0, 0, INPUT.JUMP, INPUT.JUMP, 0, INPUT.RIGHT, INPUT.RIGHT | INPUT.DASH];

    expect(shiftRunInputs(inputs, 1)).toEqual([
      0,
      0,
      0,
      INPUT.JUMP,
      INPUT.JUMP,
      INPUT.RIGHT,
      INPUT.RIGHT | INPUT.DASH,
    ]);
    expect(shiftRunInputs(inputs, -1)).toEqual([
      0,
      INPUT.JUMP,
      INPUT.JUMP,
      0,
      0,
      INPUT.RIGHT,
      INPUT.RIGHT | INPUT.DASH,
    ]);
    expect(shiftRunInputs(inputs, 0, 1)).toEqual([
      0,
      0,
      INPUT.JUMP,
      0,
      0,
      INPUT.RIGHT,
      INPUT.RIGHT | INPUT.DASH,
    ]);
  });

  it('replays shifted inputs deterministically and coyoteFrames: 4 improves a late-gap death', () => {
    const run = recordLateGapDeath(2);
    const base = ghostsFromRun(run, DEFAULT_MECHANICS_PARAMS, 'average', 200, 555);
    const again = ghostsFromRun(run, DEFAULT_MECHANICS_PARAMS, 'average', 200, 555);
    expect(again).toEqual(base);
    expect(base.spotId).toBe('late-gap');
    expect(base.ghosts).toHaveLength(200);
    expect(base.timingWindow.offsets).toEqual([-12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2]);
    expect(base.deaths['late-gap']).toBeGreaterThan(0);

    const patchedParams = withParams({ coyoteFrames: 4 });
    for (const persona of PERSONA_IDS) {
      const patched = ghostsFromRun(run, patchedParams, persona, 200, 555);
      const original = ghostsFromRun(run, DEFAULT_MECHANICS_PARAMS, persona, 200, 555);
      expect(patched.successRate).toBeGreaterThan(original.successRate);
      expect(patched.timingWindow.width).toBeGreaterThan(original.timingWindow.width);
    }
  });

  it('runRunGhostBatch matches ghostsFromRun and reports the exact-input replay', async () => {
    const run = recordLateGapDeath(2);
    const request = {
      runId: run.id,
      run,
      params: DEFAULT_MECHANICS_PARAMS,
      persona: 'average' as const,
      n: 120,
      seed: 555,
    };

    const [metrics] = await runRunGhostBatch([request], { forceFallback: true, workerCount: 2 });
    const reference = ghostsFromRun(run, DEFAULT_MECHANICS_PARAMS, 'average', 120, 555);
    expect(metrics.successRate).toBeCloseTo(reference.successRate, 10);
    expect(metrics.n).toBe(120);
    expect(metrics.spotId).toBe('late-gap');
    // The exact recorded inputs (jump 2 frames late) still fall with defaults.
    expect(metrics.exactSuccess).toBe(false);

    const [patched] = await runRunGhostBatch(
      [{ ...request, params: withParams({ coyoteFrames: 4 }) }],
      { forceFallback: true, workerCount: 2 },
    );
    // With coyote time the same exact inputs clear late-gap.
    expect(patched.exactSuccess).toBe(true);
    expect(patched.successRate).toBeGreaterThan(metrics.successRate);
  });
});
