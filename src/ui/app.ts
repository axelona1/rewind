import { LEVEL, type MechanicsParams } from '../engine';
import { PRESETS, type PresetScenario } from '../presets';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../render/stage';
import { captureAccessCodeFromUrl, getAccessCode } from './accessCode';
import { createAboutDialog } from './about';
import { createFixLoopController, type FixLoopHandle } from './fixLoop';
import { startGame, type GameHandle, type RewindRules } from './game';
import { createGhostDebug, type GhostDebugHandle } from './ghostDebug';
import { createSidePanel } from './panels';
import { loadCurrentParams, saveCurrentParams } from './paramsStore';
import { capturePlaytestCodeFromUrl, mountPlaytest, type PlaytestHandle } from './playtestMode';
import { createRealPlayersDialog } from './realPlayers';
import { RunStore } from './runStore';
import { createSplitSummary } from './splitSummary';
import { createTimeline, type TimelineHandle } from './timeline';
import { createTourGuide, isTourDismissed } from './tour';

let activeGame: GameHandle | null = null;
let activeTimeline: TimelineHandle | null = null;
let activeGhostDebug: GhostDebugHandle | null = null;
let activeFixLoop: FixLoopHandle | null = null;
let activePlaytest: PlaytestHandle | null = null;

export function mountApp(root: HTMLElement): void {
  activeGame?.destroy();
  activeGame = null;
  activeTimeline?.destroy();
  activeTimeline = null;
  activeGhostDebug?.destroy();
  activeGhostDebug = null;
  activeFixLoop?.destroy();
  activeFixLoop = null;
  activePlaytest?.destroy();
  activePlaytest = null;
  root.replaceChildren();

  const playtestCode = capturePlaytestCodeFromUrl();
  if (playtestCode) {
    activePlaytest = mountPlaytest(root, playtestCode);
    return;
  }
  captureAccessCodeFromUrl();

  const runStore = new RunStore();
  let currentParams: MechanicsParams = loadCurrentParams();

  const shell = document.createElement('div');
  shell.className = 'app-shell';

  const topbar = document.createElement('header');
  topbar.className = 'topbar';

  const brand = document.createElement('div');
  brand.className = 'brand';

  const brandName = document.createElement('strong');
  brandName.className = 'brand__name';
  brandName.textContent = 'REWIND';

  const tagline = document.createElement('span');
  tagline.className = 'brand__tagline';
  tagline.textContent = 'Play it. Break it. Fix it. Prove it.';

  brand.append(brandName, tagline);

  const status = document.createElement('span');
  status.className = 'pill';
  status.textContent = 'Nexus Auto · live loop';

  const topActions = document.createElement('div');
  topActions.className = 'topbar__actions';

  const devToggle = document.createElement('button');
  devToggle.type = 'button';
  devToggle.className = 'dev-toggle';
  devToggle.dataset.action = 'toggle-dev';
  devToggle.setAttribute('aria-pressed', 'false');
  devToggle.title = 'Toggle developer tools (ghost debug)';
  devToggle.textContent = 'Dev';

  topbar.append(brand, topActions);

  const workspace = document.createElement('main');
  workspace.className = 'workspace';

  const stageColumn = document.createElement('section');
  stageColumn.className = 'stage-column';
  stageColumn.setAttribute('aria-label', 'Stage');

  const stageFrame = document.createElement('div');
  stageFrame.className = 'stage-frame';

  const canvas = document.createElement('canvas');
  canvas.id = 'stage';
  canvas.width = STAGE_WIDTH;
  canvas.height = STAGE_HEIGHT;
  canvas.setAttribute('aria-label', `REWIND stage, ${STAGE_WIDTH} by ${STAGE_HEIGHT} pixels`);
  canvas.textContent = `REWIND stage (${STAGE_WIDTH} × ${STAGE_HEIGHT})`;

  const heatmapToggle = document.createElement('button');
  heatmapToggle.type = 'button';
  heatmapToggle.className = 'stage-heatmap-toggle';
  heatmapToggle.dataset.action = 'toggle-heatmap';
  heatmapToggle.setAttribute('aria-pressed', 'false');
  heatmapToggle.title =
    'Show where average ghosts die across every spot (fixed seed, computed in the worker pool)';
  heatmapToggle.textContent = 'Heatmap';
  let heatmapOn = false;
  heatmapToggle.addEventListener('click', () => {
    heatmapOn = !heatmapOn;
    heatmapToggle.setAttribute('aria-pressed', String(heatmapOn));
    heatmapToggle.classList.toggle('is-on', heatmapOn);
    activeGame?.setHeatmapEnabled(heatmapOn);
  });

  const rewindBadge = document.createElement('div');
  rewindBadge.className = 'rewind-badge';
  rewindBadge.dataset.role = 'rewind-badge';
  rewindBadge.hidden = true;

  stageFrame.append(canvas, rewindBadge, heatmapToggle);
  const splitSummary = createSplitSummary({
    onPlayFromHere: (frame, rules) => handlePlayFromHere(frame, rules),
    onScrubFrame: (frame) => activeGame?.scrubSplit(frame),
    onTogglePause: (paused) => activeGame?.setSplitPaused(paused),
    onCloseSplit: () => {
      activeGame?.stopSplitReplay();
      splitSummary.hide();
    },
  });
  stageColumn.append(stageFrame, splitSummary.element);

  function handlePlayFromHere(frame: number, rules: RewindRules): void {
    const started = activeGame?.playFromHere(frame, rules) ?? false;
    if (started) {
      splitSummary.hide();
    }
  }

  if (!isTourDismissed()) {
    const tour = createTourGuide({ hasAccessCode: Boolean(getAccessCode()) });
    stageFrame.append(tour.element);
  }

  const timeline = createTimeline({
    onScrub: (frame) => activeGame?.scrubTo(frame),
  });
  activeTimeline = timeline;

  const debugHost = document.createElement('div');
  debugHost.className = 'dev-drawer';
  debugHost.hidden = true;
  let fixLoop: FixLoopHandle | null = null;

  const sidePanel = createSidePanel(LEVEL, {
    runStore,
    onRestart: () => activeGame?.restart(),
    onReplay: () => activeGame?.replayLast(),
    runs: runStore.list(),
    debugPanel: debugHost,
    onSubmitRequest: (review, request) => {
      activeGame?.setAfterParams(null);
      sidePanel.setRewindAfterParams(null);
      splitSummary.hide();
      fixLoop?.submit(review, request);
    },
    onAcceptPatch: () => fixLoop?.accept(),
    onRevertPatch: () => fixLoop?.revert(),
    onTryAgain: () => fixLoop?.tryAgain(),
    onPlayFromHere: (frame, rules) => handlePlayFromHere(frame, rules),
  });

  const applyCurrentParams = (params: MechanicsParams): void => {
    currentParams = { ...params };
    saveCurrentParams(currentParams);
    activeGame?.setParams(currentParams);
  };

  fixLoop = createFixLoopController({
    runStore,
    panel: sidePanel,
    getCurrentParams: () => ({ ...currentParams }),
    applyCurrentParams,
    onSplit: (outcome) => {
      activeGame?.setAfterParams(outcome.afterParams);
      sidePanel.setRewindAfterParams(outcome.afterParams, outcome.patchName);
      activeGame?.startSplitReplay({
        run: outcome.run,
        beforeParams: outcome.beforeParams,
        afterParams: outcome.afterParams,
        spotId: outcome.spotId,
        beforeMetrics: outcome.beforeMetrics,
        afterMetrics: outcome.afterMetrics,
        patchName: outcome.patchName,
        afterVerdict: outcome.afterVerdict,
      });
      splitSummary.show(outcome);
    },
    onStopSplit: () => {
      activeGame?.stopSplitReplay();
      splitSummary.hide();
    },
    onAccessDenied: () => sidePanel.setAccessNotice(true),
  });
  activeFixLoop = fixLoop;

  const loadPreset = (preset: PresetScenario): void => {
    applyCurrentParams(preset.run.params);
    activeGame?.setAfterParams(null);
    sidePanel.setRewindAfterParams(null);
    splitSummary.hide();
    activeGame?.loadPresetRun(preset.run);
    sidePanel.setRequestText(preset.request);
  };

  const demoMenu = document.createElement('details');
  demoMenu.className = 'demo-menu';
  demoMenu.dataset.role = 'demo-menu';

  const demoSummary = document.createElement('summary');
  demoSummary.className = 'demo-menu__summary';
  demoSummary.textContent = 'Demo';
  demoMenu.append(demoSummary);

  const demoList = document.createElement('div');
  demoList.className = 'demo-menu__list';
  for (const preset of PRESETS) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'demo-menu__item';
    item.dataset.action = 'load-preset';
    item.dataset.presetId = preset.id;

    const itemTitle = document.createElement('strong');
    itemTitle.textContent = preset.title;
    const itemDescription = document.createElement('span');
    itemDescription.textContent = preset.description;

    item.append(itemTitle, itemDescription);
    item.addEventListener('click', () => {
      demoMenu.open = false;
      loadPreset(preset);
    });
    demoList.append(item);
  }
  demoMenu.append(demoList);

  const about = createAboutDialog();
  const aboutButton = document.createElement('button');
  aboutButton.type = 'button';
  aboutButton.className = 'topbar-button';
  aboutButton.dataset.action = 'open-about';
  aboutButton.textContent = 'About';
  aboutButton.addEventListener('click', () => about.open());

  const realPlayers = createRealPlayersDialog({
    runStore,
    onTestsChanged: () => sidePanel.refreshSavedTests(),
  });
  const realPlayersButton = document.createElement('button');
  realPlayersButton.type = 'button';
  realPlayersButton.className = 'topbar-button';
  realPlayersButton.dataset.action = 'open-real-players';
  realPlayersButton.textContent = 'Real players';
  realPlayersButton.title = 'Real human runs from playtest links (separate from synthetic ghosts)';
  realPlayersButton.addEventListener('click', () => realPlayers.open());

  topActions.append(status, demoMenu, realPlayersButton, aboutButton, devToggle);

  const ghostDebug = createGhostDebug({
    onResult: (metrics) => activeGame?.setGhostTrails(metrics),
    onRouterTrace: (entry) => sidePanel.addRouterTrace(entry),
  });
  activeGhostDebug = ghostDebug;
  ghostDebug.setOpen(false);
  debugHost.append(ghostDebug.element);

  devToggle.addEventListener('click', () => {
    const open = debugHost.hidden !== false;
    debugHost.hidden = !open;
    devToggle.setAttribute('aria-pressed', String(open));
    ghostDebug.setOpen(open);
  });

  workspace.append(stageColumn, sidePanel.element);

  shell.append(topbar, workspace, timeline.element, about.element, realPlayers.element);
  root.append(shell);

  activeGame = startGame(canvas, {
    params: currentParams,
    runStore,
    onRunsChanged: (runs) => sidePanel.setRuns(runs),
    onDeathReview: (review) => {
      fixLoop?.cancel();
      splitSummary.hide();
      timeline.setReview(review);
      sidePanel.setDeathReview(review);
    },
    onScrub: (frame) => {
      timeline.setScrub(frame);
      sidePanel.setScrubFrame(frame);
    },
    onRewind: (info) => {
      if (!info) {
        rewindBadge.hidden = true;
        rewindBadge.textContent = '';
        rewindBadge.classList.remove('is-new', 'is-old');
        return;
      }
      rewindBadge.hidden = false;
      rewindBadge.textContent = `REWOUND to frame ${info.frame} · ${
        info.rules === 'new' ? 'new rules' : 'old rules'
      }`;
      rewindBadge.classList.toggle('is-new', info.rules === 'new');
      rewindBadge.classList.toggle('is-old', info.rules === 'old');
    },
    onSplitFrame: (frame, total) => splitSummary.setFrame(frame, total),
    onSplitPaused: (paused) => splitSummary.setPaused(paused),
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      activeGame?.destroy();
      activeGame = null;
      activeTimeline?.destroy();
      activeTimeline = null;
      activeGhostDebug?.destroy();
      activeGhostDebug = null;
      activeFixLoop?.destroy();
      activeFixLoop = null;
      activePlaytest?.destroy();
      activePlaytest = null;
    });
  }
}
