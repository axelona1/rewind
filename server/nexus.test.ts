import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS } from '../src/engine/mechanics.js';
import { createDiagnoseHandler } from './diagnose.js';
import {
  FIREWORKS_ENDPOINT,
  NEXUS_MODEL,
  extractJsonObject,
  getFireworksApiKey,
} from './fireworks.js';
import { createProposeHandler } from './propose.js';
import { createRefineHandler } from './refine.js';
import { ACCESS_MESSAGE } from './access.js';
import { createHealthHandler } from './health.js';
import { createRateLimiter, RATE_LIMIT_MAX_LOOPS } from './rateLimit.js';
import {
  canonicalParamSchema,
  diagnoseInputSchema,
  diagnoseOutputSchema,
  proposeInputSchema,
  validateDiagnoseOutput,
  validateProposeOutput,
  type ProposeOutput,
} from './schemas.js';

const LOCK_HEIGHT_REQUEST = "late jumps feel unfair, don't change jump height";
const TEST_ACCESS_CODE = 'test-code';
const TEST_ENV = {
  FIREWORKS_API_KEY: 'test-key',
  DEMO_ACCESS_CODE: TEST_ACCESS_CODE,
};
const AUTH_HEADERS = {
  'Content-Type': 'application/json',
  'X-Demo-Access-Code': TEST_ACCESS_CODE,
};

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
      { metric: 'timingWindow', spotId: 'late-gap', op: '>=', value: 14 },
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

  it('accepts a valid tune block and rejects tune values outside the param range or invalid bounds', () => {
    const paramSchema = canonicalParamSchema();

    const tuned = validProposeOutput();
    tuned.patches[0].tune = {
      param: 'dashDistance',
      direction: 'down',
      min: 100,
      max: 132,
    };
    expect(validateProposeOutput(tuned, paramSchema, LOCK_HEIGHT_REQUEST).success).toBe(true);

    const integerTuned = validProposeOutput();
    integerTuned.patches[0].tune = {
      param: 'dashFrames',
      direction: 'down',
      min: 4,
      max: 12,
    };
    expect(validateProposeOutput(integerTuned, paramSchema, LOCK_HEIGHT_REQUEST).success).toBe(true);

    const outOfRange = validProposeOutput();
    outOfRange.patches[0].tune = {
      param: 'dashDistance',
      direction: 'down',
      min: 10,
      max: 132,
    };
    const rangeResult = validateProposeOutput(outOfRange, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(rangeResult.success).toBe(false);
    if (!rangeResult.success) {
      expect(rangeResult.error).toMatch(/tune\.min.*outside allowed range/);
    }

    const fractionalInteger = validProposeOutput();
    fractionalInteger.patches[0].tune = {
      param: 'dashFrames',
      direction: 'down',
      min: 4.5,
      max: 12,
    };
    const integerResult = validateProposeOutput(
      fractionalInteger,
      paramSchema,
      LOCK_HEIGHT_REQUEST,
    );
    expect(integerResult.success).toBe(false);
    if (!integerResult.success) {
      expect(integerResult.error).toMatch(/tune\.min.*integer/);
    }

    const unknownParam = validProposeOutput();
    unknownParam.patches[0].tune = {
      param: 'moonGravity',
      direction: 'down',
      min: 0,
      max: 1,
    };
    const unknownResult = validateProposeOutput(unknownParam, paramSchema, LOCK_HEIGHT_REQUEST);
    expect(unknownResult.success).toBe(false);
    if (!unknownResult.success) {
      expect(unknownResult.error).toMatch(/tune\.param.*unknown parameter/);
    }

    const inverted = validProposeOutput();
    inverted.patches[0].tune = {
      param: 'dashDistance',
      direction: 'down',
      min: 132,
      max: 100,
    };
    expect(validateProposeOutput(inverted, paramSchema, LOCK_HEIGHT_REQUEST).success).toBe(false);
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
      { metric: 'timingWindow', spotId: 'late-gap', op: '>=', value: 14 },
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

  it('enforces the feel dictionary contracts for floaty, heavy, late jumps and hard-but-fair', () => {
    const paramSchema = canonicalParamSchema();

    // Floaty: needs timeToLand <= 90% of baseline (and within ±2 px when keeping height).
    const floatyRequest = 'the jump feels too floaty, keep the same height';
    const floatyBaseline = {
      maxJumpHeight: 119.5,
      timeToLand: 59,
      timingWindow: { width: 13 },
    };
    const floaty = validProposeOutput();
    floaty.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'timeToLand', spotId: 'long-gap', op: '<=', value: 53.1 },
    ];
    expect(validateProposeOutput(floaty, paramSchema, floatyRequest, floatyBaseline).success).toBe(
      true,
    );

    const floatyMissingAirtime = validProposeOutput();
    floatyMissingAirtime.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'successRate', spotId: 'long-gap', op: '>=', value: 0.5 },
    ];
    const noAirtime = validateProposeOutput(
      floatyMissingAirtime,
      paramSchema,
      floatyRequest,
      floatyBaseline,
    );
    expect(noAirtime.success).toBe(false);
    if (!noAirtime.success) {
      expect(noAirtime.error).toMatch(/timeToLand/i);
    }

    const floatyTinyDrop = validProposeOutput();
    floatyTinyDrop.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'timeToLand', spotId: 'long-gap', op: '<=', value: 55 },
    ];
    expect(
      validateProposeOutput(floatyTinyDrop, paramSchema, floatyRequest, floatyBaseline).success,
    ).toBe(false);

    const floatyLooseHeight = validProposeOutput();
    floatyLooseHeight.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 5 },
      { metric: 'timeToLand', spotId: 'long-gap', op: '<=', value: 53.1 },
    ];
    const looseHeight = validateProposeOutput(
      floatyLooseHeight,
      paramSchema,
      floatyRequest,
      floatyBaseline,
    );
    expect(looseHeight.success).toBe(false);
    if (!looseHeight.success) {
      expect(looseHeight.error).toMatch(/±2 px|2 px/i);
    }

    // Heavy: timeToLand must increase above baseline.
    const heavy = validProposeOutput();
    heavy.contracts = [{ metric: 'timeToLand', spotId: 'long-gap', op: '>=', value: 60 }];
    expect(validateProposeOutput(heavy, paramSchema, 'the jump feels heavy', floatyBaseline).success).toBe(
      true,
    );
    const heavySame = validProposeOutput();
    heavySame.contracts = [{ metric: 'timeToLand', spotId: 'long-gap', op: '>=', value: 59 }];
    expect(validateProposeOutput(heavySame, paramSchema, 'the jump feels heavy', floatyBaseline).success).toBe(
      false,
    );

    // Late jumps: timingWindow must grow above baseline width.
    const lateMissing = validProposeOutput();
    lateMissing.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'successRate', spotId: 'late-gap', op: '>=', value: 0.8 },
    ];
    const lateResult = validateProposeOutput(
      lateMissing,
      paramSchema,
      LOCK_HEIGHT_REQUEST,
      floatyBaseline,
    );
    expect(lateResult.success).toBe(false);
    if (!lateResult.success) {
      expect(lateResult.error).toMatch(/timingWindow/i);
    }
    const lateNoGrowth = validProposeOutput();
    lateNoGrowth.contracts = [
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
      { metric: 'timingWindow', spotId: 'late-gap', op: '>=', value: 13 },
    ];
    expect(
      validateProposeOutput(lateNoGrowth, paramSchema, LOCK_HEIGHT_REQUEST, floatyBaseline).success,
    ).toBe(false);

    // Hard but fair: successRate band for the named persona, matching the requested band.
    const hardRequest = 'make this gap hard but fair: 60-70% success for average players';
    const hard = validProposeOutput();
    hard.contracts = [
      { metric: 'successRate', spotId: 'dash-gap', persona: 'average', op: '>=', value: 0.6 },
      { metric: 'successRate', spotId: 'dash-gap', persona: 'average', op: '<=', value: 0.7 },
    ];
    expect(validateProposeOutput(hard, paramSchema, hardRequest).success).toBe(true);
    const hardMissingUpper = validProposeOutput();
    hardMissingUpper.contracts = [
      { metric: 'successRate', spotId: 'dash-gap', persona: 'average', op: '>=', value: 0.6 },
    ];
    expect(validateProposeOutput(hardMissingUpper, paramSchema, hardRequest).success).toBe(false);
    const hardWrongPersona = validProposeOutput();
    hardWrongPersona.contracts = [
      { metric: 'successRate', spotId: 'dash-gap', persona: 'novice', op: '>=', value: 0.6 },
      { metric: 'successRate', spotId: 'dash-gap', persona: 'novice', op: '<=', value: 0.7 },
    ];
    expect(validateProposeOutput(hardWrongPersona, paramSchema, hardRequest).success).toBe(false);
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
      env: TEST_ENV,
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
    expect(calls[0].body.max_tokens).toBeLessThanOrEqual(6144);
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
      env: TEST_ENV,
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
          headers: AUTH_HEADERS,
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
      env: TEST_ENV,
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
      env: TEST_ENV,
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
      env: TEST_ENV,
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/refine', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
    const handler = createDiagnoseHandler({
      env: { DEMO_ACCESS_CODE: TEST_ACCESS_CODE },
      fetchImpl,
    });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: AUTH_HEADERS,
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
      env: TEST_ENV,
      fetchImpl,
      timeoutMs: 25,
    });
    const response = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: AUTH_HEADERS,
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    const body = (await response.json()) as { error: string };
    expect(response.status).toBe(504);
    expect(body.error).toMatch(/timed out/i);
  });
});

