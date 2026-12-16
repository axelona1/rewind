import { PLAYTEST_PLAYER_ID_STORAGE_KEY } from './protocol';

export interface PlayerStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let fallbackPlayerId: string | null = null;
let fallbackCounter = 0;

function generatePlayerId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `anon-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to the random/counter id below.
  }
  fallbackCounter += 1;
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `anon-${Date.now().toString(36)}-${random}-${fallbackCounter}`;
}

function getBrowserStorage(): PlayerStorageLike | null {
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
 * Random anonymous player id kept in localStorage. No personal data is derived
 * from the device or network; if storage is unavailable it lives in memory for
 * the page session.
 */
export function getOrCreatePlayerId(
  storage: PlayerStorageLike | null = getBrowserStorage(),
): string {
  if (storage) {
    try {
      const existing = storage.getItem(PLAYTEST_PLAYER_ID_STORAGE_KEY)?.trim();
      if (existing) {
        return existing;
      }
    } catch {
      // Storage can be blocked; fall through to memory.
    }
  }

  if (!fallbackPlayerId) {
    fallbackPlayerId = generatePlayerId();
  }

  if (storage) {
    try {
      storage.setItem(PLAYTEST_PLAYER_ID_STORAGE_KEY, fallbackPlayerId);
    } catch {
      // Ignore quota/security errors; the in-memory id still works.
    }
  }
  return fallbackPlayerId;
}

/** Test helper: forget the in-memory fallback id. */
export function resetFallbackPlayerId(): void {
  fallbackPlayerId = null;
}
