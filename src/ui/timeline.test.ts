import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../engine';
import {
  computeTimelineWindow,
  getTimelineMarkers,
  measureLedgeJump,
} from './timeline';

describe('timeline window', () => {
  it('shows the last 3 seconds (at most 180 ticks) ending on the death frame', () => {
    expect(computeTimelineWindow(45)).toEqual({ startFrame: 0, endFrame: 45, tickCount: 46 });
    expect(computeTimelineWindow(0)).toEqual({ startFrame: 0, endFrame: 0, tickCount: 1 });
    expect(computeTimelineWindow(179)).toEqual({ startFrame: 0, endFrame: 179, tickCount: 180 });
    expect(computeTimelineWindow(180)).toEqual({ startFrame: 1, endFrame: 180, tickCount: 180 });
    expect(computeTimelineWindow(360)).toEqual({ startFrame: 181, endFrame: 360, tickCount: 180 });
  });
});

describe('ledge jump bracket', () => {
  it('measures the frames between leaving the ledge and pressing jump after it', () => {
    const events: SimEvent[] = [
      { type: 'left_ground', frame: 23, x: 91.2 },
      { type: 'jump_pressed', frame: 25 },
      { type: 'died', frame: 45, cause: 'fall', spotId: 'late-gap' },
    ];

    const bracket = measureLedgeJump(events, 45);
    expect(bracket).toEqual({
      leftGroundFrame: 23,
      jumpPressedFrame: 25,
      deltaFrames: 2,
      label: 'jump pressed 2 frames after leaving the ledge',
    });

    const oneFrame = measureLedgeJump(
      [
        { type: 'left_ground', frame: 23, x: 91.2 },
        { type: 'jump_pressed', frame: 24 },
        { type: 'died', frame: 45, cause: 'fall', spotId: 'late-gap' },
      ],
      45,
    );
    expect(oneFrame?.label).toBe('jump pressed 1 frame after leaving the ledge');
  });

  it('does not draw a bracket for normal jumps, missing presses, or unrelated ledge departures', () => {
    expect(
      measureLedgeJump(
        [
          { type: 'jump_pressed', frame: 16 },
          { type: 'jump_started', frame: 16 },
          { type: 'left_ground', frame: 16, x: 56.3 },
          { type: 'landed', frame: 59 },
          { type: 'died', frame: 80, cause: 'fall', spotId: 'long-gap' },
        ],
        80,
      ),
    ).toBeNull();

    expect(
      measureLedgeJump(
        [
          { type: 'left_ground', frame: 23, x: 91.2 },
          { type: 'died', frame: 45, cause: 'fall', spotId: 'late-gap' },
        ],
        45,
      ),
    ).toBeNull();

    expect(
      measureLedgeJump(
        [
          { type: 'jump_pressed', frame: 22 },
          { type: 'left_ground', frame: 23, x: 91.2 },
          { type: 'died', frame: 45, cause: 'fall', spotId: 'late-gap' },
        ],
        45,
      ),
    ).toBeNull();

    expect(
      measureLedgeJump(
        [
          { type: 'left_ground', frame: 10, x: 90 },
          { type: 'jump_pressed', frame: 12 },
          { type: 'landed', frame: 30 },
          { type: 'left_ground', frame: 40, x: 180 },
          { type: 'died', frame: 60, cause: 'fall', spotId: 'long-gap' },
        ],
        60,
      ),
    ).toBeNull();
  });
});

describe('timeline markers', () => {
  it('maps every event type to an icon and label and filters to the window', () => {
    const events: SimEvent[] = [
      { type: 'left_ground', frame: 23, x: 91.2 },
      { type: 'jump_pressed', frame: 25 },
      { type: 'jump_started', frame: 25 },
      { type: 'landed', frame: 40 },
      { type: 'dash_started', frame: 50 },
      { type: 'died', frame: 60, cause: 'fall', spotId: 'late-gap' },
      { type: 'reached_goal', frame: 61 },
    ];

    const markers = getTimelineMarkers(events, computeTimelineWindow(60));
    expect(markers.map((marker) => [marker.type, marker.label, marker.icon, marker.frame])).toEqual([
      ['left_ground', 'left ground', '↘', 23],
      ['jump_pressed', 'jump pressed', '↓', 25],
      ['jump_started', 'jump started', '↑', 25],
      ['landed', 'landed', '▼', 40],
      ['dash_started', 'dash', '»', 50],
      ['died', 'died', '✕', 60],
    ]);

    const laterWindow = getTimelineMarkers(events, {
      startFrame: 45,
      endFrame: 70,
      tickCount: 26,
    });
    expect(laterWindow.map((marker) => marker.type)).toEqual(['dash_started', 'died']);
  });
});
