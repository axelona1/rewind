import { describe, expect, it } from 'vitest';
import {
  PLAYTEST_PLAYER_ID_STORAGE_KEY,
  buildPlaytestSubmission,
} from './protocol';
import {
  getOrCreatePlayerId,
  resetFallbackPlayerId,
  type PlayerStorageLike,
} from './player';

class MemoryStorage implements PlayerStorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('playtest player id and submission', () => {
  it('creates a random anonymous id once and reuses it from localStorage', () => {
    resetFallbackPlayerId();
    const storage = new MemoryStorage();
    const first = getOrCreatePlayerId(storage);
    expect(first).toMatch(/^anon-/);
    expect(first.length).toBeGreaterThanOrEqual(8);
    expect(storage.getItem(PLAYTEST_PLAYER_ID_STORAGE_KEY)).toBe(first);
    expect(getOrCreatePlayerId(storage)).toBe(first);
  });

  it('keeps working in memory when storage throws', () => {
    resetFallbackPlayerId();
    const throwing: PlayerStorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    const id = getOrCreatePlayerId(throwing);
    expect(id).toMatch(/^anon-/);
    expect(getOrCreatePlayerId(throwing)).toBe(id);
  });

  it('builds a submission with params version, spot, optional nickname and no extra fields', () => {
    const death = buildPlaytestSubmission(
      {
        levelId: 'first-light',
        inputs: [2, 10, 10],
        events: [
          { type: 'left_ground', frame: 1, x: 90 },
          { type: 'died', frame: 3, cause: 'fall', spotId: 'late-gap' },
        ],
        result: 'died',
        deathSpotId: 'late-gap',
      },
      'anon-player-0001',
      '  Alex  ',
    );
    expect(death.playerId).toBe('anon-player-0001');
    expect(death.nickname).toBe('Alex');
    expect(death.paramsVersion).toBe('default-v1');
    expect(death.spot).toBe('late-gap');
    expect(death.result).toBe('died');

    const goal = buildPlaytestSubmission(
      {
        levelId: 'first-light',
        inputs: [2],
        events: [{ type: 'reached_goal', frame: 1 }],
        result: 'goal',
      },
      'anon-player-0001',
      '',
    );
    expect(goal.spot).toBeNull();
    expect(goal.nickname).toBeUndefined();
  });
});
