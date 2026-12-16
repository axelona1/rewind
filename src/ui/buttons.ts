export type ButtonVariant = 'primary' | 'ghost';

export interface ButtonOptions {
  variant?: ButtonVariant;
  disabled?: boolean;
  title?: string;
}

export function createButton(label: string, options: ButtonOptions = {}): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `btn btn--${options.variant ?? 'ghost'}`;
  button.textContent = label;
  button.disabled = options.disabled ?? false;

  if (options.title) {
    button.title = options.title;
  }

  return button;
}
