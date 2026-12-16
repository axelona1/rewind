import type { SimEvent } from '../engine';
import type { DeathReview } from './deathReview';

export interface TimelineOptions {
  onScrub: (frame: number) => void;
}

export interface TimelineHandle {
  element: HTMLElement;
  setReview(review: DeathReview | null): void;
  setScrub(frame: number): void;
  destroy(): void;
}

export interface TimelineWindow {
  startFrame: number;
  endFrame: number;
  tickCount: number;
}

export interface LedgeJumpBracket {
  leftGroundFrame: number;
  jumpPressedFrame: number;
  deltaFrames: number;
  label: string;
}

type MarkerType =
  | 'left_ground'
  | 'jump_pressed'
  | 'jump_started'
  | 'landed'
  | 'dash_started'
  | 'died';

type MarkerTone = 'cyan' | 'amber' | 'mint' | 'coral';

interface MarkerMeta {
  label: string;
  icon: string;
  tone: MarkerTone;
}

export interface TimelineMarker extends MarkerMeta {
  type: MarkerType;
  frame: number;
}

const MARKER_META: Record<MarkerType, MarkerMeta> = {
  left_ground: { label: 'left ground', icon: '↘', tone: 'cyan' },
  jump_pressed: { label: 'jump pressed', icon: '↓', tone: 'amber' },
  jump_started: { label: 'jump started', icon: '↑', tone: 'mint' },
  landed: { label: 'landed', icon: '▼', tone: 'mint' },
  dash_started: { label: 'dash', icon: '»', tone: 'cyan' },
  died: { label: 'died', icon: '✕', tone: 'coral' },
};

const MAX_TIMELINE_FRAMES = 180;
const LANE_HEIGHT = 22;

/** The last 3 seconds of a run (at most 180 frame ticks), ending on the death frame. */
export function computeTimelineWindow(deathFrame: number): TimelineWindow {
  const endFrame = Math.max(0, Math.trunc(deathFrame));
  const startFrame = Math.max(0, endFrame - (MAX_TIMELINE_FRAMES - 1));
  return { startFrame, endFrame, tickCount: endFrame - startFrame + 1 };
}

/**
 * If jump was pressed after the last ledge departure and before death, return
 * the measured frame gap. A normal jump (pressed on the ledge) has delta 0 and
 * does not produce a bracket.
 */
export function measureLedgeJump(
  events: readonly SimEvent[],
  endFrame: number,
): LedgeJumpBracket | null {
  let leftGroundFrame: number | null = null;
  for (const event of events) {
    if (event.type === 'left_ground' && event.frame <= endFrame) {
      leftGroundFrame = event.frame;
    }
  }
  if (leftGroundFrame === null) {
    return null;
  }

  let jumpPressedFrame: number | null = null;
  for (const event of events) {
    if (
      event.type === 'jump_pressed' &&
      event.frame >= leftGroundFrame &&
      event.frame <= endFrame
    ) {
      jumpPressedFrame = event.frame;
      break;
    }
  }
  if (jumpPressedFrame === null) {
    return null;
  }

  const deltaFrames = jumpPressedFrame - leftGroundFrame;
  if (deltaFrames <= 0) {
    return null;
  }

  return {
    leftGroundFrame,
    jumpPressedFrame,
    deltaFrames,
    label: `jump pressed ${deltaFrames} frame${deltaFrames === 1 ? '' : 's'} after leaving the ledge`,
  };
}

export function getTimelineMarkers(
  events: readonly SimEvent[],
  window: TimelineWindow,
): TimelineMarker[] {
  const markers: TimelineMarker[] = [];
  for (const event of events) {
    if (!(event.type in MARKER_META)) {
      continue;
    }
    if (event.frame < window.startFrame || event.frame > window.endFrame) {
      continue;
    }
    const type = event.type as MarkerType;
    markers.push({ type, frame: event.frame, ...MARKER_META[type] });
  }
  return markers;
}

