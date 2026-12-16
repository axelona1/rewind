import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  createRunRecorder,
  type MechanicsParams,
  type Run,
} from '../engine';
import { buildAfterVerdict } from './afterVerdict';
import { simulateSplitReplaySide } from './game';
import { measureLedgeJump } from './timeline';

function recordLateGapDeath(pressAfterLeaving: number): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, 'late-death');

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

describe('split replay sides', () => {
  it('BEFORE dies at late-gap while AFTER with coyote time clears it using the same inputs', () => {
    const run = recordLateGapDeath(2);
    const before = simulateSplitReplaySide(run, DEFAULT_MECHANICS_PARAMS, 'late-gap');
    const after = simulateSplitReplaySide(run, withParams({ coyoteFrames: 4 }), 'late-gap');

    expect(before.success).toBe(false);
    expect(before.statusText).toMatch(/^Died at late-gap/);
    expect(after.success).toBe(true);
    expect(after.statusText).toMatch(/^Cleared late-gap/);
    expect(after.stopFrame).toBeGreaterThan(run.inputs.length);

    const finalAfter = after.states[after.stopFrame];
    expect(finalAfter.status).toBe('running');
    expect(finalAfter.grounded).toBe(true);
    expect(finalAfter.x).toBeGreaterThan(180);
  });

  it('labels AFTER amber when the exact recorded inputs still die', () => {
    const run = recordLateGapDeath(2);
    // Jump buffering does not rescue a mid-air late press: the exact inputs die.
    const after = simulateSplitReplaySide(run, withParams({ jumpBufferFrames: 2 }), 'late-gap');
    expect(after.success).toBe(false);

    const bracket = measureLedgeJump(run.events, run.inputs.length);
    expect(bracket?.deltaFrames).toBe(2);

    const verdict = buildAfterVerdict({
      success: after.success,
      spotId: 'late-gap',
      stopFrame: after.stopFrame,
      jumpLateFrames: bracket?.deltaFrames ?? null,
      averageGhostSuccess: 0.8,
    });
    expect(verdict.tone).toBe('still-falls');
    expect(verdict.detailText).toBe(
      'Your exact inputs still fall (jump pressed 2 frames late), but 80.0% of average ghosts now clear it.',
    );

    // The coyote patch clears the same inputs, so its verdict is green.
    const fixed = simulateSplitReplaySide(run, withParams({ coyoteFrames: 4 }), 'late-gap');
    const greenVerdict = buildAfterVerdict({
      success: fixed.success,
      spotId: 'late-gap',
      stopFrame: fixed.stopFrame,
      jumpLateFrames: bracket?.deltaFrames ?? null,
      averageGhostSuccess: 0.9,
    });
    expect(greenVerdict.tone).toBe('cleared');
    expect(greenVerdict.detailText).toBeNull();
  });
});

