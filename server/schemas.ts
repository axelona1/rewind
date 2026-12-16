import { z } from 'zod';
import {
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  type MechanicsParamSpec,
} from '../src/engine/mechanics.js';

export const SPOT_IDS = ['late-gap', 'long-gap', 'low-ceiling', 'dash-gap'] as const;
export const PERSONA_IDS = ['novice', 'average', 'expert'] as const;
export const MAX_REQUEST_TEXT_LENGTH = 500;

const requestTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_REQUEST_TEXT_LENGTH, `request must be at most ${MAX_REQUEST_TEXT_LENGTH} characters`);

export const spotIdSchema = z.enum(SPOT_IDS);
export const personaSchema = z.enum(PERSONA_IDS);

export interface ParamSpec {
  name: string;
  description: string;
  min: number;
  max: number;
  default: number;
  step?: number;
  integer?: boolean;
}

export const paramSpecSchema = z
  .object({
    name: z.string().trim().min(1),
    description: z.string().trim().min(1),
    min: z.number().finite(),
    max: z.number().finite(),
    default: z.number().finite(),
    step: z.number().finite().positive().optional(),
    integer: z.boolean().optional(),
  })
  .superRefine((spec, ctx) => {
    if (spec.min > spec.max) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'min must be <= max' });
    }
    if (spec.default < spec.min || spec.default > spec.max) {
      ctx.addIssue({
        code: 'custom',
        path: ['default'],
        message: 'default must be within min..max',
      });
    }
  });

const paramSpecArraySchema = z
  .array(paramSpecSchema)
  .min(1)
  .superRefine((specs, ctx) => {
    const seen = new Set<string>();
    specs.forEach((spec, index) => {
      if (seen.has(spec.name)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'name'],
          message: `duplicate parameter "${spec.name}"`,
        });
      }
      seen.add(spec.name);
    });
  });

const paramSpecRecordEntrySchema = z.object({
  description: z.string().trim().min(1),
  min: z.number().finite(),
  max: z.number().finite(),
  default: z.number().finite(),
  step: z.number().finite().positive().optional(),
  integer: z.boolean().optional(),
});

const paramSpecRecordSchema = z
  .record(z.string().trim().min(1), paramSpecRecordEntrySchema)
  .refine((record) => Object.keys(record).length > 0, {
    message: 'paramSchema must not be empty',
  });

export const paramSchemaInputSchema = z.union([paramSpecArraySchema, paramSpecRecordSchema]);
export type ParamSchemaInput = z.infer<typeof paramSchemaInputSchema>;

export function normalizeParamSchema(input: ParamSchemaInput): ParamSpec[] {
  if (Array.isArray(input)) {
    return input.map((spec) => ({ ...spec }));
  }
  return Object.entries(input).map(([name, spec]) => ({ name, ...spec }));
}

/** Canonical ranges straight from the engine's MechanicsParams table. */
export function canonicalParamSchema(): ParamSpec[] {
  return MECHANICS_PARAM_KEYS.map((key) => {
    const spec: MechanicsParamSpec = MECHANICS_PARAMS[key];
    return {
      name: key,
      description: spec.description,
      min: spec.min,
      max: spec.max,
      default: spec.default,
      step: spec.step,
      integer: spec.integer === true,
    };
  });
}

export const mechanicsParamsSchema = z.object({
  gravityUp: z.number().finite(),
  gravityDown: z.number().finite(),
  jumpVelocity: z.number().finite(),
  jumpCut: z.number().finite(),
  apexHangFrames: z.number().finite(),
  coyoteFrames: z.number().finite(),
  jumpBufferFrames: z.number().finite(),
  airControl: z.number().finite(),
  runAccel: z.number().finite(),
  runFriction: z.number().finite(),
  maxFallSpeed: z.number().finite(),
  dashDistance: z.number().finite(),
  dashFrames: z.number().finite(),
});

const stringOrStringArraySchema = z.union([z.string(), z.array(z.string())]);

