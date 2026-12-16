import { createButton } from './buttons';

export function createSidePanel(): HTMLElement {
  const panel = document.createElement('aside');
  panel.className = 'panel';
  panel.setAttribute('aria-label', 'Inspector');

  const header = document.createElement('div');
  header.className = 'panel__header';
  header.textContent = 'Inspector';

  const body = document.createElement('div');
  body.className = 'panel__body';

  const title = document.createElement('h2');
  title.textContent = 'No run yet';

  const copy = document.createElement('p');
  copy.textContent =
    'Once the engine is wired, failed jumps, patches and contracts will show up here.';

  body.append(title, copy);

  const actions = document.createElement('div');
  actions.className = 'panel__actions';
  actions.append(
    createButton('Accept', {
      variant: 'primary',
      disabled: true,
      title: 'Available after a patch passes its contracts',
    }),
    createButton('Revert', {
      disabled: true,
      title: 'Available after a patch passes its contracts',
    }),
  );

  panel.append(header, body, actions);
  return panel;
}
