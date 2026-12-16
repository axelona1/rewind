import { getFireworksApiKey, requestNexusJson } from './fireworks.js';
import {
  errorResponse,
  guardAiRequest,
  invalidInputResponse,
  methodNotAllowed,
  readJsonBody,
  type HandlerDeps,
} from './http.js';
import { buildDiagnoseMessages } from './prompts.js';
import { diagnoseInputSchema, validateDiagnoseOutput } from './schemas.js';

export function createDiagnoseHandler(deps: HandlerDeps = {}) {
  return async function POST(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return methodNotAllowed('POST');
    }

    const blocked = guardAiRequest(request, deps);
    if (blocked) {
      return blocked;
    }

    const startedAt = Date.now();
    const body = await readJsonBody(request);
    if (!body.ok) {
      return body.response;
    }

    const parsed = diagnoseInputSchema.safeParse(body.value);
    if (!parsed.success) {
      return invalidInputResponse(parsed.error);
    }

    const apiKey = getFireworksApiKey(deps.env);
    if (!apiKey) {
      return Response.json(
        { error: 'FIREWORKS_API_KEY is not configured on the server.' },
        { status: 500 },
      );
    }

    try {
      const result = await requestNexusJson({
        apiKey,
        messages: buildDiagnoseMessages(parsed.data),
        validate: validateDiagnoseOutput,
        fetchImpl: deps.fetchImpl,
        timeoutMs: deps.timeoutMs,
        startedAt,
      });
      return Response.json({ ...result.data, ...result.meta }, { status: 200 });
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export const POST = createDiagnoseHandler();
