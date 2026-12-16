import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  createRunRecorder,
  type MechanicsParams,
  type Run,
} from '../engine';
import {
  realDeathsAtSpot,
  replayRealPlayerDeaths,
  type OriginTaggedRun,
} from './realPlayers';

function recordLateGapDeath(pressAfterLeaving: number): Run {
  const recorder = createRunRecorder(LEVEL, DEFAULT_MECHANICS_PARAMS, 'real-death-1');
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

function makeGoalRun(id: string): Run {
  return {
    id,
    levelId: LEVEL.id,
    params: { ...DEFAULT_MECHANICS_PARAMS },
    inputs: [INPUT.RIGHT, INPUT.RIGHT],
    events: [{ type: 'reached_goal', frame: 2 }],
    result: 'goal',
  };
}

describe('real player death replay', () => {
  it('replays every imported real death deterministically with exact inputs (not sampled)', () => {
    const death = recordLateGapDeath(2);
    const tests: OriginTaggedRun[] = [{ run: death, origin: 'real' }];
    const before = { ...DEFAULT_MECHANICS_PARAMS };
    const after = withParams({ coyoteFrames: 4 });

    const summary = replayRealPlayerDeaths(tests, 'late-gap', before, after);
    expect(summary.total).toBe(1);
    expect(summary.beforeCleared).toBe(0);
    expect(summary.afterCleared).toBe(1);
    expect(summary.runs).toEqual([
      { runId: death.id, spotId: 'late-gap', clearedBefore: false, clearedAfter: true },
    ]);
    expect(summary.message).toBe(
      'Real players: 1 of 1 recorded deaths at late-gap now clear with the new rules',
    );

    // Same inputs, same params, same counts every time.
    const repeat = replayRealPlayerDeaths(tests, 'late-gap', before, after);
    expect(repeat).toEqual(summary);
  });

  it('reports 0 of Y when the patch does not rescue the recorded inputs', () => {
    const death = recordLateGapDeath(2);
    const summary = replayRealPlayerDeaths(
      [{ run: death, origin: 'real' }],
      'late-gap',
      { ...DEFAULT_MECHANICS_PARAMS },
      withParams({ jumpBufferFrames: 2 }),
    );
    expect(summary.total).toBe(1);
    expect(summary.afterCleared).toBe(0);
    expect(summary.message).toBe(
      'Real players: 0 of 1 recorded deaths at late-gap now clear with the new rules',
    );
  });

  it('never mixes synthetic saved tests, goal runs or other spots into real player counts', () => {
    const realDeath = recordLateGapDeath(2);
    const syntheticSameInputs: Run = {
      ...realDeath,
      id: 'synthetic-death-1',
    };
    const syntheticGoal = makeGoalRun('synthetic-goal-1');
    const realGoal: Run = { ...makeGoalRun('real-goal-1') };
    const realOtherSpot: Run = {
      ...realDeath,
      id: 'real-other-spot',
      deathSpotId: 'dash-gap',
      events: realDeath.events.map((event) =>
        event.type === 'died' ? { ...event, spotId: 'dash-gap' as const } : event,
      ),
    };
    const untaggedSynthetic: Run = { ...realDeath, id: 'untagged-death' };

    const tests: OriginTaggedRun[] = [
      { run: realDeath, origin: 'real' },
      { run: syntheticSameInputs, origin: 'synthetic' },
      { run: untaggedSynthetic },
      { run: syntheticGoal, origin: 'synthetic' },
      { run: realGoal, origin: 'real' },
      { run: realOtherSpot, origin: 'real' },
    ];

    expect(realDeathsAtSpot(tests, 'late-gap').map((run) => run.id)).toEqual([realDeath.id]);
    expect(realDeathsAtSpot(tests, 'dash-gap').map((run) => run.id)).toEqual(['real-other-spot']);

    const lateSummary = replayRealPlayerDeaths(
      tests,
      'late-gap',
      { ...DEFAULT_MECHANICS_PARAMS },
      withParams({ coyoteFrames: 4 }),
    );
    expect(lateSummary.total).toBe(1);
    expect(lateSummary.afterCleared).toBe(1);
    expect(lateSummary.runs.map((entry) => entry.runId)).toEqual([realDeath.id]);
    expect(lateSummary.message).toBe(
      'Real players: 1 of 1 recorded deaths at late-gap now clear with the new rules',
    );
  });
});