describe('access code, rate limit and request limits', () => {
  it('rejects AI requests without a valid access code and never calls upstream', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return chatResponse('{}');
    }) as typeof fetch;
    const handler = createDiagnoseHandler({
      env: TEST_ENV,
      fetchImpl,
      rateLimiter: createRateLimiter(),
    });

    const headerCases: Array<Record<string, string>> = [
      { 'Content-Type': 'application/json' },
      { 'Content-Type': 'application/json', 'X-Demo-Access-Code': 'wrong-code' },
    ];
    for (const headers of headerCases) {
      const response = await handler(
        new Request('http://localhost/api/diagnose', {
          method: 'POST',
          headers,
          body: JSON.stringify(diagnosePayload()),
        }),
      );
      const body = (await response.json()) as { error: string; code?: string };
      expect(response.status).toBe(401);
      expect(body.error).toBe(ACCESS_MESSAGE);
      expect(body.code).toBe('ACCESS_CODE_REQUIRED');
      expect(JSON.stringify(body)).not.toContain(TEST_ACCESS_CODE);
    }

    expect(calls).toBe(0);
  });

  it('requires the access code on every /api route including health', async () => {
    const fetchImpl = (async () => chatResponse('{}')) as typeof fetch;
    const routes = [
      {
        handler: createDiagnoseHandler({ env: TEST_ENV, fetchImpl, rateLimiter: createRateLimiter() }),
        path: '/api/diagnose',
        body: diagnosePayload(),
      },
      {
        handler: createProposeHandler({ env: TEST_ENV, fetchImpl, rateLimiter: createRateLimiter() }),
        path: '/api/propose',
        body: proposePayload(),
      },
      {
        handler: createRefineHandler({ env: TEST_ENV, fetchImpl, rateLimiter: createRateLimiter() }),
        path: '/api/refine',
        body: {
          request: LOCK_HEIGHT_REQUEST,
          previousPatches: validProposeOutput().patches,
          results: [{ patchIndex: 0, failedContracts: [] }],
          round: 2,
        },
      },
    ];
    for (const route of routes) {
      const response = await route.handler(
        new Request(`http://localhost${route.path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(route.body),
        }),
      );
      expect(response.status).toBe(401);
    }

    const health = createHealthHandler({ env: TEST_ENV });
    const denied = health(new Request('http://localhost/api/health'));
    expect(denied.status).toBe(401);
    expect(((await denied.json()) as { error: string }).error).toBe(ACCESS_MESSAGE);

    const allowed = health(
      new Request('http://localhost/api/health', {
        headers: { 'X-Demo-Access-Code': TEST_ACCESS_CODE },
      }),
    );
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ ok: true, service: 'rewind' });
  });

  it('triggers the rate limit after 20 AI loops for one IP', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return chatResponse(JSON.stringify({ diagnosis: 'Jump was late.', feelTerms: ['late'] }));
    }) as typeof fetch;
    const handler = createDiagnoseHandler({
      env: TEST_ENV,
      fetchImpl,
      rateLimiter: createRateLimiter(),
    });

    for (let index = 1; index <= RATE_LIMIT_MAX_LOOPS; index += 1) {
      const response = await handler(
        new Request('http://localhost/api/diagnose', {
          method: 'POST',
          headers: { ...AUTH_HEADERS, 'X-Loop-Id': `loop-${index}`, 'X-Forwarded-For': '203.0.113.7' },
          body: JSON.stringify(diagnosePayload()),
        }),
      );
      expect(response.status).toBe(200);
    }
    expect(calls).toBe(RATE_LIMIT_MAX_LOOPS);

    const blocked = await handler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'X-Loop-Id': 'loop-21', 'X-Forwarded-For': '203.0.113.7' },
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    const blockedBody = (await blocked.json()) as { error: string; code?: string };
    expect(blocked.status).toBe(429);
    expect(blockedBody.code).toBe('RATE_LIMITED');
    expect(blockedBody.error).toMatch(/20 AI loops/);
    expect(blocked.headers.get('Retry-After')).toBeTruthy();
    expect(calls).toBe(RATE_LIMIT_MAX_LOOPS);
  });

  it('counts one loop once across diagnose/propose/refine when the loop id repeats', async () => {
    const limiter = createRateLimiter({ maxLoops: 1 });
    const fetchImpl = (async () =>
      chatResponse(JSON.stringify(validProposeOutput()))) as typeof fetch;
    const diagnoseHandler = createDiagnoseHandler({ env: TEST_ENV, fetchImpl, rateLimiter: limiter });
    const proposeHandler = createProposeHandler({ env: TEST_ENV, fetchImpl, rateLimiter: limiter });
    const headers = { ...AUTH_HEADERS, 'X-Loop-Id': 'same-loop', 'X-Forwarded-For': '203.0.113.8' };

    const diagnose = await diagnoseHandler(
      new Request('http://localhost/api/diagnose', {
        method: 'POST',
        headers,
        body: JSON.stringify(diagnosePayload()),
      }),
    );
    // Diagnose output validation rejects the propose-shaped payload, so the
    // handler may return 502, but the loop must still be counted only once.
    expect([200, 502]).toContain(diagnose.status);

    const propose = await proposeHandler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers,
        body: JSON.stringify(proposePayload()),
      }),
    );
    expect(propose.status).toBe(200);

    const nextLoop = await proposeHandler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: { ...headers, 'X-Loop-Id': 'next-loop' },
        body: JSON.stringify(proposePayload()),
      }),
    );
    expect(nextLoop.status).toBe(429);
  });

  it('rejects oversized bodies and overly long request text', async () => {
    const fetchImpl = (async () => chatResponse(JSON.stringify(validProposeOutput()))) as typeof fetch;
    const handler = createProposeHandler({
      env: TEST_ENV,
      fetchImpl,
      rateLimiter: createRateLimiter(),
    });

    const oversized = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: AUTH_HEADERS,
        body: 'x'.repeat(40_000),
      }),
    );
    expect(oversized.status).toBe(413);

    const longRequest = proposePayload();
    longRequest.request = 'a'.repeat(501);
    const tooLong = await handler(
      new Request('http://localhost/api/propose', {
        method: 'POST',
        headers: AUTH_HEADERS,
        body: JSON.stringify(longRequest),
      }),
    );
    expect(tooLong.status).toBe(400);
    const body = (await tooLong.json()) as { details?: string };
    expect(body.details).toMatch(/500/);
  });

  it('treats "keep the same height" as a jump-height constraint', () => {
    const paramSchema = canonicalParamSchema();
    const noHeightContract = validProposeOutput();
    noHeightContract.contracts = [
      { metric: 'successRate', spotId: 'long-gap', op: '>=', value: 0.8 },
    ];
    const result = validateProposeOutput(
      noHeightContract,
      paramSchema,
      'the jump feels too floaty, keep the same height',
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toMatch(/jump height/i);
    }
  });
});
