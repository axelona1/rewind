import { PERSONAS, PERSONA_IDS } from '../sim/personas';
import type { TimingWindow } from '../sim/types';
import type { AfterVerdict } from './afterVerdict';
import type { FixOutcome } from './fixTypes';

export interface SplitSummaryHandle {
  element: HTMLElement;
  show(outcome: FixOutcome): void;
  hide(): void;
}

function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function formatOffset(offset: number): string {
  return offset > 0 ? `+${offset}` : String(offset);
}

export function formatTimingWindow(window: TimingWindow): string {
  if (window.offsets.length === 0) {
    return 'none (0 frames)';
  }
  const first = window.offsets[0];
  const last = window.offsets[window.offsets.length - 1];
  return `${window.width} frames (${formatOffset(first)}..${formatOffset(last)})`;
}

/** One cell per offset in [-12, +12]: lit cells are frames that still clear it. */
function makeWindowBar(window: TimingWindow): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'split-card__cells';
  bar.dataset.role = 'timing-window-bar';
  const offsets = new Set(window.offsets);

  for (let offset = -12; offset <= 12; offset += 1) {
    const cell = document.createElement('span');
    cell.className = 'split-card__cell';
    cell.dataset.offset = String(offset);
    if (offsets.has(offset)) {
      cell.classList.add('on');
    }
    bar.append(cell);
  }
  return bar;
}

function makeBeforeSide(outcome: FixOutcome): HTMLElement {
  const metrics = outcome.beforeMetrics;
  const window = (metrics.average ?? metrics.novice ?? metrics.expert).timingWindow;

  const card = document.createElement('div');
  card.className = 'split-card split-card--before';
  card.dataset.side = 'before';
  card.dataset.role = 'split-before';

  const head = document.createElement('div');
  head.className = 'split-card__head';

  const tag = document.createElement('span');
  tag.className = 'split-card__tag';
  tag.textContent = 'BEFORE';

  const name = document.createElement('span');
  name.className = 'split-card__subtitle';
  name.textContent = 'current params';

  head.append(tag, name);

  const rates = document.createElement('ul');
  rates.className = 'split-card__rates';
  rates.dataset.role = 'persona-rates';

  for (const persona of PERSONA_IDS) {
    const item = document.createElement('li');
    item.dataset.persona = persona;
    item.dataset.rate = String(metrics[persona].successRate);

    const personaLabel = document.createElement('span');
    personaLabel.textContent = PERSONAS[persona].label;

    const value = document.createElement('strong');
    value.textContent = formatPercent(metrics[persona].successRate);

    item.append(personaLabel, value);
    rates.append(item);
  }

  const windowLine = document.createElement('p');
  windowLine.className = 'split-card__window';
  windowLine.dataset.role = 'timing-window';
  windowLine.textContent = `Timing window: ${formatTimingWindow(window)}`;

  card.append(head, rates, windowLine, makeWindowBar(window));
  return card;
}

function makeAfterSide(outcome: FixOutcome, verdict: AfterVerdict): HTMLElement {
  const before = outcome.beforeMetrics;
  const after = outcome.afterMetrics;
  const window = (after.average ?? after.novice ?? after.expert).timingWindow;

  const card = document.createElement('div');
  card.className = verdict.success
    ? 'split-card split-card--after'
    : 'split-card split-card--after split-card--after-falls';
  card.dataset.side = 'after';
  card.dataset.role = 'split-after';
  card.dataset.verdict = verdict.tone;

  const head = document.createElement('div');
  head.className = 'split-card__head';

  const tag = document.createElement('span');
  tag.className = 'split-card__tag';
  tag.textContent = 'AFTER';

  const name = document.createElement('span');
  name.className = 'split-card__subtitle';
  name.textContent = outcome.patchName;

  head.append(tag, name);

  // Honest AFTER label: green "Cleared" only when the exact inputs pass.
  const verdictLine = document.createElement('p');
  verdictLine.className = 'split-card__verdict';
  verdictLine.dataset.role = 'after-verdict';
  verdictLine.dataset.success = String(verdict.success);
  verdictLine.textContent = verdict.success ? verdict.statusText : (verdict.detailText ?? verdict.statusText);

  const rates = document.createElement('ul');
  rates.className = 'split-card__rates';
  rates.dataset.role = 'persona-rates';

  for (const persona of PERSONA_IDS) {
    const item = document.createElement('li');
    item.dataset.persona = persona;
    item.dataset.before = String(before[persona].successRate);
    item.dataset.after = String(after[persona].successRate);

    const personaLabel = document.createElement('span');
    personaLabel.textContent = PERSONAS[persona].label;

    const value = document.createElement('strong');
    value.textContent = `${formatPercent(before[persona].successRate)} → ${formatPercent(
      after[persona].successRate,
    )}`;

    item.append(personaLabel, value);
    rates.append(item);
  }

  const windowLine = document.createElement('p');
  windowLine.className = 'split-card__window';
  windowLine.dataset.role = 'timing-window';
  windowLine.textContent = `Timing window: ${formatTimingWindow(window)}`;

  card.append(head, verdictLine, rates, windowLine, makeWindowBar(window));
  return card;
}

export function createSplitSummary(): SplitSummaryHandle {
  const element = document.createElement('div');
  element.className = 'split-summary';
  element.dataset.role = 'split-summary';
  element.hidden = true;

  return {
    element,
    show(outcome: FixOutcome): void {
      element.replaceChildren(
        makeBeforeSide(outcome),
        makeAfterSide(outcome, outcome.afterVerdict),
      );
      element.dataset.spotId = outcome.spotId;
      element.hidden = false;
    },
    hide(): void {
      element.hidden = true;
      element.replaceChildren();
    },
  };
}
