import {
  DEFAULT_MECHANICS_PARAMS,
  LEVEL,
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  type MechanicsParamSpec,
  type MechanicsParams,
  type SpotId,
} from '../engine';
import { runGhosts } from '../sim/ghosts';
import { runGhostsAsync } from '../sim/ghostPool';
import { PERSONAS, PERSONA_IDS, type PersonaId } from '../sim/personas';
import type { GhostMetrics, TimingWindow } from '../sim/types';
import { ACCESS_CODE_HEADER, ACCESS_MESSAGE, getAccessCode } from './accessCode';
import { createButton } from './buttons';
import type { RouterTraceEntry } from './panels';

export const GHOST_DEBUG_COUNT = 300;
export const GHOST_DEBUG_SEED = 20261216;

export interface GhostDebugOptions {
  onResult: (metrics: GhostMetrics | null) => void;
  onRouterTrace?: (entry: RouterTraceEntry) => void;
  params?: MechanicsParams;
  count?: number;
  seed?: number;
}

interface NexusProposeResponse {
  patches: Array<{ name: string; changes: Record<string, number>; rationale: string }>;
  contracts: Array<{
    metric: string;
    spotId?: string;
    persona?: string;
    op: string;
    value: number;
    tolerance?: number;
  }>;
  patchNotes: string;
  servedModel: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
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

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function formatContract(contract: NexusProposeResponse['contracts'][number]): string {
  const scope = `${contract.spotId ? ` @ ${contract.spotId}` : ''}${
    contract.persona ? ` (${contract.persona})` : ''
  }`;
  if (contract.op === 'within') {
    return `${contract.metric}${scope} within ${formatNumber(contract.value)} ± ${formatNumber(contract.tolerance ?? 0)}`;
  }
  return `${contract.metric}${scope} ${contract.op} ${formatNumber(contract.value)}`;
}

export function createGhostDebug(options: GhostDebugOptions): GhostDebugHandle {
  const params = options.params ?? DEFAULT_MECHANICS_PARAMS;
  const count = options.count ?? GHOST_DEBUG_COUNT;
  const seed = options.seed ?? GHOST_DEBUG_SEED;

  const details = document.createElement('details');
  details.className = 'ghost-debug';
  details.open = false;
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

  const nexusButton = createButton('Nexus check', { variant: 'ghost' });
  nexusButton.type = 'button';
  nexusButton.classList.add('ghost-debug__run', 'ghost-debug__nexus');
  nexusButton.dataset.action = 'nexus-check';

  const nexusStatus = document.createElement('p');
  nexusStatus.className = 'ghost-debug__meta';
  nexusStatus.dataset.role = 'nexus-meta';
  nexusStatus.setAttribute('aria-live', 'polite');
  nexusStatus.textContent = 'Ask Nexus for 3 patches on the late-gap sample.';

  const nexusResult = document.createElement('div');
  nexusResult.className = 'nexus-result';
  nexusResult.dataset.role = 'nexus-result';
  nexusResult.hidden = true;

  body.append(controls, runButton, metrics, meta, nexusButton, nexusStatus, nexusResult);
  details.append(summary, body);

  let running = false;
  let nexusRunning = false;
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

  function buildNexusSample(): unknown {
    const paramSchema = MECHANICS_PARAM_KEYS.map((key) => {
      const spec: MechanicsParamSpec = MECHANICS_PARAMS[key];
      return {
        name: key,
        description: spec.description,
        min: spec.min,
        max: spec.max,
        default: spec.default,
        step: spec.step,
        integer: spec.integer === true,
      };
    });
    const baseline = runGhosts('late-gap', params, 'average', count, seed);
    return {
      request: "late jumps feel unfair, don't change jump height",
      diagnosis:
        'The jump was pressed after leaving the ledge; with no coyote time the jump never started and the player fell into the late gap.',
      params,
      paramSchema,
      spotId: 'late-gap',
      baselineMetrics: {
        spotId: 'late-gap',
        persona: 'average',
        n: baseline.n,
        successRate: baseline.successRate,
        timingWindow: baseline.timingWindow,
        maxJumpHeight: baseline.maxJumpHeight,
        timeToLand: baseline.timeToLand,
        deaths: baseline.deaths,
      },
    };
  }

  function renderNexusResult(result: NexusProposeResponse): void {
    nexusResult.replaceChildren();

    const patchesTitle = document.createElement('p');
    patchesTitle.className = 'nexus-section-title';
    patchesTitle.textContent = `Patches (${result.patches.length})`;
    nexusResult.append(patchesTitle);

    result.patches.forEach((patch, index) => {
      const card = document.createElement('div');
      card.className = 'nexus-patch';
      card.dataset.patchIndex = String(index);
      card.dataset.patchName = patch.name;
      card.dataset.patchChanges = JSON.stringify(patch.changes);

      const name = document.createElement('div');
      name.className = 'nexus-patch__name';
      name.textContent = patch.name;

      const changes = document.createElement('div');
      changes.className = 'nexus-patch__changes';
      for (const [param, value] of Object.entries(patch.changes)) {
        const chip = document.createElement('span');
        chip.className = 'nexus-change';
        chip.textContent = `${param} `;
        const strong = document.createElement('b');
        strong.textContent = formatNumber(value);
        chip.append(strong);
        changes.append(chip);
      }

      const rationale = document.createElement('p');
      rationale.className = 'nexus-patch__rationale';
      rationale.textContent = patch.rationale;

      card.append(name, changes, rationale);
      nexusResult.append(card);
    });

    const contractsTitle = document.createElement('p');
    contractsTitle.className = 'nexus-section-title';
    contractsTitle.textContent = `Contracts (${result.contracts.length})`;
    nexusResult.append(contractsTitle);

    const contractsList = document.createElement('ul');
    contractsList.className = 'nexus-contracts';
    contractsList.dataset.role = 'nexus-contracts';
    for (const contract of result.contracts) {
      const item = document.createElement('li');
      item.className = 'nexus-contract';
      item.dataset.metric = contract.metric;
      item.dataset.op = contract.op;
      if (contract.spotId) {
        item.dataset.spotId = contract.spotId;
      }
      if (contract.persona) {
        item.dataset.persona = contract.persona;
      }
      item.textContent = formatContract(contract);
      contractsList.append(item);
    }
    nexusResult.append(contractsList);

    if (result.patchNotes) {
      const notes = document.createElement('p');
      notes.className = 'nexus-notes';
      notes.dataset.role = 'nexus-notes';
      notes.textContent = result.patchNotes;
      nexusResult.append(notes);
    }

    nexusResult.hidden = false;
  }

  nexusButton.addEventListener('click', async () => {
    if (nexusRunning || destroyed) {
      return;
    }

    const accessCode = getAccessCode();
    if (!accessCode) {
      nexusStatus.className = 'ghost-debug__meta ghost-debug__meta--error';
      nexusStatus.textContent = ACCESS_MESSAGE;
      nexusResult.hidden = true;
      nexusResult.replaceChildren();
      return;
    }

    nexusRunning = true;
    nexusButton.disabled = true;
    nexusButton.textContent = 'Asking Nexus…';
    nexusStatus.className = 'ghost-debug__meta';
    nexusStatus.textContent = 'Calling /api/propose…';
    nexusResult.hidden = true;
    nexusResult.replaceChildren();

    try {
      const response = await fetch('/api/propose', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [ACCESS_CODE_HEADER]: accessCode,
        },
        body: JSON.stringify(buildNexusSample()),
      });
      const text = await response.text();
      let data: unknown = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }

      if (!response.ok) {
        const errorBody = data as { error?: string; details?: string } | null;
        const message = errorBody?.error
          ? `${errorBody.error}${errorBody.details ? ` (${errorBody.details})` : ''}`
          : `Request failed with status ${response.status}`;
        throw new Error(message);
      }

      if (!data || typeof data !== 'object') {
        throw new Error('Server returned an invalid JSON response.');
      }

      if (destroyed) {
        return;
      }

      const result = data as NexusProposeResponse;
      renderNexusResult(result);
      nexusStatus.className = 'ghost-debug__meta ghost-debug__meta--success';
      nexusStatus.textContent = `Served by ${result.servedModel} · ${Math.round(result.latencyMs)} ms · ${result.promptTokens} in / ${result.completionTokens} out tokens`;
      options.onRouterTrace?.({
        step: 'propose',
        servedModel: result.servedModel,
        latencyMs: result.latencyMs,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
      });
    } catch (error) {
      if (destroyed) {
        return;
      }
      nexusStatus.className = 'ghost-debug__meta ghost-debug__meta--error';
      nexusStatus.textContent = `Nexus check failed: ${error instanceof Error ? error.message : String(error)}`;
      nexusResult.hidden = true;
      nexusResult.replaceChildren();
    } finally {
      if (!destroyed) {
        nexusRunning = false;
        nexusButton.disabled = false;
        nexusButton.textContent = 'Nexus check';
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
