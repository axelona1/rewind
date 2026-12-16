import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams, type SpotId } from '../engine';
import {
  applyPatchParams,
  evaluateContracts,
  evaluateRegressions,
  metricsKey,
  selectBestEvaluation,
  type PatchEvaluation,
} from './evaluate';
import { runGhosts } from './ghosts';
import { PERSONA_IDS, type PersonaId } from './personas';
import type { GhostMetrics } from './types';

function withParams(overrides: Partial<MechanicsParams>): MechanicsParams {
  return { ...DEFAULT_MECHANICS_PARAMS, ...overrides };
}

function metricsMap(spotId: SpotId, params: MechanicsParams, n = 80): Map<string, GhostMetrics> {
  const map = new Map<string, GhostMetrics>();
  for (const persona of PERSONA_IDS) {
    map.set(metricsKey(spotId, persona), runGhosts(spotId, params, persona, n, 20261216));
  }
  return map;
}

describe('patch params and contract evaluation', () => {
  it('applies valid patches and rejects unknown, out-of-range or fractional integer values', () => {
    const patched = applyPatchParams(DEFAULT_MECHANICS_PARAMS, { coyoteFrames: 4 });
    expect(patched.coyoteFrames).toBe(4);
    expect(DEFAULT_MECHANICS_PARAMS.coyoteFrames).toBe(0);

    expect(() => applyPatchParams(DEFAULT_MECHANICS_PARAMS, { moonGravity: 1 })).toThrow(
      /unknown parameter/i,
    );
    expect(() => applyPatchParams(DEFAULT_MECHANICS_PARAMS, { gravityUp: 99 })).toThrow(/outside/i);
    expect(() => applyPatchParams(DEFAULT_MECHANICS_PARAMS, { coyoteFrames: 2.5 })).toThrow(
      /integer/i,
    );
  });

  it('evaluates maxJumpHeight, successRate and maxDrop contracts locally', () => {
    const baseline = metricsMap('late-gap', DEFAULT_MECHANICS_PARAMS);
    const candidate = metricsMap('late-gap', withParams({ coyoteFrames: 4 }));
    const dashBaseline = metricsMap('dash-gap', DEFAULT_MECHANICS_PARAMS);
    const dashCandidate = metricsMap('dash-gap', withParams({ gravityDown: 0.92 }));

    const getBaseline = (spot: SpotId, persona: PersonaId) =>
      (spot === 'late-gap' ? baseline : dashBaseline).get(metricsKey(spot, persona));
    const getCandidate = (spot: SpotId, persona: PersonaId) =>
      (spot === 'late-gap' ? candidate : dashCandidate).get(metricsKey(spot, persona));

    const results = evaluateContracts(
      [
        { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
        { metric: 'successRate', spotId: 'late-gap', persona: 'average', op: '>=', value: 0.8 },
        { metric: 'successRate', spotId: 'dash-gap', op: 'maxDrop', value: 0.05 },
      ],
      'late-gap',
      getCandidate,
      getBaseline,
    );

    expect(results[0].passed).toBe(true);
    expect(results[1].passed).toBe(true);
    expect(results[2].passed).toBe(false);

    const regressions = evaluateRegressions(['dash-gap'], getBaseline, getCandidate);
    expect(regressions).toHaveLength(1);
    expect(regressions[0].passed).toBe(false);
    expect(regressions[0].message).toMatch(/breaks dash-gap/);
  });

  it('selects the best passing patch by average persona success, or the closest failure', () => {
    const candidateA = metricsMap('late-gap', withParams({ coyoteFrames: 2 }));
    const candidateB = metricsMap('late-gap', withParams({ coyoteFrames: 4 }));

    const makeEval = (
      name: string,
      map: Map<string, GhostMetrics>,
      passed: boolean,
    ): PatchEvaluation => {
      const personaMetrics = Object.fromEntries(
        PERSONA_IDS.map((persona) => [persona, map.get(metricsKey('late-gap', persona))!]),
      ) as Record<PersonaId, GhostMetrics>;
      const averageSuccess =
        PERSONA_IDS.reduce((sum, persona) => sum + personaMetrics[persona].successRate, 0) /
        PERSONA_IDS.length;
      return {
        patch: { name, changes: {}, rationale: 'test' },
        params: DEFAULT_MECHANICS_PARAMS,
        patchNotes: 'test',
        personaMetrics,
        averageSuccess,
        contracts: [],
        regressions: [],
        passed,
        simulatedGhosts: 300,
      };
    };

    const evalA = makeEval('two frames', candidateA, true);
    const evalB = makeEval('four frames', candidateB, true);
    const selectedPassing = selectBestEvaluation([evalA, evalB]);
    expect(selectedPassing?.patch.name).toBe('four frames');
    expect(evalB.averageSuccess).toBeGreaterThan(evalA.averageSuccess);

    const failingBest = makeEval('closest', candidateB, false);
    const failingWorse = makeEval('worse', candidateA, false);
    const selectedFailing = selectBestEvaluation([failingWorse, failingBest]);
    expect(selectedFailing?.passed).toBe(false);
    expect(selectedFailing?.patch.name).toBe('closest');
  });
});
