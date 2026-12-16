import { describe, expect, it } from 'vitest';
import { buildProposeMessages, buildRefineMessages } from './prompts.js';
import { canonicalParamSchema } from './schemas.js';
import { DEFAULT_MECHANICS_PARAMS } from '../src/engine/mechanics.js';

describe('Nexus prompts prefer minimal fixes', () => {
  it('tells /api/propose and /api/refine to prefer the smallest change and avoid extreme values', () => {
    const schema = canonicalParamSchema();
    const proposeMessages = buildProposeMessages(
      {
        request: 'late jumps feel unfair, don\'t change jump height',
        diagnosis: 'Jump pressed 2 frames after leaving the ledge.',
        params: DEFAULT_MECHANICS_PARAMS,
        paramSchema: schema,
        spotId: 'late-gap',
        baselineMetrics: {},
      },
      schema,
    );
    const refineMessages = buildRefineMessages(
      {
        request: 'late jumps feel unfair, don\'t change jump height',
        previousPatches: [
          { name: 'p', changes: { coyoteFrames: 2 }, rationale: 'r' },
        ],
        results: [{ patchIndex: 0, passed: false }],
        round: 2,
        paramSchema: schema,
      },
      schema,
    );

    for (const messages of [proposeMessages, refineMessages]) {
      const system = messages[0].content;
      expect(system).toMatch(/smallest change/i);
      expect(system).toMatch(/avoid extreme values/i);
      expect(system).toMatch(/trivially easy/i);
      expect(system).toMatch(/Feel dictionary/i);
      expect(system).toMatch(/floaty/i);
      expect(system).toMatch(/heavy/i);
      expect(system).toMatch(/late jumps feel unfair/i);
      expect(system).toMatch(/hard but fair/i);
      expect(system).toMatch(/±2 px/);
    }
  });

  it('offers a shorter prompt for timeout retries', () => {
    const schema = canonicalParamSchema();
    const longMessages = buildProposeMessages(
      {
        request: 'the jump feels too floaty, keep the same height',
        diagnosis: 'The jump hangs in the air too long.',
        params: DEFAULT_MECHANICS_PARAMS,
        paramSchema: schema,
        spotId: 'long-gap',
        baselineMetrics: { timeToLand: 59, maxJumpHeight: 119.5 },
      },
      schema,
    );
    const shortMessages = buildProposeMessages(
      {
        request: 'the jump feels too floaty, keep the same height',
        diagnosis: 'The jump hangs in the air too long.',
        params: DEFAULT_MECHANICS_PARAMS,
        paramSchema: schema,
        spotId: 'long-gap',
        baselineMetrics: { timeToLand: 59, maxJumpHeight: 119.5 },
        shortPrompt: true,
      },
      schema,
    );
    const longSize = longMessages.reduce((sum, message) => sum + message.content.length, 0);
    const shortSize = shortMessages.reduce((sum, message) => sum + message.content.length, 0);
    expect(shortSize).toBeLessThan(longSize * 0.7);
    expect(shortMessages[0].content).toMatch(/Feel dictionary/i);
    expect(shortMessages[0].content).toMatch(/±2 px/);
    expect(JSON.stringify(shortMessages)).not.toContain('shortPrompt');
  });
});
