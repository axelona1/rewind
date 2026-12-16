import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams, type SpotId } from '../engine';
import {
  applyPatchParams,
  evaluateContracts,
  metricsKey,
  patchChangeSize,
  selectBestEvaluation,
  type PatchEvaluation,
} from './evaluate';
import { runGhosts } from './ghosts';
import { PERSONA_IDS, type PersonaId } from './personas';
import { summarizeRegression, type RegressionTestSpec } from './regression';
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

function makeEval(
  name: string,
  changes: Record<string, number>,
  map: Map<string, GhostMetrics>,
  passed: boolean,
): PatchEvaluation {
  const personaMetrics = Object.fromEntries(
    PERSONA_IDS.map((persona) => [persona, map.get(metricsKey('late-gap', persona))!]),
  ) as Record<PersonaId, GhostMetrics>;
  const averageSuccess =
    PERSONA_IDS.reduce((sum, persona) => sum + personaMetrics[persona].successRate, 0) /
    PERSONA_IDS.length;
  return {
    patch: { name, changes, rationale: 'test' },
    params: withParams(changes),
    patchNotes: 'test',
    personaMetrics,
    averageSuccess,
    changeSize: patchChangeSize(DEFAULT_MECHANICS_PARAMS, changes),
    contracts: [],
    regressions: [],
    passed,
    simulatedGhosts: 300,
  };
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

  it('measures change size as the sum of normalized param moves', () => {
    // coyoteFrames range is 0..10: moving 0 -> 4 is 0.4 of the range.
    expect(patchChangeSize(DEFAULT_MECHANICS_PARAMS, { coyoteFrames: 4 })).toBeCloseTo(0.4, 6);
    // jumpVelocity range is 6..16: moving 11 -> 12.1 is 0.11 of the range.
    expect(patchChangeSize(DEFAULT_MECHANICS_PARAMS, { jumpVelocity: 12.1 })).toBeCloseTo(0.11, 6);
    // Unchanged values contribute nothing.
    expect(patchChangeSize(DEFAULT_MECHANICS_PARAMS, { gravityUp: 0.5 })).toBe(0);
    // Multiple params add up.
    expect(
      patchChangeSize(DEFAULT_MECHANICS_PARAMS, { coyoteFrames: 4, jumpVelocity: 12.1 }),
    ).toBeCloseTo(0.51, 6);
    expect(() => patchChangeSize(DEFAULT_MECHANICS_PARAMS, { moonGravity: 1 })).toThrow(
      /unknown parameter/i,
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
  });

  it('selects the smallest passing change, using average success only as a tie-breaker', () => {
    const small = metricsMap('late-gap', withParams({ coyoteFrames: 2 }));
    const big = metricsMap('late-gap', withParams({ coyoteFrames: 8 }));
    const evalSmall = makeEval('small change', { coyoteFrames: 2 }, small, true);
    const evalBig = makeEval('bigger change', { coyoteFrames: 8 }, big, true);
    expect(evalBig.averageSuccess).toBeGreaterThan(evalSmall.averageSuccess);
    expect(evalBig.changeSize).toBeGreaterThan(evalSmall.changeSize);

    // Even though the bigger patch lifts average success more, the smallest
    // passing change wins.
    const selected = selectBestEvaluation([evalBig, evalSmall]);
    expect(selected?.patch.name).toBe('small change');

    // Equal change size: the higher average success wins.
    const tieA = makeEval('tie a', { coyoteFrames: 2 }, small, true);
    const tieB = makeEval('tie b', { coyoteFrames: 2 }, big, true);
    tieB.changeSize = tieA.changeSize;
    const tieSelected = selectBestEvaluation([tieA, tieB]);
    expect(tieSelected?.averageSuccess).toBeGreaterThan(tieA.averageSuccess);
    expect(tieSelected?.patch.name).toBe('tie b');

    // A failing patch is never selected when a passing one exists, even if it
    // is smaller.
    const failingSmall = makeEval('failing small', { coyoteFrames: 1 }, small, false);
    const passing = selectBestEvaluation([failingSmall, evalSmall]);
    expect(passing?.passed).toBe(true);
    expect(passing?.patch.name).toBe('small change');

    // With no passing patch, the closest failure (fewest failed checks) is
    // returned.
    const failingBest = makeEval('closest', { coyoteFrames: 8 }, big, false);
    const failingWorse = makeEval('worse', { coyoteFrames: 2 }, small, false);
    failingWorse.contracts = [
      {
        contract: { metric: 'successRate', op: '>=', value: 0.9 },
        passed: false,
        actual: 0.1,
        label: 'successRate >= 0.9',
        actualText: '10.0%',
        detail: 'needs >= 90.0%',
      },
    ];
    const selectedFailing = selectBestEvaluation([failingWorse, failingBest]);
    expect(selectedFailing?.passed).toBe(false);
    expect(selectedFailing?.patch.name).toBe('closest');
  });
});

