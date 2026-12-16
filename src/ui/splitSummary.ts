import { PERSONAS, PERSONA_IDS } from '../sim/personas';
import type { TimingWindow } from '../sim/types';
import type { AfterVerdict } from './afterVerdict';
import type { FixOutcome } from './fixTypes';
import type { RewindRules } from './game';

export interface SplitSummaryOptions {
  onPlayFromHere?: (frame: number, rules: RewindRules) => void;
  onScrubFrame?: (frame: number) => void;
  onTogglePause?: (paused: boolean) => void;
  onCloseSplit?: () => void;
}

export interface SplitSummaryHandle {
  element: HTMLElement;
  show(outcome: FixOutcome): void;
  hide(): void;
  setFrame(frame: number, total: number): void;
  setPaused(paused: boolean): void;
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

  const ghostHeading = document.createElement('p');
  ghostHeading.className = 'split-card__source';
  ghostHeading.dataset.role = 'synthetic-ghosts-label';
  ghostHeading.textContent = 'Synthetic ghosts (simulated, seeded)';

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

  const realBlock = document.createElement('div');
  realBlock.className = 'split-card__real';
  realBlock.dataset.role = 'split-real-before';
  realBlock.dataset.origin = 'real';
  realBlock.dataset.total = String(outcome.realPlayers.total);
  realBlock.dataset.cleared = String(outcome.realPlayers.beforeCleared);
  const realBadge = document.createElement('span');
  realBadge.className = 'origin-badge origin-badge--real';
  realBadge.textContent = 'REAL PLAYERS';
  const realText = document.createElement('span');
  realText.textContent =
    outcome.realPlayers.total > 0
      ? `${outcome.realPlayers.beforeCleared} of ${outcome.realPlayers.total} recorded deaths cleared before`
      : 'No recorded real deaths at this spot imported as tests';
  realBlock.append(realBadge, realText);

  card.append(head, ghostHeading, rates, windowLine, makeWindowBar(window), realBlock);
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

  const ghostHeading = document.createElement('p');
  ghostHeading.className = 'split-card__source';
  ghostHeading.dataset.role = 'synthetic-ghosts-label';
  ghostHeading.textContent = 'Synthetic ghosts (simulated, seeded)';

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

  const realBlock = document.createElement('div');
  realBlock.className = 'split-card__real';
  realBlock.dataset.role = 'split-real-after';
  realBlock.dataset.origin = 'real';
  realBlock.dataset.total = String(outcome.realPlayers.total);
  realBlock.dataset.cleared = String(outcome.realPlayers.afterCleared);
  const realBadge = document.createElement('span');
  realBadge.className = 'origin-badge origin-badge--real';
  realBadge.textContent = 'REAL PLAYERS';
  const realText = document.createElement('span');
  realText.dataset.role = 'real-players-message';
  realText.textContent =
    outcome.realPlayers.total > 0
      ? outcome.realPlayers.message
      : 'No recorded real deaths at this spot imported as tests';
  realBlock.append(realBadge, realText);

  card.append(head, verdictLine, ghostHeading, rates, windowLine, makeWindowBar(window), realBlock);
  return card;
}

