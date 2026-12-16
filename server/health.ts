import { checkAccessCode } from './access.js';
import type { HandlerDeps } from './http.js';

/**
 * Health endpoint. Web-standard handler, deployed as a Vercel Function
 * through the thin entrypoint in api/health.ts. Requires the demo access code
 * like every other /api route.
 */
export function createHealthHandler(deps: HandlerDeps = {}) {
  return function GET(request: Request): Response {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return Response.json(
        { error: 'Method not allowed. Use GET.' },
        { status: 405, headers: { Allow: 'GET' } },
      );
    }
    const accessError = checkAccessCode(request, deps.env);
    if (accessError) {
      return accessError;
    }
    return Response.json({ ok: true, service: 'rewind' });
  };
}

export const GET = createHealthHandler();
