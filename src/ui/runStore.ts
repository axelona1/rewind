import { MECHANICS_PARAM_KEYS, type Run, type SimEvent } from '../engine';

export const RUNS_STORAGE_KEY = 'rewind.runs.v1';
export const MAX_SAVED_RUNS = 10;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSimEvent(value: unknown): value is SimEvent {
  return isRecord(value) && typeof value.type === 'string' && typeof value.frame === 'number';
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

  return true;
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
  private readonly storage: StorageLike | null;

  constructor(storage: StorageLike | null = getBrowserStorage()) {
    this.storage = storage;
    this.runs = loadRuns(storage);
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

  clear(): void {
    this.runs = [];
    saveRuns(this.storage, this.runs);
  }
}