export function createSplitSummary(options: SplitSummaryOptions = {}): SplitSummaryHandle {
  const element = document.createElement('div');
  element.className = 'split-summary';
  element.dataset.role = 'split-summary';
  element.hidden = true;

  let selectedRule: RewindRules = 'old';
  let currentFrame = 0;
  let totalFrames = 0;
  let paused = false;

  const controls = document.createElement('div');
  controls.className = 'split-rewind';
  controls.dataset.role = 'split-rewind';

  const head = document.createElement('div');
  head.className = 'split-rewind__head';

  const title = document.createElement('span');
  title.className = 'split-rewind__title';
  title.textContent = 'Play from here';

  const frameLabel = document.createElement('span');
  frameLabel.className = 'split-rewind__frame';
  frameLabel.dataset.role = 'split-frame-label';
  frameLabel.textContent = 'Frame 0 / 0';

  head.append(title, frameLabel);

  const row = document.createElement('div');
  row.className = 'split-rewind__row';

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'split-rewind__slider';
  slider.dataset.action = 'split-scrub';
  slider.min = '0';
  slider.max = '0';
  slider.value = '0';
  slider.step = '1';
  slider.setAttribute('aria-label', 'Split replay frame');

  const rules = document.createElement('div');
  rules.className = 'rewind-rules split-rewind__rules';
  rules.setAttribute('role', 'group');
  rules.setAttribute('aria-label', 'Rules for the rewound attempt');

  const oldButton = document.createElement('button');
  oldButton.type = 'button';
  oldButton.className = 'rewind-rule';
  oldButton.dataset.rule = 'old';
  oldButton.textContent = 'Old rules';
  oldButton.title = 'Play forward with the BEFORE (current) params';

  const newButton = document.createElement('button');
  newButton.type = 'button';
  newButton.className = 'rewind-rule';
  newButton.dataset.rule = 'new';
  newButton.textContent = 'New rules';
  newButton.title = 'Play forward with the AFTER patch params';

  rules.append(oldButton, newButton);

  const pauseButton = document.createElement('button');
  pauseButton.type = 'button';
  pauseButton.className = 'btn split-rewind__pause';
  pauseButton.dataset.action = 'toggle-split-play';
  pauseButton.textContent = 'Pause';

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'btn split-rewind__pause';
  closeButton.dataset.action = 'close-split';
  closeButton.title = 'Return to the death review and its scrubbable timeline';
  closeButton.textContent = 'Back to review';

  const playButton = document.createElement('button');
  playButton.type = 'button';
  playButton.className = 'btn btn--primary split-rewind__go';
  playButton.dataset.action = 'play-from-here-split';
  playButton.textContent = 'Play from here';

  row.append(slider, rules, pauseButton, closeButton, playButton);
  controls.append(head, row);

  function updateFrameLabel(): void {
    frameLabel.textContent = `Frame ${currentFrame} / ${totalFrames}`;
    slider.value = String(currentFrame);
  }

  function updateRuleButtons(): void {
    oldButton.classList.toggle('is-active', selectedRule === 'old');
    oldButton.setAttribute('aria-pressed', String(selectedRule === 'old'));
    newButton.classList.toggle('is-active', selectedRule === 'new');
    newButton.setAttribute('aria-pressed', String(selectedRule === 'new'));
  }

  function updatePauseButton(): void {
    controls.dataset.paused = String(paused);
    pauseButton.textContent = paused ? 'Resume' : 'Pause';
    pauseButton.setAttribute('aria-pressed', String(paused));
  }

  oldButton.addEventListener('click', () => {
    selectedRule = 'old';
    updateRuleButtons();
  });

  newButton.addEventListener('click', () => {
    selectedRule = 'new';
    updateRuleButtons();
  });

  slider.addEventListener('input', () => {
    const next = Number(slider.value);
    if (!Number.isFinite(next)) {
      return;
    }
    currentFrame = Math.max(0, Math.min(totalFrames, Math.round(next)));
    paused = true;
    updateFrameLabel();
    updatePauseButton();
    options.onScrubFrame?.(currentFrame);
  });

  pauseButton.addEventListener('click', () => {
    paused = !paused;
    updatePauseButton();
    options.onTogglePause?.(paused);
  });

  closeButton.addEventListener('click', () => {
    options.onCloseSplit?.();
  });

  playButton.addEventListener('click', () => {
    options.onPlayFromHere?.(currentFrame, selectedRule);
  });

  updateRuleButtons();
  updatePauseButton();

  return {
    element,
    show(outcome: FixOutcome): void {
      selectedRule = 'old';
      paused = false;
      updateRuleButtons();
      updatePauseButton();
      element.replaceChildren(
        makeBeforeSide(outcome),
        makeAfterSide(outcome, outcome.afterVerdict),
        controls,
      );
      element.dataset.spotId = outcome.spotId;
      element.hidden = false;
    },
    hide(): void {
      element.hidden = true;
      element.replaceChildren();
    },
    setFrame(frame: number, total: number): void {
      totalFrames = Math.max(0, Math.round(total));
      currentFrame = Math.max(0, Math.min(totalFrames, Math.round(frame)));
      slider.max = String(totalFrames);
      updateFrameLabel();
    },
    setPaused(next: boolean): void {
      paused = next;
      updatePauseButton();
    },
  };
}
