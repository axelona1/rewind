import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams } from '../engine';
import {
  HEATMAP_SEED,
  computeDeathHeatmapSync,
  runDeathHeatmap,
} from './heatmap';

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

describe('death heatmap', () => {
  it('is identical for the same seed (sync, repeated)', () => {
    const first = computeDeathHeatmapSync(DEFAULT_MECHANICS_PARAMS, { seed: 12345, perSpot: 40 });
    const second = computeDeathHeatmapSync(DEFAULT_MECHANICS_PARAMS, { seed: 12345, perSpot: 40 });
    expect(second).toEqual(first);
    expect(first.totalRuns).toBe(40 * 4);
    expect(first.seed).toBe(12345);
    expect(first.persona).toBe('average');
  });

  it('worker-pool path matches the synchronous path for the same seed', async () => {
    const sync = computeDeathHeatmapSync(DEFAULT_MECHANICS_PARAMS, { seed: 99, perSpot: 30 });
    const pooled = await runDeathHeatmap(DEFAULT_MECHANICS_PARAMS, {
      seed: 99,
      perSpot: 30,
      pool: { forceFallback: true },
    });
    expect(pooled).toEqual(sync);
  });

  it('default seed shows fewer late-gap deaths after adding coyote frames', () => {
    const before = computeDeathHeatmapSync(DEFAULT_MECHANICS_PARAMS, {
      seed: HEATMAP_SEED,
      perSpot: 120,
    });
    const after = computeDeathHeatmapSync(withParams({ coyoteFrames: 4 }), {
      seed: HEATMAP_SEED,
      perSpot: 120,
    });
    expect(before.deathsBySpot['late-gap']).toBeGreaterThan(0);
    expect(after.deathsBySpot['late-gap']).toBeLessThan(before.deathsBySpot['late-gap']);
  });
});
