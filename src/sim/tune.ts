import {
  MECHANICS_PARAMS,
  type MechanicsParamKey,
  type MechanicsParamSpec,
  type MechanicsParams,
  type SpotId,
} from '../engine';
import type {
  ContractMetric,
  FixContract,
  FixPatch,
  PatchTuneSpec,
  TuneDirection,
} from './evaluate';
import type { PersonaId } from './personas';
import type { GhostMetrics } from './types';

export const TUNE_MAX_STEPS = 8;
export const TUNE_GHOST_COUNT = 300;

export interface TuneTarget {
  spotId: SpotId;
  metric: ContractMetric;
  persona: PersonaId;
  lower: number | null;
  upper: number | null;
}

export interface TuneSearchResult {
  param: string;
  direction: TuneDirection;
  min: number;
  max: number;
  value: number;
  steps: number;
  metric: ContractMetric;
  persona: PersonaId;
  insideBand: boolean;
  distance: number;
}

export interface BisectTuneArgs {
  tune: PatchTuneSpec;
  target: TuneTarget;
  baseValue: number;
  /** Baseline metric value for the target persona/metric, used to orient the search. */
  baselineMetric?: number;
  measure: (value: number) => Promise<number>;
  maxSteps?: number;
}

export interface ResolvePatchTuneArgs {
  patch: FixPatch;
  contracts: readonly FixContract[];
  deathSpotId: SpotId;
  baseParams: MechanicsParams;
  baseMetrics: (spotId: SpotId, persona: PersonaId) => GhostMetrics | undefined;
  measureTrial: (
    spotId: SpotId,
    params: MechanicsParams,
    persona: PersonaId,
    n: number,
    seed: number,
  ) => Promise<GhostMetrics>;
  n?: number;
  seed?: number;
  onSearchStep?: (simulatedGhosts: number) => void;
}

const EPSILON = 1e-9;

