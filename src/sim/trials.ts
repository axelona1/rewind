import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TILE_SIZE,
  createInitialState,
  step,
  stepWithEvents,
  type MechanicsParams,
  type SimState,
  type SpotId,
} from '../engine';
import type { GhostResult, TimingWindow, TrailPoint } from './types';

export type TrialAction = 'jump' | 'dash';

export const TRIAL_OFFSET_MIN = -12;
export const TRIAL_OFFSET_MAX = 12;
export const DEFAULT_JUMP_HOLD_FRAMES = 30;
export const EARLY_RELEASE_HOLD_FRAMES = 2;
/** Dash-gap's own reference frame: ideal dash happens 12 frames after leaving the ledge. */
export const DASH_REFERENCE_DELAY_FRAMES = 12;

const FLOOR_TOP = 13 * TILE_SIZE;
const MAX_TRIAL_FRAMES = 360;
const MAX_PROBE_FRAMES = 600;

interface TrialDefinition {
  spotId: SpotId;
  action: TrialAction;
  exitX: number;
  settleAfterExit: boolean;
  startState: () => SimState;
  referencePredicate: (state: SimState) => boolean;
  referenceDelayFrames: number;
}

export interface TrialScript {
  spotId: SpotId;
  action: TrialAction;
  startState: SimState;
  exitX: number;
  referenceFrame: number;
  pressFrame: number;
  jumpHoldFrames: number;
  settleAfterExit: boolean;
  /** Scripted input mask for a 1-based simulation frame. */
  inputAt(frame: number): number;
}

export interface TrialGhostOptions {
  index?: number;
  earlyRelease?: boolean;
  jumpHoldFrames?: number;
}

function getSpot(spotId: SpotId) {
  const spot = LEVEL.spots.find((candidate) => candidate.id === spotId);
  if (!spot) {
    throw new Error(`Unknown problem spot: ${spotId}`);
  }
  return spot;
}

function makeFloorStart(x: number, floorTop: number = FLOOR_TOP): SimState {
  const initial = createInitialState(LEVEL);
  return {
    ...initial,
    x,
    y: floorTop - PLAYER_HEIGHT,
    vx: 0,
    vy: 0,
    grounded: true,
    facing: 1,
  };
}

const TRIAL_DEFS: Record<SpotId, TrialDefinition> = {
  'late-gap': {
    spotId: 'late-gap',
    action: 'jump',
    exitX: getSpot('late-gap').trigger.x + getSpot('late-gap').trigger.width,
    settleAfterExit: true,
    startState: () => createInitialState(LEVEL),
    referencePredicate: (state) => !state.grounded,
    referenceDelayFrames: 0,
  },
  'long-gap': {
    spotId: 'long-gap',
    action: 'jump',
    exitX: getSpot('long-gap').trigger.x + getSpot('long-gap').trigger.width,
    settleAfterExit: true,
    startState: () => makeFloorStart(180),
    referencePredicate: (state) => state.x >= getSpot('long-gap').trigger.x,
    referenceDelayFrames: 0,
  },
  'low-ceiling': {
    spotId: 'low-ceiling',
    action: 'jump',
    exitX: getSpot('low-ceiling').trigger.x + getSpot('low-ceiling').trigger.width,
    settleAfterExit: true,
    // Start on the raised pillar (col 15, top y=330); jump when leaving its ledge.
    startState: () => makeFloorStart(450, FLOOR_TOP - TILE_SIZE * 2),
    referencePredicate: (state) => !state.grounded,
    referenceDelayFrames: 0,
  },
  'dash-gap': {
    spotId: 'dash-gap',
    action: 'dash',
    exitX: getSpot('dash-gap').trigger.x + getSpot('dash-gap').trigger.width,
    settleAfterExit: true,
    startState: () => makeFloorStart(662),
    referencePredicate: (state) => !state.grounded,
    referenceDelayFrames: DASH_REFERENCE_DELAY_FRAMES,
  },
};

export function getTrialAction(spotId: SpotId): TrialAction {
  return TRIAL_DEFS[spotId].action;
}

export function getTrialExitX(spotId: SpotId): number {
  return TRIAL_DEFS[spotId].exitX;
}

/** Frame of the ideal moment for a spot, for the supplied params. */
export function getReferenceFrame(
  spotId: SpotId,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
): number {
  const def = TRIAL_DEFS[spotId];
  let state = def.startState();
  for (let frame = 1; frame <= MAX_PROBE_FRAMES; frame += 1) {
    state = step(state, INPUT.RIGHT, params, LEVEL);
    if (def.referencePredicate(state)) {
      return state.frame + def.referenceDelayFrames;
    }
  }
  return MAX_PROBE_FRAMES + def.referenceDelayFrames;
}

