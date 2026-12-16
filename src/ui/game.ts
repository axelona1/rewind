import {
  DEFAULT_MECHANICS_PARAMS,
  EMPTY_INPUT,
  FIXED_HZ,
  INPUT,
  LEVEL,
  MECHANICS_PARAM_KEYS,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  cloneSimState,
  createInitialState,
  createRunRecorder,
  stateAtFrame,
  step,
  type MechanicsParams,
  type Run,
  type RunRecorder,
  type SimState,
  type SpotId,
} from '../engine';
import {
  renderGame,
  renderSplit,
  setupStageCanvas,
  type GhostTrail,
  type InspectInfo,
  type ReplayInfo,
  type SplitPaneStats,
  type TrailPoint,
} from '../render/canvas';
import { HEATMAP_SEED, runDeathHeatmap, type DeathHeatmap } from '../sim/heatmap';
import { PERSONAS, PERSONA_IDS, type PersonaId } from '../sim/personas';
import type { GhostMetrics } from '../sim/types';
import { afterAccent, type AfterVerdict } from './afterVerdict';
import { createDeathReview, type DeathReview } from './deathReview';
import { RunStore } from './runStore';

export interface SplitReplayRequest {
  run: Run;
  beforeParams: MechanicsParams;
  afterParams: MechanicsParams;
  spotId: SpotId | null;
  beforeMetrics: Record<PersonaId, GhostMetrics>;
  afterMetrics: Record<PersonaId, GhostMetrics>;
  patchName?: string;
  afterVerdict: AfterVerdict;
}

export type RewindRules = 'old' | 'new';

export interface RewindInfo {
  frame: number;
  rules: RewindRules;
  parentRunId: string;
}

export interface GameHandle {
  restart(): void;
  replayLast(): void;
  loadPresetRun(run: Run): void;
  scrubTo(frame: number): void;
  setGhostTrails(metrics: GhostMetrics | null): void;
  setParams(params: MechanicsParams): void;
  setHeatmapEnabled(enabled: boolean): void;
  setAfterParams(params: MechanicsParams | null): void;
  playFromHere(frame: number, rules: RewindRules): boolean;
  scrubSplit(frame: number): void;
  setSplitPaused(paused: boolean): void;
  startSplitReplay(request: SplitReplayRequest): void;
  stopSplitReplay(): void;
  destroy(): void;
}

export interface GameOptions {
  params?: MechanicsParams;
  runStore?: RunStore;
  onRunsChanged?: (runs: readonly Run[]) => void;
  onDeathReview?: (review: DeathReview | null) => void;
  onScrub?: (frame: number, deathFrame: number) => void;
  onRewind?: (info: RewindInfo | null) => void;
  onSplitFrame?: (frame: number, total: number) => void;
  onSplitPaused?: (paused: boolean) => void;
}

type GameMode = 'play' | 'replay' | 'split';

interface SplitSideSimulation {
  states: SimState[];
  stopFrame: number;
  success: boolean;
  statusText: string;
}

interface ActiveSplit {
  request: SplitReplayRequest;
  beforeStates: SimState[];
  afterStates: SimState[];
  beforeStop: number;
  afterStop: number;
  totalFrames: number;
  beforeStats: SplitPaneStats;
  afterStats: SplitPaneStats;
  beforeGhosts: GhostTrail[];
  afterGhosts: GhostTrail[];
  openedAt: number;
  frame: number;
  holdFrames: number;
  paused: boolean;
  beforeSuccess: boolean;
  afterSuccess: boolean;
}

/** Sample up to 30 ghost trails evenly from a persona's 300 ghost runs. */
function sampleGhostTrails(ghosts: GhostMetrics['ghosts'], maxTrails = 30): GhostTrail[] {
  if (!ghosts || ghosts.length === 0) {
    return [];
  }
  const count = Math.min(maxTrails, ghosts.length);
  const picked: GhostTrail[] = [];
  for (let index = 0; index < count; index += 1) {
    const ghostIndex =
      count === ghosts.length
        ? index
        : Math.round((index * (ghosts.length - 1)) / Math.max(1, count - 1));
    const ghost = ghosts[ghostIndex];
    picked.push({ trail: ghost.trail, success: ghost.success, offset: ghost.offset });
  }
  return picked;
}

