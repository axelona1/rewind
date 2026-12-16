import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  cloneSimState,
  createInitialState,
  spotAtState,
  stepWithEvents,
  type MechanicsParams,
  type Run,
  type SpotId,
} from '../engine';
import { PERSONAS, type PersonaId } from './personas';
import { mulberry32, roundOffset, sampleNormal } from './prng';
import {
  TRIAL_OFFSET_MAX,
  TRIAL_OFFSET_MIN,
  buildTimingWindow,
  getTrialAction,
  getTrialExitX,
  simulateTrialGhost,
  timingWindow,
} from './trials';
import type {
  GhostMetrics,
  GhostRequest,
  GhostResult,
  GhostSpec,
  RunGhostMetrics,
  RunGhostRequest,
  TimingWindow,
  TrailPoint,
} from './types';

const OFFSET_CLAMP_MIN = -24;
const OFFSET_CLAMP_MAX = 24;

function clampOffset(offset: number): number {
  return Math.max(OFFSET_CLAMP_MIN, Math.min(OFFSET_CLAMP_MAX, offset));
}

/** Deterministically sample the ghost specs for one (spot, persona, n, seed). */
export function sampleGhostSpecs(
  spotId: SpotId,
  persona: PersonaId,
  n: number,
  seed: number,
): GhostSpec[] {
  const count = Math.max(0, Math.floor(n));
  const config = PERSONAS[persona];
  const action = getTrialAction(spotId);
  const rng = mulberry32(seed);
  const specs: GhostSpec[] = [];

  for (let index = 0; index < count; index += 1) {
    const offset = clampOffset(
      roundOffset(sampleNormal(rng, config.offsetMean, config.offsetSd)),
    );
    const roll = rng();
    const earlyRelease = action === 'jump' && roll < config.earlyReleaseChance;
    specs.push({
      index,
      offset,
      earlyRelease,
      jumpHoldFrames: earlyRelease ? config.earlyReleaseHoldFrames : null,
    });
  }

  return specs;
}

/** Simulate a single sampled trial ghost. Used by the sync path and workers. */
export function simulateGhostSpec(
  spotId: SpotId,
  params: MechanicsParams,
  spec: GhostSpec,
): GhostResult {
  return simulateTrialGhost(spotId, params, spec.offset, {
    index: spec.index,
    earlyRelease: spec.earlyRelease,
    jumpHoldFrames: spec.jumpHoldFrames ?? undefined,
  });
}

/**
 * Deterministically sample ghost specs for replaying a recorded Run.
 * Mirrors the sampling used by ghostsFromRun so sync and worker paths agree.
 */
export function sampleRunGhostSpecs(persona: PersonaId, n: number, seed: number): GhostSpec[] {
  const count = Math.max(0, Math.floor(n));
  const config = PERSONAS[persona];
  const rng = mulberry32(seed);
  const specs: GhostSpec[] = [];

  for (let index = 0; index < count; index += 1) {
    const offset = clampOffset(
      roundOffset(sampleNormal(rng, config.offsetMean, config.offsetSd)),
    );
    const roll = rng();
    const earlyRelease = roll < config.earlyReleaseChance;
    specs.push({
      index,
      offset,
      earlyRelease,
      jumpHoldFrames: earlyRelease ? config.earlyReleaseHoldFrames : null,
    });
  }

  return specs;
}

function aggregateGhosts(ghosts: readonly GhostResult[]) {
  const count = ghosts.length;
  let successes = 0;
  let maxJumpHeight = 0;
  let landedCount = 0;
  let landedTotal = 0;
  const deaths: Partial<Record<SpotId, number>> = {};

  for (const ghost of ghosts) {
    if (ghost.success) {
      successes += 1;
    } else if (ghost.deathSpotId) {
      deaths[ghost.deathSpotId] = (deaths[ghost.deathSpotId] ?? 0) + 1;
    }
    maxJumpHeight = Math.max(maxJumpHeight, ghost.maxJumpHeight);
    if (ghost.timeToLand > 0) {
      landedCount += 1;
      landedTotal += ghost.timeToLand;
    }
  }

  return {
    successRate: count > 0 ? successes / count : 0,
    maxJumpHeight,
    timeToLand: landedCount > 0 ? landedTotal / landedCount : 0,
    deaths,
  };
}