/** Build the scripted trial for a spot and a timing offset in frames. */
export function createTrial(
  spotId: SpotId,
  params: MechanicsParams,
  offset: number,
  options: Pick<TrialGhostOptions, 'earlyRelease' | 'jumpHoldFrames'> = {},
): TrialScript {
  const def = TRIAL_DEFS[spotId];
  const referenceFrame = getReferenceFrame(spotId, params);
  const pressFrame = Math.max(1, Math.round(referenceFrame + offset));
  const jumpHoldFrames =
    def.action === 'jump'
      ? (options.jumpHoldFrames ??
        (options.earlyRelease ? EARLY_RELEASE_HOLD_FRAMES : DEFAULT_JUMP_HOLD_FRAMES))
      : 0;

  return {
    spotId,
    action: def.action,
    startState: def.startState(),
    exitX: def.exitX,
    referenceFrame,
    pressFrame,
    jumpHoldFrames,
    settleAfterExit: def.settleAfterExit,
    inputAt(frame: number): number {
      let input: number = INPUT.RIGHT;
      if (def.action === 'jump') {
        if (frame >= pressFrame && frame < pressFrame + jumpHoldFrames) {
          input |= INPUT.JUMP;
        }
      } else if (frame === pressFrame) {
        input |= INPUT.DASH;
      }
      return input;
    },
  };
}

/** Simulate one ghost for a spot trial. Headless and deterministic. */
export function simulateTrialGhost(
  spotId: SpotId,
  params: MechanicsParams,
  offset: number,
  options: TrialGhostOptions = {},
): GhostResult {
  const trial = createTrial(spotId, params, offset, options);
  let state = trial.startState;
  const startY = state.y;
  let minY = startY;
  let landedFrame: number | null = null;
  let exitReached = false;
  let lastSpotId: SpotId | null = null;
  let deathSpotId: SpotId | null = null;

  const trail: TrailPoint[] = [
    { x: state.x + PLAYER_WIDTH / 2, y: state.y + PLAYER_HEIGHT / 2 },
  ];

  for (let frame = 1; frame <= MAX_TRIAL_FRAMES; frame += 1) {
    const input = trial.inputAt(frame);
    const wasGrounded = state.grounded;
    const result = stepWithEvents(state, input, params, LEVEL, lastSpotId);
    state = result.state;
    lastSpotId = result.lastSpotId;

    trail.push({ x: state.x + PLAYER_WIDTH / 2, y: state.y + PLAYER_HEIGHT / 2 });
    if (state.y < minY) {
      minY = state.y;
    }
    if (!wasGrounded && state.grounded && landedFrame === null) {
      landedFrame = state.frame;
    }
    for (const event of result.events) {
      if (event.type === 'died') {
        deathSpotId = event.spotId ?? lastSpotId;
      }
    }

    if (state.status === 'running' && state.x >= trial.exitX) {
      exitReached = true;
    }
    if (state.status !== 'running') {
      break;
    }
    if (exitReached && (!trial.settleAfterExit || state.grounded)) {
      break;
    }
  }

  return {
    index: options.index ?? 0,
    offset,
    earlyRelease: Boolean(options.earlyRelease),
    pressFrame: trial.pressFrame,
    success: exitReached,
    status: state.status,
    deathSpotId,
    x: state.x,
    y: state.y,
    maxJumpHeight: Math.round(Math.max(0, startY - minY) * 100) / 100,
    timeToLand: landedFrame ?? 0,
    trail,
  };
}

export function buildTimingWindow(offsets: readonly number[]): TimingWindow {
  const sorted = [...offsets].sort((a, b) => a - b);
  let width = 0;
  let run = 0;
  let previous: number | null = null;
  for (const offset of sorted) {
    run = previous !== null && offset === previous + 1 ? run + 1 : 1;
    width = Math.max(width, run);
    previous = offset;
  }
  return { offsets: sorted, width };
}

/**
 * Sweep offsets from -12 to +12 frames and return the successful offsets and
 * the width in frames of the widest contiguous successful range.
 */
export function timingWindow(
  spotId: SpotId,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
): TimingWindow {
  const offsets: number[] = [];
  for (let offset = TRIAL_OFFSET_MIN; offset <= TRIAL_OFFSET_MAX; offset += 1) {
    if (simulateTrialGhost(spotId, params, offset).success) {
      offsets.push(offset);
    }
  }
  return buildTimingWindow(offsets);
}