describe('saved-test regression checks', () => {
  const lowCeilingTest: RegressionTestSpec = {
    id: 'test-low-ceiling',
    label: 'Test 1 · low-ceiling',
    spotId: 'low-ceiling',
    run: {
      id: 'test-low-ceiling',
      levelId: 'rewind-night-forest',
      params: DEFAULT_MECHANICS_PARAMS,
      inputs: [],
      events: [],
      result: 'died',
      deathSpotId: 'low-ceiling',
    },
  };

  it('passes a saved test when its spot and replay rates hold', () => {
    const check = summarizeRegression({
      test: lowCeilingTest,
      spotBefore: 0.27,
      spotAfter: 0.29,
      replayBefore: 0.2,
      replayAfter: 0.24,
      exactBefore: false,
      exactAfter: true,
    });
    expect(check.passed).toBe(true);
    expect(check.drop).toBeLessThanOrEqual(0.05);
    expect(check.message).toMatch(/^low-ceiling: /);
  });

  it('breaks in red when the spot success rate drops more than 5 points', () => {
    const check = summarizeRegression({
      test: lowCeilingTest,
      spotBefore: 0.27,
      spotAfter: 0,
      replayBefore: 0.2,
      replayAfter: 0.21,
      exactBefore: false,
      exactAfter: false,
    });
    expect(check.passed).toBe(false);
    expect(check.message).toMatch(/^breaks low-ceiling: 27\.0% → 0\.0%$/);
  });

  it('judges the target spot only by contracts, ignoring a drop over 5 points there', () => {
    const dashGapTest: RegressionTestSpec = {
      ...lowCeilingTest,
      id: 'test-dash-gap',
      label: 'Test 1 · dash-gap',
      spotId: 'dash-gap',
      run: { ...lowCeilingTest.run, id: 'test-dash-gap', deathSpotId: 'dash-gap' },
    };
    const check = summarizeRegression({
      test: dashGapTest,
      targetSpotId: 'dash-gap',
      spotBefore: 0.88,
      spotAfter: 0.65,
      replayBefore: 0.7,
      replayAfter: 0.1,
      exactBefore: false,
      exactAfter: false,
    });
    expect(check.targetSpot).toBe(true);
    expect(check.passed).toBe(true);
    expect(check.message).toBe('target spot: judged by contracts');
  });

  it('still guards another saved test when the target spot is different', () => {
    const check = summarizeRegression({
      test: lowCeilingTest,
      targetSpotId: 'dash-gap',
      spotBefore: 0.27,
      spotAfter: 0,
      replayBefore: 0.2,
      replayAfter: 0.2,
      exactBefore: false,
      exactAfter: false,
    });
    expect(check.targetSpot).toBe(false);
    expect(check.passed).toBe(false);
    expect(check.message).toMatch(/^breaks low-ceiling/);
  });

  it('breaks in red when the recorded replay success rate drops more than 5 points', () => {
    const check = summarizeRegression({
      test: lowCeilingTest,
      spotBefore: 0.27,
      spotAfter: 0.26,
      replayBefore: 0.72,
      replayAfter: 0.31,
      exactBefore: false,
      exactAfter: false,
    });
    expect(check.passed).toBe(false);
    expect(check.message).toMatch(/^breaks replay of Test 1 · low-ceiling: /);
  });

  it('a patch that raises jumpVelocity about 10% fails the low-ceiling regression and is never selected', () => {
    // Real ghost simulations for the saved low-ceiling test's spot.
    const before = runGhosts('low-ceiling', DEFAULT_MECHANICS_PARAMS, 'average', 300, 20261216);
    const after = runGhosts(
      'low-ceiling',
      withParams({ jumpVelocity: 12.1 }),
      'average',
      300,
      20261216,
    );
    expect(after.successRate).toBeLessThan(before.successRate - 0.05);

    const regression = summarizeRegression({
      test: lowCeilingTest,
      spotBefore: before.successRate,
      spotAfter: after.successRate,
      replayBefore: before.successRate,
      replayAfter: after.successRate,
      exactBefore: false,
      exactAfter: false,
    });
    expect(regression.passed).toBe(false);
    expect(regression.message).toMatch(/^breaks low-ceiling/);

    // The patch that breaks the saved test fails evaluation and loses to a
    // smaller passing patch.
    const passing = metricsMap('late-gap', withParams({ coyoteFrames: 2 }));
    const breaking = metricsMap('late-gap', withParams({ jumpVelocity: 12.1 }));
    const passingEval = makeEval('coyote time', { coyoteFrames: 2 }, passing, true);
    const breakingEval = makeEval('higher jump', { jumpVelocity: 12.1 }, breaking, false);
    breakingEval.regressions = [regression];

    const selected = selectBestEvaluation([breakingEval, passingEval]);
    expect(selected?.passed).toBe(true);
    expect(selected?.patch.name).toBe('coyote time');
    expect(selected).not.toBe(breakingEval);
  });
});
