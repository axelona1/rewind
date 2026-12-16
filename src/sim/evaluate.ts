import {
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  type MechanicsParamKey,
  type MechanicsParamSpec,
  type MechanicsParams,
  type SpotId,
} from '../engine';
import { PERSONA_IDS, type PersonaId } from './personas';
import type { TuneSearchResult } from './tune';
import type { GhostMetrics } from './types';

export type ContractMetric = 'maxJumpHeight' | 'successRate' | 'timingWindow' | 'timeToLand';
export type ContractOp = '>=' | '<=' | 'within' | 'maxDrop';
export type TuneDirection = 'up' | 'down';

export interface PatchTuneSpec {
  param: string;
  direction: TuneDirection;
  min: number;
  max: number;
}

export interface FixContract {
  metric: ContractMetric;
  spotId?: SpotId;
  persona?: PersonaId;
  op: ContractOp;
  value: number;
  tolerance?: number;
}

export interface FixPatch {
  name: string;
  changes: Record<string, number>;
  rationale: string;
  tune?: PatchTuneSpec;
}

export interface FixProposal {
  patches: FixPatch[];
  contracts: FixContract[];
  patchNotes: string;
}

export interface ContractEvaluation {
  contract: FixContract;
  passed: boolean;
  /** Candidate metric value (or the measured drop for maxDrop). */
  actual: number | null;
  label: string;
  actualText: string;
  detail: string;
}

export interface RegressionCheck {
  testId: string;
  label: string;
  spotId: SpotId | null;
  spotBefore: number | null;
  spotAfter: number | null;
  replayBefore: number;
  replayAfter: number;
  exactBefore: boolean;
  exactAfter: boolean;
  drop: number;
  passed: boolean;
  /** True when this saved test is on the death spot the request targets (judged by contracts only). */
  targetSpot: boolean;
  /** 'real' for an imported human death, 'synthetic' for local/synthetic saved runs. */
  origin: 'real' | 'synthetic';
  message: string;
}

export interface PatchEvaluation {
  patch: FixPatch;
  params: MechanicsParams;
  patchNotes: string;
  personaMetrics: Record<PersonaId, GhostMetrics>;
  averageSuccess: number;
  /** Sum of |new - old| / (max - min) over the params the patch changes. */
  changeSize: number;
  contracts: ContractEvaluation[];
  regressions: RegressionCheck[];
  passed: boolean;
  /** Local bisection summary when the patch marked a param as tune. */
  tune?: TuneSearchResult;
  /** Ghost simulations executed for this patch candidate (excludes baseline). */
  simulatedGhosts: number;
}

const EPSILON = 1e-9;

export function metricsKey(spotId: SpotId, persona: PersonaId): string {
  return `${spotId}:${persona}`;
}

export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function formatContractLabel(contract: FixContract): string {
  const scope = `${contract.spotId ? ` @ ${contract.spotId}` : ''}${
    contract.persona ? ` (${contract.persona})` : ''
  }`;
  if (contract.op === 'within') {
    return `${contract.metric}${scope} within ${formatNumber(contract.value)} ± ${formatNumber(
      contract.tolerance ?? 0,
    )}`;
  }
  return `${contract.metric}${scope} ${contract.op} ${formatNumber(contract.value)}`;
}

function formatMetricValue(metric: ContractMetric, value: number): string {
  if (metric === 'successRate') {
    return formatPercent(value);
  }
  if (metric === 'maxJumpHeight') {
    return `${formatNumber(Number(value.toFixed(2)))} px`;
  }
  return `${formatNumber(Number(value.toFixed(2)))} frames`;
}

/** Validate and apply a Nexus patch on top of the supplied params. Never clamps. */
export function applyPatchParams(
  base: MechanicsParams,
  changes: Record<string, number>,
): MechanicsParams {
  const next: MechanicsParams = { ...base };

  for (const [key, value] of Object.entries(changes)) {
    if (!(key in MECHANICS_PARAMS)) {
      throw new Error(`Patch changes unknown parameter "${key}"`);
    }
    const paramKey = key as MechanicsParamKey;
    const spec = MECHANICS_PARAMS[paramKey] as MechanicsParamSpec;
    if (!Number.isFinite(value)) {
      throw new Error(`Patch value for "${key}" must be finite`);
    }
    if (value < spec.min || value > spec.max) {
      throw new Error(`Patch value for "${key}" (${value}) is outside ${spec.min}..${spec.max}`);
    }
    if (spec.integer && !Number.isInteger(value)) {
      throw new Error(`Patch value for "${key}" must be an integer`);
    }
    next[paramKey] = value;
  }

  return next;
}

