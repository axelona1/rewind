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
/** Non-integer tune candidates move on a 0.5 grid (never finer). */
export const TUNE_FLOAT_STEP = 0.5;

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
 * Prefers the objective contract (successRate, timeToLand, timingWindow)
 * before protective maxJumpHeight contracts; persona defaults to average.
 * When baseline values are supplied, prefer a band the baseline misses so a
 * protective floor (already satisfied) does not steal the tune target.
 */
export function deriveTuneTarget(
  contracts: readonly FixContract[],
  deathSpotId: SpotId,
  getBaselineMetric?: (metric: ContractMetric, persona: PersonaId) => number | undefined,
): TuneTarget | null {
  const metrics: ContractMetric[] = [
    'successRate',
    'timeToLand',
    'timingWindow',
    'maxJumpHeight',
  ];
  let fallback: TuneTarget | null = null;
  for (const metric of metrics) {
    const target = targetForMetric(contracts, metric, deathSpotId);
    if (!target) {
      continue;
    }
    if (!getBaselineMetric) {
      return target;
    }
    fallback ??= target;
    const baselineValue = getBaselineMetric(target.metric, target.persona);
    if (baselineValue !== undefined && distanceToBand(baselineValue, target) > EPSILON) {
      return target;
    }
  }
  return fallback;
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

/**
 * Bisection over a tuned parameter between min and max (at most 8 metric
 * simulations). Integer parameters probe integer values; non-integer params
 * move on a 0.5 grid (no finer steps). Every candidate stays inside the
 * engine's allowed range. Stops as soon as a value lands inside the contract
 * band, otherwise returns the closest value.
 */
export async function bisectTuneParam(args: BisectTuneArgs): Promise<TuneSearchResult> {
  const { tune, target } = args;
  const { spec, lo: rawLo, hi: rawHi } = normalizeTuneBounds(tune);
  const integer = spec.integer === true;
  const step = integer ? 1 : TUNE_FLOAT_STEP;
  const maxSteps = Math.max(
    1,
    Math.min(TUNE_MAX_STEPS, Math.floor(args.maxSteps ?? TUNE_MAX_STEPS)),
  );
  let steps = 0;

  // Candidate grid: integer values or multiples of 0.5 inside the tune bounds.
  let loIdx = Math.ceil((rawLo - EPSILON) / step);
  let hiIdx = Math.floor((rawHi + EPSILON) / step);
  let singleFallback: number | null = null;
  if (loIdx > hiIdx) {
    // The bounds are narrower than one step: keep a single clamped candidate.
    const rawMid = (rawLo + rawHi) / 2;
    const snapped = Math.round(rawMid / step) * step;
    singleFallback = Math.max(
      spec.min,
      Math.min(spec.max, Math.max(rawLo, Math.min(rawHi, snapped))),
    );
    loIdx = 0;
    hiIdx = 0;
  }

  const valueForIndex = (index: number): number =>
    singleFallback !== null
      ? singleFallback
      : Math.max(spec.min, Math.min(spec.max, Number((index * step).toFixed(4))));

  const evaluated: Array<{
    index: number;
    value: number;
    metric: number;
    distance: number;
  }> = [];

  const record = async (index: number) => {
    const existing = evaluated.find((entry) => entry.index === index);
    if (existing) {
      return existing;
    }
    const value = valueForIndex(index);
    const metric = await args.measure(value);
    steps += 1;
    const entry = { index, value, metric, distance: distanceToBand(metric, target) };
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

  const finish = (
    entry: { value: number; distance: number },
    inside: boolean,
  ): TuneSearchResult => ({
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

  const midpoint = (a: number, b: number): number => Math.floor((a + b) / 2);

  if (rawLo === rawHi) {
    const only = await record(loIdx);
    return finish(only, isInside(only));
  }

  const first = await record(midpoint(loIdx, hiIdx));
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
    let probeIndex = tune.direction === 'down' ? loIdx : hiIdx;
    if (probeIndex === first.index) {
      probeIndex = tune.direction === 'down' ? hiIdx : loIdx;
    }
    const probe = await record(probeIndex);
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

  const applyEntry = (entry: { index: number; metric: number }): void => {
    const side = classifyMetric(entry.metric, target);
    if (side === 'inside') {
      return;
    }
    const needHigherMetric = side === 'below';
    const needHigherParam = increasing ? needHigherMetric : !needHigherMetric;
    if (needHigherParam) {
      loIdx = entry.index + 1;
    } else {
      hiIdx = entry.index - 1;
    }
  };

  applyEntry(first);

  while (steps < maxSteps) {
    if (loIdx > hiIdx) {
      break;
    }

    const nextIndex = midpoint(loIdx, hiIdx);
    if (evaluated.some((entry) => entry.index === nextIndex)) {
      break;
    }
    const entry = await record(nextIndex);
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

  const target = deriveTuneTarget(args.contracts, args.deathSpotId, (metric, persona) => {
    const metrics = args.baseMetrics(args.deathSpotId, persona);
    return metrics ? resolveTuneMetric(metrics, metric) : undefined;
  });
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
