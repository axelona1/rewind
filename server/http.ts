import type { ZodError } from 'zod';
import { checkAccessCode } from './access.js';
import { NexusError } from './fireworks.js';
import { checkRateLimit, defaultRateLimiter, type RateLimiter } from './rateLimit.js';
import { formatZodIssues } from './schemas.js';

export const MAX_BODY_BYTES = 32 * 1024;

export interface HandlerDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  rateLimiter?: RateLimiter;
}

export function methodNotAllowed(allowed: string): Response {
  return Response.json(
    { error: `Method not allowed. Use ${allowed}.` },
    { status: 405, headers: { Allow: allowed } },
  );
}

export function bodyTooLargeResponse(): Response {
  return Response.json(
    { error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).` },
    { status: 413 },
  );
}

export function guardAiRequest(request: Request, deps: HandlerDeps = {}): Response | null {
  const accessError = checkAccessCode(request, deps.env);
  if (accessError) {
    return accessError;
  }
  return checkRateLimit(request, deps.rateLimiter ?? defaultRateLimiter);
}

async function readLimitedText(
  request: Request,
): Promise<{ ok: true; text: string } | { ok: false; response: Response }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return { ok: false, response: bodyTooLargeResponse() };
    }
  }

  if (!request.body) {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
      return { ok: false, response: bodyTooLargeResponse() };
    }
    return { ok: true, text };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, response: bodyTooLargeResponse() };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 }),
    };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  let text: string;
  try {
    const limited = await readLimitedText(request);
    if (!limited.ok) {
      return limited;
    }
    text = limited.text;
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 }),
    };
  }

  if (!text.trim()) {
    return {
      ok: false,
      response: Response.json({ error: 'Request body must be JSON.' }, { status: 400 }),
    };
  }

  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return {
      ok: false,
      response: Response.json({ error: 'Request body must be valid JSON.' }, { status: 400 }),
    };
  }
}

export function invalidInputResponse(error: ZodError): Response {
  return Response.json(
    { error: 'Invalid request body', details: formatZodIssues(error) },
    { status: 400 },
  );
}

export function errorResponse(error: unknown): Response {
  if (error instanceof NexusError) {
    const body: Record<string, unknown> = { error: error.message };
    if (error.details !== undefined) {
      body.details = error.details;
    }
    return Response.json(body, { status: error.status });
  }
  return Response.json({ error: 'Unexpected server error.' }, { status: 500 });
}