export const diagnoseInputSchema = z.object({
  request: requestTextSchema,
  spotId: spotIdSchema,
  cause: z.string().trim().min(1),
  measuredFacts: stringOrStringArraySchema,
  eventSummary: z.union([
    z.string(),
    z.array(z.string()),
    z.record(z.string(), z.unknown()),
  ]),
  params: mechanicsParamsSchema,
  shortPrompt: z.boolean().optional(),
});
export type DiagnoseInput = z.infer<typeof diagnoseInputSchema>;

export const proposeInputSchema = z.object({
  request: requestTextSchema,
  diagnosis: z.string().trim().min(1),
  params: mechanicsParamsSchema,
  paramSchema: paramSchemaInputSchema,
  spotId: spotIdSchema,
  baselineMetrics: z.unknown(),
  shortPrompt: z.boolean().optional(),
});
export type ProposeInput = z.infer<typeof proposeInputSchema>;

export const tuneDirectionSchema = z.enum(['up', 'down']);

export const tuneSpecSchema = z
  .object({
    param: z.string().trim().min(1),
    direction: tuneDirectionSchema,
    min: z.number().finite(),
    max: z.number().finite(),
  })
  .superRefine((tune, ctx) => {
    if (tune.min > tune.max) {
      ctx.addIssue({
        code: 'custom',
        path: ['min'],
        message: 'tune min must be <= max',
      });
    }
  });

const previousPatchSchema = z.object({
  name: z.string().trim().min(1),
  changes: z.record(z.string(), z.number().finite()),
  rationale: z.string().trim().min(1),
  tune: tuneSpecSchema.optional(),
});

export const refineInputSchema = z.object({
  request: requestTextSchema,
  previousPatches: z.array(previousPatchSchema).min(1),
  results: z.union([z.array(z.unknown()).min(1), z.record(z.string(), z.unknown())]),
  round: z.number().int().min(1),
  paramSchema: paramSchemaInputSchema.optional(),
  baselineMetrics: z.unknown().optional(),
  shortPrompt: z.boolean().optional(),
});
export type RefineInput = z.infer<typeof refineInputSchema>;

export const diagnoseOutputSchema = z.object({
  diagnosis: z.string().trim().min(1),
  feelTerms: z.array(z.string().trim().min(1)),
});
export type DiagnoseOutput = z.infer<typeof diagnoseOutputSchema>;

export const contractMetricSchema = z.enum([
  'maxJumpHeight',
  'successRate',
  'timingWindow',
  'timeToLand',
]);
export const contractOpSchema = z.enum(['>=', '<=', 'within', 'maxDrop']);

export const contractSchema = z
  .object({
    metric: contractMetricSchema,
    spotId: spotIdSchema.optional(),
    persona: personaSchema.optional(),
    op: contractOpSchema,
    value: z.number().finite(),
    tolerance: z.number().finite().nonnegative().optional(),
  })
  .superRefine((contract, ctx) => {
    if (contract.op === 'within' && contract.tolerance === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['tolerance'],
        message: 'tolerance is required when op is "within"',
      });
    }
    if (contract.metric === 'successRate' && (contract.value < 0 || contract.value > 1)) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'successRate value must be a fraction between 0 and 1',
      });
    }
    if (contract.op === 'maxDrop' && (contract.value < 0 || contract.value > 1)) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'maxDrop value must be a fraction between 0 and 1',
      });
    }
    if (
      (contract.metric === 'maxJumpHeight' ||
        contract.metric === 'timingWindow' ||
        contract.metric === 'timeToLand') &&
      contract.value < 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: `${contract.metric} value must be >= 0`,
      });
    }
  });
export type Contract = z.infer<typeof contractSchema>;

export const patchSchema = z.object({
  name: z.string().trim().min(1),
  changes: z.record(z.string(), z.number().finite()),
  rationale: z.string().trim().min(1),
  tune: tuneSpecSchema.optional(),
});
export type Patch = z.infer<typeof patchSchema>;

