import type { GameStatus, MechanicsParams, Run, SpotId } from '../engine';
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

export interface RunGhostRequest {
  runId: string;
  run: Run;
  params: MechanicsParams;
  persona: PersonaId;
  n: number;
  seed: number;
}

export interface RunGhostMetrics {
  runId: string;
  spotId: SpotId | null;
  persona: PersonaId;
  n: number;
  seed: number;
  successRate: number;
  maxJumpHeight: number;
  timeToLand: number;
  deaths: Partial<Record<SpotId, number>>;
  /** Whether the exact recorded inputs (no timing shift) clear the spot. */
  exactSuccess: boolean;
  ghosts: GhostResult[];
}

/** Lightweight worker result used by the death heatmap (no trail data). */
export interface HeatmapGhostSample {
  index: number;
  x: number;
  y: number;
  deathSpotId: SpotId | null;
  died: boolean;
}

export type GhostWorkerRequest =
  | {
      type: 'simulate';
      jobId: number;
      spotId: SpotId;
      params: MechanicsParams;
      specs: GhostSpec[];
    }
  | {
      type: 'simulate-run';
      jobId: number;
      run: Run;
      params: MechanicsParams;
      specs: GhostSpec[];
    }
  | {
      type: 'heatmap';
      jobId: number;
      spotId: SpotId;
      params: MechanicsParams;
      specs: GhostSpec[];
    };

export type GhostWorkerResponse =
  | { type: 'result'; jobId: number; ghosts: GhostResult[] | HeatmapGhostSample[] }
  | { type: 'error'; jobId: number; message: string };
