import { PERSONAS, PERSONA_IDS } from '../sim/personas';
import type { TimingWindow } from '../sim/types';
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

function makeSide(
  side: 'before' | 'after',
  label: string,
  subtitle: string,
  outcome: FixOutcome,
): HTMLElement {
  const metrics = side === 'before' ? outcome.beforeMetrics : outcome.afterMetrics;
  const window = (metrics.average ?? metrics.novice ?? metrics.expert).timingWindow;

  const card = document.createElement('div');
  card.className = `split-card split-card--${side}`;
  card.dataset.side = side;
  card.dataset.role = `split-${side}`;

  const head = document.createElement('div');
  head.className = 'split-card__head';

  const tag = document.createElement('span');
  tag.className = 'split-card__tag';
  tag.textContent = label;

  const name = document.createElement('span');
  name.className = 'split-card__subtitle';
  name.textContent = subtitle;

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

  card.append(head, rates, windowLine);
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
        makeSide('before', 'BEFORE', 'current params', outcome),
        makeSide('after', 'AFTER', outcome.patchName, outcome),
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