/** Build final metrics from already simulated ghosts (main thread or workers). */
export function metricsFromGhosts(
  request: GhostRequest,
  ghosts: readonly GhostResult[],
): GhostMetrics {
  const sorted = [...ghosts].sort((a, b) => a.index - b.index);
  const aggregate = aggregateGhosts(sorted);
  return {
    spotId: request.spotId,
    persona: request.persona,
    n: sorted.length,
    seed: request.seed,
    ...aggregate,
    timingWindow: timingWindow(request.spotId, request.params),
    ghosts: sorted,
  };
}

/**
 * Sample n offsets for the persona and simulate each spot trial headless.
 * Pure and deterministic: the same seed always returns identical metrics.
 */
export function runGhosts(
  spotId: SpotId,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  persona: PersonaId = 'average',
  n = 300,
  seed = 1,
): GhostMetrics {
  const specs = sampleGhostSpecs(spotId, persona, n, seed);
  const ghosts = specs.map((spec) => simulateGhostSpec(spotId, params, spec));
  return metricsFromGhosts({ spotId, params, persona, n: specs.length, seed }, ghosts);
}

/**
 * Shift jump press and release frames of recorded inputs by `offset` frames.
 * Non-jump bits (left, right, dash) stay on their original frames. When
 * `earlyReleaseHoldFrames` is set, each jump is held for at most that many frames.
 */
export function shiftRunInputs(
  inputs: readonly number[],
  offset: number,
  earlyReleaseHoldFrames: number | null = null,
): number[] {
  const length = inputs.length;
  const shifted = inputs.map((input) => input & ~INPUT.JUMP);
  const shift = Math.round(offset);

  let frame = 0;
  while (frame < length) {
    if ((inputs[frame] & INPUT.JUMP) === 0) {
      frame += 1;
      continue;
    }

    let end = frame;
    while (end < length && (inputs[end] & INPUT.JUMP) !== 0) {
      end += 1;
    }

    const originalPressFrame = frame + 1;
    const originalDuration = end - frame;
    const duration =
      earlyReleaseHoldFrames !== null
        ? Math.min(originalDuration, Math.max(1, Math.floor(earlyReleaseHoldFrames)))
        : originalDuration;
    const pressFrame = originalPressFrame + shift;
    const startIndex = Math.max(0, pressFrame - 1);
    const endIndex = Math.min(length, startIndex + duration);

    for (let index = startIndex; index < endIndex; index += 1) {
      shifted[index] |= INPUT.JUMP;
    }

    frame = end;
  }

  return shifted;
}

function targetSpotForRun(run: Run): SpotId | null {
  if (run.deathSpotId) {
    return run.deathSpotId;
  }
  if (run.result !== 'died') {
    return null;
  }
  for (let index = run.events.length - 1; index >= 0; index -= 1) {
    const event = run.events[index];
    if (event.type === 'died' && event.spotId) {
      return event.spotId;
    }
  }
  return null;
}

function firstJumpPressFrame(inputs: readonly number[]): number {
  let previousDown = false;
  for (let index = 0; index < inputs.length; index += 1) {
    const down = (inputs[index] & INPUT.JUMP) !== 0;
    if (down && !previousDown) {
      return index + 1;
    }
    previousDown = down;
  }
  return 0;
}

