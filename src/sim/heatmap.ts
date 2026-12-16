import {
  DEFAULT_MECHANICS_PARAMS,
  LEVEL,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  type MechanicsParams,
  type SpotId,
} from '../engine';
import { runHeatmapBatch, type GhostPoolOptions, type HeatmapBatchRequest } from './ghostPool';
import { sampleGhostSpecs, simulateGhostSpec } from './ghosts';
import type { HeatmapGhostSample } from './types';

/** Fixed heatmap configuration: average persona, fixed seed, every spot. */
export const HEATMAP_SEED = 20261216;
export const HEATMAP_PERSONA = 'average' as const;
export const HEATMAP_GHOSTS_PER_SPOT = 300;
export const HEATMAP_CELL_SIZE = 12;

export interface HeatmapCell {
  /** Bin center in level pixels. */
  x: number;
  y: number;
  count: number;
  spotId: SpotId;
}

export interface DeathHeatmap {
  seed: number;
  persona: typeof HEATMAP_PERSONA;
  perSpot: number;
  totalRuns: number;
  totalDeaths: number;
  deathsBySpot: Record<SpotId, number>;
  cells: HeatmapCell[];
  maxCellCount: number;
}

export interface DeathHeatmapOptions {
  seed?: number;
  perSpot?: number;
}

export interface RunDeathHeatmapOptions extends DeathHeatmapOptions {
  pool?: GhostPoolOptions;
}

const SPOT_IDS: readonly SpotId[] = LEVEL.spots.map((spot) => spot.id);

function emptyDeathsBySpot(): Record<SpotId, number> {
  const deaths = {} as Record<SpotId, number>;
  for (const spotId of SPOT_IDS) {
    deaths[spotId] = 0;
  }
  return deaths;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Bin death samples into deterministic grid cells. Deaths happen once the
 * player falls past the bottom edge (y > level height), so points are clamped
 * inside the stage and binned on a fixed grid.
 */
function aggregateHeatmap(
  results: ReadonlyArray<{ spotId: SpotId; samples: readonly HeatmapGhostSample[] }>,
  seed: number,
  perSpot: number,
): DeathHeatmap {
  const deathsBySpot = emptyDeathsBySpot();
  const cellMap = new Map<string, HeatmapCell>();
  let totalDeaths = 0;

  for (const result of results) {
    for (const sample of result.samples) {
      if (!sample.died) {
        continue;
      }
      const spotId = sample.deathSpotId ?? result.spotId;
      deathsBySpot[spotId] = (deathsBySpot[spotId] ?? 0) + 1;
      totalDeaths += 1;

      const centerX = clamp(
        sample.x + PLAYER_WIDTH / 2,
        0,
        LEVEL.pixelWidth - 1,
      );
      const centerY = clamp(
        sample.y + PLAYER_HEIGHT / 2,
        0,
        LEVEL.pixelHeight - 4,
      );
      const col = Math.floor(centerX / HEATMAP_CELL_SIZE);
      const row = Math.floor(centerY / HEATMAP_CELL_SIZE);
      const key = `${col}:${row}`;
      const existing = cellMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        cellMap.set(key, {
          x: (col + 0.5) * HEATMAP_CELL_SIZE,
          y: (row + 0.5) * HEATMAP_CELL_SIZE,
          count: 1,
          spotId,
        });
      }
    }
  }

  const cells = [...cellMap.values()].sort(
    (a, b) => a.x - b.x || a.y - b.y || a.spotId.localeCompare(b.spotId),
  );
  const maxCellCount = cells.reduce((max, cell) => Math.max(max, cell.count), 0);

  return {
    seed,
    persona: HEATMAP_PERSONA,
    perSpot,
    totalRuns: results.length * perSpot,
    totalDeaths,
    deathsBySpot,
    cells,
    maxCellCount,
  };
}

function syncResults(
  params: MechanicsParams,
  seed: number,
  perSpot: number,
): Array<{ spotId: SpotId; samples: HeatmapGhostSample[] }> {
  return SPOT_IDS.map((spotId) => {
    const specs = sampleGhostSpecs(spotId, HEATMAP_PERSONA, perSpot, seed);
    const samples = specs.map((spec) => {
      const ghost = simulateGhostSpec(spotId, params, spec);
      return {
        index: ghost.index,
        x: ghost.x,
        y: ghost.y,
        deathSpotId: ghost.deathSpotId,
        died: ghost.status === 'dead',
      };
    });
    return { spotId, samples };
  });
}

/**
 * Synchronous death heatmap over every spot (average persona, fixed seed).
 * Pure and deterministic: the same params and seed always give identical data.
 */
export function computeDeathHeatmapSync(
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  options: DeathHeatmapOptions = {},
): DeathHeatmap {
  const seed = options.seed ?? HEATMAP_SEED;
  const perSpot = Math.max(0, Math.floor(options.perSpot ?? HEATMAP_GHOSTS_PER_SPOT));
  return aggregateHeatmap(syncResults(params, seed, perSpot), seed, perSpot);
}

/**
 * Compute the death heatmap in the shared worker pool (falls back to the main
 * thread when workers are unavailable). Deterministic for a given seed.
 */
export async function runDeathHeatmap(
  params: MechanicsParams = DEFAULT_MECHANICS_PARAMS,
  options: RunDeathHeatmapOptions = {},
): Promise<DeathHeatmap> {
  const seed = options.seed ?? HEATMAP_SEED;
  const perSpot = Math.max(0, Math.floor(options.perSpot ?? HEATMAP_GHOSTS_PER_SPOT));
  const requests: HeatmapBatchRequest[] = SPOT_IDS.map((spotId) => ({
    spotId,
    params,
    n: perSpot,
    seed,
  }));
  const results = await runHeatmapBatch(requests, options.pool);
  return aggregateHeatmap(results, seed, perSpot);
}
