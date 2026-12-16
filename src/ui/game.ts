import {
  DEFAULT_MECHANICS_PARAMS,
  FIXED_HZ,
  INPUT,
  LEVEL,
  createInitialState,
  createRunRecorder,
  step,
  type Run,
  type RunRecorder,
  type SimState,
} from '../engine';
import { renderGame, setupStageCanvas } from '../render/canvas';
import { RunStore } from './runStore';

export interface GameHandle {
  restart(): void;
  replayLast(): void;
  destroy(): void;
}

export interface GameOptions {
  runStore?: RunStore;
  onRunsChanged?: (runs: readonly Run[]) => void;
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
    const replayInfo =
      mode === 'replay' && replayRun
        ? { frame: replayFrame, totalFrames: replayRun.inputs.length }
        : undefined;

    renderGame(ctx, state, LEVEL, replayInfo ? { replay: replayInfo } : {});

    // Minimal run telemetry for accessibility tooling and end-to-end tests.
    canvas.dataset.frame = String(state.frame);
    canvas.dataset.status = state.status;
    canvas.dataset.x = state.x.toFixed(2);
    canvas.dataset.y = state.y.toFixed(2);
    canvas.dataset.grounded = String(state.grounded);
    canvas.dataset.mode = mode;
    canvas.dataset.replayFrame = String(replayInfo?.frame ?? 0);
    canvas.dataset.replayTotal = String(replayInfo?.totalFrames ?? 0);
    canvas.dataset.runId = mode === 'replay' && replayRun ? replayRun.id : recorder.id;
    canvas.dataset.savedRuns = String(store.list().length);
  }

  function startLiveRun(): void {
    mode = 'play';
    replayRun = null;
    replayFrame = 0;
    runSaved = false;
    recorder = createRunRecorder(LEVEL, params, createRunId());
    state = recorder.state;
    accumulator = 0;
    publish();
  }

  function startReplay(run: Run): void {
    mode = 'replay';
    replayRun = run;
    replayFrame = 0;
    state = createInitialState(LEVEL);
    accumulator = 0;
    publish();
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

    if (event.code in KEY_BUTTONS) {
      if (mode === 'play') {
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
