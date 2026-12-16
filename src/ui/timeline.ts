export function createTimeline(): HTMLElement {
  const timeline = document.createElement('section');
  timeline.className = 'timeline';
  timeline.setAttribute('aria-label', 'Timeline');

  const header = document.createElement('div');
  header.className = 'timeline__header';

  const title = document.createElement('span');
  title.textContent = 'Timeline';

  const hint = document.createElement('span');
  hint.textContent = 'Last 3 s · frame by frame';

  header.append(title, hint);

  const track = document.createElement('div');
  track.className = 'timeline__track';
  track.setAttribute('aria-hidden', 'true');

  timeline.append(header, track);
  return timeline;
}