function estimateMarkerWidth(label: string): number {
  return 38 + label.length * 6.2;
}

export function createTimeline(options: TimelineOptions): TimelineHandle {
  const element = document.createElement('section');
  element.className = 'timeline';
  element.dataset.state = 'idle';
  element.setAttribute('aria-label', 'Timeline');

  const header = document.createElement('div');
  header.className = 'timeline__header';

  const title = document.createElement('span');
  title.className = 'timeline__title';
  title.textContent = 'Timeline';

  const hint = document.createElement('span');
  hint.className = 'timeline__hint';
  hint.textContent = 'Last 3 s · frame by frame';

  header.append(title, hint);

  const empty = document.createElement('div');
  empty.className = 'timeline__empty';
  empty.setAttribute('aria-hidden', 'true');

  const body = document.createElement('div');
  body.className = 'timeline__body';
  body.hidden = true;

  const eventsLayer = document.createElement('div');
  eventsLayer.className = 'timeline__events';
  eventsLayer.setAttribute('aria-label', 'Timeline events');

  const track = document.createElement('div');
  track.className = 'timeline__track';
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-label', 'Death timeline frame');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '0');
  track.setAttribute('aria-valuenow', '0');

  const fill = document.createElement('div');
  fill.className = 'timeline__fill';

  const ticks = document.createElement('div');
  ticks.className = 'timeline__ticks';

  const playhead = document.createElement('div');
  playhead.className = 'timeline__playhead';

  track.append(fill, ticks, playhead);

  const bracketLayer = document.createElement('div');
  bracketLayer.className = 'timeline__bracket-layer';
  bracketLayer.hidden = true;

  body.append(eventsLayer, track, bracketLayer);
  element.append(header, empty, body);

  interface MarkerEntry {
    el: HTMLDivElement;
    frame: number;
    width: number;
    lane: number;
  }

  let currentWindow: TimelineWindow | null = null;
  let scrubFrame = 0;
  let markers: MarkerEntry[] = [];
  let bracketLine: HTMLDivElement | null = null;
  let bracketLabel: HTMLDivElement | null = null;
  let bracketInfo: LedgeJumpBracket | null = null;
  let dragging = false;
  let layoutRaf = 0;
  let resizeObserver: ResizeObserver | null = null;

  function applyScrubVisuals(): void {
    if (!currentWindow) {
      return;
    }

    const index = scrubFrame - currentWindow.startFrame;
    const percent = ((index + 0.5) / currentWindow.tickCount) * 100;
    fill.style.width = `${percent}%`;
    playhead.style.left = `${percent}%`;
    hint.textContent = `DEATH REVIEW · FRAME ${scrubFrame} / ${currentWindow.endFrame} · LAST 3 S`;
    track.setAttribute('aria-valuenow', String(scrubFrame));
    track.setAttribute('aria-valuetext', `Frame ${scrubFrame} of ${currentWindow.endFrame}`);
    track.dataset.scrubFrame = String(scrubFrame);
    element.dataset.scrubFrame = String(scrubFrame);
  }

  function centerPx(frame: number, tickWidth: number): number {
    if (!currentWindow) {
      return 0;
    }
    return (frame - currentWindow.startFrame + 0.5) * tickWidth;
  }

  function layout(): void {
    if (!currentWindow || body.hidden) {
      return;
    }

    const width = track.clientWidth;
    if (width <= 0) {
      return;
    }

    const tickWidth = width / currentWindow.tickCount;

    for (const marker of markers) {
      if (marker.el.offsetWidth > 0) {
        marker.width = marker.el.offsetWidth;
      }
    }

    const laneRight: number[] = [];
    for (const marker of markers) {
      const x = centerPx(marker.frame, tickWidth);
      const left = x - marker.width / 2;
      let lane = 0;
      while (lane < laneRight.length && left < laneRight[lane] + 8) {
        lane += 1;
      }
      if (lane === laneRight.length) {
        laneRight.push(-Infinity);
      }
      laneRight[lane] = Math.max(laneRight[lane], x + marker.width / 2);
      marker.lane = lane;
    }

    for (const marker of markers) {
      const x = centerPx(marker.frame, tickWidth);
      const left = Math.min(Math.max(0, x - marker.width / 2), Math.max(0, width - marker.width));
      marker.el.style.left = `${left}px`;
      marker.el.style.top = `${marker.lane * LANE_HEIGHT}px`;
    }

    eventsLayer.style.height = `${Math.max(1, laneRight.length) * LANE_HEIGHT}px`;

    if (bracketLine && bracketLabel && bracketInfo) {
      const x1 = Math.min(width, Math.max(0, centerPx(bracketInfo.leftGroundFrame, tickWidth)));
      const rawX2 = Math.min(width, Math.max(0, centerPx(bracketInfo.jumpPressedFrame, tickWidth)));
      const x2 = Math.max(x1 + 2, rawX2);

      bracketLine.style.left = `${x1}px`;
      bracketLine.style.width = `${Math.max(2, x2 - x1)}px`;

      const labelWidth = bracketLabel.offsetWidth || estimateMarkerWidth(bracketInfo.label);
      let labelLeft = x2 + 10;
      if (labelLeft + labelWidth > width) {
        labelLeft = x1 - 10 - labelWidth;
      }
      if (labelLeft < 0) {
        labelLeft = Math.max(0, Math.min(width - labelWidth, x2 - labelWidth / 2));
      }
      bracketLabel.style.left = `${labelLeft}px`;
    }
  }

  function scheduleLayout(): void {
    if (layoutRaf !== 0) {
      cancelAnimationFrame(layoutRaf);
    }
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = 0;
      layout();
    });
  }

  function clearReview(): void {
    currentWindow = null;
    markers = [];
    bracketInfo = null;
    bracketLine = null;
    bracketLabel = null;
    dragging = false;
    element.dataset.state = 'idle';
    delete element.dataset.scrubFrame;
    delete element.dataset.startFrame;
    delete element.dataset.endFrame;
    delete element.dataset.tickCount;
    empty.hidden = false;
    body.hidden = true;
    hint.textContent = 'Last 3 s · frame by frame';
    ticks.replaceChildren();
    eventsLayer.replaceChildren();
    eventsLayer.style.height = '';
    bracketLayer.replaceChildren();
    bracketLayer.hidden = true;
    fill.style.width = '0%';
    playhead.style.left = '0%';
    delete track.dataset.scrubFrame;
    delete track.dataset.startFrame;
    delete track.dataset.endFrame;
    delete track.dataset.tickCount;
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '0');
    track.setAttribute('aria-valuenow', '0');
    track.removeAttribute('aria-valuetext');
  }

  function setReview(review: DeathReview | null): void {
    if (!review || review.run.result !== 'died') {
      clearReview();
      return;
    }

    const timeWindow = computeTimelineWindow(review.deathFrame);
    currentWindow = timeWindow;

    element.dataset.state = 'review';
    element.dataset.startFrame = String(timeWindow.startFrame);
    element.dataset.endFrame = String(timeWindow.endFrame);
    element.dataset.tickCount = String(timeWindow.tickCount);
    empty.hidden = true;
    body.hidden = false;

    const tickFragment = document.createDocumentFragment();
    for (let frame = timeWindow.startFrame; frame <= timeWindow.endFrame; frame += 1) {
      const tick = document.createElement('span');
      tick.className = 'timeline__tick';
      if (frame === timeWindow.endFrame) {
        tick.classList.add('timeline__tick--death');
      } else if (frame % 10 === 0) {
        tick.classList.add('timeline__tick--major');
      }
      tick.dataset.frame = String(frame);
      tickFragment.append(tick);
    }
    ticks.replaceChildren(tickFragment);

    eventsLayer.replaceChildren();
    markers = [];
    for (const marker of getTimelineMarkers(review.run.events, timeWindow)) {
      const el = document.createElement('div');
      el.className = `tl-marker tl-marker--${marker.tone}`;
      el.dataset.event = marker.type;
      el.dataset.frame = String(marker.frame);
      el.title = `${marker.label} · frame ${marker.frame}`;

      const icon = document.createElement('span');
      icon.className = 'tl-marker__icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = marker.icon;

      const label = document.createElement('span');
      label.className = 'tl-marker__label';
      label.textContent = marker.label;

      el.append(icon, label);
      eventsLayer.append(el);
      markers.push({ el, frame: marker.frame, width: estimateMarkerWidth(marker.label), lane: 0 });
    }

    bracketLayer.replaceChildren();
    bracketLayer.hidden = true;
    bracketLine = null;
    bracketLabel = null;
    bracketInfo = measureLedgeJump(review.run.events, review.deathFrame);
    if (bracketInfo) {
      bracketLine = document.createElement('div');
      bracketLine.className = 'timeline__bracket';
      bracketLabel = document.createElement('div');
      bracketLabel.className = 'timeline__bracket-label';
      bracketLabel.dataset.role = 'ledge-bracket';
      bracketLabel.textContent = bracketInfo.label;
      bracketLayer.append(bracketLine, bracketLabel);
      bracketLayer.hidden = false;
    }

    track.dataset.startFrame = String(timeWindow.startFrame);
    track.dataset.endFrame = String(timeWindow.endFrame);
    track.dataset.tickCount = String(timeWindow.tickCount);
    track.setAttribute('aria-valuemin', String(timeWindow.startFrame));
    track.setAttribute('aria-valuemax', String(timeWindow.endFrame));

    scrubFrame = review.deathFrame;
    applyScrubVisuals();
    layout();
    scheduleLayout();
  }

  function setScrub(frame: number): void {
    if (!currentWindow) {
      return;
    }
    scrubFrame = Math.max(
      currentWindow.startFrame,
      Math.min(currentWindow.endFrame, Math.round(frame)),
    );
    applyScrubVisuals();
  }

  function frameFromPointer(event: PointerEvent): number | null {
    if (!currentWindow) {
      return null;
    }
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) {
      return null;
    }
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const index = Math.min(
      currentWindow.tickCount - 1,
      Math.floor(ratio * currentWindow.tickCount),
    );
    return currentWindow.startFrame + index;
  }

  function onPointerDown(event: PointerEvent): void {
    if (!currentWindow) {
      return;
    }
    event.preventDefault();
    dragging = true;
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort.
    }
    track.focus({ preventScroll: true });
    const frame = frameFromPointer(event);
    if (frame !== null) {
      options.onScrub(frame);
    }
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging) {
      return;
    }
    const frame = frameFromPointer(event);
    if (frame !== null) {
      options.onScrub(frame);
    }
  }

  function onPointerEnd(event: PointerEvent): void {
    if (!dragging) {
      return;
    }
    dragging = false;
    try {
      if (track.hasPointerCapture(event.pointerId)) {
        track.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore capture release errors.
    }
  }

  track.addEventListener('pointerdown', onPointerDown);
  track.addEventListener('pointermove', onPointerMove);
  track.addEventListener('pointerup', onPointerEnd);
  track.addEventListener('pointercancel', onPointerEnd);
  track.addEventListener('lostpointercapture', () => {
    dragging = false;
  });

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      layout();
    });
    resizeObserver.observe(track);
  }

  return {
    element,
    setReview,
    setScrub,
    destroy(): void {
      if (layoutRaf !== 0) {
        cancelAnimationFrame(layoutRaf);
        layoutRaf = 0;
      }
      resizeObserver?.disconnect();
      resizeObserver = null;
      track.removeEventListener('pointerdown', onPointerDown);
      track.removeEventListener('pointermove', onPointerMove);
      track.removeEventListener('pointerup', onPointerEnd);
      track.removeEventListener('pointercancel', onPointerEnd);
    },
  };
}
