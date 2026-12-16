import type { SpotId } from '../engine';
import { formatPercent } from '../sim/evaluate';

export interface AfterVerdict {
  /** True only when the exact recorded inputs clear the spot with the patched params. */
  success: boolean;
  /** 'cleared' renders green/mint; 'still-falls' renders amber. */
  tone: 'cleared' | 'still-falls';
  statusText: string;
  /** Honest explanation shown when the exact inputs still fall, else null. */
  detailText: string | null;
  jumpLateFrames: number | null;
  averageGhostSuccess: number;
}

export interface AfterVerdictInput {
  success: boolean;
  spotId: SpotId;
  stopFrame: number;
  /** Frames the recorded jump was pressed after leaving the ledge, if measured. */
  jumpLateFrames: number | null;
  /** Average-persona ghost success on the spot with the patched params. */
  averageGhostSuccess: number;
}

export const AFTER_CLEARED_ACCENT = '#5ef2b0';
export const AFTER_FALLS_ACCENT = '#f5c451';

/**
 * Decide how the AFTER side should be labelled. Green "Cleared" only when the
 * exact recorded inputs actually clear the spot; otherwise amber with an
 * honest line about what the exact inputs do and what average ghosts do.
 */
export function buildAfterVerdict(input: AfterVerdictInput): AfterVerdict {
  const { success, spotId, stopFrame, jumpLateFrames, averageGhostSuccess } = input;
  const ghostPercent = formatPercent(averageGhostSuccess);

  if (success) {
    return {
      success: true,
      tone: 'cleared',
      statusText: `Cleared ${spotId} · frame ${stopFrame}`,
      detailText: null,
      jumpLateFrames,
      averageGhostSuccess,
    };
  }

  const late =
    jumpLateFrames !== null && jumpLateFrames > 0
      ? ` (jump pressed ${jumpLateFrames} frame${jumpLateFrames === 1 ? '' : 's'} late)`
      : '';
  return {
    success: false,
    tone: 'still-falls',
    statusText: `Still falls at ${spotId} · frame ${stopFrame}`,
    detailText: `Your exact inputs still fall${late}, but ${ghostPercent} of average ghosts now clear it.`,
    jumpLateFrames,
    averageGhostSuccess,
  };
}

export function afterAccent(verdict: Pick<AfterVerdict, 'success'>): string {
  return verdict.success ? AFTER_CLEARED_ACCENT : AFTER_FALLS_ACCENT;
}
