import { describe, expect, it } from 'vitest';
import { LEVEL, simulateRun } from '../engine';
import { PRESETS } from './index';

describe('bundled demo presets', () => {
  it('ships the three scenarios with recorded deaths and exact requests', () => {
    expect(PRESETS.map((preset) => preset.id)).toEqual([
      'late-jump',
      'floaty-jump',
      'hard-but-fair',
    ]);
    expect(PRESETS[0].request).toBe("late jumps feel unfair, don't change jump height");
    expect(PRESETS[1].request).toBe('the jump feels too floaty, keep the same height');
    expect(PRESETS[2].request).toBe(
      'make this gap hard but fair: 60-70% success for average players',
    );
  });

  it('replays each recorded run deterministically to the expected death spot', () => {
    const expectedSpots = ['late-gap', 'long-gap', 'dash-gap'];

    PRESETS.forEach((preset, index) => {
      expect(preset.run.levelId).toBe(LEVEL.id);
      expect(preset.run.result).toBe('died');
      expect(preset.run.deathSpotId).toBe(expectedSpots[index]);
      expect(preset.run.inputs.length).toBeGreaterThan(0);

      const replay = simulateRun(preset.run);
      expect(replay.result).toBe('died');
      expect(replay.events).toEqual(preset.run.events);
    });
  });

  it('records the late-jump preset with jump pressed 2-3 frames after leaving the ledge', () => {
    const run = PRESETS[0].run;
    const left = run.events.find((event) => event.type === 'left_ground');
    const pressed = run.events.find((event) => event.type === 'jump_pressed');
    expect(left).toBeDefined();
    expect(pressed).toBeDefined();
    if (left && pressed) {
      const delta = pressed.frame - left.frame;
      expect(delta).toBeGreaterThanOrEqual(2);
      expect(delta).toBeLessThanOrEqual(3);
    }
  });
});
