import type { Level } from '../engine';
import { createButton } from './buttons';

export interface SidePanelOptions {
  onRestart: () => void;
}

const CONTROLS: ReadonlyArray<{ keys: string; action: string; hint?: string }> = [
  { keys: '← →', action: 'Run' },
  { keys: 'Z', action: 'Jump', hint: 'hold for full height' },
  { keys: 'X', action: 'Dash', hint: 'once per airtime' },
  { keys: 'R', action: 'Restart' },
];

export function createSidePanel(level: Level, options: SidePanelOptions): HTMLElement {
  const panel = document.createElement('aside');
  panel.className = 'panel';
  panel.setAttribute('aria-label', 'Playtest');

  const header = document.createElement('div');
  header.className = 'panel__header';
  header.textContent = 'Playtest';

  const body = document.createElement('div');
  body.className = 'panel__body';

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
  body.append(controlsSection, routeSection);

  const actions = document.createElement('div');
  actions.className = 'panel__actions';

  const restartButton = createButton('Restart run', { variant: 'primary' });
  restartButton.addEventListener('click', options.onRestart);

  const exportButton = createButton('Export JSON', {
    disabled: true,
    title: 'Coming with patch notes (P7)',
  });

  actions.append(restartButton, exportButton);

  panel.append(header, body, actions);
  return panel;
}
