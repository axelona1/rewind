import type { GameStatus, MechanicsParams, SpotId } from '../engine';
import type { PersonaId } from './personas';

export interface TrailPoint {
  x: number;
  y: number;
}

export interface TimingWindow {
  /** Offsets in [-12, +12] that succeed. */
  offsets: number[];
  /** Width in frames of the widest contiguous successful range. */
  width: number;
}

export interface GhostSpec {
  index: number;
  offset: number;
  earlyRelease: boolean;
  jumpHoldFrames: number | null;
}

export interface GhostResult {
  index: number;
  offset: number;
  earlyRelease: boolean;
  pressFrame: number;
  success: boolean;
  status: GameStatus;
  deathSpotId: SpotId | null;
  x: number;
  y: number;
  maxJumpHeight: number;
  /** Frames from trial/run start until the first landing, or 0 if never landed. */
  timeToLand: number;
  trail: TrailPoint[];
}

export interface GhostMetrics {
  spotId: SpotId | null;
  persona: PersonaId;
  n: number;
  seed: number;
  successRate: number;
  timingWindow: TimingWindow;
  maxJumpHeight: number;
  timeToLand: number;
  deaths: Partial<Record<SpotId, number>>;
  ghosts: GhostResult[];
}

export interface GhostRequest {
  spotId: SpotId;
  params: MechanicsParams;
  persona: PersonaId;
  n: number;
  seed: number;
}

export interface GhostWorkerRequest {
  type: 'simulate';
  jobId: number;
  spotId: SpotId;
  params: MechanicsParams;
  specs: GhostSpec[];
}

export type GhostWorkerResponse =
  | { type: 'result'; jobId: number; ghosts: GhostResult[] }
  | { type: 'error'; jobId: number; message: string };
