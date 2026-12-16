import { LEVEL, type Level } from './level';

export type GameStatus = 'running' | 'dead' | 'won';

export interface SimState {
  /** Number of simulated 60 Hz frames since spawn or last restart. */
  frame: number;
  /** Player AABB top-left position in pixels. */
  x: number;
  y: number;
  /** Player velocity in pixels per frame. Positive y points down. */
  vx: number;
  vy: number;
  facing: 1 | -1;
  grounded: boolean;
  status: GameStatus;
  /** Input mask of the previous frame, used for press edges. */
  prevInput: number;
  /** Remaining frames of coyote time. */
  coyoteTimer: number;
  /** Remaining frames of buffered jump press. */
  jumpBufferTimer: number;
  /** Apex hang frames already spent on the current jump. */
  apexFramesUsed: number;
  /** True once the current jump was cut, landed, bumped or never started. */
  jumpCutApplied: boolean;
  dashFramesRemaining: number;
  dashAvailable: boolean;
  dashDir: 1 | -1;
}

export function createInitialState(level: Level = LEVEL): SimState {
  return {
    frame: 0,
    x: level.start.x,
    y: level.start.y,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: true,
    status: 'running',
    prevInput: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    apexFramesUsed: 0,
    jumpCutApplied: true,
    dashFramesRemaining: 0,
    dashAvailable: true,
    dashDir: 1,
  };
}
