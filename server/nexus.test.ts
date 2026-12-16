import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS } from '../src/engine/mechanics';
import { createDiagnoseHandler } from './diagnose';
import {
  FIREWORKS_ENDPOINT,
  NEXUS_MODEL,
  extractJsonObject,
  getFireworksApiKey,
} from './fireworks';
import { createProposeHandler } from './propose';
import { createRefineHandler } from './refine';
import {
  canonicalParamSchema,
  diagnoseInputSchema,
  diagnoseOutputSchema,
  proposeInputSchema,
  validateDiagnoseOutput,
  validateProposeOutput,
  type ProposeOutput,
} from './schemas';

const LOCK_HEIGHT_REQUEST = "late jumps feel unfair, don't change jump height";

function validProposeOutput(): ProposeOutput {
  return {
    patches: [
      {
        name: 'Coyote grace',
        changes: { coyoteFrames: 4 },
        rationale: 'Lets a jump pressed just after the ledge still start.',
      },
      {
        name: 'Coyote plus buffer',
        changes: { coyoteFrames: 5, jumpBufferFrames: 3 },
        rationale: 'Forgives slightly late presses and early landings.',
      },
      {
        name: 'Air control assist',
        changes: { coyoteFrames: 4, airControl: 0.7 },
        rationale: 'Keeps the same jump height while improving recovery.',
      },
    ],
    contracts: [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'successRate', spotId: 'late-gap', persona: 'average', op: '>=', value: 0.8 },
      { metric: 'successRate', spotId: 'dash-gap', op: 'maxDrop', value: 0.05 },
    ],
    patchNotes: 'Adds forgiveness after the ledge without changing jump height.',
  };
}

function proposePayload() {
  return {
    request: LOCK_HEIGHT_REQUEST,
    diagnosis: 'The jump was pressed after leaving the ledge, so it never started.',
    params: { ...DEFAULT_MECHANICS_PARAMS },
    paramSchema: canonicalParamSchema(),
    spotId: 'late-gap' as const,
    baselineMetrics: {
      spotId: 'late-gap',
      successRate: 0.4,
      timingWindow: { offsets: [-12, 0], width: 13 },
      maxJumpHeight: 119.5,
      timeToLand: 59,
      deaths: { 'late-gap': 180 },
    },
  };
}

function diagnosePayload() {
  return {
    request: LOCK_HEIGHT_REQUEST,
    spotId: 'late-gap' as const,
    cause: 'fall',
    measuredFacts: ['jump pressed 2 frames after leaving the ledge'],
    eventSummary: ['left_ground@23', 'jump_pressed@25', 'died@46'],
    params: { ...DEFAULT_MECHANICS_PARAMS },
  };
}

