import {
  APEX_HANG_SPEED,
  MAX_RUN_SPEED,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  TILE_SIZE,
} from './constants';
import { INPUT } from './input';
import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams } from './mechanics';
import type { SimEvent } from './events';
import {
  LEVEL,
  getSpotForRect,
  rectsOverlap,
  tileAt,
  type Level,
  type Rect,
  type SpotId,
} from './level';
import type { SimState } from './state';

const EPSILON = 1e-6;
const SUPPORT_PROBE = 0.01;

interface HorizontalResult {
  x: number;
  hitWall: boolean;
}

interface VerticalResult {
  y: number;
  hitFloor: boolean;
  hitCeiling: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) {
    return target;
  }
  return current + Math.sign(target - current) * maxDelta;
}

function playerRect(x: number, y: number): Rect {
  return { x, y, width: PLAYER_WIDTH, height: PLAYER_HEIGHT };
}

function moveHorizontal(level: Level, x: number, y: number, dx: number): HorizontalResult {
  const maxX = level.pixelWidth - PLAYER_WIDTH;
  const rawX = x + dx;
  let nextX = clamp(rawX, 0, maxX);
  let hitWall = nextX !== rawX;

  if (dx > 0) {
    const topRow = Math.floor((y + EPSILON) / TILE_SIZE);
    const bottomRow = Math.floor((y + PLAYER_HEIGHT - EPSILON) / TILE_SIZE);
    const firstCol = Math.floor((x + PLAYER_WIDTH - EPSILON) / TILE_SIZE);
    const lastCol = Math.floor((nextX + PLAYER_WIDTH - EPSILON) / TILE_SIZE);

    for (let col = firstCol; col <= lastCol; col += 1) {
      for (let row = topRow; row <= bottomRow; row += 1) {
        if (tileAt(level, col, row)) {
          nextX = col * TILE_SIZE - PLAYER_WIDTH;
          hitWall = true;
          return { x: nextX, hitWall };
        }
      }
    }
  } else if (dx < 0) {
    const topRow = Math.floor((y + EPSILON) / TILE_SIZE);
    const bottomRow = Math.floor((y + PLAYER_HEIGHT - EPSILON) / TILE_SIZE);
    const firstCol = Math.floor(x / TILE_SIZE);
    const lastCol = Math.floor(nextX / TILE_SIZE);

    for (let col = firstCol; col >= lastCol; col -= 1) {
      for (let row = topRow; row <= bottomRow; row += 1) {
        if (tileAt(level, col, row)) {
          nextX = (col + 1) * TILE_SIZE;
          hitWall = true;
          return { x: nextX, hitWall };
        }
      }
    }
  }

  return { x: nextX, hitWall };
}

function moveVertical(level: Level, x: number, y: number, dy: number): VerticalResult {
  let nextY = y + dy;
  const leftCol = Math.floor((x + EPSILON) / TILE_SIZE);
  const rightCol = Math.floor((x + PLAYER_WIDTH - EPSILON) / TILE_SIZE);

  if (dy > 0) {
    const firstRow = Math.floor((y + PLAYER_HEIGHT - EPSILON) / TILE_SIZE);
    const lastRow = Math.floor((nextY + PLAYER_HEIGHT - EPSILON) / TILE_SIZE);

    for (let row = firstRow; row <= lastRow; row += 1) {
      for (let col = leftCol; col <= rightCol; col += 1) {
        if (tileAt(level, col, row)) {
          nextY = row * TILE_SIZE - PLAYER_HEIGHT;
          return { y: nextY, hitFloor: true, hitCeiling: false };
        }
      }
    }
  } else if (dy < 0) {
    const firstRow = Math.floor(y / TILE_SIZE);
    const lastRow = Math.floor(nextY / TILE_SIZE);

    for (let row = firstRow; row >= lastRow; row -= 1) {
      for (let col = leftCol; col <= rightCol; col += 1) {
        if (tileAt(level, col, row)) {
          nextY = (row + 1) * TILE_SIZE;
          return { y: nextY, hitFloor: false, hitCeiling: true };
        }
      }
    }
  }

  return { y: nextY, hitFloor: false, hitCeiling: false };
}

function isSupported(level: Level, x: number, y: number): boolean {
  const probeY = y + PLAYER_HEIGHT + SUPPORT_PROBE;
  const row = Math.floor(probeY / TILE_SIZE);
  const leftCol = Math.floor((x + EPSILON) / TILE_SIZE);
  const rightCol = Math.floor((x + PLAYER_WIDTH - EPSILON) / TILE_SIZE);

  for (let col = leftCol; col <= rightCol; col += 1) {
    if (tileAt(level, col, row)) {
      return true;
    }
  }
  return false;
}

export interface StepResult {
  state: SimState;
  events: SimEvent[];
  /** Last problem spot the player was inside or crossed. */
  lastSpotId: SpotId | null;
}

/**
 * Advance the simulation by exactly one 60 Hz frame and emit its events.
 * Pure and deterministic: the same (state, input, params, level, lastSpotId)
 * always returns the same result, and `state` is never mutated.
 */