/**
 * Size of a patch: sum of |new - old| / (max - min) over the changed params.
 * Smaller means a gentler change from the current params.
 */
export function patchChangeSize(
  base: MechanicsParams,
  changes: Record<string, number>,
): number {
  let total = 0;
  for (const [key, value] of Object.entries(changes)) {
    if (!(key in MECHANICS_PARAMS)) {
      throw new Error(`Patch changes unknown parameter "${key}"`);
    }
    const paramKey = key as MechanicsParamKey;
    const spec = MECHANICS_PARAMS[paramKey] as MechanicsParamSpec;
    const oldValue = base[paramKey];
    if (value === oldValue) {
      continue;
    }
    const span = spec.max - spec.min;
    if (span > 0) {
      total += Math.abs(value - oldValue) / span;
    }
  }
  return total;
}

export function paramSchemaForNexus() {
  return MECHANICS_PARAM_KEYS.map((key) => {
    const spec = MECHANICS_PARAMS[key] as MechanicsParamSpec;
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

export function averagePersonaSuccess(
  personaMetrics: Record<PersonaId, GhostMetrics>,
): number {
  let total = 0;
  for (const persona of PERSONA_IDS) {
    total += personaMetrics[persona]?.successRate ?? 0;
  }
  return total / PERSONA_IDS.length;
}

type MetricsLookup = (spotId: SpotId, persona: PersonaId) => GhostMetrics | undefined;

function availablePersonas(spotId: SpotId, get: MetricsLookup): PersonaId[] {
  return PERSONA_IDS.filter((persona) => get(spotId, persona) !== undefined);
}

function personasForContract(
  contract: FixContract,
  spotId: SpotId,
  get: MetricsLookup,
): PersonaId[] {
  if (contract.persona) {
    return get(spotId, contract.persona) ? [contract.persona] : [];
  }
  return availablePersonas(spotId, get);
}

function resolveMetric(
  contract: FixContract,
  spotId: SpotId,
  get: MetricsLookup,
): number | null {
  const personas = personasForContract(contract, spotId, get);
  if (personas.length === 0) {
    return null;
  }
  const metrics = personas.map((persona) => get(spotId, persona) as GhostMetrics);

  switch (contract.metric) {
    case 'maxJumpHeight':
      return Math.max(...metrics.map((metric) => metric.maxJumpHeight));
    case 'successRate': {
      const total = metrics.reduce((sum, metric) => sum + metric.successRate, 0);
      return total / metrics.length;
    }
    case 'timingWindow': {
      const preferred =
        metrics.find((metric) => metric.persona === 'average') ?? metrics[0];
      return preferred.timingWindow.width;
    }
    case 'timeToLand': {
      const total = metrics.reduce((sum, metric) => sum + metric.timeToLand, 0);
      return total / metrics.length;
    }
    default:
      return null;
  }
}

function evaluateOneContract(
  contract: FixContract,
  deathSpotId: SpotId,
  getCandidate: MetricsLookup,
  getBaseline: MetricsLookup,
): ContractEvaluation {
  const spotId = contract.spotId ?? deathSpotId;
  const label = formatContractLabel(contract);
  const candidateValue = resolveMetric(contract, spotId, getCandidate);

  if (candidateValue === null) {
    return {
      contract,
      passed: false,
      actual: null,
      label,
      actualText: 'unavailable',
      detail: `no simulation metrics for ${spotId}`,
    };
  }

  if (contract.op === 'maxDrop') {
    const baselineValue = resolveMetric(contract, spotId, getBaseline);
    if (baselineValue === null) {
      return {
        contract,
        passed: false,
        actual: null,
        label,
        actualText: 'unavailable',
        detail: `no baseline metrics for ${spotId}`,
      };
    }

    const drop = baselineValue - candidateValue;
    const passed = drop <= contract.value + EPSILON;
    const actualText =
      contract.metric === 'successRate'
        ? `${formatPercent(baselineValue)} → ${formatPercent(candidateValue)} (drop ${(
            drop * 100
          ).toFixed(1)} pts)`
        : `${formatMetricValue(contract.metric, baselineValue)} → ${formatMetricValue(
            contract.metric,
            candidateValue,
          )} (drop ${formatNumber(Number(drop.toFixed(2)))})`;
    const detail = passed
      ? `drop within ${contract.metric === 'successRate' ? `${(contract.value * 100).toFixed(1)} pts` : formatNumber(contract.value)}`
      : `drop exceeds ${contract.metric === 'successRate' ? `${(contract.value * 100).toFixed(1)} pts` : formatNumber(contract.value)}`;

    return {
      contract,
      passed,
      actual: drop,
      label,
      actualText,
      detail,
    };
  }

  const actualText = formatMetricValue(contract.metric, candidateValue);
  let passed = false;
  let detail = '';

  if (contract.op === 'within') {
    const tolerance = contract.tolerance ?? 0;
    const diff = Math.abs(candidateValue - contract.value);
    passed = diff <= tolerance + EPSILON;
    detail = passed
      ? `within ± ${formatNumber(tolerance)}`
      : `off by ${formatMetricValue(contract.metric, diff)} (allowed ± ${formatNumber(tolerance)})`;
  } else if (contract.op === '>=') {
    passed = candidateValue >= contract.value - EPSILON;
    detail = passed
      ? `meets >= ${formatMetricValue(contract.metric, contract.value)}`
      : `needs >= ${formatMetricValue(contract.metric, contract.value)}, got ${actualText}`;
  } else {
    passed = candidateValue <= contract.value + EPSILON;
    detail = passed
      ? `meets <= ${formatMetricValue(contract.metric, contract.value)}`
      : `needs <= ${formatMetricValue(contract.metric, contract.value)}, got ${actualText}`;
  }

  return {
    contract,
    passed,
    actual: candidateValue,
    label,
    actualText,
    detail,
  };
}

export function evaluateContracts(
  contracts: readonly FixContract[],
  deathSpotId: SpotId,
  getCandidate: MetricsLookup,
  getBaseline: MetricsLookup,
): ContractEvaluation[] {
  return contracts.map((contract) =>
    evaluateOneContract(contract, deathSpotId, getCandidate, getBaseline),
  );
}

export function failedCheckCount(evaluation: PatchEvaluation): number {
  return (
    evaluation.contracts.filter((contract) => !contract.passed).length +
    evaluation.regressions.filter((regression) => !regression.passed).length
  );
}

/**
 * Pick the patch to apply. Among patches that pass every contract and
 * regression check, the smallest change from the current params wins;
 * average-persona success is only a tie-breaker. If none passes, return the
 * closest failure (fewest failed checks, then smallest change).
 */
export function selectBestEvaluation(
  evaluations: readonly PatchEvaluation[],
): PatchEvaluation | null {
  if (evaluations.length === 0) {
    return null;
  }

  const passing = evaluations.filter((evaluation) => evaluation.passed);
  const hasPassing = passing.length > 0;
  const pool = hasPassing ? passing : [...evaluations];
  const order = new Map(evaluations.map((evaluation, index) => [evaluation, index]));

  return [...pool].sort((a, b) => {
    if (!hasPassing) {
      const failedDiff = failedCheckCount(a) - failedCheckCount(b);
      if (failedDiff !== 0) {
        return failedDiff;
      }
    }
    const sizeDiff = a.changeSize - b.changeSize;
    if (Math.abs(sizeDiff) > EPSILON) {
      return sizeDiff;
    }
    if (Math.abs(b.averageSuccess - a.averageSuccess) > EPSILON) {
      return b.averageSuccess - a.averageSuccess;
    }
    const failedDiff = failedCheckCount(a) - failedCheckCount(b);
    if (failedDiff !== 0) {
      return failedDiff;
    }
    return (order.get(a) ?? 0) - (order.get(b) ?? 0);
  })[0] as PatchEvaluation;
}
