import { describe, expect, it } from 'vitest';
import { buildProposeMessages, buildRefineMessages } from './prompts';
import { canonicalParamSchema } from './schemas';
import { DEFAULT_MECHANICS_PARAMS } from '../src/engine/mechanics';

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
    }
  });
});
