import { MECHANICS_PARAM_KEYS, type Run, type SimEvent, type SimState } from '../engine';
import type { TestOrigin } from '../sim/realPlayers';

export const RUNS_STORAGE_KEY = 'rewind.runs.v1';
export const TESTS_STORAGE_KEY = 'rewind.tests.v1';
export const MAX_SAVED_RUNS = 10;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A Run saved by the user as a future regression test, with its design request. */
export interface SavedTest {
  run: Run;
  request?: string;
  /** 'real' marks an imported human playtest death; absent or 'synthetic' is local/synthetic. */
  origin?: TestOrigin;
}

export function savedTestOrigin(test: SavedTest): TestOrigin {
  return test.origin === 'real' ? 'real' : 'synthetic';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSimEvent(value: unknown): value is SimEvent {
  return isRecord(value) && typeof value.type === 'string' && typeof value.frame === 'number';
}

function isSimState(value: unknown): value is SimState {
  if (!isRecord(value)) {
    return false;
  }
  const numericKeys = [
    'frame',
    'x',
    'y',
    'vx',
    'vy',
    'prevInput',
    'coyoteTimer',
    'jumpBufferTimer',
    'apexFramesUsed',
    'dashFramesRemaining',
  ];
  for (const key of numericKeys) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key])) {
      return false;
    }
  }
  if (value.facing !== 1 && value.facing !== -1) {
    return false;
  }
  if (value.dashDir !== 1 && value.dashDir !== -1) {
    return false;
  }
  if (typeof value.grounded !== 'boolean') {
    return false;
  }
  if (typeof value.jumpCutApplied !== 'boolean') {
    return false;
  }
  if (typeof value.dashAvailable !== 'boolean') {
    return false;
  }
  return (
    value.status === 'running' || value.status === 'dead' || value.status === 'won'
  );
}

export function isRun(value: unknown): value is Run {
  if (!isRecord(value)) {
    return false;
  }

  if (typeof value.id !== 'string' || value.id.length === 0) {
    return false;
  }
  if (typeof value.levelId !== 'string') {
    return false;
  }
  if (value.result !== 'died' && value.result !== 'goal') {
    return false;
  }
  if (
    !Array.isArray(value.inputs) ||
    !value.inputs.every((input) => typeof input === 'number' && Number.isFinite(input))
  ) {
    return false;
  }
  if (!Array.isArray(value.events) || !value.events.every(isSimEvent)) {
    return false;
  }
  if (!isRecord(value.params)) {
    return false;
  }

  const params = value.params;
  for (const key of MECHANICS_PARAM_KEYS) {
    if (typeof params[key] !== 'number' || !Number.isFinite(params[key])) {
      return false;
    }
  }

  if (value.deathSpotId !== undefined && typeof value.deathSpotId !== 'string') {
    return false;
  }
  if (value.parentRunId !== undefined && typeof value.parentRunId !== 'string') {
    return false;
  }
  if (
    value.branchFrame !== undefined &&
    (typeof value.branchFrame !== 'number' || !Number.isFinite(value.branchFrame))
  ) {
    return false;
  }
  if (value.branchState !== undefined && !isSimState(value.branchState)) {
    return false;
  }

  return true;
}

export function isSavedTest(value: unknown): value is SavedTest {
  return (
    isRecord(value) &&
    isRun(value.run) &&
    (value.request === undefined || typeof value.request === 'string') &&
    (value.origin === undefined || value.origin === 'real' || value.origin === 'synthetic')
  );
}

export function loadTests(storage: StorageLike | null): SavedTest[] {
  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(TESTS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isSavedTest);
  } catch {
    return [];
  }
}

export function saveTests(storage: StorageLike | null, tests: readonly SavedTest[]): void {
  if (!storage) {
    return;
  }

  try {
    storage.setItem(TESTS_STORAGE_KEY, JSON.stringify(tests));
  } catch {
    // Storage can be unavailable (private mode, quota, security). Memory still works.
  }
}

export function loadRuns(storage: StorageLike | null): Run[] {
  if (!storage) {
    return [];
  }

  try {
    const raw = storage.getItem(RUNS_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isRun).slice(0, MAX_SAVED_RUNS);
  } catch {
    return [];
  }
}

export function saveRuns(storage: StorageLike | null, runs: readonly Run[]): void {
  if (!storage) {
    return;
  }

  try {
    storage.setItem(RUNS_STORAGE_KEY, JSON.stringify(runs.slice(0, MAX_SAVED_RUNS)));
  } catch {
    // Storage can be unavailable (private mode, quota, security). Memory still works.
  }
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Last 10 Runs, newest first. Always kept in memory; mirrored to localStorage
 * when a working Storage is available. Every storage access is guarded.
 */
export class RunStore {
  private runs: Run[];
  private tests: SavedTest[];
  private readonly storage: StorageLike | null;

  constructor(storage: StorageLike | null = getBrowserStorage()) {
    this.storage = storage;
    this.runs = loadRuns(storage);
    this.tests = loadTests(storage);
  }

  list(): Run[] {
    return this.runs.slice();
  }

  latest(): Run | undefined {
    return this.runs[0];
  }

  add(run: Run): void {
    this.runs = [run, ...this.runs.filter((existing) => existing.id !== run.id)].slice(
      0,
      MAX_SAVED_RUNS,
    );
    saveRuns(this.storage, this.runs);
  }

  listTests(): SavedTest[] {
    return this.tests.map((test) => ({
      run: test.run,
      ...(test.request !== undefined ? { request: test.request } : {}),
      ...(test.origin !== undefined ? { origin: test.origin } : {}),
    }));
  }

  isTestSaved(runId: string): boolean {
    return this.tests.some((test) => test.run.id === runId);
  }

  getTest(runId: string): SavedTest | undefined {
    return this.tests.find((test) => test.run.id === runId);
  }

  /**
   * Add the Run to Saved tests, or update its stored snapshot/request.
   * Passing `request` undefined keeps an existing request; an empty string clears it.
   */
  saveTest(run: Run, request?: string, origin?: TestOrigin): SavedTest {
    const existingIndex = this.tests.findIndex((test) => test.run.id === run.id);
    const trimmed = request?.trim();
    let entry: SavedTest;

    if (existingIndex >= 0) {
      const existing = this.tests[existingIndex];
      const existingRequest = existing.request;
      const nextRequest = request === undefined ? existingRequest : trimmed || undefined;
      const nextOrigin = origin ?? existing.origin ?? 'synthetic';
      entry = {
        run,
        ...(nextRequest !== undefined ? { request: nextRequest } : {}),
        origin: nextOrigin,
      };
      this.tests = this.tests.map((test, index) => (index === existingIndex ? entry : test));
    } else {
      entry = {
        run,
        ...(trimmed ? { request: trimmed } : {}),
        origin: origin ?? 'synthetic',
      };
      this.tests = [entry, ...this.tests];
    }

    saveTests(this.storage, this.tests);
    return entry;
  }

  /** Import a real human death run as a regression test marked "real". */
  saveRealTest(run: Run, request?: string): SavedTest {
    return this.saveTest(run, request ?? 'Real playtest death', 'real');
  }

  clear(): void {
    this.runs = [];
    this.tests = [];
    saveRuns(this.storage, this.runs);
    saveTests(this.storage, this.tests);
  }
}
