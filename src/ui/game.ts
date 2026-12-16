import {
  DEFAULT_MECHANICS_PARAMS,
  FIXED_HZ,
  INPUT,
  LEVEL,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  createInitialState,
  createRunRecorder,
  stateAtFrame,
  step,
  type Run,
  type RunRecorder,
  type SimState,
} from '../engine';
import {
  renderGame,
  setupStageCanvas,
  type GhostTrail,
  type InspectInfo,
  type ReplayInfo,
  type TrailPoint,
} from '../render/canvas';
import type { GhostMetrics } from '../sim/types';
import { createDeathReview, type DeathReview } from './deathReview';
import { RunStore } from './runStore';

export interface GameHandle {
  restart(): void;
  replayLast(): void;
  scrubTo(frame: number): void;
  setGhostTrails(metrics: GhostMetrics | null): void;
  destroy(): void;
}

export interface GameOptions {
  runStore?: RunStore;
  onRunsChanged?: (runs: readonly Run[]) => void;
  onDeathReview?: (review: DeathReview | null) => void;
  onScrub?: (frame: number, deathFrame: number) => void;
}

type GameMode = 'play' | 'replay';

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
  const params = DEFAULT_MECHANICS_PARAMS;
  const store = options.runStore ?? new RunStore();

  let mode: GameMode = 'play';
  let recorder: RunRecorder = createRunRecorder(LEVEL, params, createRunId());
  let state: SimState = recorder.state;
  let runSaved = false;
  let replayRun: Run | null = null;
  let replayFrame = 0;
  let deathReview: DeathReview | null = null;
  let scrubFrame = 0;
  let trailPoints: TrailPoint[] = [];
  let ghostTrails: GhostTrail[] = [];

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
    let replayInfo: ReplayInfo | undefined;
    let inspectInfo: InspectInfo | undefined;
    let trail: TrailPoint[] | undefined;
    let viewState: SimState = state;

    if (mode === 'replay' && replayRun) {
      replayInfo = { frame: replayFrame, totalFrames: replayRun.inputs.length };
    } else if (mode === 'play' && deathReview) {
      inspectInfo = { frame: scrubFrame, deathFrame: deathReview.deathFrame };
      viewState = stateAtFrame(deathReview.run, deathReview.run.params, LEVEL, scrubFrame);
      trail = trailPoints.slice(0, scrubFrame + 1);
    }

    renderGame(ctx, viewState, LEVEL, {
      replay: replayInfo,
      inspect: inspectInfo,
      trail,
      ghosts: ghostTrails.length > 0 ? ghostTrails : undefined,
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
  }

  function startLiveRun(): void {
    mode = 'play';
    replayRun = null;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    ghostTrails = [];
    runSaved = false;
    recorder = createRunRecorder(LEVEL, params, createRunId());
    state = recorder.state;
    accumulator = 0;
    options.onDeathReview?.(null);
    publish();
  }

  function startReplay(run: Run): void {
    mode = 'replay';
    replayRun = run;
    replayFrame = 0;
    deathReview = null;
    scrubFrame = 0;
    trailPoints = [];
    ghostTrails = [];
    state = createInitialState(LEVEL);
    accumulator = 0;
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

    for (let frame = 0; frame <= review.deathFrame; frame += 1) {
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

    const all = metrics.ghosts;
    const maxTrails = 30;
    const count = Math.min(maxTrails, all.length);
    const picked: GhostTrail[] = [];

    for (let index = 0; index < count; index += 1) {
      const ghostIndex =
        count === all.length
          ? index
          : Math.round((index * (all.length - 1)) / Math.max(1, count - 1));
      const ghost = all[ghostIndex];
      picked.push({ trail: ghost.trail, success: ghost.success, offset: ghost.offset });
    }

    ghostTrails = picked;
    publish();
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

    if (mode === 'replay' && replayRun) {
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
    scrubTo,
    setGhostTrails,
    destroy(): void {
      destroyed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
