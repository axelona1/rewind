import type { SpotId } from './level';

export type DeathCause = 'fall';

/** Serializable event log emitted by the simulation, one entry per occurrence. */
export type SimEvent =
  | { type: 'left_ground'; frame: number; x: number }
  | { type: 'jump_pressed'; frame: number }
  | { type: 'jump_started'; frame: number }
  | { type: 'landed'; frame: number }
  | { type: 'dash_started'; frame: number }
  | { type: 'died'; frame: number; cause: DeathCause; spotId: SpotId | null }
  | { type: 'reached_goal'; frame: number };
