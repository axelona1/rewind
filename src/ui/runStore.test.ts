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
  TESTS_STORAGE_KEY,
  RunStore,
  loadRuns,
  loadTests,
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

    store.saveTest(store.latest() as Run, 'late jumps feel unfair');
    expect(store.listTests()).toHaveLength(1);

    store.clear();
    expect(store.list()).toEqual([]);
    expect(store.latest()).toBeUndefined();
    expect(store.listTests()).toEqual([]);
  });

  it('saves tests separately from the last 10 Runs, persists requests, and reloads them', () => {
    const storage = new MemoryStorage();
    const store = new RunStore(storage);
    const death = makeRun('death-1', 'died');

    for (let i = 1; i <= 12; i += 1) {
      store.add(makeRun(`run-${i}`));
    }

    // death-1 is no longer among the last 10 runs, but saving it as a test works.
    expect(store.list().some((run) => run.id === death.id)).toBe(false);
    expect(store.isTestSaved(death.id)).toBe(false);

    store.saveTest(death);
    expect(store.isTestSaved(death.id)).toBe(true);
    expect(store.getTest(death.id)?.request).toBeUndefined();
    expect(store.listTests()).toHaveLength(1);

    // Submitting a request updates the saved test in place.
    store.saveTest(death, '  late jumps feel unfair  ');
    expect(store.listTests()).toHaveLength(1);
    expect(store.getTest(death.id)?.request).toBe('late jumps feel unfair');

    // Saving again without a request keeps the existing request.
    store.saveTest(death);
    expect(store.getTest(death.id)?.request).toBe('late jumps feel unfair');

    // A second run becomes the newest test.
    const goal = makeRun('goal-1', 'goal');
    store.saveTest(goal, 'make this gap hard but fair');
    expect(store.listTests().map((test) => test.run.id)).toEqual(['goal-1', 'death-1']);

    const raw = storage.getItem(TESTS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw ?? '[]')).toHaveLength(2);

    const reloaded = new RunStore(storage);
    expect(reloaded.listTests().map((test) => test.run.id)).toEqual(['goal-1', 'death-1']);
    expect(reloaded.getTest('death-1')?.request).toBe('late jumps feel unfair');
    expect(reloaded.getTest('goal-1')?.request).toBe('make this gap hard but fair');

    // Clearing a request removes it while keeping the test.
    store.saveTest(death, '');
    expect(store.getTest(death.id)?.request).toBeUndefined();
    expect(store.isTestSaved(death.id)).toBe(true);

    // Corrupt test storage is ignored.
    const corrupt = new MemoryStorage();
    corrupt.setItem(TESTS_STORAGE_KEY, '[{"run":');
    expect(loadTests(corrupt)).toEqual([]);

    const mixed = new MemoryStorage();
    mixed.setItem(
      TESTS_STORAGE_KEY,
      JSON.stringify([{ run: death, request: 42 }, { run: death }, { nope: true }]),
    );
    expect(loadTests(mixed)).toHaveLength(1);
  });

  it('accepts and persists branch runs with parentRunId, branchFrame and branchState', () => {
    const storage = new MemoryStorage();
    const store = new RunStore(storage);
    const branch: Run = {
      ...makeRun('branch-1', 'died'),
      parentRunId: 'parent-1',
      branchFrame: 42,
      branchState: {
        frame: 42,
        x: 120,
        y: 324,
        vx: 0.5,
        vy: 0,
        facing: 1,
        grounded: true,
        status: 'running',
        prevInput: INPUT.RIGHT,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        apexFramesUsed: 0,
        jumpCutApplied: true,
        dashFramesRemaining: 0,
        dashAvailable: true,
        dashDir: 1,
      },
    };

    store.add(branch);
    const reloaded = new RunStore(storage);
    const saved = reloaded.latest();
    expect(saved?.parentRunId).toBe('parent-1');
    expect(saved?.branchFrame).toBe(42);
    expect(saved?.branchState?.frame).toBe(42);
    expect(saved?.branchState).toEqual(branch.branchState);

    reloaded.saveTest(branch, 'try the branch');
    expect(reloaded.getTest('branch-1')?.run.branchFrame).toBe(42);

    // Invalid branch metadata is ignored on load.
    const bad = new MemoryStorage();
    bad.setItem(
      RUNS_STORAGE_KEY,
      JSON.stringify([{ ...branch, branchFrame: 'forty-two' }, { ...branch, id: 'bad-state', branchState: { frame: 1 } }]),
    );
    expect(loadRuns(bad)).toEqual([]);
  });

  it('marks imported real deaths as origin real and keeps them distinct from synthetic tests', () => {
    const storage = new MemoryStorage();
    const store = new RunStore(storage);
    const realDeath = makeRun('real-death-1', 'died');
    const syntheticDeath = makeRun('synthetic-death-1', 'died');

    store.saveRealTest(realDeath, 'Real playtest death at late-gap');
    store.saveTest(syntheticDeath, 'local test');

    const tests = store.listTests();
    expect(tests).toHaveLength(2);
    expect(tests[0].origin).toBe('synthetic');
    expect(tests[1].origin).toBe('real');
    expect(tests[1].request).toBe('Real playtest death at late-gap');

    const reloaded = new RunStore(storage);
    expect(reloaded.getTest('real-death-1')?.origin).toBe('real');
    expect(reloaded.getTest('synthetic-death-1')?.origin).toBe('synthetic');

    // Updating the real test's request keeps its real origin unless explicitly changed.
    reloaded.saveTest(realDeath, 'still real');
    expect(reloaded.getTest('real-death-1')?.origin).toBe('real');

    // Invalid origin values are ignored on load.
    const bad = new MemoryStorage();
    bad.setItem(
      TESTS_STORAGE_KEY,
      JSON.stringify([{ run: realDeath, origin: 'robot' }, { run: syntheticDeath, origin: 'real' }]),
    );
    expect(loadTests(bad).map((test) => test.run.id)).toEqual(['synthetic-death-1']);
  });

  it('keeps saved tests in memory when storage throws', () => {
    const throwing: StorageLike = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    const store = new RunStore(throwing);
    const death = makeRun('memory-test', 'died');

    expect(() => store.saveTest(death, 'too floaty')).not.toThrow();
    expect(store.isTestSaved('memory-test')).toBe(true);
    expect(store.getTest('memory-test')?.request).toBe('too floaty');
  });
});