export const proposeOutputSchema = z.object({
  patches: z.array(patchSchema).length(3),
  contracts: z.array(contractSchema).min(1),
  patchNotes: z.string().trim().min(1),
});
export type ProposeOutput = z.infer<typeof proposeOutputSchema>;

export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; error: string };

export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'response';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

export function validateDiagnoseOutput(value: unknown): ValidationResult<DiagnoseOutput> {
  const parsed = diagnoseOutputSchema.safeParse(value);
  if (!parsed.success) {
    return { success: false, error: formatZodIssues(parsed.error) };
  }
  return { success: true, data: parsed.data };
}

export interface RequestConstraints {
  lockJumpHeight: boolean;
  floaty: boolean;
  heavy: boolean;
  lateJumpsUnfair: boolean;
  hardButFair: boolean;
  namedPersona: (typeof PERSONA_IDS)[number] | null;
  successBand: { lower: number; upper: number } | null;
}

export interface BaselineMetricsSummary {
  maxJumpHeight?: number;
  timeToLand?: number;
  timingWindowWidth?: number;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Pull the baseline values needed by feel-contract checks from the client payload. */
export function extractBaselineMetrics(value: unknown): BaselineMetricsSummary {
  if (!isRecord(value)) {
    return {};
  }
  const average =
    isRecord(value.personas) && isRecord(value.personas.average)
      ? value.personas.average
      : null;

  const maxJumpHeight = finiteNumber(value.maxJumpHeight) ?? finiteNumber(average?.maxJumpHeight);
  const timeToLand = finiteNumber(value.timeToLand) ?? finiteNumber(average?.timeToLand);

  let timingWindowWidth: number | undefined;
  const windowValue = value.timingWindow ?? average?.timingWindow;
  if (typeof windowValue === 'number') {
    timingWindowWidth = finiteNumber(windowValue);
  } else if (isRecord(windowValue)) {
    timingWindowWidth = finiteNumber(windowValue.width);
  }

  return { maxJumpHeight, timeToLand, timingWindowWidth };
}

function parseSuccessBand(request: string): { lower: number; upper: number } | null {
  const match = request.match(
    /(\d+(?:\.\d+)?)\s*%?\s*(?:-|–|—|to|and)\s*(\d+(?:\.\d+)?)\s*%/i,
  );
  if (!match) {
    return null;
  }
  let lower = Number(match[1]);
  let upper = Number(match[2]);
  if (!Number.isFinite(lower) || !Number.isFinite(upper)) {
    return null;
  }
  if (lower > 1 || upper > 1) {
    lower /= 100;
    upper /= 100;
  }
  if (lower < 0 || upper > 1 || lower >= upper) {
    return null;
  }
  return { lower, upper };
}

function detectNamedPersona(request: string): (typeof PERSONA_IDS)[number] | null {
  if (/\bnovice\b|\bbeginner\b|\bprincipiante\b/i.test(request)) {
    return 'novice';
  }
  if (/\bexpert\b|\badvanced\b|\bexperto\b/i.test(request)) {
    return 'expert';
  }
  if (/\baverage\b|\bpromedio\b/i.test(request)) {
    return 'average';
  }
  return null;
}

/** Detect plain-language constraints that must be represented as contracts. */
export function detectRequestConstraints(request: string): RequestConstraints {
  const lockJumpHeight =
    /(?:don'?t|do not|without|never|keep|preserve|no)\b[^.!?\n]{0,50}\b(?:jump\s*height|height\s+of\s+(?:the\s+)?jump)/i.test(
      request,
    ) ||
    /(?:keep|preserve|maintain)\b[^.!?\n]{0,50}\bheight\b/i.test(request) ||
    /\bsame\s+(?:jump\s+)?height\b/i.test(request) ||
    /(?:jump\s*height)[^.!?\n]{0,30}\b(?:unchanged|the\s+same|stay|remain)\b/i.test(request) ||
    /(?:sin|no)\s+(?:cambiar|aumentar|modificar|tocar|subir)[^.!?\n]{0,50}\b(?:altura|salto)/i.test(
      request,
    ) ||
    /(?:mantener|conservar)\s+la\s+altura/i.test(request);
  const floaty = /\bfloat(?:y|iness|ier)\b|\bfloating\b|\bflotante\b/i.test(request);
  const heavy = /\bheavy\b|\bheavier\b|\bweighty\b|\bpesad[oa]\b/i.test(request);
  const lateJumpsUnfair =
    (/\blate\s+jumps?\b/i.test(request) && /\bunfair\b|\bfrustrat/i.test(request)) ||
    (/salt(?:ar|os?)\s+tarde/i.test(request) && /\binjust/i.test(request));
  const hardButFair =
    /\bhard\s+but\s+fair\b/i.test(request) || /dif[íi]cil\s+pero\s+just/i.test(request);
  const namedPersona = detectNamedPersona(request);
  const successBand = hardButFair ? parseSuccessBand(request) : null;

  return {
    lockJumpHeight,
    floaty,
    heavy,
    lateJumpsUnfair,
    hardButFair,
    namedPersona,
    successBand,
  };
}

function hasTimeToLandDrop(
  contracts: readonly Contract[],
  baselineTimeToLand: number | undefined,
): boolean {
  const target = baselineTimeToLand !== undefined ? baselineTimeToLand * 0.9 : null;
  return contracts.some((contract) => {
    if (contract.metric !== 'timeToLand') {
      return false;
    }
    if (target === null) {
      return contract.op === '<=' || contract.op === 'within';
    }
    if (contract.op === '<=') {
      return contract.value <= target + 1e-6;
    }
    if (contract.op === 'within') {
      return contract.value + (contract.tolerance ?? 0) <= target + 1e-6;
    }
    return false;
  });
}

function hasTimeToLandIncrease(
  contracts: readonly Contract[],
  baselineTimeToLand: number | undefined,
): boolean {
  return contracts.some((contract) => {
    if (contract.metric !== 'timeToLand') {
      return false;
    }
    if (baselineTimeToLand === undefined) {
      return contract.op === '>=' || contract.op === 'within';
    }
    if (contract.op === '>=') {
      return contract.value > baselineTimeToLand + 1e-6;
    }
    if (contract.op === 'within') {
      return contract.value - (contract.tolerance ?? 0) > baselineTimeToLand + 1e-6;
    }
    return false;
  });
}

function hasHeightWithinTwoPx(
  contracts: readonly Contract[],
  baselineHeight: number | undefined,
): boolean {
  const heightContracts = contracts.filter((contract) => contract.metric === 'maxJumpHeight');
  const withinOk = heightContracts.some((contract) => {
    if (contract.op !== 'within') {
      return false;
    }
    const tolerance = contract.tolerance ?? 0;
    if (tolerance > 2 + 1e-6) {
      return false;
    }
    if (baselineHeight === undefined) {
      return true;
    }
    return Math.abs(contract.value - baselineHeight) + tolerance <= 2 + 1e-6;
  });
  if (withinOk) {
    return true;
  }
  const lowers = heightContracts.filter((contract) => contract.op === '>=');
  const uppers = heightContracts.filter((contract) => contract.op === '<=');
  if (lowers.length === 0 || uppers.length === 0) {
    return false;
  }
  const lower = Math.max(...lowers.map((contract) => contract.value));
  const upper = Math.min(...uppers.map((contract) => contract.value));
  if (upper < lower) {
    return false;
  }
  if (baselineHeight === undefined) {
    return upper - lower <= 4 + 1e-6;
  }
  return (
    lower >= baselineHeight - 2 - 1e-6 &&
    upper <= baselineHeight + 2 + 1e-6 &&
    lower <= baselineHeight + 1e-6 &&
    upper >= baselineHeight - 1e-6
  );
}

function hasTimingWindowGrowth(
  contracts: readonly Contract[],
  baselineWidth: number | undefined,
): boolean {
  return contracts.some((contract) => {
    if (contract.metric !== 'timingWindow') {
      return false;
    }
    if (baselineWidth === undefined) {
      return contract.op === '>=' || contract.op === 'within';
    }
    if (contract.op === '>=') {
      return contract.value > baselineWidth + 1e-6;
    }
    if (contract.op === 'within') {
      return contract.value - (contract.tolerance ?? 0) > baselineWidth + 1e-6;
    }
    return false;
  });
}

function hasSuccessRateBand(
  contracts: readonly Contract[],
  persona: (typeof PERSONA_IDS)[number],
  requireExplicitPersona: boolean,
  band: { lower: number; upper: number } | null,
): boolean {
  const matching = contracts.filter(
    (contract) =>
      contract.metric === 'successRate' &&
      (contract.persona === persona ||
        (!requireExplicitPersona && contract.persona === undefined)),
  );
  if (matching.length === 0) {
    return false;
  }

  let lower: number | null = null;
  let upper: number | null = null;
  for (const contract of matching) {
    if (contract.op === '>=') {
      lower = lower === null ? contract.value : Math.max(lower, contract.value);
    } else if (contract.op === '<=') {
      upper = upper === null ? contract.value : Math.min(upper, contract.value);
    } else if (contract.op === 'within') {
      const tolerance = contract.tolerance ?? 0;
      const lo = contract.value - tolerance;
      const hi = contract.value + tolerance;
      lower = lower === null ? lo : Math.max(lower, lo);
      upper = upper === null ? hi : Math.min(upper, hi);
    }
  }
  if (lower === null || upper === null || lower >= upper - 1e-9) {
    return false;
  }
  if (band) {
    if (Math.abs(lower - band.lower) > 0.05 || Math.abs(upper - band.upper) > 0.05) {
      return false;
    }
  }
  return true;
}

export function checkConstraintContracts(
  contracts: readonly Contract[],
  constraints: RequestConstraints,
  baseline: BaselineMetricsSummary = {},
): string[] {
  const errors: string[] = [];
  if (constraints.lockJumpHeight) {
    const heightContracts = contracts.filter((contract) => contract.metric === 'maxJumpHeight');
    const hasWithin = heightContracts.some((contract) => contract.op === 'within');
    const hasLower = heightContracts.some((contract) => contract.op === '>=');
    const hasUpper = heightContracts.some((contract) => contract.op === '<=');
    if (!hasWithin && !(hasLower && hasUpper)) {
      errors.push(
        'The user asked not to change jump height: contracts must include a maxJumpHeight contract (prefer op "within" with a small tolerance around the baseline jump height).',
      );
    }
  }
  if (constraints.floaty) {
    if (!hasTimeToLandDrop(contracts, baseline.timeToLand)) {
      const targetText =
        baseline.timeToLand !== undefined
          ? ` (baseline ${baseline.timeToLand} -> value <= ${(
              baseline.timeToLand * 0.9
            ).toFixed(2)})`
          : '';
      errors.push(
        `The request says the jump feels floaty: contracts must include a timeToLand contract proving airtime drops by at least 10%${targetText} (op "<=", or "within" whose upper bound is <= 90% of baseline).`,
      );
    }
    if (constraints.lockJumpHeight && !hasHeightWithinTwoPx(contracts, baseline.maxJumpHeight)) {
      const baselineText =
        baseline.maxJumpHeight !== undefined ? ` around baseline ${baseline.maxJumpHeight}` : '';
      errors.push(
        `The request says floaty and asks to keep the jump height: contracts must keep maxJumpHeight within ±2 px${baselineText} (prefer op "within" with tolerance <= 2 at the baseline height).`,
      );
    }
  }
  if (constraints.heavy && !hasTimeToLandIncrease(contracts, baseline.timeToLand)) {
    const baselineText =
      baseline.timeToLand !== undefined ? ` (must be > baseline ${baseline.timeToLand})` : '';
    errors.push(
      `The request says the jump feels heavy: contracts must include a timeToLand contract proving airtime increases${baselineText} (op ">=" above baseline).`,
    );
  }
  if (constraints.lateJumpsUnfair && !hasTimingWindowGrowth(contracts, baseline.timingWindowWidth)) {
    const baselineText =
      baseline.timingWindowWidth !== undefined
        ? ` (must be > baseline width ${baseline.timingWindowWidth})`
        : '';
    errors.push(
      `The request says late jumps feel unfair: contracts must include a timingWindow contract proving the late side of the timing window grows${baselineText} (op ">=" above baseline width).`,
    );
  }
  if (constraints.hardButFair) {
    const persona = constraints.namedPersona ?? 'average';
    const requireExplicit = constraints.namedPersona !== null;
    if (!hasSuccessRateBand(contracts, persona, requireExplicit, constraints.successBand)) {
      const bandText = constraints.successBand
        ? ` ${constraints.successBand.lower}..${constraints.successBand.upper}`
        : '';
      errors.push(
        `The request says hard but fair: contracts must include a successRate band (both >= and <=) for persona "${persona}"${bandText}.`,
      );
    }
  }
  return errors;
}

/**
 * Validate a propose/refine response, including parameter names/ranges and
 * user-stated constraints. Never clamps values; any violation is an error.
 */
export function validateProposeOutput(
  value: unknown,
  paramSchema: readonly ParamSpec[],
  request: string,
  baselineMetrics?: unknown,
): ValidationResult<ProposeOutput> {
  const parsed = proposeOutputSchema.safeParse(value);
  if (!parsed.success) {
    return { success: false, error: formatZodIssues(parsed.error) };
  }

  const errors: string[] = [];
  const specs = new Map(paramSchema.map((spec) => [spec.name, spec]));

  parsed.data.patches.forEach((patch, patchIndex) => {
    const entries = Object.entries(patch.changes);
    if (entries.length === 0 && !patch.tune) {
      errors.push(`patches.${patchIndex}.changes: at least one parameter must change`);
    }
    for (const [name, paramValue] of entries) {
      const spec = specs.get(name);
      if (!spec) {
        errors.push(`patches.${patchIndex}.changes.${name}: unknown parameter`);
        continue;
      }
      if (!Number.isFinite(paramValue)) {
        errors.push(`patches.${patchIndex}.changes.${name}: value must be finite`);
        continue;
      }
      if (paramValue < spec.min || paramValue > spec.max) {
        errors.push(
          `patches.${patchIndex}.changes.${name}: ${paramValue} is outside allowed range ${spec.min}..${spec.max}`,
        );
        continue;
      }
      if (spec.integer && !Number.isInteger(paramValue)) {
        errors.push(`patches.${patchIndex}.changes.${name}: must be an integer`);
      }
    }

    if (patch.tune) {
      const { param, min, max } = patch.tune;
      const spec = specs.get(param);
      if (!spec) {
        errors.push(`patches.${patchIndex}.tune.param: unknown parameter`);
      } else {
        if (min < spec.min || min > spec.max) {
          errors.push(
            `patches.${patchIndex}.tune.min: ${min} is outside allowed range ${spec.min}..${spec.max}`,
          );
        }
        if (max < spec.min || max > spec.max) {
          errors.push(
            `patches.${patchIndex}.tune.max: ${max} is outside allowed range ${spec.min}..${spec.max}`,
          );
        }
        if (spec.integer) {
          if (!Number.isInteger(min)) {
            errors.push(`patches.${patchIndex}.tune.min: must be an integer`);
          }
          if (!Number.isInteger(max)) {
            errors.push(`patches.${patchIndex}.tune.max: must be an integer`);
          }
        }
      }
    }
  });

  errors.push(
    ...checkConstraintContracts(
      parsed.data.contracts,
      detectRequestConstraints(request),
      extractBaselineMetrics(baselineMetrics),
    ),
  );

  if (errors.length > 0) {
    return { success: false, error: errors.join('; ') };
  }

  return { success: true, data: parsed.data };
}
