import {
  DEFAULT_MECHANICS_PARAMS,
  FIXED_HZ,
  INPUT,
  LEVEL,
  createRunRecorder,
  type Run,
  type RunRecorder,
  type SimState,
} from '../engine';
import {
  PLAYTEST_CODE_HEADER,
  PLAYTEST_CODE_STORAGE_KEY,
  buildPlaytestSubmission,
} from '../playtest/protocol';
import { getOrCreatePlayerId } from '../playtest/player';
import { renderGame, setupStageCanvas } from '../render/canvas';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../render/stage';

export const PLAYTEST_INSTRUCTIONS = 'Play until you reach the goal. Every death helps.';
export const PLAYTEST_CONSENT =
  'Your key presses are recorded anonymously to tune this game. No personal data is stored.';

const KEY_BUTTONS: Record<string, number> = {
  ArrowLeft: INPUT.LEFT,
  ArrowRight: INPUT.RIGHT,
  KeyZ: INPUT.JUMP,
  KeyX: INPUT.DASH,
};

const STEP_MS = 1000 / FIXED_HZ;
const MAX_STEPS_PER_FRAME = 8;
const MAX_FRAME_DELTA_MS = 250;
const AUTO_RESTART_MS = 1500;

let fallbackRunCounter = 0;

function createRunId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `playtest-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to the timestamp/counter id.
  }
  fallbackRunCounter += 1;
  return `playtest-${Date.now().toString(36)}-${fallbackRunCounter}`;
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
 * Read ?playtest=CODE once from the URL, keep it in sessionStorage and remove
 * it from the visible address bar. Returns the code only when the query param
 * is present, so the main REWIND app is unaffected otherwise.
 */
export function capturePlaytestCodeFromUrl(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get('playtest')?.trim();
    if (!fromUrl) {
      return null;
    }
    try {
      window.sessionStorage.setItem(PLAYTEST_CODE_STORAGE_KEY, fromUrl);
    } catch {
      // Storage can be blocked; the returned code still works for this page.
    }
    url.searchParams.delete('playtest');
    const query = url.searchParams.toString();
    const next = `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
    window.history.replaceState({}, '', next);
    return fromUrl;
  } catch {
    return null;
  }
}

export interface PlaytestHandle {
  destroy(): void;
}

export interface PlaytestOptions {
  fetchImpl?: typeof fetch;
}

/**
 * Minimal playtest screen: game, short instructions, optional nickname and
 * consent line. Every completed run (death or goal) is POSTed to /api/runs.
 */