function trailsForMetrics(metrics: Record<PersonaId, GhostMetrics>): GhostTrail[] {
  const source = metrics.average ?? metrics.novice ?? metrics.expert;
  return sampleGhostTrails(source?.ghosts ?? []);
}

export function simulateSplitReplaySide(
  run: Run,
  params: MechanicsParams,
  spotId: SpotId | null,
): SplitSideSimulation {
  const spot = spotId ? LEVEL.spots.find((candidate) => candidate.id === spotId) : undefined;
  const exitX = spot ? spot.trigger.x + spot.trigger.width : null;
  const maxFrames = run.inputs.length + 240;
  let state = run.branchState ? cloneSimState(run.branchState) : createInitialState(LEVEL);
  const startFrame = state.frame;
  const states: SimState[] = [state];
  let stopFrame = -1;
  let crossedExit = false;
  let success = false;
  const tailInput = run.inputs.length > 0 ? run.inputs[run.inputs.length - 1] : EMPTY_INPUT;

  for (let frameIndex = 0; frameIndex < maxFrames; frameIndex += 1) {
    if (state.status !== 'running') {
      stopFrame = frameIndex;
      break;
    }

    const input = frameIndex < run.inputs.length ? run.inputs[frameIndex] : tailInput;
    state = step(state, input, params, LEVEL);
    states.push(state);

    if (state.status === 'won') {
      success = true;
      stopFrame = frameIndex + 1;
      break;
    }
    if (exitX !== null && state.x >= exitX) {
      crossedExit = true;
    }
    if (state.status !== 'running') {
      stopFrame = frameIndex + 1;
      break;
    }
    if (crossedExit && state.grounded) {
      success = true;
      stopFrame = frameIndex + 1;
      break;
    }
  }

  if (stopFrame < 0) {
    stopFrame = states.length - 1;
  }
  if (state.status === 'won') {
    success = true;
  } else if (state.status === 'dead') {
    success = false;
  } else if (exitX !== null && crossedExit) {
    success = true;
  }

  const spotLabel = spotId ?? 'gap';
  const absoluteStop = startFrame + stopFrame;
  let statusText: string;
  if (state.status === 'dead') {
    statusText = `Died at ${spotLabel} · frame ${absoluteStop}`;
  } else if (state.status === 'won') {
    statusText = `Reached goal · frame ${absoluteStop}`;
  } else if (success) {
    statusText = `Cleared ${spotLabel} · frame ${absoluteStop}`;
  } else {
    statusText = `Running · frame ${absoluteStop}`;
  }

  return { states, stopFrame, success, statusText };
}

function buildPaneStats(
  label: string,
  accent: string,
  subtitle: string,
  metrics: Record<PersonaId, GhostMetrics>,
  statusText: string,
  detailText: string | null = null,
): SplitPaneStats {
  return {
    label,
    accent,
    subtitle,
    statusText,
    ...(detailText ? { detailText } : {}),
    successByPersona: PERSONA_IDS.map((persona) => ({
      label: PERSONAS[persona].label,
      rate: metrics[persona].successRate,
    })),
    timingWindow: metrics.average.timingWindow,
  };
}

const KEY_BUTTONS: Record<string, number> = {
  ArrowLeft: INPUT.LEFT,
  ArrowRight: INPUT.RIGHT,
  KeyZ: INPUT.JUMP,
  KeyX: INPUT.DASH,
};

const STEP_MS = 1000 / FIXED_HZ;
const MAX_STEPS_PER_FRAME = 8;
const MAX_FRAME_DELTA_MS = 250;

let fallbackRunCounter = 0;

function createRunId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the timestamp/counter id.
  }
  fallbackRunCounter += 1;
  return `run-${Date.now().toString(36)}-${fallbackRunCounter}`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

/**
 * DOM shell around the deterministic engine:
 * - keyboard events only update a held-key set;
 * - requestAnimationFrame drives rendering at display rate;
 * - live play records every input frame from spawn to death or goal;
 * - a dead run freezes into a scrubbable death review using stateAtFrame;
 * - replay feeds a saved Run's inputs back at the same fixed 60 Hz cadence.
 */
