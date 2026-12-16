import {
  DEFAULT_MECHANICS_PARAMS,
  FIXED_HZ,
  INPUT,
  LEVEL,
  createInitialState,
  step,
  type SimState,
} from '../engine';
import { renderGame, setupStageCanvas } from '../render/canvas';

export interface GameHandle {
  restart(): void;
  destroy(): void;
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
 * - the simulation advances in whole 1/60 s steps from an accumulator.
 */
export function startGame(canvas: HTMLCanvasElement): GameHandle {
  const ctx = setupStageCanvas(canvas);
  const params = DEFAULT_MECHANICS_PARAMS;

  let state: SimState = createInitialState(LEVEL);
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
    renderGame(ctx, state, LEVEL);
    // Minimal run telemetry for accessibility tooling and end-to-end tests.
    canvas.dataset.frame = String(state.frame);
    canvas.dataset.status = state.status;
    canvas.dataset.x = state.x.toFixed(2);
    canvas.dataset.y = state.y.toFixed(2);
    canvas.dataset.grounded = String(state.grounded);
  }

  function restart(): void {
    state = createInitialState(LEVEL);
    accumulator = 0;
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

    if (event.code in KEY_BUTTONS) {
      held.add(event.code);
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

    if (state.status === 'running') {
      accumulator += delta;
      let steps = 0;

      while (accumulator >= STEP_MS && steps < MAX_STEPS_PER_FRAME && state.status === 'running') {
        state = step(state, readInput(), params, LEVEL);
        accumulator -= STEP_MS;
        steps += 1;
      }

      if (steps === MAX_STEPS_PER_FRAME || state.status !== 'running') {
        accumulator = 0;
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
