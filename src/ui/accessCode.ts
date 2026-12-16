export const ACCESS_CODE_HEADER = 'X-Demo-Access-Code';
export const ACCESS_CODE_STORAGE_KEY = 'rewind.demoAccessCode.v1';
export const ACCESS_MESSAGE = 'AI fixes need the access code from the submission';

let memoryCode: string | null = null;

function readSession(): string | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    const value = window.sessionStorage.getItem(ACCESS_CODE_STORAGE_KEY);
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}

function writeSession(code: string | null): void {
  try {
    if (typeof window === 'undefined') {
      return;
    }
    if (code) {
      window.sessionStorage.setItem(ACCESS_CODE_STORAGE_KEY, code);
    } else {
      window.sessionStorage.removeItem(ACCESS_CODE_STORAGE_KEY);
    }
  } catch {
    // Storage can be blocked; the in-memory copy still works for this page.
  }
}

/**
 * Read ?code=... once from the URL, keep it in sessionStorage, and remove it
 * from the visible address bar. Falls back to the stored session code.
 */
export function captureAccessCodeFromUrl(): string | null {
  if (typeof window === 'undefined') {
    return getAccessCode();
  }

  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('code')?.trim();
    if (fromUrl) {
      memoryCode = fromUrl;
      writeSession(fromUrl);
      url.searchParams.delete('code');
      const query = url.searchParams.toString();
      const next = `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
      window.history.replaceState({}, '', next);
      return memoryCode;
    }
  } catch {
    // Ignore malformed URLs; fall back to sessionStorage.
  }

  return getAccessCode();
}

export function getAccessCode(): string | null {
  const stored = readSession();
  if (stored) {
    memoryCode = stored;
    return stored;
  }
  return memoryCode;
}

export function clearAccessCode(): void {
  memoryCode = null;
  writeSession(null);
}
