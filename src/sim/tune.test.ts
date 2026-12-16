import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS } from '../engine';
import { runGhosts } from './ghosts';
import {
  bisectTuneParam,
  deriveTuneTarget,
  resolvePatchTune,
  type TuneTarget,
} from './tune';
import type { FixContract, FixPatch } from './evaluate';

const SEED = 20261216;

const DASH_BAND_CONTRACTS: FixContract[] = [
  { metric: 'successRate', spotId: 'dash-gap', persona: 'average', op: '>=', value: 0.6 },
  { metric: 'successRate', spotId: 'dash-gap', persona: 'average', op: '<=', value: 0.7 },
];

describe('tune target and bisection', () => {
  it('derives the success-rate band and persona from the contracts', () => {
    const target = deriveTuneTarget(DASH_BAND_CONTRACTS, 'dash-gap');
    expect(target).toEqual({
      spotId: 'dash-gap',
      metric: 'successRate',
      persona: 'average',
      lower: 0.6,
      upper: 0.7,
    });
  });

  it('targets the band the baseline misses instead of an already-satisfied protective floor', () => {
    const contracts: FixContract[] = [
      { metric: 'successRate', spotId: 'long-gap', persona: 'average', op: '>=', value: 0.25 },
      { metric: 'timeToLand', spotId: 'long-gap', op: '<=', value: 63.236 },
      { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
    ];
    const target = deriveTuneTarget(contracts, 'long-gap', (metric) => {
      if (metric === 'successRate') return 0.33;
      if (metric === 'timeToLand') return 70.26;
      return 119.5;
    });
    expect(target?.metric).toBe('timeToLand');
    expect(target?.upper).toBeCloseTo(63.236, 3);
  });

  it('bisects an integer parameter to a value inside the band without leaving allowed range', async () => {
    const target: TuneTarget = {
      spotId: 'dash-gap',
      metric: 'successRate',
      persona: 'average',
      lower: 0.6,
      upper: 0.7,
    };
    const measured: number[] = [];
    const result = await bisectTuneParam({
      tune: { param: 'dashFrames', direction: 'up', min: -100, max: 999 },
      target,
      baseValue: DEFAULT_MECHANICS_PARAMS.dashFrames,
      baselineMetric: 0.1,
      measure: async (value) => {
        measured.push(value);
        return value / 24;
      },
    });

    expect(result.insideBand).toBe(true);
    expect(result.value).toBeGreaterThanOrEqual(4);
    expect(result.value).toBeLessThanOrEqual(24);
    expect(Number.isInteger(result.value)).toBe(true);
    expect(result.steps).toBeLessThanOrEqual(8);
    expect(result.value / 24).toBeGreaterThanOrEqual(0.6);
    expect(result.value / 24).toBeLessThanOrEqual(0.7);
    for (const value of measured) {
      expect(value).toBeGreaterThanOrEqual(4);
      expect(value).toBeLessThanOrEqual(24);
      expect(Number.isInteger(value)).toBe(true);
    }
  });

  it('clamps a continuous parameter to its allowed range and returns the closest value if no band hit', async () => {
    const target: TuneTarget = {
      spotId: 'dash-gap',
      metric: 'successRate',
      persona: 'average',
      lower: 0.98,
      upper: 0.99,
    };
    const measured: number[] = [];
    const result = await bisectTuneParam({
      tune: { param: 'dashDistance', direction: 'up', min: -1000, max: 9999 },
      target,
      baseValue: DEFAULT_MECHANICS_PARAMS.dashDistance,
      baselineMetric: 0.1,
      measure: async (value) => {
        measured.push(value);
        return value / 200;
      },
    });

    expect(result.steps).toBeLessThanOrEqual(8);
    expect(result.value).toBeGreaterThanOrEqual(40);
    expect(result.value).toBeLessThanOrEqual(200);
    for (const value of measured) {
      expect(value).toBeGreaterThanOrEqual(40);
      expect(value).toBeLessThanOrEqual(200);
      expect(Number.isInteger(value * 2)).toBe(true);
    }
    const sorted = [...measured].sort((a, b) => a - b);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index] - sorted[index - 1]).toBeGreaterThanOrEqual(0.5 - 1e-9);
    }
  });

  it('finds a value inside a 60-70% band on dash-gap with real ghosts and keeps other changes fixed', async () => {
    const baseMetrics = runGhosts(
      'dash-gap',
      DEFAULT_MECHANICS_PARAMS,
      'average',
      300,
      SEED,
    );
    expect(baseMetrics.successRate).toBeCloseTo(0.88, 5);

    const patch: FixPatch = {
      name: 'Hard but fair',
      changes: { gravityUp: 0.55 },
      rationale: 'Lengthen the dash so the gap is hard but fair.',
      tune: { param: 'dashDistance', direction: 'up', min: 132, max: 200 },
    };

    const seenGravityUp: number[] = [];
    const resolved = await resolvePatchTune({
      patch,
      contracts: DASH_BAND_CONTRACTS,
      deathSpotId: 'dash-gap',
      baseParams: DEFAULT_MECHANICS_PARAMS,
      baseMetrics: () => baseMetrics,
      measureTrial: async (spotId, params, persona, n, seed) => {
        seenGravityUp.push(params.gravityUp);
        return runGhosts(spotId, params, persona, n, seed);
      },
      n: 300,
      seed: SEED,
    });

    expect(resolved.result).toBeDefined();
    const result = resolved.result!;
    expect(result.insideBand).toBe(true);
    expect(result.steps).toBeLessThanOrEqual(8);
    expect(result.value).toBeGreaterThanOrEqual(40);
    expect(result.value).toBeLessThanOrEqual(200);
    expect(Number.isInteger(result.value * 2)).toBe(true);
    expect(result.distance).toBeLessThanOrEqual(1e-9);

    const finalRate = runGhosts(
      'dash-gap',
      { ...DEFAULT_MECHANICS_PARAMS, gravityUp: 0.55, dashDistance: result.value },
      'average',
      300,
      SEED,
    ).successRate;
    expect(finalRate).toBeGreaterThanOrEqual(0.6 - 1e-9);
    expect(finalRate).toBeLessThanOrEqual(0.7 + 1e-9);

    expect(resolved.patch.changes).toEqual({
      gravityUp: 0.55,
      dashDistance: result.value,
    });
    expect(resolved.searchSimulations).toBe(result.steps * 300);
    expect(seenGravityUp.every((value) => value === 0.55)).toBe(true);
  });

  it('leaves patches without tune exactly as before (no search simulations)', async () => {
    const patch: FixPatch = {
      name: 'Coyote grace',
      changes: { coyoteFrames: 4 },
      rationale: 'Forgive late jumps.',
    };
    let measured = 0;
    const resolved = await resolvePatchTune({
      patch,
      contracts: DASH_BAND_CONTRACTS,
      deathSpotId: 'dash-gap',
      baseParams: DEFAULT_MECHANICS_PARAMS,
      baseMetrics: () => undefined,
      measureTrial: async () => {
        measured += 1;
        throw new Error('should not simulate during tune resolution');
      },
    });

    expect(measured).toBe(0);
    expect(resolved.searchSimulations).toBe(0);
    expect(resolved.result).toBeUndefined();
    expect(resolved.patch).toBe(patch);
    expect(resolved.patch.changes).toEqual({ coyoteFrames: 4 });
  });
});