export function startGame(canvas: HTMLCanvasElement, options: GameOptions = {}): GameHandle {
  const ctx = setupStageCanvas(canvas);
  let currentParams: MechanicsParams = { ...(options.params ?? DEFAULT_MECHANICS_PARAMS) };
  const store = options.runStore ?? new RunStore();

  let mode: GameMode = 'play';
  let recorder: RunRecorder = createRunRecorder(LEVEL, currentParams, createRunId());
  let state: SimState = recorder.state;
  let runSaved = false;
  let replayRun: Run | null = null;
  let replayFrame = 0;
  let deathReview: DeathReview | null = null;
  let scrubFrame = 0;
  let trailPoints: TrailPoint[] = [];
  let trailStartFrame = 0;
  let ghostTrails: GhostTrail[] = [];
  let split: ActiveSplit | null = null;
  let lastSplitFrameNotified = -1;
  let afterParams: MechanicsParams | null = null;
  let rewindInfo: RewindInfo | null = null;
  let heatmapEnabled = false;
  let heatmapLoading = false;
  let currentHeatmap: DeathHeatmap | null = null;
  let splitBeforeHeatmap: DeathHeatmap | null = null;
  let splitAfterHeatmap: DeathHeatmap | null = null;
  let heatmapToken = 0;
  const heatmapCache = new Map<string, DeathHeatmap>();
  const heatmapPending = new Map<string, Promise<DeathHeatmap>>();

  function heatmapParamsKey(params: MechanicsParams): string {
    return MECHANICS_PARAM_KEYS.map((key) => `${key}=${params[key]}`).join('&');
  }

  function getHeatmapFor(params: MechanicsParams): Promise<DeathHeatmap> {
    const key = heatmapParamsKey(params);
    const cached = heatmapCache.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    let pending = heatmapPending.get(key);
    if (!pending) {
      pending = runDeathHeatmap(params)
        .then((heatmap) => {
          heatmapCache.set(key, heatmap);
          heatmapPending.delete(key);
          return heatmap;
        })
        .catch((error) => {
          heatmapPending.delete(key);
          throw error;
        });
      heatmapPending.set(key, pending);
    }
    return pending;
  }

  async function refreshHeatmap(): Promise<void> {
    const token = ++heatmapToken;
    if (!heatmapEnabled) {
      heatmapLoading = false;
      currentHeatmap = null;
      splitBeforeHeatmap = null;
      splitAfterHeatmap = null;
      publish();
      return;
    }

    heatmapLoading = true;
    publish();
    try {
      if (mode === 'split' && split) {
        const request = split.request;
        const [before, after] = await Promise.all([
          getHeatmapFor(request.beforeParams),
          getHeatmapFor(request.afterParams),
        ]);
        if (token !== heatmapToken || !heatmapEnabled) {
          return;
        }
        splitBeforeHeatmap = before;
        splitAfterHeatmap = after;
        heatmapLoading = false;
      } else {
        const heatmap = await getHeatmapFor(currentParams);
        if (token !== heatmapToken || !heatmapEnabled) {
          return;
        }
        currentHeatmap = heatmap;
        heatmapLoading = false;
      }
      publish();
    } catch {
      if (token === heatmapToken) {
        heatmapLoading = false;
        publish();
      }
    }
  }

  const held = new Set<string>();
  let accumulator = 0;
  let lastTime: number | null = null;
  let rafId = 0;
  let destroyed = false;

  function readInput(): number {
    let mask = 0;
    for (const code of held) {
      const bit = KEY_BUTTONS[code];
      if (bit !== undefined) {
        mask |= bit;
      }
    }
    return mask;
  }

  function publish(): void {
    if (mode === 'split' && split) {
      const beforeState = split.beforeStates[Math.min(split.frame, split.beforeStop)];
      const afterState = split.afterStates[Math.min(split.frame, split.afterStop)];

      const transition = Math.min(1, Math.max(0, (performance.now() - split.openedAt) / 460));
      renderSplit(ctx, LEVEL, {
        frame: split.frame,
        totalFrames: split.totalFrames,
        beforeState,
        afterState,
        before: split.beforeStats,
        after: split.afterStats,
        beforeGhosts: split.beforeGhosts,
        afterGhosts: split.afterGhosts,
        beforeHeatmap: heatmapEnabled ? splitBeforeHeatmap : null,
        afterHeatmap: heatmapEnabled ? splitAfterHeatmap : null,
        spotId: split.request.spotId,
        transition,
      });
      canvas.parentElement?.classList.add('is-split');
      canvas.dataset.heatmap = heatmapEnabled ? (heatmapLoading ? 'loading' : 'on') : 'off';
      canvas.dataset.heatmapSeed = String(HEATMAP_SEED);
      canvas.dataset.heatmapDeaths = String(
        heatmapEnabled ? (splitAfterHeatmap?.totalDeaths ?? 0) : 0,
      );
      const targetSpotId = split.request.spotId;
      if (heatmapEnabled && splitBeforeHeatmap) {
        canvas.dataset.beforeHeatmapDeaths = String(splitBeforeHeatmap.totalDeaths);
        canvas.dataset.beforeHeatmapSpotDeaths = String(
          targetSpotId ? (splitBeforeHeatmap.deathsBySpot[targetSpotId] ?? 0) : 0,
        );
      } else {
        delete canvas.dataset.beforeHeatmapDeaths;
        delete canvas.dataset.beforeHeatmapSpotDeaths;
      }
      if (heatmapEnabled && splitAfterHeatmap) {
        canvas.dataset.afterHeatmapDeaths = String(splitAfterHeatmap.totalDeaths);
        canvas.dataset.afterHeatmapSpotDeaths = String(
          targetSpotId ? (splitAfterHeatmap.deathsBySpot[targetSpotId] ?? 0) : 0,
        );
      } else {
        delete canvas.dataset.afterHeatmapDeaths;
        delete canvas.dataset.afterHeatmapSpotDeaths;
      }

      canvas.dataset.frame = String(split.frame);
      canvas.dataset.status = afterState.status;
      canvas.dataset.x = afterState.x.toFixed(2);
      canvas.dataset.y = afterState.y.toFixed(2);
      canvas.dataset.grounded = String(afterState.grounded);
      canvas.dataset.mode = 'split';
      canvas.dataset.replayFrame = String(split.frame);
      canvas.dataset.replayTotal = String(split.totalFrames);
      canvas.dataset.review = 'false';
      canvas.dataset.scrubFrame = '0';
      canvas.dataset.deathFrame = String(split.request.run.inputs.length);
      canvas.dataset.trail = '0';
      canvas.dataset.ghosts = '0';
      canvas.dataset.runId = split.request.run.id;
      canvas.dataset.savedRuns = String(store.list().length);
      canvas.dataset.splitFrame = String(split.frame);
      canvas.dataset.splitTotal = String(split.totalFrames);
      canvas.dataset.beforeStatus = beforeState.status;
      canvas.dataset.afterStatus = afterState.status;
      canvas.dataset.beforeX = beforeState.x.toFixed(2);
      canvas.dataset.afterX = afterState.x.toFixed(2);
      canvas.dataset.beforeY = beforeState.y.toFixed(2);
      canvas.dataset.afterY = afterState.y.toFixed(2);
      canvas.dataset.beforeGrounded = String(beforeState.grounded);
      canvas.dataset.afterGrounded = String(afterState.grounded);
      canvas.dataset.beforeSuccess = String(split.beforeSuccess);
      canvas.dataset.afterSuccess = String(split.afterSuccess);
      canvas.dataset.rewind = 'false';
      delete canvas.dataset.rewindFrame;
      delete canvas.dataset.rewindRules;
      if (split.frame !== lastSplitFrameNotified) {
        lastSplitFrameNotified = split.frame;
        options.onSplitFrame?.(split.frame, split.totalFrames);
      }
      return;
    }
    lastSplitFrameNotified = -1;

    canvas.parentElement?.classList.remove('is-split');
    delete canvas.dataset.splitFrame;
    delete canvas.dataset.splitTotal;
    delete canvas.dataset.beforeStatus;
    delete canvas.dataset.afterStatus;
    delete canvas.dataset.beforeX;
    delete canvas.dataset.afterX;
    delete canvas.dataset.beforeY;
    delete canvas.dataset.afterY;
    delete canvas.dataset.beforeGrounded;
    delete canvas.dataset.afterGrounded;
    delete canvas.dataset.beforeSuccess;
    delete canvas.dataset.afterSuccess;
    delete canvas.dataset.beforeHeatmapDeaths;
    delete canvas.dataset.beforeHeatmapSpotDeaths;
    delete canvas.dataset.afterHeatmapDeaths;
    delete canvas.dataset.afterHeatmapSpotDeaths;

    let replayInfo: ReplayInfo | undefined;
    let inspectInfo: InspectInfo | undefined;
    let trail: TrailPoint[] | undefined;
    let viewState: SimState = state;

    if (mode === 'replay' && replayRun) {
      const replayStart = replayRun.branchFrame ?? 0;
      replayInfo = {
        frame: replayStart + replayFrame,
        totalFrames: replayStart + replayRun.inputs.length,
      };
    } else if (mode === 'play' && deathReview) {
      inspectInfo = { frame: scrubFrame, deathFrame: deathReview.deathFrame };
      viewState = stateAtFrame(deathReview.run, deathReview.run.params, LEVEL, scrubFrame);
      trail = trailPoints.slice(0, Math.max(0, scrubFrame - trailStartFrame + 1));
    }

    renderGame(ctx, viewState, LEVEL, {
      replay: replayInfo,
      inspect: inspectInfo,
      trail,
      ghosts: ghostTrails.length > 0 ? ghostTrails : undefined,
      heatmap: heatmapEnabled ? currentHeatmap : null,
    });

    // Minimal run telemetry for accessibility tooling and end-to-end tests.
    canvas.dataset.frame = String(viewState.frame);
    canvas.dataset.status = viewState.status;
    canvas.dataset.x = viewState.x.toFixed(2);
    canvas.dataset.y = viewState.y.toFixed(2);
    canvas.dataset.grounded = String(viewState.grounded);
    canvas.dataset.mode = mode;
    canvas.dataset.replayFrame = String(replayInfo?.frame ?? 0);
    canvas.dataset.replayTotal = String(replayInfo?.totalFrames ?? 0);
    canvas.dataset.review = deathReview ? 'true' : 'false';
    canvas.dataset.scrubFrame = deathReview ? String(scrubFrame) : '0';
    canvas.dataset.deathFrame = deathReview ? String(deathReview.deathFrame) : '0';
    canvas.dataset.trail = String(trail?.length ?? 0);
    canvas.dataset.ghosts = String(ghostTrails.length);
    canvas.dataset.runId = mode === 'replay' && replayRun ? replayRun.id : recorder.id;
    canvas.dataset.savedRuns = String(store.list().length);
    canvas.dataset.heatmap = heatmapEnabled ? (heatmapLoading ? 'loading' : 'on') : 'off';
    canvas.dataset.heatmapSeed = String(HEATMAP_SEED);
    canvas.dataset.heatmapDeaths = String(
      heatmapEnabled ? (currentHeatmap?.totalDeaths ?? 0) : 0,
    );
    if (heatmapEnabled && currentHeatmap) {
      canvas.dataset.heatmapCells = String(currentHeatmap.cells.length);
    } else {
      delete canvas.dataset.heatmapCells;
    }
    canvas.dataset.rewind = rewindInfo ? 'true' : 'false';
    if (rewindInfo) {
      canvas.dataset.rewindFrame = String(rewindInfo.frame);
      canvas.dataset.rewindRules = rewindInfo.rules;
    } else {
      delete canvas.dataset.rewindFrame;
      delete canvas.dataset.rewindRules;
    }
    const activeBranchFrame =
      mode === 'replay' && replayRun
        ? replayRun.branchFrame
        : (deathReview?.run.branchFrame ?? recorder.branchFrame);
    if (activeBranchFrame !== undefined) {
      canvas.dataset.branchFrame = String(activeBranchFrame);
    } else {
      delete canvas.dataset.branchFrame;
    }
    const activeParentRunId =
      mode === 'replay' && replayRun ? replayRun.parentRunId : recorder.parentRunId;
    if (activeParentRunId !== undefined) {
      canvas.dataset.parentRunId = activeParentRunId;
    } else {
      delete canvas.dataset.parentRunId;
    }
  }

  function clearRewindInfo(): void {
    if (rewindInfo) {
      rewindInfo = null;
      options.onRewind?.(null);
    }
  }

  function startLiveRun(): void {
    mode = 'play';
    split = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    replayRun = null;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    trailStartFrame = 0;
    ghostTrails = [];
    runSaved = false;
    clearRewindInfo();
    recorder = createRunRecorder(LEVEL, currentParams, createRunId());
    state = recorder.state;
    accumulator = 0;
    options.onDeathReview?.(null);
    publish();
  }

  function startReplay(run: Run): void {
    mode = 'replay';
    split = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    replayRun = run;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    trailStartFrame = 0;
    ghostTrails = [];
    state = run.branchState ? cloneSimState(run.branchState) : createInitialState(LEVEL);
    accumulator = 0;
    clearRewindInfo();
    options.onDeathReview?.(null);
    publish();
  }

  function beginDeathReview(run: Run): void {
    const review = createDeathReview(run);
    if (!review) {
      return;
    }

    deathReview = review;
    scrubFrame = review.deathFrame;
    trailPoints = [];
    trailStartFrame = run.branchFrame ?? run.branchState?.frame ?? 0;

    for (let frame = trailStartFrame; frame <= review.deathFrame; frame += 1) {
      const frameState = stateAtFrame(run, run.params, LEVEL, frame);
      trailPoints.push({
        x: frameState.x + PLAYER_WIDTH / 2,
        y: frameState.y + PLAYER_HEIGHT / 2,
      });
    }

    held.clear();
    options.onDeathReview?.(review);
    options.onScrub?.(scrubFrame, review.deathFrame);
  }

  function saveCompletedRun(): void {
    if (mode !== 'play' || runSaved || state.status === 'running') {
      return;
    }
    const run = recorder.toRun();
    if (!run) {
      return;
    }
    runSaved = true;
    store.add(run);
    options.onRunsChanged?.(store.list());

    if (run.result === 'died') {
      beginDeathReview(run);
    }
  }

  function restart(): void {
    held.clear();
    startLiveRun();
  }

  function replayLast(): void {
    const latest = store.latest();
    if (!latest) {
      return;
    }
    held.clear();
    startReplay(latest);
  }

  function loadPresetRun(run: Run): void {
    held.clear();
    mode = 'play';
    split = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    replayRun = null;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    trailStartFrame = 0;
    ghostTrails = [];
    afterParams = null;
    clearRewindInfo();
    runSaved = true;
    state = createInitialState(LEVEL);
    accumulator = 0;
    store.add(run);
    options.onRunsChanged?.(store.list());
    beginDeathReview(run);
    if (heatmapEnabled) {
      void refreshHeatmap();
    } else {
      publish();
    }
  }

  function scrubTo(frame: number): void {
    if (!deathReview || mode !== 'play' || !Number.isFinite(frame)) {
      return;
    }
    const clamped = Math.max(0, Math.min(deathReview.deathFrame, Math.round(frame)));
    if (clamped === scrubFrame) {
      return;
    }
    scrubFrame = clamped;
    options.onScrub?.(scrubFrame, deathReview.deathFrame);
    publish();
  }

  function setGhostTrails(metrics: GhostMetrics | null): void {
    if (!metrics) {
      ghostTrails = [];
      publish();
      return;
    }

    ghostTrails = sampleGhostTrails(metrics.ghosts);
    publish();
  }

  function setParams(params: MechanicsParams): void {
    currentParams = { ...params };
    if (heatmapEnabled && mode !== 'split') {
      void refreshHeatmap();
    }
  }

  function setAfterParams(params: MechanicsParams | null): void {
    afterParams = params ? { ...params } : null;
  }

  function playFromHere(frame: number, rules: RewindRules): boolean {
    let parentRun: Run | null = null;
    let params: MechanicsParams | null = null;
    let requestedFrame = frame;

    if (mode === 'split' && split) {
      parentRun = split.request.run;
      params = rules === 'new' ? split.request.afterParams : split.request.beforeParams;
      requestedFrame = frame;
    } else if (mode === 'play' && deathReview) {
      parentRun = deathReview.run;
      params = rules === 'new' ? afterParams : currentParams;
      requestedFrame = frame;
    }

    if (!parentRun || !params || !Number.isFinite(requestedFrame)) {
      return false;
    }

    const branchParams: MechanicsParams = { ...params };
    const startFrameMin = parentRun.branchFrame ?? parentRun.branchState?.frame ?? 0;
    const endFrame = startFrameMin + parentRun.inputs.length;
    let branchFrame = Math.max(startFrameMin, Math.min(endFrame, Math.round(requestedFrame)));
    let branchStart = stateAtFrame(parentRun, branchParams, LEVEL, branchFrame);
    while (branchStart.status !== 'running' && branchFrame > startFrameMin) {
      branchFrame -= 1;
      branchStart = stateAtFrame(parentRun, branchParams, LEVEL, branchFrame);
    }
    if (branchStart.status !== 'running') {
      return false;
    }

    const nextRecorder = createRunRecorder(LEVEL, branchParams, createRunId(), {
      initialState: branchStart,
      parentRunId: parentRun.id,
      branchFrame,
    });

    mode = 'play';
    split = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    replayRun = null;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    trailStartFrame = branchFrame;
    ghostTrails = [];
    runSaved = false;
    recorder = nextRecorder;
    state = recorder.state;
    held.clear();
    accumulator = 0;
    rewindInfo = { frame: branchFrame, rules, parentRunId: parentRun.id };
    options.onDeathReview?.(null);
    options.onRewind?.(rewindInfo);
    if (heatmapEnabled) {
      void refreshHeatmap();
    } else {
      publish();
    }
    return true;
  }

  function scrubSplit(frame: number): void {
    if (mode !== 'split' || !split || !Number.isFinite(frame)) {
      return;
    }
    split.paused = true;
    split.holdFrames = 0;
    split.frame = Math.max(0, Math.min(split.totalFrames, Math.round(frame)));
    accumulator = 0;
    options.onSplitPaused?.(true);
    publish();
  }

  function setSplitPaused(paused: boolean): void {
    if (mode !== 'split' || !split) {
      return;
    }
    split.paused = paused;
    if (!paused) {
      split.holdFrames = 0;
    }
    options.onSplitPaused?.(paused);
    publish();
  }

  function setHeatmapEnabled(enabled: boolean): void {
    heatmapEnabled = enabled;
    if (!enabled) {
      heatmapToken += 1;
      heatmapLoading = false;
      currentHeatmap = null;
      splitBeforeHeatmap = null;
      splitAfterHeatmap = null;
      publish();
      return;
    }
    void refreshHeatmap();
  }

  function startSplitReplay(request: SplitReplayRequest): void {
    const beforeSim = simulateSplitReplaySide(request.run, request.beforeParams, request.spotId);
    const afterSim = simulateSplitReplaySide(request.run, request.afterParams, request.spotId);
    const totalFrames = Math.max(1, beforeSim.stopFrame, afterSim.stopFrame);

    afterParams = { ...request.afterParams };
    clearRewindInfo();
    split = {
      request,
      beforeStates: beforeSim.states,
      afterStates: afterSim.states,
      beforeStop: beforeSim.stopFrame,
      afterStop: afterSim.stopFrame,
      totalFrames,
      beforeStats: buildPaneStats(
        'BEFORE',
        '#ff7a6b',
        'current params',
        request.beforeMetrics,
        beforeSim.statusText,
      ),
      afterStats: buildPaneStats(
        'AFTER',
        afterAccent(request.afterVerdict),
        request.patchName ?? 'patched params',
        request.afterMetrics,
        request.afterVerdict.statusText,
        request.afterVerdict.detailText,
      ),
      beforeGhosts: trailsForMetrics(request.beforeMetrics),
      afterGhosts: trailsForMetrics(request.afterMetrics),
      openedAt: performance.now(),
      frame: 0,
      holdFrames: 0,
      paused: false,
      beforeSuccess: beforeSim.success,
      afterSuccess: afterSim.success,
    };
    mode = 'split';
    replayRun = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    trailStartFrame = 0;
    lastSplitFrameNotified = -1;
    held.clear();
    accumulator = 0;
    options.onSplitPaused?.(false);
    if (heatmapEnabled) {
      void refreshHeatmap();
    }
    publish();
  }

  function stopSplitReplay(): void {
    if (!split) {
      return;
    }
    split = null;
    splitBeforeHeatmap = null;
    splitAfterHeatmap = null;
    mode = 'play';
    accumulator = 0;
    options.onSplitPaused?.(false);
    if (heatmapEnabled) {
      void refreshHeatmap();
    } else {
      publish();
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (isTypingTarget(event.target)) {
      return;
    }

    if (event.code === 'KeyR') {
      if (!event.repeat) {
        restart();
      }
      event.preventDefault();
      return;
    }

    if (event.code === 'KeyP') {
      if (!event.repeat) {
        replayLast();
      }
      event.preventDefault();
      return;
    }

    if (
      deathReview &&
      mode === 'play' &&
      (event.code === 'ArrowLeft' || event.code === 'ArrowRight')
    ) {
      scrubTo(scrubFrame + (event.code === 'ArrowLeft' ? -1 : 1));
      event.preventDefault();
      return;
    }

    if (event.code in KEY_BUTTONS) {
      if (mode === 'play' && !deathReview) {
        held.add(event.code);
      }
      event.preventDefault();
    }
  }

  function onKeyUp(event: KeyboardEvent): void {
    if (event.code in KEY_BUTTONS) {
      held.delete(event.code);
      event.preventDefault();
    }
  }

  function onBlur(): void {
    held.clear();
    accumulator = 0;
    lastTime = null;
  }

  function onVisibilityChange(): void {
    if (document.hidden) {
      held.clear();
      accumulator = 0;
      lastTime = null;
    }
  }

  function tick(now: number): void {
    if (destroyed) {
      return;
    }

    if (lastTime === null) {
      lastTime = now;
    }

    let delta = now - lastTime;
    lastTime = now;
    if (delta > MAX_FRAME_DELTA_MS) {
      delta = MAX_FRAME_DELTA_MS;
    }

    if (mode === 'split' && split) {
      if (split.paused) {
        accumulator = 0;
      } else {
        accumulator += delta;
        let steps = 0;

        while (accumulator >= STEP_MS && steps < MAX_STEPS_PER_FRAME) {
          if (split.frame < split.totalFrames) {
            split.frame += 1;
          } else {
            split.holdFrames += 1;
            if (split.holdFrames >= 90) {
              split.frame = 0;
              split.holdFrames = 0;
            }
          }
          accumulator -= STEP_MS;
          steps += 1;
        }

        if (steps === MAX_STEPS_PER_FRAME) {
          accumulator = 0;
        }
      }
    } else if (mode === 'replay' && replayRun) {
      const total = replayRun.inputs.length;
      if (replayFrame < total) {
        accumulator += delta;
        let steps = 0;

        while (
          accumulator >= STEP_MS &&
          steps < MAX_STEPS_PER_FRAME &&
          replayFrame < total
        ) {
          state = step(state, replayRun.inputs[replayFrame], replayRun.params, LEVEL);
          replayFrame += 1;
          accumulator -= STEP_MS;
          steps += 1;
        }

        if (steps === MAX_STEPS_PER_FRAME || replayFrame >= total) {
          accumulator = 0;
        }
      } else {
        accumulator = 0;
      }
    } else if (state.status === 'running') {
      accumulator += delta;
      let steps = 0;

      while (
        accumulator >= STEP_MS &&
        steps < MAX_STEPS_PER_FRAME &&
        state.status === 'running'
      ) {
        state = recorder.step(readInput());
        accumulator -= STEP_MS;
        steps += 1;
      }

      if (steps === MAX_STEPS_PER_FRAME || state.status !== 'running') {
        accumulator = 0;
      }
      if (state.status !== 'running') {
        saveCompletedRun();
      }
    } else {
      // Dead or won: the simulation stays frozen until R restarts it.
      accumulator = 0;
    }

    publish();
    rafId = requestAnimationFrame(tick);
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);

  publish();
  rafId = requestAnimationFrame(tick);

  return {
    restart,
    replayLast,
    loadPresetRun,
    scrubTo,
    setGhostTrails,
    setParams,
    setHeatmapEnabled,
    setAfterParams,
    playFromHere,
    scrubSplit,
    setSplitPaused,
    startSplitReplay,
    stopSplitReplay,
    destroy(): void {
      destroyed = true;
      heatmapToken += 1;
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
