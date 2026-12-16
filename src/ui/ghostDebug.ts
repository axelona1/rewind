import { DEFAULT_MECHANICS_PARAMS, LEVEL, type MechanicsParams, type SpotId } from '../engine';
import { runGhostsAsync } from '../sim/ghostPool';
import { PERSONAS, PERSONA_IDS, type PersonaId } from '../sim/personas';
import type { GhostMetrics, TimingWindow } from '../sim/types';
import { createButton } from './buttons';

export const GHOST_DEBUG_COUNT = 300;
export const GHOST_DEBUG_SEED = 20261216;

export interface GhostDebugOptions {
  onResult: (metrics: GhostMetrics | null) => void;
  params?: MechanicsParams;
  count?: number;
  seed?: number;
}

export interface GhostDebugHandle {
  element: HTMLDetailsElement;
  setOpen(open: boolean): void;
  destroy(): void;
}

function formatOffset(offset: number): string {
  return offset > 0 ? `+${offset}` : String(offset);
}

function formatWindow(window: TimingWindow): string {
  if (window.offsets.length === 0) {
    return 'none (0 frames)';
  }
  const first = window.offsets[0];
  const last = window.offsets[window.offsets.length - 1];
  return `${window.width} frames (${formatOffset(first)}..${formatOffset(last)})`;
}

function formatDeaths(deaths: GhostMetrics['deaths']): string {
  const entries = Object.entries(deaths).filter(([, count]) => (count ?? 0) > 0);
  if (entries.length === 0) {
    return 'none';
  }
  return entries.map(([spotId, count]) => `${spotId} ${count}`).join(', ');
}

export function createGhostDebug(options: GhostDebugOptions): GhostDebugHandle {
  const params = options.params ?? DEFAULT_MECHANICS_PARAMS;
  const count = options.count ?? GHOST_DEBUG_COUNT;
  const seed = options.seed ?? GHOST_DEBUG_SEED;

  const details = document.createElement('details');
  details.className = 'ghost-debug';
  details.open = true;
  details.dataset.role = 'ghost-debug';

  const summary = document.createElement('summary');

  const summaryTitle = document.createElement('span');
  summaryTitle.textContent = 'Ghost debug';

  const badge = document.createElement('span');
  badge.className = 'ghost-debug__badge';
  badge.textContent = 'temporary';

  summary.append(summaryTitle, badge);

  const body = document.createElement('div');
  body.className = 'ghost-debug__body';

  const controls = document.createElement('div');
  controls.className = 'ghost-debug__controls';

  const spotField = document.createElement('label');
  spotField.className = 'ghost-debug__field';
  spotField.append('Spot');
  const spotSelect = document.createElement('select');
  spotSelect.dataset.role = 'ghost-spot';
  spotSelect.setAttribute('aria-label', 'Ghost debug spot');
  for (const spot of LEVEL.spots) {
    const option = document.createElement('option');
    option.value = spot.id;
    option.textContent = spot.label;
    spotSelect.append(option);
  }
  spotSelect.value = 'late-gap';
  spotField.append(spotSelect);

  const personaField = document.createElement('label');
  personaField.className = 'ghost-debug__field';
  personaField.append('Persona');
  const personaSelect = document.createElement('select');
  personaSelect.dataset.role = 'ghost-persona';
  personaSelect.setAttribute('aria-label', 'Ghost debug persona');
  for (const personaId of PERSONA_IDS) {
    const option = document.createElement('option');
    option.value = personaId;
    option.textContent = PERSONAS[personaId].label;
    personaSelect.append(option);
  }
  personaSelect.value = 'average';
  personaField.append(personaSelect);

  controls.append(spotField, personaField);

  const runButton = createButton(`Run ${count} ghosts`, { variant: 'ghost' });
  runButton.type = 'button';
  runButton.classList.add('ghost-debug__run');
  runButton.dataset.action = 'run-ghosts';

  const metrics = document.createElement('p');
  metrics.className = 'ghost-debug__metrics';
  metrics.dataset.role = 'ghost-metrics';
  metrics.setAttribute('aria-live', 'polite');
  metrics.textContent = 'No ghost run yet.';

  const meta = document.createElement('p');
  meta.className = 'ghost-debug__meta';
  meta.dataset.role = 'ghost-meta';

  body.append(controls, runButton, metrics, meta);
  details.append(summary, body);

  let running = false;
  let destroyed = false;

  runButton.addEventListener('click', async () => {
    if (running || destroyed) {
      return;
    }

    const spotId = spotSelect.value as SpotId;
    const persona = personaSelect.value as PersonaId;

    running = true;
    runButton.disabled = true;
    runButton.textContent = 'Running ghosts…';
    metrics.textContent = `Running ${count} ghosts…`;
    meta.textContent = '';
    options.onResult(null);

    const startedAt = performance.now();
    try {
      const result = await runGhostsAsync(spotId, params, persona, count, seed);
      if (destroyed) {
        return;
      }
      const elapsedMs = performance.now() - startedAt;
      metrics.textContent = `Success ${(result.successRate * 100).toFixed(1)}% · Window ${formatWindow(result.timingWindow)} · ${elapsedMs.toFixed(0)} ms`;
      meta.textContent = `${result.spotId ?? spotId} · ${PERSONAS[result.persona].label} · ${result.n} ghosts · seed ${seed} · max jump ${result.maxJumpHeight.toFixed(1)} px · land ${result.timeToLand.toFixed(1)} f · deaths: ${formatDeaths(result.deaths)}`;
      options.onResult(result);
    } catch (error) {
      if (destroyed) {
        return;
      }
      metrics.textContent = `Ghost run failed: ${error instanceof Error ? error.message : String(error)}`;
      meta.textContent = '';
      options.onResult(null);
    } finally {
      if (!destroyed) {
        running = false;
        runButton.disabled = false;
        runButton.textContent = `Run ${count} ghosts`;
      }
    }
  });

  return {
    element: details,
    setOpen(open: boolean): void {
      details.open = open;
    },
    destroy(): void {
      destroyed = true;
    },
  };
}
