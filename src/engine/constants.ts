/** Simulation rate. Every step advances exactly one frame at 60 Hz. */
export const FIXED_HZ = 60;
export const FIXED_DT = 1 / FIXED_HZ;

/** World geometry (pixels). */
export const TILE_SIZE = 30;
export const PLAYER_WIDTH = 18;
export const PLAYER_HEIGHT = 30;

/** Fixed handling values that are not tunable mechanics. */
export const MAX_RUN_SPEED = 4.2;
export const APEX_HANG_SPEED = 1.2;
