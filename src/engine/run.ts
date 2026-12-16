import { PLAYER_HEIGHT, PLAYER_WIDTH } from './constants';
import type { SimEvent } from './events';
import { LEVEL, getSpotForRect, type Level, type SpotId } from './level';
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
  /** Parent run id when this attempt started from a rewind ("Play from here"). */
  parentRunId?: string;
  /** Frame of the parent run where the rewind started. */
  branchFrame?: number;
  /** Exact state restored at branchFrame; replay starts from this snapshot. */
  branchState?: SimState;
}

export interface RunRecorderOptions {
  /** Start recording from this exact state instead of spawn (rewound branch). */
  initialState?: SimState;
  /** Parent run id when this recorder starts from a rewound frame. */
  parentRunId?: string;
  /** Frame of the parent run where the branch starts. */
  branchFrame?: number;
}

export function cloneSimState(state: SimState): SimState {
  return { ...state };
}

/** Spot the player currently overlaps, used to seed branch event attribution. */
export function spotAtState(state: SimState, level: Level = LEVEL): SpotId | null {
  const spot = getSpotForRect(level, {
    x: state.x,
    y: state.y,
    width: PLAYER_WIDTH,
    height: PLAYER_HEIGHT,
  });
  return spot ? spot.id : null;
}

export interface RunRecorder {
  readonly id: string;
  readonly levelId: string;
  readonly params: MechanicsParams;
  readonly inputs: number[];
  readonly events: SimEvent[];
  readonly state: SimState;
  readonly parentRunId?: string;
  readonly branchFrame?: number;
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

export function createRunRecorder(
  level: Level,
  params: MechanicsParams,
  id: string,
  options: RunRecorderOptions = {},
): RunRecorder {
  const recordedParams: MechanicsParams = { ...params };
  const branchState = options.initialState ? cloneSimState(options.initialState) : null;
  let state = branchState ? cloneSimState(branchState) : createInitialState(level);
  let lastSpotId: SpotId | null = branchState ? spotAtState(state, level) : null;
  const parentRunId = options.parentRunId;
  const branchFrame = branchState
    ? (options.branchFrame ?? branchState.frame)
    : undefined;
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
    ...(parentRunId !== undefined ? { parentRunId } : {}),
    ...(branchFrame !== undefined ? { branchFrame } : {}),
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

      if (branchState && branchFrame !== undefined) {
        if (parentRunId !== undefined) {
          run.parentRunId = parentRunId;
        }
        run.branchFrame = branchFrame;
        run.branchState = cloneSimState(branchState);
      }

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
  let state = run.branchState ? cloneSimState(run.branchState) : createInitialState(level);
  let lastSpotId: SpotId | null = run.branchState ? spotAtState(state, level) : null;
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
  let state = run.branchState ? cloneSimState(run.branchState) : createInitialState(level);
  const startFrame = state.frame;
  const endFrame = startFrame + run.inputs.length;
  const target = Number.isFinite(frame)
    ? Math.max(startFrame, Math.min(Math.trunc(frame), endFrame))
    : startFrame;

  for (let i = 0; i < target - startFrame; i += 1) {
    if (state.status !== 'running') {
      break;
    }
    state = step(state, run.inputs[i], params, level);
  }

  return state;
}
