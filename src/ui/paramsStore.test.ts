import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS } from '../engine';
import {
  CURRENT_PARAMS_STORAGE_KEY,
  loadCurrentParams,
  sanitizeParams,
  saveCurrentParams,
} from './paramsStore';
import type { StorageLike } from './runStore';

class MemoryStorage implements StorageLike {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe('paramsStore', () => {
  it('persists accepted params and reloads them', () => {
    const storage = new MemoryStorage();
    const accepted = { ...DEFAULT_MECHANICS_PARAMS, coyoteFrames: 4, jumpVelocity: 11 };
    saveCurrentParams(accepted, storage);
    expect(storage.getItem(CURRENT_PARAMS_STORAGE_KEY)).toContain('"coyoteFrames":4');
    expect(loadCurrentParams(storage)).toEqual(accepted);
  });

  it('falls back per key for invalid, out-of-range or fractional integer values', () => {
    const sanitized = sanitizeParams({
      ...DEFAULT_MECHANICS_PARAMS,
      coyoteFrames: 2.5,
      gravityUp: 99,
      jumpVelocity: 12.3,
    });
    expect(sanitized.coyoteFrames).toBe(DEFAULT_MECHANICS_PARAMS.coyoteFrames);
    expect(sanitized.gravityUp).toBe(DEFAULT_MECHANICS_PARAMS.gravityUp);
    expect(sanitized.jumpVelocity).toBe(12.3);

    const corrupt = new MemoryStorage();
    corrupt.setItem(CURRENT_PARAMS_STORAGE_KEY, '{bad json');
    expect(loadCurrentParams(corrupt)).toEqual(DEFAULT_MECHANICS_PARAMS);
  });
});
