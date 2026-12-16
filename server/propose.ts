import { getFireworksApiKey, requestNexusJson } from './fireworks.js';
import {
  errorResponse,
  guardAiRequest,
  invalidInputResponse,
  methodNotAllowed,
  readJsonBody,
  type HandlerDeps,
} from './http.js';
import { buildProposeMessages } from './prompts.js';
import {
  normalizeParamSchema,
  proposeInputSchema,
  validateProposeOutput,
} from './schemas.js';

export function createProposeHandler(deps: HandlerDeps = {}) {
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

    const parsed = proposeInputSchema.safeParse(body.value);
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

    const paramSchema = normalizeParamSchema(parsed.data.paramSchema);

    try {
      const result = await requestNexusJson({
        apiKey,
        messages: buildProposeMessages(parsed.data, paramSchema),
        validate: (value) =>
          validateProposeOutput(
            value,
            paramSchema,
            parsed.data.request,
            parsed.data.baselineMetrics,
          ),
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

export const POST = createProposeHandler();
