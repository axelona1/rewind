export const TOUR_STORAGE_KEY = 'rewind.tour.dismissed.v1';

export const TOUR_STEPS = [
  'Pick Demo → Late jump',
  'Press Submit and watch Nexus Auto work',
  'Compare BEFORE and AFTER, then try Play from here',
] as const;

export const TOUR_ACCESS_HINT =
  'No access code? It is included in your submission (open the submission link with ?code=… or ask the submitter for it). Without it you can still play, scrub the timeline and run ghosts.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === 'undefined') {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isTourDismissed(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) {
    return false;
  }
  try {
    return storage.getItem(TOUR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissTour(storage: StorageLike | null = getBrowserStorage()): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(TOUR_STORAGE_KEY, '1');
  } catch {
    // Storage can be blocked (private mode, quota, security); dismissal still works for this page.
  }
}

export interface TourGuideHandle {
  element: HTMLElement;
  dismiss(): void;
}

export function createTourGuide(options: {
  hasAccessCode: boolean;
  onDismiss?: () => void;
}): TourGuideHandle {
  const element = document.createElement('aside');
  element.className = 'tour-guide';
  element.dataset.role = 'tour-guide';
  element.setAttribute('aria-label', 'How to try REWIND in 60 seconds');

  const head = document.createElement('div');
  head.className = 'tour-guide__head';

  const title = document.createElement('strong');
  title.className = 'tour-guide__title';
  title.textContent = 'How to try it in 60 seconds';

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'tour-guide__close';
  closeButton.dataset.action = 'dismiss-tour';
  closeButton.setAttribute('aria-label', 'Dismiss guide');
  closeButton.textContent = 'Dismiss';

  head.append(title, closeButton);

  const list = document.createElement('ul');
  list.className = 'tour-guide__steps';
  TOUR_STEPS.forEach((step, index) => {
    const item = document.createElement('li');
    item.textContent = `${index + 1}. ${step}`;
    list.append(item);
  });

  element.append(head, list);

  if (!options.hasAccessCode) {
    const access = document.createElement('p');
    access.className = 'tour-guide__access';
    access.dataset.role = 'tour-access';
    access.textContent = TOUR_ACCESS_HINT;
    element.append(access);
  }

  function dismiss(): void {
    dismissTour();
    element.remove();
    options.onDismiss?.();
  }

  closeButton.addEventListener('click', dismiss);

  return { element, dismiss };
}
