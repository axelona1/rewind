import type { ZodError } from 'zod';
import { NexusError } from './fireworks';
import { formatZodIssues } from './schemas';

export interface HandlerDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function methodNotAllowed(allowed: string): Response {
  return Response.json(
    { error: `Method not allowed. Use ${allowed}.` },
    { status: 405, headers: { Allow: allowed } },
  );
}

export async function readJsonBody(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    const text = await request.text();
    if (!text.trim()) {
      return {
        ok: false,
        response: Response.json({ error: 'Request body must be JSON.' }, { status: 400 }),
      };
    }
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
