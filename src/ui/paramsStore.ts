import {
  DEFAULT_MECHANICS_PARAMS,
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  type MechanicsParamSpec,
  type MechanicsParams,
} from '../engine';
import type { StorageLike } from './runStore';

export const CURRENT_PARAMS_STORAGE_KEY = 'rewind.params.v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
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

export function sanitizeParams(value: unknown): MechanicsParams {
  const params: MechanicsParams = { ...DEFAULT_MECHANICS_PARAMS };
  if (!isRecord(value)) {
    return params;
  }

  for (const key of MECHANICS_PARAM_KEYS) {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
      continue;
    }
    const spec = MECHANICS_PARAMS[key] as MechanicsParamSpec;
    if (candidate < spec.min || candidate > spec.max) {
      continue;
    }
    if (spec.integer && !Number.isInteger(candidate)) {
      continue;
    }
    params[key] = candidate;
  }

  return params;
}

export function loadCurrentParams(storage: StorageLike | null = getBrowserStorage()): MechanicsParams {
  if (!storage) {
    return { ...DEFAULT_MECHANICS_PARAMS };
  }

  try {
    const raw = storage.getItem(CURRENT_PARAMS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_MECHANICS_PARAMS };
    }
    return sanitizeParams(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_MECHANICS_PARAMS };
  }
}

export function saveCurrentParams(
  params: MechanicsParams,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(CURRENT_PARAMS_STORAGE_KEY, JSON.stringify(params));
  } catch {
    // Storage can be unavailable; the in-memory params still apply.
  }
}
