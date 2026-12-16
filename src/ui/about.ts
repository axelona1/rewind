import { getAccessCode } from './accessCode';
import { TOUR_ACCESS_HINT, TOUR_STEPS } from './tour';

export const ABOUT_DISCLOSURE =
  'Built during the Fireworks Ultra-fast Buildathon (Dec 14-20, 2026). Code generated with OpenCode on Nexus Auto (open-weight models). Planning and spec written with help from Claude.';

export const KEYBOARD_SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: '← →', action: 'Run (or scrub the timeline frame by frame when dead)' },
  { keys: 'Z', action: 'Jump (hold for full height)' },
  { keys: 'X', action: 'Dash (once per airtime)' },
  { keys: 'R', action: 'Restart run' },
  { keys: 'P', action: 'Replay the latest saved run (including branch runs)' },
];

export interface AboutDialogHandle {
  element: HTMLDialogElement;
  open(): void;
  close(): void;
}

function addSection(parent: HTMLElement, title: string, text: string, role?: string): void {
  const heading = document.createElement('h3');
  heading.textContent = title;
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  if (role) {
    paragraph.dataset.role = role;
  }
  parent.append(heading, paragraph);
}

export function createAboutDialog(): AboutDialogHandle {
  const dialog = document.createElement('dialog');
  dialog.className = 'about-dialog';
  dialog.dataset.role = 'about-dialog';
  dialog.setAttribute('aria-labelledby', 'about-title');

  const inner = document.createElement('div');
  inner.className = 'about-dialog__inner';

  const header = document.createElement('div');
  header.className = 'about-dialog__head';

  const title = document.createElement('h2');
  title.id = 'about-title';
  title.textContent = 'About REWIND';

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'about-dialog__close';
  closeButton.dataset.action = 'close-about';
  closeButton.textContent = 'Close';

  header.append(title, closeButton);

  const body = document.createElement('div');
  body.className = 'about-dialog__body';

  // 60-second tour box at the top of the About panel.
  const tourBox = document.createElement('section');
  tourBox.className = 'about-tour';
  tourBox.dataset.role = 'about-tour';

  const tourTitle = document.createElement('h3');
  tourTitle.textContent = 'How to try it in 60 seconds';

  const tourList = document.createElement('ul');
  tourList.className = 'about-tour__steps';
  TOUR_STEPS.forEach((step, index) => {
    const item = document.createElement('li');
    item.textContent = `${index + 1}. ${step}`;
    tourList.append(item);
  });

  const tourAccess = document.createElement('p');
  tourAccess.className = 'about-tour__access';
  tourAccess.dataset.role = 'about-tour-access';
  tourAccess.textContent = TOUR_ACCESS_HINT;

  tourBox.append(tourTitle, tourList, tourAccess);

  const how = document.createElement('p');
  how.textContent =
    'REWIND records every input frame of your playtest. When you die, describe what felt wrong in plain language. Nexus turns that request into a diagnosis, three patch candidates and testable contracts, while local ghosts and saved runs prove which patch actually works before showing a before/after replay.';

  body.append(tourBox, how);
  addSection(
    body,
    'How Nexus is used',
    'Nexus is called from the server through the OpenAI-compatible Fireworks API: Nexus Auto with model "auto" routes each diagnose, propose and refine step to open-weight models only. Every response reports the model that actually served it, and the Router trace shows each step, served model and latency.',
  );

  const shortcutsHeading = document.createElement('h3');
  shortcutsHeading.textContent = 'Keyboard shortcuts';
  const shortcutsList = document.createElement('ul');
  shortcutsList.className = 'about-shortcuts';
  shortcutsList.dataset.role = 'about-shortcuts';
  for (const shortcut of KEYBOARD_SHORTCUTS) {
    const item = document.createElement('li');
    const keys = document.createElement('kbd');
    keys.textContent = shortcut.keys;
    const action = document.createElement('span');
    action.textContent = shortcut.action;
    item.append(keys, action);
    shortcutsList.append(item);
  }
  body.append(shortcutsHeading, shortcutsList);

  addSection(body, 'AI assistance disclosure', ABOUT_DISCLOSURE, 'about-disclosure');

  inner.append(header, body);
  dialog.append(inner);

  function close(): void {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }

  function syncAccessHint(): void {
    tourAccess.hidden = Boolean(getAccessCode());
  }

  closeButton.addEventListener('click', close);

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      close();
    }
  });

  return {
    element: dialog,
    open(): void {
      syncAccessHint();
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    },
    close,
  };
}
