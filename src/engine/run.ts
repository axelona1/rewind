import type { SimEvent } from './events';
import { LEVEL, type Level, type SpotId } from './level';
import type { MechanicsParams } from './mechanics';
import { createInitialState, type SimState } from './state';
import { step, stepWithEvents } from './step';

export type RunResult = 'died' | 'goal';
export type SimOutcome = RunResult | 'running';

/** A complete recorded attempt, from spawn to death or goal. */
export interface Run {
  id: string;
  levelId: string;
  params: MechanicsParams;
  inputs: number[];
  events: SimEvent[];
  result: RunResult;
  deathSpotId?: SpotId;
}

export interface RunRecorder {
  readonly id: string;
  readonly levelId: string;
  readonly params: MechanicsParams;
  readonly inputs: number[];
  readonly events: SimEvent[];
  readonly state: SimState;
  /** Record one 60 Hz frame. Ignored once the run has ended. */
  step(input: number): SimState;
  /** Snapshot the Run once it ended, or null while still running. */
  toRun(): Run | null;
}

export interface SimulateRunResult {
  finalState: SimState;
  events: SimEvent[];
  result: SimOutcome;
  stateHash: string;
}

/** Stable 64-bit FNV-1a hash over every own field of the state. */
export function hashState(state: SimState): string {
  const record = state as unknown as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const payload = JSON.stringify(keys.map((key) => [key, record[key]]));
  let hash = 0xcbf29ce484222325n;

  for (let i = 0; i < payload.length; i += 1) {
    hash ^= BigInt(payload.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }

  return hash.toString(16).padStart(16, '0');
}

export function createRunRecorder(level: Level, params: MechanicsParams, id: string): RunRecorder {
  const recordedParams: MechanicsParams = { ...params };
  let state = createInitialState(level);
  let lastSpotId: SpotId | null = null;
  const inputs: number[] = [];
  const events: SimEvent[] = [];

  return {
    id,
    levelId: level.id,
    params: recordedParams,
    inputs,
    events,
    get state(): SimState {
      return state;
    },
    step(input: number): SimState {
      if (state.status !== 'running') {
        return state;
      }

      const result = stepWithEvents(state, input, recordedParams, level, lastSpotId);
      state = result.state;
      lastSpotId = result.lastSpotId;
      inputs.push(input);
      events.push(...result.events);
      return state;
    },
    toRun(): Run | null {
      if (state.status === 'running') {
        return null;
      }

      const result: RunResult = state.status === 'dead' ? 'died' : 'goal';
      const run: Run = {
        id,
        levelId: level.id,
        params: { ...recordedParams },
        inputs: inputs.slice(),
        events: events.map((event) => ({ ...event })),
        result,
      };

      if (result === 'died') {
        const death = events.find(
          (event): event is Extract<SimEvent, { type: 'died' }> => event.type === 'died',
        );
        if (death?.spotId) {
          run.deathSpotId = death.spotId;
        }
      }

      return run;
    },
  };
}

function outcomeOf(state: SimState): SimOutcome {
  if (state.status === 'dead') {
    return 'died';
  }
  if (state.status === 'won') {
    return 'goal';
  }
  return 'running';
}

/**
 * Replay a Run headless with the given params. Pure: the Run is not mutated,
 * and the replay always starts from the level spawn.
 */
export function simulateRun(
  run: Run,
  params: MechanicsParams = run.params,
  level: Level = LEVEL,
): SimulateRunResult {
  let state = createInitialState(level);
  let lastSpotId: SpotId | null = null;
  const events: SimEvent[] = [];

  for (const input of run.inputs) {
    if (state.status !== 'running') {
      break;
    }
    const result = stepWithEvents(state, input, params, level, lastSpotId);
    state = result.state;
    lastSpotId = result.lastSpotId;
    events.push(...result.events);
  }

  return {
    finalState: state,
    events,
    result: outcomeOf(state),
    stateHash: hashState(state),
  };
}

/**
 * Exact state after `frame` recorded inputs. Frame 0 is the spawn state;
 * frames beyond the recording clamp to the final state.
 */
export function stateAtFrame(
  run: Run,
  params: MechanicsParams = run.params,
  level: Level = LEVEL,
  frame: number,
): SimState {
  const target = Number.isFinite(frame)
    ? Math.max(0, Math.min(Math.trunc(frame), run.inputs.length))
    : 0;
  let state = createInitialState(level);

  for (let i = 0; i < target; i += 1) {
    if (state.status !== 'running') {
      break;
    }
    state = step(state, run.inputs[i], params, level);
  }

  return state;
}
