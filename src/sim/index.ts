export { mulberry32, roundOffset, sampleNormal } from './prng';
export {
  PERSONAS,
  PERSONA_IDS,
  isPersonaId,
  type PersonaConfig,
  type PersonaId,
} from './personas';
export {
  DASH_REFERENCE_DELAY_FRAMES,
  DEFAULT_JUMP_HOLD_FRAMES,
  EARLY_RELEASE_HOLD_FRAMES,
  TRIAL_OFFSET_MAX,
  TRIAL_OFFSET_MIN,
  buildTimingWindow,
  createTrial,
  getReferenceFrame,
  getTrialAction,
  getTrialExitX,
  simulateTrialGhost,
  timingWindow,
  type TrialAction,
  type TrialGhostOptions,
  type TrialScript,
} from './trials';
export {
  ghostsFromRun,
  metricsFromGhosts,
  replayExactRun,
  runGhosts,
  runMetricsFromGhosts,
  sampleGhostSpecs,
  sampleRunGhostSpecs,
  shiftRunInputs,
  simulateGhostSpec,
  simulateRunGhostSpec,
} from './ghosts';
export {
  runGhostBatch,
  runGhostsAsync,
  runHeatmapBatch,
  runRunGhostBatch,
  type GhostPoolOptions,
  type HeatmapBatchRequest,
  type HeatmapBatchResult,
} from './ghostPool';
export {
  HEATMAP_CELL_SIZE,
  HEATMAP_GHOSTS_PER_SPOT,
  HEATMAP_PERSONA,
  HEATMAP_SEED,
  computeDeathHeatmapSync,
  runDeathHeatmap,
  type DeathHeatmap,
  type DeathHeatmapOptions,
  type HeatmapCell,
  type RunDeathHeatmapOptions,
} from './heatmap';
export {
  deathSpotForRun,
  realDeathsAtSpot,
  replayRealPlayerDeaths,
  type OriginTaggedRun,
  type RealDeathReplay,
  type RealDeathSummary,
  type TestOrigin,
} from './realPlayers';
export {
  REGRESSION_DROP_LIMIT,
  summarizeRegression,
  type RegressionCheck,
  type RegressionInput,
  type RegressionTestSpec,
} from './regression';
export type {
  GhostMetrics,
  GhostRequest,
  GhostResult,
  GhostSpec,
  GhostWorkerRequest,
  GhostWorkerResponse,
  HeatmapGhostSample,
  RunGhostMetrics,
  RunGhostRequest,
  TimingWindow,
  TrailPoint,
} from './types';
