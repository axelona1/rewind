import { describe, expect, it } from 'vitest';
import { buildAfterVerdict, afterAccent, AFTER_CLEARED_ACCENT, AFTER_FALLS_ACCENT } from './afterVerdict';

describe('honest AFTER verdict', () => {
  it('is green "Cleared" only when the exact recorded inputs clear the spot', () => {
    const verdict = buildAfterVerdict({
      success: true,
      spotId: 'late-gap',
      stopFrame: 61,
      jumpLateFrames: 2,
      averageGhostSuccess: 0.91,
    });
    expect(verdict.success).toBe(true);
    expect(verdict.tone).toBe('cleared');
    expect(verdict.statusText).toBe('Cleared late-gap · frame 61');
    expect(verdict.detailText).toBeNull();
    expect(afterAccent(verdict)).toBe(AFTER_CLEARED_ACCENT);
  });

  it('is amber when the exact inputs still die, with the ghost success line', () => {
    const verdict = buildAfterVerdict({
      success: false,
      spotId: 'late-gap',
      stopFrame: 40,
      jumpLateFrames: 15,
      averageGhostSuccess: 0.743,
    });
    expect(verdict.success).toBe(false);
    expect(verdict.tone).toBe('still-falls');
    expect(verdict.statusText).toBe('Still falls at late-gap · frame 40');
    expect(verdict.detailText).toBe(
      'Your exact inputs still fall (jump pressed 15 frames late), but 74.3% of average ghosts now clear it.',
    );
    expect(afterAccent(verdict)).toBe(AFTER_FALLS_ACCENT);
    expect(afterAccent(verdict)).not.toBe(AFTER_CLEARED_ACCENT);
  });

  it('omits the late-jump parenthetical when no jump lateness was measured', () => {
    const verdict = buildAfterVerdict({
      success: false,
      spotId: 'dash-gap',
      stopFrame: 30,
      jumpLateFrames: null,
      averageGhostSuccess: 0.5,
    });
    expect(verdict.detailText).toBe(
      'Your exact inputs still fall, but 50.0% of average ghosts now clear it.',
    );
    expect(verdict.tone).toBe('still-falls');
  });
});
