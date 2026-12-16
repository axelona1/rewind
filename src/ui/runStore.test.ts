import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MECHANICS_PARAMS,
  INPUT,
  LEVEL,
  type MechanicsParams,
  type Run,
} from '../engine';
import {
  MAX_SAVED_RUNS,
  RUNS_STORAGE_KEY,
  RunStore,
  loadRuns,
  saveRuns,
  type StorageLike,
} from './runStore';

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

function makeRun(id: string, result: Run['result'] = 'goal'): Run {
  const params: MechanicsParams = { ...DEFAULT_MECHANICS_PARAMS };
  if (result === 'died') {
    return {
      id,
      levelId: LEVEL.id,
      params,
      inputs: [INPUT.RIGHT, INPUT.RIGHT],
      events: [
        { type: 'left_ground', frame: 1, x: 90 },
        { type: 'died', frame: 2, cause: 'fall', spotId: 'late-gap' },
      ],
      result: 'died',
      deathSpotId: 'late-gap',
    };
  }

  return {
    id,
    levelId: LEVEL.id,
    params,
    inputs: [INPUT.RIGHT, INPUT.RIGHT],
    events: [{ type: 'reached_goal', frame: 2 }],
    result: 'goal',
  };
}

describe('RunStore', () => {
  it('keeps only the last 10 Runs in memory and mirrors them to storage', () => {
    const storage = new MemoryStorage();
    const store = new RunStore(storage);

    for (let i = 1; i <= 12; i += 1) {
      store.add(makeRun(`run-${i}`, i % 2 === 0 ? 'goal' : 'died'));
    }

    const runs = store.list();
    expect(runs).toHaveLength(MAX_SAVED_RUNS);
    expect(runs[0].id).toBe('run-12');
    expect(runs[9].id).toBe('run-3');
    expect(store.latest()?.id).toBe('run-12');

    const raw = storage.getItem(RUNS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const persisted = JSON.parse(raw ?? '[]') as unknown[];
    expect(persisted).toHaveLength(MAX_SAVED_RUNS);

    const reloaded = new RunStore(storage);
    expect(reloaded.list()).toEqual(runs);
  });

  it('ignores corrupt or invalid storage entries and survives throwing storage', () => {
    const corrupt = new MemoryStorage();
    corrupt.setItem(RUNS_STORAGE_KEY, '{not json');
    expect(loadRuns(corrupt)).toEqual([]);

    const mixed = new MemoryStorage();
    mixed.setItem(
      RUNS_STORAGE_KEY,
      JSON.stringify([{ id: 'bad' }, makeRun('good'), { ...makeRun('bad-result'), result: 'won' }]),
    );
    expect(loadRuns(mixed).map((run) => run.id)).toEqual(['good']);

    const throwing: StorageLike = {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
    };

    const store = new RunStore(throwing);
    expect(store.list()).toEqual([]);
    expect(() => store.add(makeRun('memory-only'))).not.toThrow();
    expect(store.list().map((run) => run.id)).toEqual(['memory-only']);
    expect(() => saveRuns(throwing, store.list())).not.toThrow();
  });

  it('works in memory without any storage', () => {
    const store = new RunStore(null);
    store.add(makeRun('a'));
    store.add(makeRun('a', 'died'));
    expect(store.list()).toHaveLength(1);
    expect(store.latest()?.result).toBe('died');

    store.clear();
    expect(store.list()).toEqual([]);
    expect(store.latest()).toBeUndefined();
  });
});