function replayRunGhost(
  run: Run,
  params: MechanicsParams,
  targetSpot: SpotId | null,
  exitX: number | null,
  offset: number,
  earlyRelease: boolean,
  earlyReleaseHoldFrames: number,
  index: number,
): GhostResult {  const shiftedInputs = shiftRunInputs(
    run.inputs,
    offset,
    earlyRelease ? earlyReleaseHoldFrames : null,
  );

  let state = run.branchState ? cloneSimState(run.branchState) : createInitialState(LEVEL);
  const startY = state.y;
  let minY = startY;
  let landedFrame: number | null = null;
  let exitReached = false;
  let goalReached = false;
  let lastSpotId: SpotId | null = run.branchState ? spotAtState(state, LEVEL) : null;
  let deathSpotId: SpotId | null = null;
  const trail: TrailPoint[] = [
    { x: state.x + PLAYER_WIDTH / 2, y: state.y + PLAYER_HEIGHT / 2 },
  ];

  for (const input of shiftedInputs) {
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
      } else if (event.type === 'reached_goal') {
        goalReached = true;
      }
    }

    if (state.status === 'running' && exitX !== null && state.x >= exitX) {
      exitReached = true;
    }
    if (state.status === 'won') {
      goalReached = true;
    }
    if (state.status !== 'running') {
      break;
    }
    // The target spot is behind us and the player is safely grounded: stop.
    if (exitReached && state.grounded) {
      break;
    }
  }

  const success =
    targetSpot !== null && exitX !== null ? exitReached || goalReached : goalReached;

  return {
    index,
    offset,
    earlyRelease,
    pressFrame: (run.branchFrame ?? 0) + firstJumpPressFrame(shiftedInputs),
    success,
    status: state.status,
    deathSpotId,
    x: state.x,
    y: state.y,
    maxJumpHeight: Math.round(Math.max(0, startY - minY) * 100) / 100,
    timeToLand: landedFrame ?? 0,
    trail,
  };
}

function runGhostContext(run: Run): { targetSpot: SpotId | null; exitX: number | null } {
  const targetSpot = targetSpotForRun(run);
  return { targetSpot, exitX: targetSpot ? getTrialExitX(targetSpot) : null };
}

/** Replay a recorded Run with one sampled ghost spec (timing-shifted inputs). */
export function simulateRunGhostSpec(run: Run, params: MechanicsParams, spec: GhostSpec): GhostResult {
  const { targetSpot, exitX } = runGhostContext(run);
  return replayRunGhost(
    run,
    params,
    targetSpot,
    exitX,
    spec.offset,
    spec.earlyRelease,
    spec.jumpHoldFrames ?? 0,
    spec.index,
  );
}

/** Replay the exact recorded inputs once (no timing shift) at its target spot. */
export function replayExactRun(run: Run, params: MechanicsParams): GhostResult {
  return simulateRunGhostSpec(run, params, {
    index: 0,
    offset: 0,
    earlyRelease: false,
    jumpHoldFrames: null,
  });
}

/** Build run-replay metrics from already simulated ghosts plus the exact replay. */
export function runMetricsFromGhosts(
  request: RunGhostRequest,
  ghosts: readonly GhostResult[],
  exactSuccess: boolean,
): RunGhostMetrics {
  const sorted = [...ghosts].sort((a, b) => a.index - b.index);
  const aggregate = aggregateGhosts(sorted);
  return {
    runId: request.runId,
    spotId: runGhostContext(request.run).targetSpot,
    persona: request.persona,
    n: sorted.length,
    seed: request.seed,
    ...aggregate,
    exactSuccess,
    ghosts: sorted,
  };
}

function runTimingWindow(
  run: Run,
  params: MechanicsParams,
  targetSpot: SpotId | null,
  exitX: number | null,
): TimingWindow {
  const offsets: number[] = [];
  for (let offset = TRIAL_OFFSET_MIN; offset <= TRIAL_OFFSET_MAX; offset += 1) {
    const ghost = replayRunGhost(run, params, targetSpot, exitX, offset, false, 0, 0);
    if (ghost.success) {
      offsets.push(offset);
    }
  }
  return buildTimingWindow(offsets);
}

/**
 * Replay a recorded Run with its jump press/release frames shifted by sampled
 * persona offsets. Used later for regression tests and before/after comparisons.
 */
export function ghostsFromRun(
  run: Run,
  params: MechanicsParams = run.params,
  persona: PersonaId = 'average',
  n = 300,
  seed = 1,
): GhostMetrics {
  const count = Math.max(0, Math.floor(n));
  const targetSpot = targetSpotForRun(run);
  const exitX = targetSpot ? getTrialExitX(targetSpot) : null;
  const ghosts = sampleRunGhostSpecs(persona, count, seed).map((spec) =>
    simulateRunGhostSpec(run, params, spec),
  );

  const aggregate = aggregateGhosts(ghosts);
  return {
    spotId: targetSpot,
    persona,
    n: count,
    seed,
    ...aggregate,
    timingWindow: runTimingWindow(run, params, targetSpot, exitX),
    ghosts,
  };
}
