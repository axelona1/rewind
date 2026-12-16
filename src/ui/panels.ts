import { MECHANICS_PARAMS, type Level, type MechanicsParams, type Run } from '../engine';
import { formatNumber } from '../sim/evaluate';
import { ACCESS_MESSAGE, getAccessCode } from './accessCode';
import { createButton } from './buttons';
import { runEndFrame, type DeathReview } from './deathReview';
import type { RewindRules } from './game';
import {
  buildGodotSnippet,
  buildUnitySnippet,
  copyTextToClipboard,
  downloadPatchExport,
} from './exportPatch';
import type { CandidateSummary, FixAppliedState, FixOutcome } from './fixTypes';
import type { TuneSearchResult } from '../sim/tune';
import { MAX_SAVED_RUNS, RunStore } from './runStore';
import { createVoiceController, type VoiceLanguage } from './voice';

export interface SidePanelOptions {
  onRestart: () => void;
  onReplay: () => void;
  runs?: readonly Run[];
  runStore: RunStore;
  /** Optional debug section rendered at the top of the panel body. */
  debugPanel?: HTMLElement;
  onSubmitRequest?: (review: DeathReview, request: string) => void;
  onAcceptPatch?: () => void;
  onRevertPatch?: () => void;
  onTryAgain?: () => void;
  onPlayFromHere?: (frame: number, rules: RewindRules) => void;
}

export interface RouterTraceEntry {
  step: string;
  servedModel: string;
  latencyMs: number;
  promptTokens?: number;
  completionTokens?: number;
}

export interface SidePanelHandle {
  element: HTMLElement;
  setRuns(runs: readonly Run[]): void;
  setDeathReview(review: DeathReview | null): void;
  addRouterTrace(entry: RouterTraceEntry): void;
  setFixCounter(text: string | null): void;
  pulseFixCounter(): void;
  setFixProgress(text: string | null, tone?: 'neutral' | 'error' | 'success'): void;
  showFixResult(outcome: FixOutcome): void;
  showFixError(message: string): void;
  clearFixResult(): void;
  setFixApplied(state: FixAppliedState): void;
  setRequestRunning(running: boolean): void;
  setRequestText(text: string): void;
  setAccessNotice(visible: boolean): void;
  setScrubFrame(frame: number): void;
  setRewindAfterParams(params: MechanicsParams | null, patchName?: string): void;
  refreshSavedTests(): void;
}

const CONTROLS: ReadonlyArray<{ keys: string; action: string; hint?: string }> = [
  { keys: '← →', action: 'Run', hint: 'scrub when dead' },
  { keys: 'Z', action: 'Jump', hint: 'hold for full height' },
  { keys: 'X', action: 'Dash', hint: 'once per airtime' },
  { keys: 'R', action: 'Restart' },
  { keys: 'P', action: 'Replay', hint: 'last saved run' },
];

const QUICK_CHIPS = [
  'too floaty',
  'late jumps feel unfair',
  'make this gap hard but fair',
] as const;

function describeRun(run: Run): string {
  const frames = `${runEndFrame(run)} frames`;
  if (run.result === 'died') {
    return `Latest: died at ${run.deathSpotId ?? 'unknown spot'} · ${frames}`;
  }
  return `Latest: goal reached · ${frames}`;
}

function makeDeathStat(label: string, field: 'spot' | 'cause' | 'frame') {
  const root = document.createElement('div');
  root.className = 'death-stat';

  const labelEl = document.createElement('span');
  labelEl.className = 'death-stat__label';
  labelEl.textContent = label;

  const valueEl = document.createElement('strong');
  valueEl.className = 'death-stat__value';
  valueEl.dataset.field = field;
  valueEl.textContent = '—';

  root.append(labelEl, valueEl);
  return { root, valueEl };
}