function boundsFor(
  contracts: readonly FixContract[],
  metric: ContractMetric,
  persona: PersonaId,
): { lower: number | null; upper: number | null } | null {
  let lower: number | null = null;
  let upper: number | null = null;

  for (const contract of contracts) {
    if (contract.metric !== metric) {
      continue;
    }
    if ((contract.persona ?? 'average') !== persona) {
      continue;
    }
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

  if (lower === null && upper === null) {
    return null;
  }
  return { lower, upper };
}

function targetForMetric(
  contracts: readonly FixContract[],
  metric: ContractMetric,
  deathSpotId: SpotId,
): TuneTarget | null {
  const onMetric = contracts.filter(
    (contract) =>
      contract.metric === metric &&
      contract.op !== 'maxDrop' &&
      (contract.spotId ?? deathSpotId) === deathSpotId,
  );
  if (onMetric.length === 0) {
    return null;
  }

  const explicitPersona = onMetric.find((contract) => contract.persona)?.persona;
  const personas: PersonaId[] = [];
  if (explicitPersona) {
    personas.push(explicitPersona);
  }
  if (!personas.includes('average')) {
    personas.push('average');
  }

  for (const persona of personas) {
    const bounds = boundsFor(onMetric, metric, persona);
    if (bounds) {
      return { spotId: deathSpotId, metric, persona, ...bounds };
    }
  }
  return null;
}

/**
 * Find the contract band on the death spot that a tune search should hit.
 * Prefers successRate contracts and the persona named in the contract (average by default).
 */
export function deriveTuneTarget(
  contracts: readonly FixContract[],
  deathSpotId: SpotId,
): TuneTarget | null {
  const metrics: ContractMetric[] = [
    'successRate',
    'maxJumpHeight',
    'timingWindow',
    'timeToLand',
  ];
  for (const metric of metrics) {
    const target = targetForMetric(contracts, metric, deathSpotId);
    if (target) {
      return target;
    }
  }
  return null;
}

export function resolveTuneMetric(metrics: GhostMetrics, metric: ContractMetric): number {
  switch (metric) {
    case 'maxJumpHeight':
      return metrics.maxJumpHeight;
    case 'successRate':
      return metrics.successRate;
    case 'timingWindow':
      return metrics.timingWindow.width;
    case 'timeToLand':
      return metrics.timeToLand;
    default:
      return 0;
  }
}

export function distanceToBand(value: number, target: TuneTarget): number {
  let distance = 0;
  if (target.lower !== null && value < target.lower) {
    distance = Math.max(distance, target.lower - value);
  }
  if (target.upper !== null && value > target.upper) {
    distance = Math.max(distance, value - target.upper);
  }
  return distance;
}

function classifyMetric(value: number, target: TuneTarget): 'below' | 'above' | 'inside' {
  if (target.lower !== null && value < target.lower - EPSILON) {
    return 'below';
  }
  if (target.upper !== null && value > target.upper + EPSILON) {
    return 'above';
  }
  return 'inside';
}

function normalizeTuneBounds(tune: PatchTuneSpec): {
  paramKey: MechanicsParamKey;
  spec: MechanicsParamSpec;
  lo: number;
  hi: number;
} {
  if (!(tune.param in MECHANICS_PARAMS)) {
    throw new Error(`Tune references unknown parameter "${tune.param}"`);
  }
  const paramKey = tune.param as MechanicsParamKey;
  const spec = MECHANICS_PARAMS[paramKey] as MechanicsParamSpec;
  let lo = Math.min(tune.min, tune.max);
  let hi = Math.max(tune.min, tune.max);
  lo = Math.max(spec.min, Math.min(spec.max, lo));
  hi = Math.max(spec.min, Math.min(spec.max, hi));

  if (spec.integer) {
    lo = Math.ceil(lo);
    hi = Math.floor(hi);
    if (lo > hi) {
      const fallback = Math.max(
        Math.ceil(spec.min),
        Math.min(Math.floor(spec.max), Math.round((lo + hi) / 2)),
      );
      lo = fallback;
      hi = fallback;
    }
  }

  return { paramKey, spec, lo, hi };
}

function sameValue(a: number, b: number, integer: boolean): boolean {
  return integer ? Math.round(a) === Math.round(b) : Math.abs(a - b) <= 1e-7;
}

/**
 * Bisection over a tuned parameter between min and max (at most 8 metric
 * simulations). Integer parameters only probe integer values, and every
 * candidate is clamped to the engine's allowed range. Stops as soon as a
 * value lands inside the contract band, otherwise returns the closest value.
 */
export async function bisectTuneParam(args: BisectTuneArgs): Promise<TuneSearchResult> {
  const { tune, target } = args;
  const { spec, lo: rawLo, hi: rawHi } = normalizeTuneBounds(tune);
  const integer = spec.integer === true;
  const maxSteps = Math.max(
    1,
    Math.min(TUNE_MAX_STEPS, Math.floor(args.maxSteps ?? TUNE_MAX_STEPS)),
  );
  let lo = rawLo;
  let hi = rawHi;
  let steps = 0;

  const clampCandidate = (value: number): number => {
    let next = Math.max(spec.min, Math.min(spec.max, value));
    if (integer) {
      next = Math.max(Math.ceil(spec.min), Math.min(Math.floor(spec.max), Math.round(next)));
    }
    return next;
  };

  const evaluated: Array<{ value: number; metric: number; distance: number }> = [];

  const record = async (rawValue: number) => {
    const value = clampCandidate(rawValue);
    const existing = evaluated.find((entry) => sameValue(entry.value, value, integer));
    if (existing) {
      return existing;
    }
    const metric = await args.measure(value);
    steps += 1;
    const entry = { value, metric, distance: distanceToBand(metric, target) };
    evaluated.push(entry);
    return entry;
  };

  const isInside = (entry: { distance: number }): boolean => entry.distance <= EPSILON;

  const pickBest = () => {
    let best = evaluated[0];
    for (const entry of evaluated) {
      if (entry.distance < best.distance - EPSILON) {
        best = entry;
      } else if (Math.abs(entry.distance - best.distance) <= EPSILON) {
        const entryDelta = Math.abs(entry.value - args.baseValue);
        const bestDelta = Math.abs(best.value - args.baseValue);
        if (entryDelta < bestDelta - EPSILON) {
          best = entry;
        }
      }
    }
    return best;
  };

  const finish = (entry: { value: number; distance: number }, inside: boolean): TuneSearchResult => ({
    param: tune.param,
    direction: tune.direction,
    min: tune.min,
    max: tune.max,
    value: entry.value,
    steps,
    metric: target.metric,
    persona: target.persona,
    insideBand: inside,
    distance: entry.distance,
  });

  const midpoint = (a: number, b: number): number => (integer ? Math.floor((a + b) / 2) : (a + b) / 2);

  if (rawLo === rawHi) {
    const only = await record(rawLo);
    return finish(only, isInside(only));
  }

  const first = await record(midpoint(lo, hi));
  if (isInside(first)) {
    return finish(first, true);
  }
  if (steps >= maxSteps) {
    return finish(pickBest(), false);
  }

  // Orient the search: with a known baseline, direction + which side of the
  // band the baseline sits on tells us whether raising the param raises the
  // metric. Without a baseline, probe one endpoint instead.
  let increasing: boolean;
  const baselineDistance =
    args.baselineMetric === undefined ? null : distanceToBand(args.baselineMetric, target);
  if (args.baselineMetric !== undefined && baselineDistance !== null && baselineDistance > EPSILON) {
    const desiredMetricUp = args.baselineMetric < (target.lower ?? -Infinity);
    const directionUp = tune.direction === 'up';
    increasing = desiredMetricUp === directionUp;
  } else {
    let probeValue = tune.direction === 'down' ? rawLo : rawHi;
    if (sameValue(clampCandidate(probeValue), first.value, integer)) {
      probeValue = tune.direction === 'down' ? rawHi : rawLo;
    }
    const probe = await record(probeValue);
    if (isInside(probe)) {
      return finish(probe, true);
    }
    if (steps >= maxSteps) {
      return finish(pickBest(), false);
    }
    if (probe.value > first.value) {
      increasing = probe.metric >= first.metric;
    } else if (probe.value < first.value) {
      increasing = probe.metric <= first.metric;
    } else {
      increasing = true;
    }
  }

  const applyEntry = (entry: { value: number; metric: number }): void => {
    const side = classifyMetric(entry.metric, target);
    if (side === 'inside') {
      return;
    }
    const needHigherMetric = side === 'below';
    const needHigherParam = increasing ? needHigherMetric : !needHigherMetric;
    if (needHigherParam) {
      lo = integer ? entry.value + 1 : entry.value;
    } else {
      hi = integer ? entry.value - 1 : entry.value;
    }
  };

  applyEntry(first);

  while (steps < maxSteps) {
    if (integer) {
      if (lo > hi) {
        break;
      }
    } else if (hi - lo <= 1e-7) {
      break;
    }

    const nextValue = clampCandidate(midpoint(lo, hi));
    if (evaluated.some((entry) => sameValue(entry.value, nextValue, integer))) {
      break;
    }
    const entry = await record(nextValue);
    if (isInside(entry)) {
      return finish(entry, true);
    }
    if (steps >= maxSteps) {
      break;
    }
    applyEntry(entry);
  }

  const best = pickBest();
  return finish(best, isInside(best));
}

export interface ResolvedPatchTune {
  patch: FixPatch;
  result?: TuneSearchResult;
  searchSimulations: number;
}

/**
 * Resolve a patch's optional tune block into concrete changes. Patches without
 * tune are returned with their changes untouched and no search simulations.
 */
export async function resolvePatchTune(args: ResolvePatchTuneArgs): Promise<ResolvedPatchTune> {
  const { patch } = args;
  if (!patch.tune) {
    return { patch, searchSimulations: 0 };
  }

  const target = deriveTuneTarget(args.contracts, args.deathSpotId);
  if (!target) {
    return { patch, searchSimulations: 0 };
  }

  const tune = patch.tune;
  if (!(tune.param in MECHANICS_PARAMS)) {
    throw new Error(`Tune references unknown parameter "${tune.param}"`);
  }
  const paramKey = tune.param as MechanicsParamKey;
  const n = args.n ?? TUNE_GHOST_COUNT;
  const seed = args.seed ?? 1;
  const baseValue = Number(args.baseParams[paramKey]);
  if (!Number.isFinite(baseValue)) {
    throw new Error(`Tune references unknown parameter "${tune.param}"`);
  }
  const baselineMetrics = args.baseMetrics(target.spotId, target.persona);
  const baselineMetric = baselineMetrics
    ? resolveTuneMetric(baselineMetrics, target.metric)
    : undefined;
  let searchSimulations = 0;

  const result = await bisectTuneParam({
    tune,
    target,
    baseValue,
    baselineMetric,
    measure: async (value) => {
      const params: MechanicsParams = { ...args.baseParams };
      for (const [key, paramValue] of Object.entries(patch.changes)) {
        if (key in MECHANICS_PARAMS) {
          params[key as MechanicsParamKey] = paramValue;
        }
      }
      params[paramKey] = value;
      const metrics = await args.measureTrial(
        target.spotId,
        params,
        target.persona,
        n,
        seed,
      );
      searchSimulations += n;
      args.onSearchStep?.(n);
      return resolveTuneMetric(metrics, target.metric);
    },
  });

  return {
    patch: {
      ...patch,
      changes: { ...patch.changes, [tune.param]: result.value },
    },
    result,
    searchSimulations,
  };
}
