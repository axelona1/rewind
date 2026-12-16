import { setupStageCanvas } from '../render/canvas';
import { STAGE_HEIGHT, STAGE_WIDTH } from '../render/stage';
import { createSidePanel } from './panels';
import { createTimeline } from './timeline';

export function mountApp(root: HTMLElement): void {
  root.replaceChildren();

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
  status.textContent = 'Scaffold · engine next';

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

  workspace.append(stageColumn, createSidePanel());

  shell.append(topbar, workspace, createTimeline());
  root.append(shell);

  setupStageCanvas(canvas);
}