export function stepWithEvents(
  state: SimState,
  input: number,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  level: Level = LEVEL,
  lastSpotId: SpotId | null = null,
): StepResult {
  if (state.status !== 'running') {
    return { state, events: [], lastSpotId };
  }

  const jumpHeld = (input & INPUT.JUMP) !== 0;
  const jumpPressed = jumpHeld && (state.prevInput & INPUT.JUMP) === 0;
  const dashHeld = (input & INPUT.DASH) !== 0;
  const dashPressed = dashHeld && (state.prevInput & INPUT.DASH) === 0;
  const axis = (((input & INPUT.RIGHT) !== 0 ? 1 : 0) -
    ((input & INPUT.LEFT) !== 0 ? 1 : 0)) as -1 | 0 | 1;

  const next: SimState = {
    ...state,
    frame: state.frame + 1,
    prevInput: input,
  };
  const frame = next.frame;
  const events: SimEvent[] = [];

  if (jumpPressed) {
    events.push({ type: 'jump_pressed', frame });
  }

  // Facing follows held direction unless a dash is locking movement.
  if (axis !== 0 && state.dashFramesRemaining === 0) {
    next.facing = axis;
  }

  // Start a dash on press. One dash per airtime; landing refreshes it.
  if (dashPressed && state.dashFramesRemaining === 0 && state.dashAvailable) {
    next.dashDir = axis !== 0 ? axis : state.facing;
    next.facing = next.dashDir;
    next.dashFramesRemaining = params.dashFrames;
    next.dashAvailable = false;
    next.vy = 0;
    next.apexFramesUsed = 0;
    next.jumpCutApplied = true;
    events.push({ type: 'dash_started', frame });
  }

  const dashing = next.dashFramesRemaining > 0;
  const canJump = !dashing && (state.grounded || state.coyoteTimer > 0);
  const hasJumpRequest = jumpPressed || state.jumpBufferTimer > 0;
  let jumpedThisFrame = false;

  if (canJump && hasJumpRequest) {
    next.vy = -params.jumpVelocity;
    next.grounded = false;
    next.coyoteTimer = 0;
    next.jumpBufferTimer = 0;
    next.apexFramesUsed = 0;
    next.jumpCutApplied = false;
    jumpedThisFrame = true;
    events.push({ type: 'jump_started', frame });
  } else if (jumpPressed) {
    next.jumpBufferTimer = params.jumpBufferFrames;
  } else if (state.jumpBufferTimer > 0) {
    next.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - 1);
  }

  // Releasing jump while rising cuts the jump once.
  if (!jumpHeld && !dashing && next.vy < 0 && !next.jumpCutApplied) {
    next.vy *= params.jumpCut;
    next.jumpCutApplied = true;
  }

  if (dashing) {
    next.vx = next.dashDir * (params.dashDistance / params.dashFrames);
    next.vy = 0;
  } else {
    const control = state.grounded ? 1 : params.airControl;
    const accel = params.runAccel * control;
    const friction = params.runFriction * control;

    if (axis !== 0) {
      next.vx = moveToward(next.vx, axis * MAX_RUN_SPEED, accel);
    } else {
      next.vx = moveToward(next.vx, 0, friction);
    }
    next.vx = clamp(next.vx, -MAX_RUN_SPEED, MAX_RUN_SPEED);

    const canHang =
      jumpHeld &&
      !next.jumpCutApplied &&
      Math.abs(next.vy) < APEX_HANG_SPEED &&
      next.apexFramesUsed < params.apexHangFrames;

    if (canHang) {
      next.apexFramesUsed += 1;
    } else {
      const gravity = next.vy < 0 ? params.gravityUp : params.gravityDown;
      next.vy = Math.min(next.vy + gravity, params.maxFallSpeed);
    }
  }

  // Move X, then Y, resolving against the tile grid.
  const movedX = moveHorizontal(level, state.x, state.y, next.vx);
  next.x = movedX.x;
  if (movedX.hitWall) {
    next.vx = 0;
    if (dashing) {
      next.dashFramesRemaining = 0;
    }
  }

  const movedY = moveVertical(level, next.x, state.y, next.vy);
  next.y = movedY.y;

  if (movedY.hitFloor) {
    next.vy = 0;
    next.grounded = true;
  } else if (movedY.hitCeiling) {
    next.vy = 0;
    next.grounded = false;
    next.jumpCutApplied = true;
  } else if (next.vy === 0) {
    next.grounded = isSupported(level, next.x, next.y);
  } else {
    next.grounded = false;
  }

  // Finish the dash after its last movement frame.
  if (dashing) {
    next.dashFramesRemaining = Math.max(0, next.dashFramesRemaining - 1);
    if (next.dashFramesRemaining === 0) {
      next.vx = 0;
    }
  }

  // Landing refreshes movement resources and timers.
  if (next.grounded) {
    next.coyoteTimer = params.coyoteFrames;
    next.apexFramesUsed = 0;
    next.jumpCutApplied = true;
    next.dashAvailable = true;
  } else if (jumpedThisFrame) {
    next.coyoteTimer = 0;
  } else if (state.grounded) {
    next.coyoteTimer = params.coyoteFrames;
  } else {
    next.coyoteTimer = Math.max(0, state.coyoteTimer - 1);
  }

  if (state.grounded && !next.grounded) {
    events.push({ type: 'left_ground', frame, x: next.x });
  }
  if (!state.grounded && next.grounded) {
    events.push({ type: 'landed', frame });
  }

  const currentSpot = getSpotForRect(level, playerRect(next.x, next.y));
  const nextLastSpotId = currentSpot ? currentSpot.id : lastSpotId;

  if (next.y > level.pixelHeight) {
    next.status = 'dead';
    events.push({ type: 'died', frame, cause: 'fall', spotId: nextLastSpotId });
    return { state: next, events, lastSpotId: nextLastSpotId };
  }

  if (rectsOverlap(playerRect(next.x, next.y), level.goal)) {
    next.status = 'won';
    events.push({ type: 'reached_goal', frame });
  }

  return { state: next, events, lastSpotId: nextLastSpotId };
}

/**
 * Advance the simulation by exactly one 60 Hz frame.
 * Pure and deterministic: the same (state, input, params) always returns the
 * same next state, and `state` is never mutated.
 */
export function step(
  state: SimState,
  input: number,
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  level: Level = LEVEL,
): SimState {
  return stepWithEvents(state, input, params, level).state;
}
