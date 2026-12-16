export const ACCESS_CODE_HEADER = 'x-demo-access-code';
export const ACCESS_MESSAGE = 'AI fixes need the access code from the submission';
export const ACCESS_REQUIRED_CODE = 'ACCESS_CODE_REQUIRED';

/** Read the server-only demo access code; never log or return this value. */
export function getDemoAccessCode(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env.DEMO_ACCESS_CODE;
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  let diff = leftBytes.length ^ rightBytes.length;
  const length = Math.max(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    diff |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return diff === 0;
}

/**
 * Every /api route requires the demo access code in the X-Demo-Access-Code
 * header. Returns a Response when the request must be rejected, else null.
 */
export function checkAccessCode(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): Response | null {
  const expected = getDemoAccessCode(env);
  if (!expected) {
    return Response.json(
      { error: 'DEMO_ACCESS_CODE is not configured on the server.' },
      { status: 500 },
    );
  }

  const provided = request.headers.get(ACCESS_CODE_HEADER)?.trim() ?? '';
  if (!provided || !constantTimeEqual(provided, expected)) {
    return Response.json(
      { error: ACCESS_MESSAGE, code: ACCESS_REQUIRED_CODE },
      { status: 401 },
    );
  }

  return null;
}

/**
 * Playtest runs use a separate code (PLAYTEST_CODE) sent in X-Playtest-Code.
 * Never log or return either code.
 */
export function checkPlaytestCode(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): Response | null {
  const expected = env.PLAYTEST_CODE?.trim();
  if (!expected) {
    return Response.json(
      { error: 'PLAYTEST_CODE is not configured on the server.' },
      { status: 500 },
    );
  }

  const provided = request.headers.get('x-playtest-code')?.trim() ?? '';
  if (!provided || !constantTimeEqual(provided, expected)) {
    return Response.json(
      { error: 'Invalid or missing playtest code.', code: 'PLAYTEST_CODE_REQUIRED' },
      { status: 401 },
    );
  }

  return null;
}
