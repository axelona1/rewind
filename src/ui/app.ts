import { LEVEL } from '../engine';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../render/stage';
import { startGame, type GameHandle } from './game';
import { createGhostDebug, type GhostDebugHandle } from './ghostDebug';
import { createSidePanel } from './panels';
import { RunStore } from './runStore';
import { createTimeline, type TimelineHandle } from './timeline';

let activeGame: GameHandle | null = null;
let activeTimeline: TimelineHandle | null = null;
let activeGhostDebug: GhostDebugHandle | null = null;

export function mountApp(root: HTMLElement): void {
  activeGame?.destroy();
  activeGame = null;
  activeTimeline?.destroy();
  activeTimeline = null;
  activeGhostDebug?.destroy();
  activeGhostDebug = null;
  root.replaceChildren();

  const runStore = new RunStore();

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
  status.textContent = 'P5 · Nexus API';

  topbar.append(brand, status);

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

  stageFrame.append(canvas);
  stageColumn.append(stageFrame);

  const timeline = createTimeline({
    onScrub: (frame) => activeGame?.scrubTo(frame),
  });
  activeTimeline = timeline;

  const debugHost = document.createElement('div');

  const sidePanel = createSidePanel(LEVEL, {
    runStore,
    onRestart: () => activeGame?.restart(),
    onReplay: () => activeGame?.replayLast(),
    runs: runStore.list(),
    debugPanel: debugHost,
  });

  const ghostDebug = createGhostDebug({
    onResult: (metrics) => activeGame?.setGhostTrails(metrics),
    onRouterTrace: (entry) => sidePanel.addRouterTrace(entry),
  });
  activeGhostDebug = ghostDebug;
  debugHost.append(ghostDebug.element);

  workspace.append(stageColumn, sidePanel.element);

  shell.append(topbar, workspace, timeline.element);
  root.append(shell);

  activeGame = startGame(canvas, {
    runStore,
    onRunsChanged: (runs) => sidePanel.setRuns(runs),
    onDeathReview: (review) => {
      timeline.setReview(review);
      sidePanel.setDeathReview(review);
      ghostDebug.setOpen(review === null);
    },
    onScrub: (frame) => timeline.setScrub(frame),
  });

  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      activeGame?.destroy();
      activeGame = null;
      activeTimeline?.destroy();
      activeTimeline = null;
      activeGhostDebug?.destroy();
      activeGhostDebug = null;
    });
  }
}
