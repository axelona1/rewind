export const ABOUT_DISCLOSURE =
  'Built during the Fireworks Ultra-fast Buildathon (Dec 14-20, 2026). Code generated with OpenCode on Nexus Auto (open-weight models). Planning and spec written with help from Claude.';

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

  const how = document.createElement('p');
  how.textContent =
    'REWIND records every input frame of your playtest. When you die, describe what felt wrong in plain language. Nexus turns that request into a diagnosis, three patch candidates and testable contracts, while local ghosts and saved runs prove which patch actually works before showing a before/after replay.';

  const body = document.createElement('div');
  body.className = 'about-dialog__body';
  body.append(how);
  addSection(
    body,
    'How Nexus is used',
    'Nexus is called from the server through the OpenAI-compatible Fireworks API: Nexus Auto with model "auto" routes each diagnose, propose and refine step to open-weight models only. Every response reports the model that actually served it, and the Router trace shows each step, served model and latency.',
  );
  addSection(body, 'AI assistance disclosure', ABOUT_DISCLOSURE, 'about-disclosure');

  inner.append(header, body);
  dialog.append(inner);

  closeButton.addEventListener('click', () => {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  });

  return {
    element: dialog,
    open(): void {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    },
    close(): void {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    },
  };
}