export function mountPlaytest(
  root: HTMLElement,
  code: string,
  options: PlaytestOptions = {},
): PlaytestHandle {
  const fetchImpl = options.fetchImpl ?? fetch;
  root.replaceChildren();

  const shell = document.createElement('div');
  shell.className = 'playtest-shell';
  shell.dataset.role = 'playtest-shell';

  const instructions = document.createElement('p');
  instructions.className = 'playtest-instructions';
  instructions.dataset.role = 'playtest-instructions';
  instructions.textContent = PLAYTEST_INSTRUCTIONS;

  const stageFrame = document.createElement('div');
  stageFrame.className = 'playtest-stage-frame';

  const canvas = document.createElement('canvas');
  canvas.id = 'playtest-stage';
  canvas.dataset.role = 'playtest-canvas';
  canvas.width = STAGE_WIDTH;
  canvas.height = STAGE_HEIGHT;
  canvas.setAttribute('aria-label', `REWIND playtest stage, ${STAGE_WIDTH} by ${STAGE_HEIGHT} pixels`);
  canvas.textContent = `REWIND playtest stage (${STAGE_WIDTH} × ${STAGE_HEIGHT})`;
  stageFrame.append(canvas);

  const footer = document.createElement('div');
  footer.className = 'playtest-footer';

  const nicknameLabel = document.createElement('label');
  nicknameLabel.className = 'playtest-nickname';
  nicknameLabel.htmlFor = 'playtest-nickname';
  nicknameLabel.textContent = 'Nickname (optional)';
  const nicknameInput = document.createElement('input');
  nicknameInput.id = 'playtest-nickname';
  nicknameInput.dataset.role = 'playtest-nickname';
  nicknameInput.type = 'text';
  nicknameInput.maxLength = 20;
  nicknameInput.autocomplete = 'off';
  nicknameInput.spellcheck = false;
  nicknameInput.placeholder = 'optional';
  nicknameLabel.append(nicknameInput);

  const consent = document.createElement('p');
  consent.className = 'playtest-consent';
  consent.dataset.role = 'playtest-consent';
  consent.textContent = PLAYTEST_CONSENT;

  footer.append(nicknameLabel, consent);

  const status = document.createElement('p');
  status.className = 'playtest-status';
  status.dataset.role = 'playtest-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  shell.append(instructions, stageFrame, footer, status);
  root.append(shell);

  const ctx = setupStageCanvas(canvas);
  const params = { ...DEFAULT_MECHANICS_PARAMS };
  const playerId = getOrCreatePlayerId();
  const held = new Set<string>();

  let recorder: RunRecorder = createRunRecorder(LEVEL, params, createRunId());
  let state: SimState = recorder.state;
  let accumulator = 0;
  let lastTime: number | null = null;
  let rafId = 0;
  let destroyed = false;
  let finished = false;
  let sentRunId: string | null = null;
  let restartTimer: number | null = null;

  function readInput(): number {
    let mask = 0;
    for (const key of held) {
      const bit = KEY_BUTTONS[key];
      if (bit !== undefined) {
        mask |= bit;
      }
    }
    return mask;
  }

  function publish(): void {
    renderGame(ctx, state, LEVEL, {});
    canvas.dataset.frame = String(state.frame);
    canvas.dataset.status = state.status;
    canvas.dataset.x = state.x.toFixed(2);
    canvas.dataset.y = state.y.toFixed(2);
    canvas.dataset.grounded = String(state.grounded);
    canvas.dataset.mode = 'playtest';
  }

  function setStatus(message: string): void {
    status.textContent = message;
  }

  async function sendRun(run: Run): Promise<void> {
    const submission = buildPlaytestSubmission(
      run,
      playerId,
      nicknameInput.value.trim() || undefined,
    );
    try {
      const response = await fetchImpl('/api/runs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [PLAYTEST_CODE_HEADER]: code,
        },
        body: JSON.stringify(submission),
      });
      if (!response.ok) {
        let message = `status ${response.status}`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) {
            message = payload.error;
          }
        } catch {
          // Keep the status fallback.
        }
        setStatus(`Could not save run: ${message}`);
        return;
      }
      canvas.dataset.lastRunSaved = 'true';
      setStatus(
        run.result === 'died'
          ? 'Run saved. Every death helps — restarting…'
          : 'Goal reached! Run saved — restarting…',
      );
    } catch {
      canvas.dataset.lastRunSaved = 'false';
      setStatus('Could not save run (network error).');
    }
  }

  function finishRun(): void {
    if (finished) {
      return;
    }
    finished = true;
    held.clear();
    const run = recorder.toRun();
    if (run && sentRunId !== run.id) {
      sentRunId = run.id;
      void sendRun(run);
    }
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
    }
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (!destroyed) {
        restart();
      }
    }, AUTO_RESTART_MS);
  }

  function restart(): void {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
    held.clear();
    finished = false;
    sentRunId = null;
    recorder = createRunRecorder(LEVEL, params, createRunId());
    state = recorder.state;
    accumulator = 0;
    lastTime = null;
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
      if (!finished && state.status === 'running') {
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

    if (state.status === 'running' && !finished) {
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
        finishRun();
      }
    } else {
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
    destroy(): void {
      destroyed = true;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    },
  };
}
