import { describe, expect, it } from 'vitest';
import {
  TOUR_ACCESS_HINT,
  TOUR_STEPS,
  TOUR_STORAGE_KEY,
  dismissTour,
  isTourDismissed,
  type StorageLike,
} from './tour';

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('60-second tour storage', () => {
  it('starts visible, remembers dismissal in localStorage, and survives blocked storage', () => {
    expect(TOUR_STEPS).toEqual([
      'Pick Demo → Late jump',
      'Press Submit and watch Nexus Auto work',
      'Compare BEFORE and AFTER, then try Play from here',
    ]);
    expect(TOUR_ACCESS_HINT).toMatch(/submission/);
    expect(TOUR_ACCESS_HINT).toMatch(/play/i);
    expect(TOUR_ACCESS_HINT).toMatch(/ghosts/i);

    expect(isTourDismissed(null)).toBe(false);
    expect(() => dismissTour(null)).not.toThrow();

    const storage = new MemoryStorage();
    expect(isTourDismissed(storage)).toBe(false);
    dismissTour(storage);
    expect(storage.getItem(TOUR_STORAGE_KEY)).toBe('1');
    expect(isTourDismissed(storage)).toBe(true);

    const throwing: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    expect(isTourDismissed(throwing)).toBe(false);
    expect(() => dismissTour(throwing)).not.toThrow();
  });
});
