import type { IncomingMessage, ServerResponse } from 'node:http';
import { bodyTooLargeResponse, MAX_BODY_BYTES } from './http.js';

export type ApiHandler = (request: Request) => Promise<Response> | Response;

async function readRequestBody(
  req: IncomingMessage,
): Promise<{ ok: true; buffer: Buffer } | { ok: false }> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    req.resume();
    return { ok: false };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buffer.byteLength;
    if (total > MAX_BODY_BYTES) {
      req.resume();
      return { ok: false };
    }
    chunks.push(buffer);
  }
  return { ok: true, buffer: Buffer.concat(chunks) };
}

/**
 * Vite dev middleware that adapts Node's req/res to the same Web-standard
 * Request/Response handlers used by the Vercel functions in api/.
 */
export function createApiMiddleware(routes: Record<string, ApiHandler>) {
  return async function apiMiddleware(
    req: IncomingMessage,
    res: ServerResponse,
    next: (error?: unknown) => void,
  ): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      next();
      return;
    }

    const handler = routes[url.pathname];
    if (!handler) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    try {
      const method = (req.method ?? 'GET').toUpperCase();
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            headers.append(key, item);
          }
        } else if (typeof value === 'string') {
          headers.set(key, value);
        }
      }

      let body: BodyInit | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const result = await readRequestBody(req);
        if (!result.ok) {
          const tooLarge = bodyTooLargeResponse();
          res.statusCode = tooLarge.status;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(await tooLarge.json()));
          return;
        }
        body = new Uint8Array(result.buffer);
      }

      const request = new Request(url.toString(), { method, headers, body });
      const response = await handler(request);

      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const payload = await response.arrayBuffer();
      res.end(Buffer.from(payload));
    } catch (error) {
      next(error);
    }
  };
}
