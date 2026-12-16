export interface MechanicsParamSpec {
  min: number;
  max: number;
  default: number;
  step: number;
  integer?: boolean;
  label: string;
  description: string;
}

/**
 * The single source of truth for every tunable mechanic.
 * Units are pixels and frames (the simulation runs at a fixed 60 Hz).
 */
export const MECHANICS_PARAMS = {
  gravityUp: {
    min: 0.2,
    max: 1.2,
    default: 0.5,
    step: 0.01,
    label: 'Gravity up',
    description: 'Downward acceleration while rising (px/frame²).',
  },
  gravityDown: {
    min: 0.25,
    max: 1.5,
    default: 0.72,
    step: 0.01,
    label: 'Gravity down',
    description: 'Downward acceleration while falling (px/frame²).',
  },
  jumpVelocity: {
    min: 6,
    max: 16,
    default: 11,
    step: 0.1,
    label: 'Jump velocity',
    description: 'Upward speed applied on jump (px/frame, positive magnitude).',
  },
  jumpCut: {
    min: 0.2,
    max: 0.9,
    default: 0.45,
    step: 0.01,
    label: 'Jump cut',
    description: 'Velocity multiplier applied when jump is released while rising.',
  },
  apexHangFrames: {
    min: 0,
    max: 10,
    default: 4,
    step: 1,
    integer: true,
    label: 'Apex hang',
    description: 'Frames gravity pauses near the top of a held jump.',
  },
  coyoteFrames: {
    min: 0,
    max: 10,
    default: 0,
    step: 1,
    integer: true,
    label: 'Coyote time',
    description: 'Frames after leaving a ledge during which jump still works.',
  },
  jumpBufferFrames: {
    min: 0,
    max: 10,
    default: 0,
    step: 1,
    integer: true,
    label: 'Jump buffer',
    description: 'Frames a jump pressed before landing is remembered.',
  },
  airControl: {
    min: 0.1,
    max: 1,
    default: 0.65,
    step: 0.01,
    label: 'Air control',
    description: 'Fraction of run acceleration and friction available in the air.',
  },
  runAccel: {
    min: 0.15,
    max: 1.2,
    default: 0.45,
    step: 0.01,
    label: 'Run acceleration',
    description: 'Ground acceleration toward top run speed (px/frame²).',
  },
  runFriction: {
    min: 0.15,
    max: 1.2,
    default: 0.6,
    step: 0.01,
    label: 'Run friction',
    description: 'Ground deceleration when no direction is held (px/frame²).',
  },
  maxFallSpeed: {
    min: 5,
    max: 20,
    default: 12,
    step: 0.1,
    label: 'Max fall speed',
    description: 'Terminal falling speed (px/frame).',
  },
  dashDistance: {
    min: 40,
    max: 200,
    default: 132,
    step: 1,
    label: 'Dash distance',
    description: 'Total horizontal distance covered by a full dash (px).',
  },
  dashFrames: {
    min: 4,
    max: 24,
    default: 12,
    step: 1,
    integer: true,
    label: 'Dash frames',
    description: 'Duration of a dash in frames.',
  },
} as const satisfies Record<string, MechanicsParamSpec>;

export type MechanicsParamKey = keyof typeof MECHANICS_PARAMS;

export type MechanicsParams = {
  [K in MechanicsParamKey]: number;
};

export const MECHANICS_PARAM_KEYS = Object.keys(MECHANICS_PARAMS) as MechanicsParamKey[];

export const DEFAULT_MECHANICS_PARAMS: MechanicsParams = Object.fromEntries(
  MECHANICS_PARAM_KEYS.map((key) => [key, MECHANICS_PARAMS[key].default]),
) as MechanicsParams;

export function isWithinParamRange(key: MechanicsParamKey, value: number): boolean {
  const spec = MECHANICS_PARAMS[key];
  return Number.isFinite(value) && value >= spec.min && value <= spec.max;
}