function chatResponse(content: string, model = 'test/model-a', prompt = 100, completion = 50) {
  return new Response(
    JSON.stringify({
      model,
      choices: [{ message: { content } }],
      usage: { prompt_tokens: prompt, completion_tokens: completion },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('zod schemas and output validation', () => {
  it('accepts a valid propose sample and the valid diagnose sample', () => {
    const paramSchema = canonicalParamSchema();
    const valid = validateProposeOutput(validProposeOutput(), paramSchema, LOCK_HEIGHT_REQUEST);
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.patches).toHaveLength(3);
      expect(valid.data.contracts.length).toBeGreaterThanOrEqual(1);
    }

    const diagnose = validateDiagnoseOutput({
      diagnosis: 'Jump was pressed after leaving the ledge.',
      feelTerms: ['late jump', 'unfair'],
    });
    expect(diagnose.success).toBe(true);
    expect(diagnoseOutputSchema.safeParse({ diagnosis: '', feelTerms: [] }).success).toBe(false);

    expect(proposeInputSchema.safeParse(proposePayload()).success).toBe(true);
    expect(diagnoseInputSchema.safeParse(diagnosePayload()).success).toBe(true);
  });

  it('rejects out-of-range values and unknown parameter names', () => {
    const paramSchema = canonicalParamSchema();

    const outOfRange = validProposeOutput();
    outOfRange.patches[0].changes.gravityUp = 99;
    const rangeResult = validateProposeOutput(outOfRange, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(rangeResult.success).toBe(false);
    if (!rangeResult.success) {
      expect(rangeResult.error).toMatch(/gravityUp.*outside allowed range/);
    }

    const unknownParam = validProposeOutput();
    unknownParam.patches[1].changes.moonGravity = 1;
    const unknownResult = validateProposeOutput(unknownParam, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(unknownResult.success).toBe(false);
    if (!unknownResult.success) {
      expect(unknownResult.error).toMatch(/moonGravity.*unknown parameter/);
    }

    const integerParam = validProposeOutput();
    integerParam.patches[0].changes.coyoteFrames = 4.5;
    const integerResult = validateProposeOutput(integerParam, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(integerResult.success).toBe(false);
    if (!integerResult.success) {
      expect(integerResult.error).toMatch(/coyoteFrames.*integer/);
    }
  });

  it('rejects wrong patch counts, unknown metrics/ops, bad contracts and missing jump-height constraints', () => {
    const paramSchema = canonicalParamSchema();

    const twoPatches = validProposeOutput() as unknown as Record<string, unknown>;
    twoPatches.patches = (validProposeOutput().patches as unknown[]).slice(0, 2);
    expect(validateProposeOutput(twoPatches, paramSchema, LOCK_HEIGHT_REQUEST).success).toBe(false);

    const unknownMetric = validProposeOutput() as unknown as Record<string, unknown>;
    unknownMetric.contracts = [
      { metric: 'jumpFeel', op: '>=', value: 1 },
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
    ];
    const metricResult = validateProposeOutput(unknownMetric, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(metricResult.success).toBe(false);
    if (!metricResult.success) {
      expect(metricResult.error).toMatch(/metric/);
    }

    const unknownOp = validProposeOutput() as unknown as Record<string, unknown>;
    unknownOp.contracts = [
      { metric: 'maxJumpHeight', op: 'roughly', value: 119.5 },
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
    ];
    expect(validateProposeOutput(unknownOp, paramSchema, LOCK_HEIGHT_REQUEST).success).toBe(false);

    const missingTolerance = validProposeOutput() as unknown as Record<string, unknown>;
    missingTolerance.contracts = [{ metric: 'maxJumpHeight', op: 'within', value: 119.5 }];
    const toleranceResult = validateProposeOutput(
      missingTolerance,
      paramSchema,
      LOCK_HEIGHT_REQUEST,
    );
    expect(toleranceResult.success).toBe(false);
    if (!toleranceResult.success) {
      expect(toleranceResult.error).toMatch(/tolerance/);
    }

    const missingHeightContract = validProposeOutput();
    missingHeightContract.contracts = [
      { metric: 'successRate', spotId: 'late-gap', op: '>=', value: 0.8 },
    ];
    const constraintResult = validateProposeOutput(
      missingHeightContract,
      paramSchema,
      LOCK_HEIGHT_REQUEST,
    );
    expect(constraintResult.success).toBe(false);
    if (!constraintResult.success) {
      expect(constraintResult.error).toMatch(/jump height/i);
    }

    // Without the constraint in the request, the same contracts are valid.
    const noConstraint = validateProposeOutput(
      missingHeightContract,
      paramSchema,
      'late jumps feel unfair',
    );
    expect(noConstraint.success).toBe(true);
  });
});

describe('JSON extraction and key handling', () => {
  it('extracts JSON from pure, fenced and prose-wrapped responses', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":{"b":"}"}}\n```')).toEqual({ a: { b: '}' } });
    expect(extractJsonObject('Here is the JSON:\n{"diagnosis":"ok","feelTerms":["late"]}\nDone.')).toEqual({
      diagnosis: 'ok',
      feelTerms: ['late'],
    });
    expect(() => extractJsonObject('no json here')).toThrow();
  });

  it('reads the key only from the server env and never invents one', () => {
    expect(getFireworksApiKey({})).toBeNull();
    expect(getFireworksApiKey({ FIREWORKS_API_KEY: '   ' })).toBeNull();
    expect(getFireworksApiKey({ FIREWORKS_API_KEY: ' test-key ' })).toBe('test-key');
  });
});

describe('Nexus handlers with mocked fetch (no network)', () => {
  it('propose returns patches, contracts and router metadata from response.model/usage', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown>; auth: string | null }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const headers = new Headers(init?.headers);
      calls.push({ url: String(input), body, auth: headers.get('Authorization') });
      return chatResponse(JSON.stringify(validProposeOutput()), 'test/served-model', 321, 123);
    }) as typeof fetch;

    const handler = createProposeHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proposePayload()),
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.patches).toHaveLength(3);
    expect(Array.isArray(body.contracts)).toBe(true);
    expect((body.contracts as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect(typeof body.patchNotes).toBe('string');
    expect(body.servedModel).toBe('test/served-model');
    expect(typeof body.latencyMs).toBe('number');
    expect(body.promptTokens).toBe(321);
    expect(body.completionTokens).toBe(123);
    expect(JSON.stringify(body)).not.toContain('test-key');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(FIREWORKS_ENDPOINT);
    expect(calls[0].body.model).toBe(NEXUS_MODEL);
    expect(calls[0].body.response_format).toEqual({ type: 'json_object' });
    expect(calls[0].auth).toBe('Bearer test-key');
  });

  it('retries once with the validation error included, then returns the valid retry', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const invalid = validProposeOutput();
    invalid.patches[0].changes.gravityUp = 99;

    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push(body);
      if (calls.length === 1) {
        return chatResponse(JSON.stringify(invalid), 'test/first-model', 100, 40);
      }
      return chatResponse(JSON.stringify(validProposeOutput()), 'test/retry-model', 150, 60);
    }) as typeof fetch;

    const handler = createProposeHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proposePayload()),
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    const retryMessages = calls[1].messages as Array<{ role: string; content: string }>;
    expect(retryMessages.length).toBeGreaterThan(2);
    expect(retryMessages[retryMessages.length - 1].role).toBe('user');
    expect(retryMessages[retryMessages.length - 1].content).toMatch(/outside allowed range/);
    expect(body.servedModel).toBe('test/retry-model');
    expect(body.promptTokens).toBe(250);
    expect(body.completionTokens).toBe(100);
  });

  it('falls back to text JSON extraction when response_format is rejected', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push(body);
      if (calls.length === 1) {
        return new Response(JSON.stringify({ error: 'response_format is not supported' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return chatResponse(
        'Here is the JSON:\n```json\n{"diagnosis":"Jump was late.","feelTerms":["late jump"]}\n```',
        'test/fallback-model',
        12,
        8,
      );
    }) as typeof fetch;

    const handler = createDiagnoseHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[0].response_format).toEqual({ type: 'json_object' });
    expect(calls[1].response_format).toBeUndefined();
    expect(body.diagnosis).toBe('Jump was late.');
    expect(body.feelTerms).toEqual(['late jump']);
    expect(body.servedModel).toBe('test/fallback-model');
    expect(body.promptTokens).toBe(12);
    expect(body.completionTokens).toBe(8);
  });

  it('returns a clear 502 after one invalid retry and never returns out-of-range patches', async () => {
    const invalid = validProposeOutput();
    invalid.patches[2].changes.dashFrames = 999;
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return chatResponse(JSON.stringify(invalid));
    }) as typeof fetch;

    const handler = createProposeHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proposePayload()),
      }),
    );
    const body = (await response.json()) as { error: string };

    expect(calls).toBe(2);
    expect(response.status).toBe(502);
    expect(body.error).toMatch(/invalid output after retry/i);
    expect(body.error).toMatch(/dashFrames.*outside allowed range/);
  });

  it('refine uses the canonical ranges and same output shape', async () => {
    const fetchImpl = (async () => chatResponse(JSON.stringify(validProposeOutput()))) as typeof fetch;
    const handler = createRefineHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request: LOCK_HEIGHT_REQUEST,
          previousPatches: validProposeOutput().patches,
          results: [{ patchIndex: 0, failedContracts: ['successRate late-gap'], regressions: [] }],
          round: 2,
        }),
      }),
    );
    const body = (await response.json()) as Record<string, unknown>;
    expect(response.status).toBe(200);
    expect(body.patches).toHaveLength(3);
    expect(body.contracts).toBeDefined();
    expect(body.servedModel).toBe('test/model-a');
  });

  it('returns 500 without calling upstream when the key is missing', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return chatResponse('{}');
    }) as typeof fetch;
    const handler = createDiagnoseHandler({ env: {}, fetchImpl });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    const body = (await response.json()) as { error: string };
    expect(response.status).toBe(500);
    expect(calls).toBe(0);
    expect(body.error).toMatch(/FIREWORKS_API_KEY/);
  });

  it('times out with 504 when the upstream request exceeds the timeout', async () => {
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }
      });
    }) as typeof fetch;

    const handler = createDiagnoseHandler({
      env: { FIREWORKS_API_KEY: 'test-key' },
      fetchImpl,
      timeoutMs: 25,
    });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    const body = (await response.json()) as { error: string };
    expect(response.status).toBe(504);
    expect(body.error).toMatch(/timed out/i);
  });
});