export function createSidePanel(level: Level, options: SidePanelOptions): SidePanelHandle {
  const store = options.runStore;

  const panel = document.createElement('aside');
  panel.className = 'panel';
  panel.setAttribute('aria-label', 'Inspector');

  const header = document.createElement('div');
  header.className = 'panel__header';
  header.textContent = 'Playtest';

  const body = document.createElement('div');
  body.className = 'panel__body';

  // --- Live playtest view -------------------------------------------------
  const liveView = document.createElement('div');
  liveView.className = 'panel__view';

  const controlsSection = document.createElement('section');
  controlsSection.className = 'panel__section';

  const controlsTitle = document.createElement('h2');
  controlsTitle.textContent = 'Controls';

  const controlsList = document.createElement('ul');
  controlsList.className = 'control-list';

  for (const control of CONTROLS) {
    const item = document.createElement('li');

    const keys = document.createElement('kbd');
    keys.textContent = control.keys;

    const action = document.createElement('span');
    action.className = 'control-list__action';
    action.textContent = control.action;

    item.append(keys, action);

    if (control.hint) {
      const hint = document.createElement('span');
      hint.className = 'control-list__hint';
      hint.textContent = control.hint;
      item.append(hint);
    }

    controlsList.append(item);
  }

  controlsSection.append(controlsTitle, controlsList);

  const routeSection = document.createElement('section');
  routeSection.className = 'panel__section';

  const routeTitle = document.createElement('h2');
  routeTitle.textContent = 'Route';

  const routeList = document.createElement('ol');
  routeList.className = 'route-list';

  level.spots.forEach((spot, index) => {
    const item = document.createElement('li');
    item.className = 'route-item';
    item.dataset.spotId = spot.id;

    const number = document.createElement('span');
    number.className = 'route-item__index';
    number.textContent = String(index + 1).padStart(2, '0');

    const label = document.createElement('span');
    label.textContent = spot.label;

    item.append(number, label);
    routeList.append(item);
  });

  routeSection.append(routeTitle, routeList);

  const savedSection = document.createElement('section');
  savedSection.className = 'panel__section';

  const savedTitle = document.createElement('h2');
  savedTitle.textContent = 'Saved runs';

  const savedSummary = document.createElement('p');
  savedSummary.className = 'panel__note';

  const savedLatest = document.createElement('p');
  savedLatest.className = 'panel__latest';

  const saveLatestButton = createButton('Save latest as test', { variant: 'ghost' });
  saveLatestButton.classList.add('save-latest-button');
  saveLatestButton.dataset.action = 'save-latest-test';

  savedSection.append(savedTitle, savedSummary, savedLatest, saveLatestButton);
  liveView.append(controlsSection, routeSection, savedSection);

  // --- Death Inspector view ----------------------------------------------
  const deathView = document.createElement('div');
  deathView.className = 'panel__view';
  deathView.hidden = true;

  const summary = document.createElement('div');
  summary.className = 'death-summary';

  const spotStat = makeDeathStat('Spot', 'spot');
  const causeStat = makeDeathStat('Cause', 'cause');
  const frameStat = makeDeathStat('Death frame', 'frame');
  summary.append(spotStat.root, causeStat.root, frameStat.root);

  // Rewind & play: restore the exact state at the scrubbed frame.
  const rewindSection = document.createElement('section');
  rewindSection.className = 'rewind-panel';
  rewindSection.dataset.role = 'rewind-panel';

  const rewindTitle = document.createElement('h2');
  rewindTitle.textContent = 'Rewind & play';

  const rewindNote = document.createElement('p');
  rewindNote.className = 'rewind-panel__note';
  rewindNote.textContent =
    'Restore the exact state at the scrubbed frame and take over from there. The attempt is saved as a branch run.';

  const rewindRules = document.createElement('div');
  rewindRules.className = 'rewind-rules';
  rewindRules.setAttribute('role', 'group');
  rewindRules.setAttribute('aria-label', 'Rules for the rewound attempt');

  const oldRulesButton = document.createElement('button');
  oldRulesButton.type = 'button';
  oldRulesButton.className = 'rewind-rule';
  oldRulesButton.dataset.rule = 'old';
  oldRulesButton.textContent = 'Old rules';
  oldRulesButton.title = 'Play forward with the current params';

  const newRulesButton = document.createElement('button');
  newRulesButton.type = 'button';
  newRulesButton.className = 'rewind-rule';
  newRulesButton.dataset.rule = 'new';
  newRulesButton.textContent = 'New rules';
  newRulesButton.title = 'Play forward with the AFTER patch params';

  rewindRules.append(oldRulesButton, newRulesButton);

  const rewindPlayButton = createButton('Play from here', { variant: 'primary' });
  rewindPlayButton.dataset.action = 'play-from-here';

  const rewindFrameNote = document.createElement('p');
  rewindFrameNote.className = 'rewind-panel__frame';
  rewindFrameNote.dataset.role = 'rewind-frame';
  rewindFrameNote.textContent = 'Frame —';

  rewindSection.append(rewindTitle, rewindNote, rewindRules, rewindPlayButton, rewindFrameNote);

  const form = document.createElement('form');
  form.className = 'request-form';
  form.noValidate = true;

  const requestLabel = document.createElement('label');
  requestLabel.className = 'request-form__label';
  requestLabel.htmlFor = 'change-request';
  requestLabel.textContent = 'What should change?';

  const textarea = document.createElement('textarea');
  textarea.id = 'change-request';
  textarea.name = 'changeRequest';
  textarea.className = 'request-form__input';
  textarea.rows = 3;
  textarea.placeholder = 'Describe what felt wrong…';

  const voiceControls = document.createElement('div');
  voiceControls.className = 'voice-controls';
  voiceControls.dataset.role = 'voice-controls';

  const voiceButton = document.createElement('button');
  voiceButton.type = 'button';
  voiceButton.className = 'voice-button';
  voiceButton.dataset.action = 'voice-input';
  voiceButton.setAttribute('aria-pressed', 'false');
  voiceButton.title = 'Start voice input (browser speech recognition)';
  voiceButton.textContent = '🎤 Speak';

  const voiceLanguage = document.createElement('select');
  voiceLanguage.className = 'voice-language';
  voiceLanguage.dataset.action = 'voice-language';
  voiceLanguage.setAttribute('aria-label', 'Voice language');
  const voiceLanguageEn = document.createElement('option');
  voiceLanguageEn.value = 'en-US';
  voiceLanguageEn.textContent = 'English';
  const voiceLanguageEs = document.createElement('option');
  voiceLanguageEs.value = 'es-ES';
  voiceLanguageEs.textContent = 'Español';
  voiceLanguage.append(voiceLanguageEn, voiceLanguageEs);

  voiceControls.append(voiceButton, voiceLanguage);

  const inputRow = document.createElement('div');
  inputRow.className = 'request-form__row';
  inputRow.append(textarea, voiceControls);

  const chipRow = document.createElement('div');
  chipRow.className = 'chip-row';

  for (const chipText of QUICK_CHIPS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.chip = chipText;
    chip.textContent = chipText;
    chipRow.append(chip);
  }

  const submitButton = createButton('Submit request', { variant: 'primary' });
  submitButton.type = 'submit';
  submitButton.classList.add('request-form__submit');
  submitButton.dataset.action = 'submit-request';

  const feedback = document.createElement('p');
  feedback.className = 'request-feedback';
  feedback.dataset.role = 'feedback';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;

  form.append(requestLabel, inputRow, chipRow, submitButton, feedback);

  const fixCounter = document.createElement('p');
  fixCounter.className = 'fix-counter';
  fixCounter.dataset.role = 'fix-counter';
  fixCounter.setAttribute('aria-live', 'polite');
  fixCounter.hidden = true;

  const fixProgress = document.createElement('p');
  fixProgress.className = 'fix-progress';
  fixProgress.dataset.role = 'fix-progress';
  fixProgress.setAttribute('aria-live', 'polite');
  fixProgress.hidden = true;

  const fixResultHost = document.createElement('div');
  fixResultHost.className = 'fix-result-host';
  fixResultHost.dataset.role = 'fix-result-host';

  const testsSection = document.createElement('section');
  testsSection.className = 'saved-tests-section';

  const testsHead = document.createElement('div');
  testsHead.className = 'saved-tests-head';

  const testsTitle = document.createElement('h2');
  testsTitle.textContent = 'Saved tests';

  const saveButton = createButton('Save as test', { variant: 'ghost' });
  saveButton.classList.add('save-test-button');
  saveButton.dataset.action = 'save-test';

  testsHead.append(testsTitle, saveButton);

  const testsList = document.createElement('ul');
  testsList.className = 'saved-tests';

  testsSection.append(testsHead, testsList);
  deathView.append(summary, rewindSection, form, fixProgress, fixResultHost, testsSection);

  // --- Router trace (always at the top of the Inspector) ------------------
  const routerSection = document.createElement('section');
  routerSection.className = 'router-trace';
  routerSection.dataset.role = 'router-trace';
  routerSection.setAttribute('aria-label', 'Router trace');

  const routerHead = document.createElement('div');
  routerHead.className = 'router-trace__head';

  const routerTitle = document.createElement('h2');
  routerTitle.textContent = 'Router trace';

  const routerCount = document.createElement('span');
  routerCount.className = 'router-trace__count';
  routerCount.textContent = '0 calls';

  routerHead.append(routerTitle, routerCount);

  const routerList = document.createElement('ol');
  routerList.className = 'router-trace__list';

  const routerEmpty = document.createElement('li');
  routerEmpty.className = 'router-trace__empty';
  routerEmpty.textContent = 'No Nexus calls yet.';
  routerList.append(routerEmpty);

  const routerModels = document.createElement('div');
  routerModels.className = 'router-models';
  routerModels.dataset.role = 'router-models';
  routerModels.hidden = true;

  routerSection.append(routerHead, routerModels, routerList);

  const accessNotice = document.createElement('p');
  accessNotice.className = 'access-notice';
  accessNotice.dataset.role = 'access-notice';
  accessNotice.setAttribute('role', 'status');
  accessNotice.textContent = ACCESS_MESSAGE;
  accessNotice.hidden = Boolean(getAccessCode());

  // Router trace and the live loop counter sit pinned at the top of the Inspector.
  const topBlock = document.createElement('div');
  topBlock.className = 'panel__top';
  topBlock.append(routerSection, fixCounter, accessNotice);

  body.append(topBlock);
  if (options.debugPanel) {
    body.append(options.debugPanel);
  }
  body.append(liveView, deathView);

  // --- Footer actions -----------------------------------------------------
  const actions = document.createElement('div');
  actions.className = 'panel__actions';

  const restartButton = createButton('Restart run', { variant: 'primary' });
  restartButton.addEventListener('click', options.onRestart);

  const replayButton = createButton('Replay last', {
    title: 'Replay the latest saved Run (P)',
  });
  replayButton.addEventListener('click', options.onReplay);

  actions.append(restartButton, replayButton);

  const inner = document.createElement('div');
  inner.className = 'panel__inner';
  inner.append(header, body, actions);
  panel.append(inner);

  // --- State and behaviour ------------------------------------------------
  let currentReview: DeathReview | null = null;
  let requestRunning = false;
  let fixAppliedNote: HTMLElement | null = null;
  let scrubFrame = 0;
  let selectedRule: RewindRules = 'old';
  let rewindAfterParams: MechanicsParams | null = null;
  let rewindAfterName: string | null = null;

  function hideFeedback(): void {
    feedback.hidden = true;
    feedback.textContent = '';
    feedback.className = 'request-feedback';
  }

  function showFeedback(message: string, tone: 'success' | 'error'): void {
    feedback.hidden = false;
    feedback.textContent = message;
    feedback.className = `request-feedback request-feedback--${tone}`;
  }

  const voice = createVoiceController({
    onTranscript: (transcript) => {
      textarea.value = transcript;
      if (!feedback.hidden && feedback.classList.contains('request-feedback--error')) {
        hideFeedback();
      }
    },
    onError: (message) => {
      showFeedback(message, 'error');
    },
    onListeningChange: (listening) => {
      voiceButton.classList.toggle('is-listening', listening);
      voiceButton.setAttribute('aria-pressed', String(listening));
      voiceButton.textContent = listening ? '■ Stop' : '🎤 Speak';
      voiceButton.title = listening
        ? 'Stop voice input'
        : 'Start voice input (browser speech recognition)';
    },
  });

  if (!voice.supported) {
    voiceControls.hidden = true;
  }

  voiceButton.addEventListener('click', () => {
    if (!voice.supported) {
      return;
    }
    if (!voice.isListening()) {
      voice.start();
    } else {
      voice.stop();
    }
  });

  voiceLanguage.addEventListener('change', () => {
    voice.setLang(voiceLanguage.value as VoiceLanguage);
  });

  function updateRewindControls(): void {
    const hasAfter = rewindAfterParams !== null;
    if (!hasAfter) {
      selectedRule = 'old';
    }
    oldRulesButton.classList.toggle('is-active', selectedRule === 'old');
    oldRulesButton.setAttribute('aria-pressed', String(selectedRule === 'old'));
    newRulesButton.classList.toggle('is-active', selectedRule === 'new');
    newRulesButton.setAttribute('aria-pressed', String(selectedRule === 'new'));
    oldRulesButton.disabled = requestRunning;
    newRulesButton.disabled = !hasAfter || requestRunning;
    newRulesButton.title = hasAfter
      ? `Play forward with the AFTER patch params${rewindAfterName ? ` (${rewindAfterName})` : ''}`
      : 'New rules appear after the fix loop produces an AFTER patch';
    rewindPlayButton.disabled = !currentReview || requestRunning;
    const rulesText = selectedRule === 'new' ? 'new rules' : 'old rules';
    rewindFrameNote.textContent = hasAfter
      ? `Starts at frame ${scrubFrame} with ${rulesText} and hands control back to you.`
      : `Starts at frame ${scrubFrame} with ${rulesText} and hands control back to you. Run the fix loop to unlock new rules.`;
  }

  oldRulesButton.addEventListener('click', () => {
    if (oldRulesButton.disabled) {
      return;
    }
    selectedRule = 'old';
    updateRewindControls();
  });

  newRulesButton.addEventListener('click', () => {
    if (newRulesButton.disabled) {
      return;
    }
    selectedRule = 'new';
    updateRewindControls();
  });

  rewindPlayButton.addEventListener('click', () => {
    if (!currentReview || requestRunning) {
      return;
    }
    if (selectedRule === 'new' && !rewindAfterParams) {
      return;
    }
    options.onPlayFromHere?.(scrubFrame, selectedRule);
  });

  function updateSaveButton(): void {
    if (!currentReview) {
      saveButton.disabled = true;
      saveButton.textContent = 'Save as test';
      return;
    }
    const saved = store.isTestSaved(currentReview.run.id);
    saveButton.disabled = saved || requestRunning;
    saveButton.textContent = saved ? 'Saved as test' : 'Save as test';
  }

  function updateSaveLatestButton(): void {
    const latest = store.latest();
    if (!latest) {
      saveLatestButton.disabled = true;
      saveLatestButton.textContent = 'Save latest as test';
      return;
    }
    const saved = store.isTestSaved(latest.id);
    saveLatestButton.disabled = saved;
    saveLatestButton.textContent = saved ? 'Latest saved as test' : 'Save latest as test';
  }

  let counterPulseTimer: number | null = null;

  function setFixCounter(text: string | null): void {
    fixCounter.hidden = text === null;
    fixCounter.textContent = text ?? '';
    if (text === null) {
      fixCounter.classList.remove('fix-counter--pulse');
    }
  }

  function pulseFixCounter(): void {
    if (fixCounter.hidden) {
      return;
    }
    fixCounter.classList.remove('fix-counter--pulse');
    // Restart the CSS animation on every round-end highlight.
    void fixCounter.offsetWidth;
    fixCounter.classList.add('fix-counter--pulse');
    if (counterPulseTimer !== null) {
      window.clearTimeout(counterPulseTimer);
    }
    counterPulseTimer = window.setTimeout(() => {
      fixCounter.classList.remove('fix-counter--pulse');
      counterPulseTimer = null;
    }, 900);
  }

  function setFixProgress(
    text: string | null,
    tone: 'neutral' | 'error' | 'success' = 'neutral',
  ): void {
    fixProgress.hidden = text === null;
    fixProgress.textContent = text ?? '';
    fixProgress.className = `fix-progress fix-progress--${tone}`;
  }

  function clearFixResult(): void {
    fixResultHost.replaceChildren();
    fixAppliedNote = null;
  }

  function showFixError(message: string): void {
    clearFixResult();
    setFixProgress(null);

    const section = document.createElement('div');
    section.className = 'fix-error';
    section.dataset.role = 'fix-error';
    section.setAttribute('role', 'alert');

    const messageEl = document.createElement('p');
    messageEl.className = 'fix-error__message';
    messageEl.dataset.role = 'fix-error-message';
    messageEl.textContent = message;

    const retryButton = createButton('Retry', { variant: 'primary' });
    retryButton.classList.add('fix-error__retry');
    retryButton.dataset.action = 'retry-fix';
    retryButton.addEventListener('click', () => options.onTryAgain?.());

    section.append(messageEl, retryButton);
    fixResultHost.append(section);
  }

  function setRequestText(text: string): void {
    textarea.value = text;
    hideFeedback();
  }

  function setScrubFrame(frame: number): void {
    if (!Number.isFinite(frame)) {
      return;
    }
    scrubFrame = Math.max(0, Math.round(frame));
    updateRewindControls();
  }

  function setRewindAfterParams(params: MechanicsParams | null, patchName?: string): void {
    rewindAfterParams = params ? { ...params } : null;
    rewindAfterName = params ? (patchName ?? null) : null;
    if (!params) {
      selectedRule = 'old';
    }
    updateRewindControls();
  }

  function setAccessNotice(visible: boolean): void {
    accessNotice.hidden = !visible;
  }

  function setFixApplied(state: FixAppliedState): void {
    const section = fixResultHost.querySelector<HTMLElement>('.fix-result');
    if (section) {
      section.dataset.applied = state;
    }
    if (!fixAppliedNote) {
      return;
    }
    if (state === 'none') {
      fixAppliedNote.hidden = true;
      fixAppliedNote.textContent = '';
      fixAppliedNote.className = 'fix-applied';
      return;
    }
    fixAppliedNote.hidden = false;
    fixAppliedNote.className = `fix-applied fix-applied--${state}`;
    fixAppliedNote.textContent =
      state === 'accepted'
        ? 'Accepted — patch params saved as current.'
        : 'Reverted — previous params restored.';
  }

  function formatChangeSize(size: number): string {
    return size.toFixed(3);
  }

  function formatTunedValue(param: string, value: number): string {
    const spec = MECHANICS_PARAMS[param as keyof typeof MECHANICS_PARAMS] as
      | { integer?: boolean }
      | undefined;
    if (spec?.integer) {
      return formatNumber(value);
    }
    return value.toFixed(1);
  }

  function formatTuneSummary(tune: TuneSearchResult): string {
    const steps = `${tune.steps} step${tune.steps === 1 ? '' : 's'}`;
    return `Nexus chose the knob: ${tune.param} (${tune.direction}) · simulator found ${formatTunedValue(
      tune.param,
      tune.value,
    )} after ${steps}`;
  }

  function makeRegressionCandidate(candidate: CandidateSummary): HTMLElement {
    const card = document.createElement('div');
    card.className = `regression-candidate regression-candidate--${
      candidate.passed ? 'pass' : 'fail'
    }`;
    card.dataset.role = 'regression-candidate';
    card.dataset.patch = candidate.patchName;
    card.dataset.passed = String(candidate.passed);
    card.dataset.selected = String(candidate.selected);

    const head = document.createElement('div');
    head.className = 'regression-candidate__head';

    const statusWord = document.createElement('span');
    statusWord.className = 'regression-candidate__status';
    statusWord.textContent = candidate.passed ? 'PASS' : 'FAIL';

    const name = document.createElement('strong');
    name.className = 'regression-candidate__name';
    name.textContent = `Round ${candidate.round} · ${candidate.patchName}`;

    const meta = document.createElement('span');
    meta.className = 'regression-candidate__meta';
    meta.dataset.role = 'change-size';
    meta.textContent = `change ${formatChangeSize(candidate.changeSize)} · avg ${(
      candidate.averageSuccess * 100
    ).toFixed(1)}%`;

    head.append(statusWord, name, meta);

    if (candidate.selected) {
      const selectedChip = document.createElement('span');
      selectedChip.className = 'regression-candidate__selected';
      selectedChip.textContent = 'SELECTED';
      head.append(selectedChip);
    }

    card.append(head);

    if (candidate.tune) {
      const tuneLine = document.createElement('p');
      tuneLine.className = 'regression-candidate__tune';
      tuneLine.dataset.role = 'tune-summary';
      tuneLine.textContent = formatTuneSummary(candidate.tune);
      card.append(tuneLine);
    }

    if (!candidate.passed) {
      const reason = document.createElement('p');
      reason.className = 'regression-candidate__reason';
      reason.dataset.role = 'candidate-reason';
      const reasons = [
        ...candidate.regressions.filter((regression) => !regression.passed).map((r) => r.message),
        ...candidate.failedContracts,
      ];
      reason.textContent = reasons.length > 0 ? reasons.join(' · ') : 'Patch failed evaluation.';
      card.append(reason);
    }

    const list = document.createElement('ul');
    list.className = 'fix-regressions';
    list.dataset.role = 'candidate-regressions';

    for (const regression of candidate.regressions) {
      const item = document.createElement('li');
      item.className = `fix-regression fix-regression--${regression.passed ? 'pass' : 'fail'}`;
      item.dataset.role = 'regression';
      item.dataset.testId = regression.testId;
      if (regression.spotId) {
        item.dataset.spotId = regression.spotId;
      }
      item.dataset.status = regression.passed ? 'pass' : 'fail';
      item.dataset.targetSpot = String(regression.targetSpot);
      item.dataset.origin = regression.origin;

      const statusEl = document.createElement('span');
      statusEl.className = 'fix-regression__status';
      statusEl.textContent = regression.targetSpot
        ? 'TARGET'
        : regression.passed
          ? 'PASS'
          : 'FAIL';
      const originEl = document.createElement('span');
      originEl.className = `origin-badge origin-badge--${regression.origin}`;
      originEl.dataset.role = 'test-origin';
      originEl.textContent = regression.origin === 'real' ? 'REAL' : 'SYNTHETIC';
      const testEl = document.createElement('span');
      testEl.className = 'fix-regression__test';
      testEl.textContent = regression.label;
      const messageEl = document.createElement('span');
      messageEl.className = 'fix-regression__message';
      messageEl.textContent = regression.message;
      const detailEl = document.createElement('span');
      detailEl.className = 'fix-regression__detail';
      detailEl.textContent =
        `synthetic ghosts replay ${(regression.replayBefore * 100).toFixed(1)}% → ${(
          regression.replayAfter * 100
        ).toFixed(1)}% · exact inputs ${regression.exactBefore ? 'cleared' : 'fell'} → ${
          regression.exactAfter ? 'cleared' : 'fell'
        }`;

      item.append(statusEl, originEl, testEl, messageEl, detailEl);
      list.append(item);
    }

    card.append(list);
    return card;
  }

  function showFixResult(outcome: FixOutcome): void {
    clearFixResult();
    setFixProgress(null);

    const section = document.createElement('section');
    section.className = `fix-result fix-result--${outcome.passed ? 'passed' : 'failed'}`;
    section.dataset.role = 'fix-result';
    section.dataset.passed = String(outcome.passed);
    section.dataset.patchName = outcome.patchName;
    section.dataset.rounds = String(outcome.rounds);
    section.dataset.simulations = String(outcome.simulations);

    const status = document.createElement('div');
    status.className = 'fix-result__status';
    status.dataset.role = 'fix-status';
    status.textContent = outcome.passed ? 'PASSING PATCH' : 'NO PASSING PATCH — CLOSEST FAILED';
    const statusMeta = document.createElement('span');
    statusMeta.className = 'fix-result__meta';
    statusMeta.textContent = `Round ${outcome.rounds} · ${outcome.simulations.toLocaleString(
      'en-US',
    )} simulations · ${(outcome.elapsedMs / 1000).toFixed(1)} s · AI ${(
      outcome.aiMs / 1000
    ).toFixed(1)} s · simulation ${(outcome.simMs / 1000).toFixed(1)} s`;
    status.append(statusMeta);

    const changeSizeLine = document.createElement('p');
    changeSizeLine.className = 'fix-change-size';
    changeSizeLine.dataset.role = 'change-size';
    changeSizeLine.textContent = `Change size: ${formatChangeSize(
      outcome.changeSize,
    )} — sum of param moves as a fraction of each range; the smallest passing change wins.`;
    status.append(changeSizeLine);

    const diagnosisBlock = document.createElement('div');
    diagnosisBlock.className = 'fix-block';
    const diagnosisTitle = document.createElement('h3');
    diagnosisTitle.textContent = 'AI diagnosis';
    const diagnosisText = document.createElement('p');
    diagnosisText.className = 'fix-diagnosis';
    diagnosisText.dataset.role = 'diagnosis';
    diagnosisText.textContent = outcome.diagnosis;
    diagnosisBlock.append(diagnosisTitle, diagnosisText);
    if (outcome.feelTerms.length > 0) {
      const terms = document.createElement('div');
      terms.className = 'fix-feel-terms';
      for (const term of outcome.feelTerms) {
        const chip = document.createElement('span');
        chip.className = 'fix-feel-term';
        chip.textContent = term;
        terms.append(chip);
      }
      diagnosisBlock.append(terms);
    }

    const patchBlock = document.createElement('div');
    patchBlock.className = 'fix-block';
    const patchTitle = document.createElement('h3');
    patchTitle.textContent = 'Patch';
    const patchName = document.createElement('p');
    patchName.className = 'fix-patch-name';
    patchName.dataset.role = 'patch-name';
    patchName.textContent = outcome.patchName;
    const rationale = document.createElement('p');
    rationale.className = 'fix-patch-rationale';
    rationale.dataset.role = 'patch-rationale';
    rationale.textContent = outcome.patchRationale;
    patchBlock.append(patchTitle, patchName, rationale);

    if (outcome.tune) {
      const tuneLine = document.createElement('p');
      tuneLine.className = 'fix-patch-tune';
      tuneLine.dataset.role = 'patch-tune';
      tuneLine.textContent = formatTuneSummary(outcome.tune);
      patchBlock.append(tuneLine);
    }

    if (outcome.patchNotes) {
      const notesTitle = document.createElement('h3');
      notesTitle.textContent = 'Patch notes';
      const notes = document.createElement('p');
      notes.className = 'fix-patch-notes';
      notes.dataset.role = 'patch-notes';
      notes.textContent = outcome.patchNotes;
      patchBlock.append(notesTitle, notes);
    }

    const diffTitle = document.createElement('h3');
    diffTitle.textContent = 'Changed params (old → new)';
    const diffTable = document.createElement('table');
    diffTable.className = 'fix-diff-table';
    diffTable.dataset.role = 'patch-diff';

    const headRow = document.createElement('tr');
    for (const label of ['Param', 'Old', 'New']) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.append(th);
    }
    const thead = document.createElement('thead');
    thead.append(headRow);

    const tbody = document.createElement('tbody');
    for (const key of Object.keys(outcome.patchChanges)) {
      const oldValue = outcome.beforeParams[key as keyof MechanicsParams];
      const newValue = outcome.afterParams[key as keyof MechanicsParams];
      const row = document.createElement('tr');
      row.className = 'fix-diff__row';
      row.dataset.param = key;
      row.dataset.old = String(oldValue);
      row.dataset.new = String(newValue);

      const nameCell = document.createElement('td');
      const code = document.createElement('code');
      code.textContent = key;
      nameCell.append(code);
      const oldCell = document.createElement('td');
      oldCell.className = 'fix-diff__old';
      oldCell.textContent = formatNumber(oldValue);
      const newCell = document.createElement('td');
      newCell.className = 'fix-diff__new';
      newCell.textContent =
        outcome.tune && key === outcome.tune.param
          ? formatTunedValue(key, newValue)
          : formatNumber(newValue);

      row.append(nameCell, oldCell, newCell);
      tbody.append(row);
    }
    diffTable.append(thead, tbody);
    patchBlock.append(diffTitle, diffTable);

    const contractsBlock = document.createElement('div');
    contractsBlock.className = 'fix-block';
    const contractsTitle = document.createElement('h3');
    contractsTitle.textContent = `Contracts (${outcome.contracts.length})`;
    const contractsList = document.createElement('ul');
    contractsList.className = 'fix-contracts';
    contractsList.dataset.role = 'contracts';
    for (const contract of outcome.contracts) {
      const item = document.createElement('li');
      item.className = `fix-contract fix-contract--${contract.passed ? 'pass' : 'fail'}`;
      item.dataset.role = 'contract';
      item.dataset.metric = contract.contract.metric;
      item.dataset.status = contract.passed ? 'pass' : 'fail';
      if (contract.contract.spotId) {
        item.dataset.spotId = contract.contract.spotId;
      }
      if (contract.contract.persona) {
        item.dataset.persona = contract.contract.persona;
      }

      const statusWord = document.createElement('span');
      statusWord.className = 'fix-contract__status';
      statusWord.textContent = contract.passed ? 'PASS' : 'FAIL';
      const icon = document.createElement('span');
      icon.className = 'fix-contract__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = contract.passed ? '✓' : '✗';
      const label = document.createElement('span');
      label.className = 'fix-contract__label';
      label.textContent = contract.label;
      const actual = document.createElement('span');
      actual.className = 'fix-contract__actual';
      actual.textContent = contract.actualText;
      const detail = document.createElement('span');
      detail.className = 'fix-contract__detail';
      detail.textContent = contract.detail;

      item.append(statusWord, icon, label, actual, detail);
      contractsList.append(item);
    }
    contractsBlock.append(contractsTitle, contractsList);

    // Real players: deterministic replay of imported human deaths, kept
    // separate from the synthetic ghost metrics.
    const realBlock = document.createElement('div');
    realBlock.className = 'fix-block fix-real-players';
    realBlock.dataset.role = 'real-players-result';
    realBlock.dataset.spotId = outcome.realPlayers.spotId;
    realBlock.dataset.total = String(outcome.realPlayers.total);
    realBlock.dataset.beforeCleared = String(outcome.realPlayers.beforeCleared);
    realBlock.dataset.afterCleared = String(outcome.realPlayers.afterCleared);
    const realTitle = document.createElement('h3');
    realTitle.textContent = 'Real players (recorded deaths)';
    const realNote = document.createElement('p');
    realNote.className = 'panel__note';
    realNote.textContent = 'Real human runs, replayed once each with their exact inputs — not sampled.';
    realBlock.append(realTitle, realNote);
    if (outcome.realPlayers.total > 0) {
      const realMessage = document.createElement('p');
      realMessage.className = 'fix-real-players__message';
      realMessage.dataset.role = 'real-players-message';
      realMessage.textContent = outcome.realPlayers.message;
      const realBefore = document.createElement('p');
      realBefore.className = 'panel__note';
      realBefore.dataset.role = 'real-players-before';
      realBefore.textContent = `Before the patch: ${outcome.realPlayers.beforeCleared} of ${outcome.realPlayers.total} cleared with the old rules.`;
      realBlock.append(realMessage, realBefore);
    } else {
      const empty = document.createElement('p');
      empty.className = 'panel__note';
      empty.dataset.role = 'real-players-empty';
      empty.textContent = `No real deaths at ${outcome.realPlayers.spotId} imported as tests yet — import them from the Real players panel.`;
      realBlock.append(empty);
    }

    // Regression: every saved test, pass/fail, for every candidate patch.
    const regressionBlock = document.createElement('div');
    regressionBlock.className = 'fix-block';
    const regressionTitle = document.createElement('h3');
    regressionTitle.textContent = `Regression — ${outcome.candidates.length} candidate patch${
      outcome.candidates.length === 1 ? '' : 'es'
    }`;
    regressionBlock.append(regressionTitle);

    const hasSavedTests = outcome.candidates.some(
      (candidate) => candidate.regressions.length > 0,
    );
    if (!hasSavedTests) {
      const note = document.createElement('p');
      note.className = 'panel__note';
      note.dataset.role = 'regressions-empty';
      note.textContent =
        'No saved tests yet — save a death as a test to guard other spots against regressions.';
      regressionBlock.append(note);
    } else {
      const candidateList = document.createElement('div');
      candidateList.className = 'regression-candidates';
      candidateList.dataset.role = 'regressions';
      for (const candidate of outcome.candidates) {
        candidateList.append(makeRegressionCandidate(candidate));
      }
      regressionBlock.append(candidateList);
    }

    const actions = document.createElement('div');
    actions.className = 'fix-actions';

    const acceptButton = createButton('Accept', { variant: 'primary' });
    acceptButton.dataset.action = 'accept-patch';
    acceptButton.addEventListener('click', () => options.onAcceptPatch?.());

    const revertButton = createButton('Revert');
    revertButton.dataset.action = 'revert-patch';
    revertButton.addEventListener('click', () => options.onRevertPatch?.());

    const tryAgainButton = createButton('Try again');
    tryAgainButton.dataset.action = 'try-again';
    tryAgainButton.addEventListener('click', () => options.onTryAgain?.());

    const exportButton = createButton('Export JSON');
    exportButton.dataset.action = 'export-patch';
    exportButton.title = 'Download the accepted params, patch notes, contracts and metrics';
    exportButton.addEventListener('click', () => downloadPatchExport(outcome));

    const flashCopied = (button: HTMLButtonElement, label: string): void => {
      const original = label;
      button.textContent = 'Copied!';
      window.setTimeout(() => {
        if (button.isConnected) {
          button.textContent = original;
        }
      }, 1200);
    };

    const unityButton = createButton('Copy for Unity (C#)');
    unityButton.dataset.action = 'copy-unity';
    unityButton.title = 'Copy C# constants with REWIND units and per-second conversions';
    unityButton.addEventListener('click', () => {
      void copyTextToClipboard(buildUnitySnippet(outcome)).then((ok) => {
        if (ok) {
          flashCopied(unityButton, 'Copy for Unity (C#)');
        }
      });
    });

    const godotButton = createButton('Copy for Godot (GDScript)');
    godotButton.dataset.action = 'copy-godot';
    godotButton.title = 'Copy GDScript constants with REWIND units and per-second conversions';
    godotButton.addEventListener('click', () => {
      void copyTextToClipboard(buildGodotSnippet(outcome)).then((ok) => {
        if (ok) {
          flashCopied(godotButton, 'Copy for Godot (GDScript)');
        }
      });
    });

    actions.append(
      acceptButton,
      revertButton,
      tryAgainButton,
      exportButton,
      unityButton,
      godotButton,
    );

    const applied = document.createElement('p');
    applied.className = 'fix-applied';
    applied.dataset.role = 'fix-applied';
    applied.hidden = true;
    fixAppliedNote = applied;

    // Inspector order: diagnosis, patch, contracts, regression, then results.
    const resultsBlock = document.createElement('div');
    resultsBlock.className = 'fix-block fix-results';
    resultsBlock.dataset.role = 'fix-results';
    resultsBlock.append(status, actions, applied);

    section.append(
      diagnosisBlock,
      patchBlock,
      contractsBlock,
      realBlock,
      regressionBlock,
      resultsBlock,
    );
    fixResultHost.append(section);

    // Bring the diagnosis, patch, contracts and regression into view below the pinned top.
    const hostTop =
      fixResultHost.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    body.scrollTop = Math.max(0, hostTop - topBlock.offsetHeight - 8);
  }

  function setRequestRunning(running: boolean): void {
    requestRunning = running;
    submitButton.disabled = running;
    submitButton.textContent = running ? 'Running fix loop…' : 'Submit request';
    textarea.disabled = running;
    voiceButton.disabled = running;
    voiceLanguage.disabled = running;
    for (const chip of chipRow.querySelectorAll<HTMLButtonElement>('.chip')) {
      chip.disabled = running;
    }
    updateSaveButton();
    updateRewindControls();
  }

  function renderSavedTests(): void {
    const tests = store.listTests();
    testsList.replaceChildren();

    if (tests.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'saved-tests__empty';
      empty.textContent = 'No saved tests yet.';
      testsList.append(empty);
      return;
    }

    tests.forEach((test, index) => {
      const item = document.createElement('li');
      item.className = 'saved-test';
      item.dataset.runId = test.run.id;

      const origin = test.origin === 'real' ? 'real' : 'synthetic';
      item.dataset.origin = origin;

      const meta = document.createElement('div');
      meta.className = 'saved-test__meta';

      const name = document.createElement('span');
      name.className = 'saved-test__name';
      name.textContent = `Test ${tests.length - index}`;

      const originBadge = document.createElement('span');
      originBadge.className = `origin-badge origin-badge--${origin}`;
      originBadge.dataset.role = 'saved-test-origin';
      originBadge.textContent = origin === 'real' ? 'REAL' : 'SYNTHETIC';

      const detail = document.createElement('span');
      detail.className = 'saved-test__detail';
      const branchNote = test.run.parentRunId ? ' · branch' : '';
      detail.textContent =
        test.run.result === 'died'
          ? `${test.run.deathSpotId ?? 'unknown spot'} · frame ${runEndFrame(test.run)}${branchNote}`
          : `goal · frame ${runEndFrame(test.run)}${branchNote}`;

      meta.append(name, originBadge, detail);
      item.append(meta);

      if (test.request) {
        const request = document.createElement('p');
        request.className = 'saved-test__request';
        request.textContent = `“${test.request}”`;
        item.append(request);
      }

      testsList.append(item);
    });
  }

  function setRuns(runs: readonly Run[]): void {
    if (runs.length === 0) {
      savedSummary.textContent = 'No completed runs yet.';
      savedLatest.textContent = 'Finish a run to save it here.';
      replayButton.disabled = true;
      updateSaveLatestButton();
      return;
    }

    savedSummary.textContent = `${runs.length} of ${MAX_SAVED_RUNS} kept · P replays the latest`;
    savedLatest.textContent = describeRun(runs[0]);
    replayButton.disabled = false;
    updateSaveLatestButton();
  }

  function setDeathReview(review: DeathReview | null): void {
    currentReview = review;
    voice.destroy();
    scrubFrame = review ? review.deathFrame : 0;
    selectedRule = 'old';

    if (!review) {
      liveView.hidden = false;
      deathView.hidden = true;
      header.textContent = 'Playtest';
      setRequestRunning(false);
      setFixCounter(null);
      setFixProgress(null);
      clearFixResult();
      hideFeedback();
      updateRewindControls();
      updateSaveLatestButton();
      return;
    }

    liveView.hidden = true;
    deathView.hidden = false;
    header.textContent = 'Inspector';

    spotStat.valueEl.textContent = review.deathSpotId ?? 'unknown';
    causeStat.valueEl.textContent = review.cause ?? 'unknown';
    frameStat.valueEl.textContent = String(review.deathFrame);

    const existing = store.getTest(review.run.id);
    textarea.value = existing?.request ?? '';
    setRequestRunning(false);
    setFixCounter(null);
    setFixProgress(null);
    clearFixResult();
    hideFeedback();
    renderSavedTests();
    updateSaveButton();
    updateRewindControls();
    body.scrollTop = 0;
  }

  for (const chip of chipRow.querySelectorAll<HTMLButtonElement>('.chip')) {
    chip.addEventListener('click', () => {
      textarea.value = chip.dataset.chip ?? chip.textContent ?? '';
      hideFeedback();
      textarea.focus();
    });
  }

  textarea.addEventListener('input', () => {
    if (!feedback.hidden && feedback.classList.contains('request-feedback--error')) {
      hideFeedback();
    }
  });

  saveButton.addEventListener('click', () => {
    if (!currentReview) {
      return;
    }
    const requestText = textarea.value.trim();
    store.saveTest(currentReview.run, requestText || undefined);
    renderSavedTests();
    updateSaveButton();
    updateSaveLatestButton();
    showFeedback('Saved as regression test.', 'success');
  });

  saveLatestButton.addEventListener('click', () => {
    const latest = store.latest();
    if (!latest) {
      return;
    }
    store.saveTest(latest);
    renderSavedTests();
    updateSaveButton();
    updateSaveLatestButton();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!currentReview || requestRunning) {
      return;
    }

    const requestText = textarea.value.trim();
    if (!requestText) {
      showFeedback('Describe what should change first.', 'error');
      textarea.focus();
      return;
    }

    if (!getAccessCode()) {
      setAccessNotice(true);
      showFeedback(ACCESS_MESSAGE, 'error');
      return;
    }

    store.saveTest(currentReview.run, requestText);
    renderSavedTests();
    updateSaveButton();
    updateSaveLatestButton();
    hideFeedback();
    if (options.onSubmitRequest) {
      options.onSubmitRequest(currentReview, requestText);
    } else {
      showFeedback('The fix loop is not connected. Reload the page and try again.', 'error');
    }
  });

  let routerCalls = 0;
  const MODEL_PALETTE = [
    '#22d3ee',
    '#5ef2b0',
    '#f5c451',
    '#ff7a6b',
    '#c084fc',
    '#fb923c',
    '#60a5fa',
    '#f472b6',
  ];
  const seenModels = new Map<string, string>();

  function modelColor(model: string): string {
    let hash = 0;
    for (let index = 0; index < model.length; index += 1) {
      hash = (hash * 31 + model.charCodeAt(index)) >>> 0;
    }
    return MODEL_PALETTE[hash % MODEL_PALETTE.length];
  }

  function renderModelChips(): void {
    routerModels.replaceChildren();
    // One colored chip per model name, only when steps were served by
    // different models.
    if (seenModels.size < 2) {
      routerModels.hidden = true;
      return;
    }
    routerModels.hidden = false;
    for (const [model, color] of seenModels) {
      const chip = document.createElement('span');
      chip.className = 'router-chip';
      chip.dataset.role = 'router-model-chip';
      chip.dataset.model = model;
      chip.textContent = model;
      chip.style.setProperty('--chip-color', color);
      routerModels.append(chip);
    }
  }

  function addRouterTrace(entry: RouterTraceEntry): void {
    routerCalls += 1;
    if (routerCalls === 1) {
      routerList.replaceChildren();
      seenModels.clear();
    }

    if (entry.servedModel !== 'error' && !seenModels.has(entry.servedModel)) {
      seenModels.set(entry.servedModel, modelColor(entry.servedModel));
    }
    renderModelChips();

    const row = document.createElement('li');
    row.className = 'router-row';
    row.dataset.step = entry.step;
    row.dataset.model = entry.servedModel;
    row.dataset.latency = String(Math.round(entry.latencyMs));

    const step = document.createElement('span');
    step.className = 'router-row__step';
    step.textContent = entry.step;

    const model = document.createElement('span');
    model.className = 'router-row__model';
    model.textContent = entry.servedModel;
    if (entry.servedModel !== 'error') {
      const dot = document.createElement('span');
      dot.className = 'router-row__dot';
      dot.style.backgroundColor =
        seenModels.get(entry.servedModel) ?? modelColor(entry.servedModel);
      model.prepend(dot);
    }

    const latency = document.createElement('span');
    latency.className = 'router-row__latency';
    latency.textContent = `${Math.round(entry.latencyMs)} ms`;

    row.title = `${entry.step} · ${entry.servedModel} · ${Math.round(entry.latencyMs)} ms${
      entry.promptTokens !== undefined || entry.completionTokens !== undefined
        ? ` · tokens ${entry.promptTokens ?? 0} in / ${entry.completionTokens ?? 0} out`
        : ''
    }`;
    row.append(step, model, latency);
    routerList.append(row);
    routerCount.textContent = `${routerCalls} call${routerCalls === 1 ? '' : 's'}`;
  }

  setRuns(options.runs ?? []);
  updateSaveLatestButton();
  setDeathReview(null);

  return {
    element: panel,
    setRuns,
    setDeathReview,
    addRouterTrace,
    setFixCounter,
    pulseFixCounter,
    setFixProgress,
    showFixResult,
    showFixError,
    clearFixResult,
    setFixApplied,
    setRequestRunning,
    setRequestText,
    setAccessNotice,
    setScrubFrame,
    setRewindAfterParams,
    refreshSavedTests(): void {
      renderSavedTests();
      updateSaveButton();
      updateSaveLatestButton();
    },
  };
}
