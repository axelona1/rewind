import type { Level, Run } from '../engine';
import { createButton } from './buttons';
import type { DeathReview } from './deathReview';
import { MAX_SAVED_RUNS, RunStore } from './runStore';

export interface SidePanelOptions {
  onRestart: () => void;
  onReplay: () => void;
  runs?: readonly Run[];
  runStore: RunStore;
  /** Optional debug section rendered at the top of the panel body. */
  debugPanel?: HTMLElement;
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
  const frames = `${run.inputs.length} frames`;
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

  savedSection.append(savedTitle, savedSummary, savedLatest);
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

  form.append(requestLabel, textarea, chipRow, submitButton, feedback);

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
  deathView.append(summary, form, testsSection);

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

  routerSection.append(routerHead, routerList);

  body.append(routerSection);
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

  function updateSaveButton(): void {
    if (!currentReview) {
      saveButton.disabled = true;
      saveButton.textContent = 'Save as test';
      return;
    }
    const saved = store.isTestSaved(currentReview.run.id);
    saveButton.disabled = saved;
    saveButton.textContent = saved ? 'Saved as test' : 'Save as test';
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

      const meta = document.createElement('div');
      meta.className = 'saved-test__meta';

      const name = document.createElement('span');
      name.className = 'saved-test__name';
      name.textContent = `Test ${tests.length - index}`;

      const detail = document.createElement('span');
      detail.className = 'saved-test__detail';
      detail.textContent =
        test.run.result === 'died'
          ? `${test.run.deathSpotId ?? 'unknown spot'} · frame ${test.run.inputs.length}`
          : `goal · frame ${test.run.inputs.length}`;

      meta.append(name, detail);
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
      return;
    }

    savedSummary.textContent = `${runs.length} of ${MAX_SAVED_RUNS} kept · P replays the latest`;
    savedLatest.textContent = describeRun(runs[0]);
    replayButton.disabled = false;
  }

  function setDeathReview(review: DeathReview | null): void {
    currentReview = review;

    if (!review) {
      liveView.hidden = false;
      deathView.hidden = true;
      header.textContent = 'Playtest';
      hideFeedback();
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
    hideFeedback();
    renderSavedTests();
    updateSaveButton();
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
    showFeedback('Saved as regression test.', 'success');
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!currentReview) {
      return;
    }

    const requestText = textarea.value.trim();
    if (!requestText) {
      showFeedback('Write what should change first.', 'error');
      textarea.focus();
      return;
    }

    store.saveTest(currentReview.run, requestText);
    renderSavedTests();
    updateSaveButton();
    showFeedback('AI fix coming soon — request saved with this run.', 'success');
  });

  let routerCalls = 0;

  function addRouterTrace(entry: RouterTraceEntry): void {
    routerCalls += 1;
    if (routerCalls === 1) {
      routerList.replaceChildren();
    }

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
  setDeathReview(null);

  return { element: panel, setRuns, setDeathReview, addRouterTrace };
}
