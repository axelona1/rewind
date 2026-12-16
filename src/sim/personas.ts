export type PersonaId = 'novice' | 'average' | 'expert';

export interface PersonaConfig {
  id: PersonaId;
  label: string;
  /** Mean timing offset in frames relative to the ideal moment (positive = late). */
  offsetMean: number;
  /** Standard deviation of the timing offset in frames. */
  offsetSd: number;
  /** Probability of releasing jump early instead of holding it. */
  earlyReleaseChance: number;
  /** How many frames jump is held when an early release happens. */
  earlyReleaseHoldFrames: number;
}

/**
 * Single source of truth for ghost player profiles.
 * Sampling is always driven by the seeded PRNG in prng.ts, never Math.random.
 */
export const PERSONAS: Record<PersonaId, PersonaConfig> = {
  novice: {
    id: 'novice',
    label: 'Novice',
    offsetMean: 2,
    offsetSd: 4,
    earlyReleaseChance: 0.25,
    earlyReleaseHoldFrames: 2,
  },
  average: {
    id: 'average',
    label: 'Average',
    offsetMean: 1,
    offsetSd: 2,
    earlyReleaseChance: 0.05,
    earlyReleaseHoldFrames: 2,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    offsetMean: 0,
    offsetSd: 0.7,
    earlyReleaseChance: 0,
    earlyReleaseHoldFrames: 2,
  },
};

export const PERSONA_IDS: readonly PersonaId[] = ['novice', 'average', 'expert'];

export function isPersonaId(value: string): value is PersonaId {
  return value === 'novice' || value === 'average' || value === 'expert';
}
