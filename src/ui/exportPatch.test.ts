import { describe, expect, it } from 'vitest';
import { DEFAULT_MECHANICS_PARAMS, type MechanicsParams, type SpotId } from '../engine';
import { buildAfterVerdict } from './afterVerdict';
import { buildPatchExport, patchExportFilename } from './exportPatch';
import type { FixOutcome } from './fixTypes';
import { runGhosts } from '../sim/ghosts';
import { PERSONA_IDS, type PersonaId } from '../sim/personas';
import type { GhostMetrics } from '../sim/types';

function metrics(spotId: SpotId, params: MechanicsParams): Record<PersonaId, GhostMetrics> {
  return Object.fromEntries(
    PERSONA_IDS.map((persona) => [
      persona,
      runGhosts(spotId, params, persona, 40, 20261216),
    ]),
  ) as Record<PersonaId, GhostMetrics>;
}

function makeOutcome(): FixOutcome {
  const beforeParams: MechanicsParams = { ...DEFAULT_MECHANICS_PARAMS };
  const afterParams: MechanicsParams = { ...DEFAULT_MECHANICS_PARAMS, coyoteFrames: 4 };
  const beforeMetrics = metrics('late-gap', beforeParams);
  const afterMetrics = metrics('late-gap', afterParams);
  return {
    run: {
      id: 'run-1',
      levelId: 'rewind-night-forest',
      params: beforeParams,
      inputs: [],
      events: [],
      result: 'died',
      deathSpotId: 'late-gap',
    },
    request: 'late jumps feel unfair, don\'t change jump height',
    diagnosis: 'Jump was pressed 2 frames after leaving the ledge.',
    feelTerms: ['late jump', 'unfair'],
    patchName: 'Coyote grace',
    patchRationale: 'Lets the jump start just after the ledge.',
    patchNotes: 'Gives the player a few frames of grace after stepping off.',
    patchChanges: { coyoteFrames: 4 },
    beforeParams,
    afterParams,
    contracts: [
      {
        contract: { metric: 'maxJumpHeight', op: 'within', value: 119.5, tolerance: 2 },
        passed: true,
        actual: 119.5,
        label: 'maxJumpHeight within 119.5 ± 2',
        actualText: '119.5 px',
        detail: 'within ± 2',
      },
    ],
    regressions: [
      {
        testId: 'run-1',
        label: 'Test 1 · late-gap',
        spotId: 'late-gap',
        spotBefore: 0.1,
        spotAfter: 0.5,
        replayBefore: 0.06,
        replayAfter: 0.4,
        exactBefore: false,
        exactAfter: true,
        drop: 0,
        passed: true,
        targetSpot: false,
        message: 'late-gap: 10.0% → 50.0%',
      },
    ],
    candidates: [
      {
        round: 1,
        patchName: 'Coyote grace',
        passed: true,
        changeSize: 0.4,
        averageSuccess: 0.5,
        failedContracts: [],
        regressions: [],
        selected: true,
      },
    ],
    beforeMetrics,
    afterMetrics,
    passed: true,
    changeSize: 0.4,
    afterVerdict: buildAfterVerdict({
      success: true,
      spotId: 'late-gap',
      stopFrame: 61,
      jumpLateFrames: 2,
      averageGhostSuccess: afterMetrics.average.successRate,
    }),
    rounds: 1,
    simulations: 1200,
    elapsedMs: 1234,
    aiMs: 800,
    simMs: 434,
    spotId: 'late-gap',
  };
}

describe('patch JSON export', () => {
  it('includes accepted params, patch notes, contracts and per-persona metrics', () => {
    const outcome = makeOutcome();
    const payload = buildPatchExport(outcome);

    expect(payload.tool).toBe('REWIND');
    expect(payload.acceptedParams.coyoteFrames).toBe(4);
    expect(payload.acceptedParams.gravityUp).toBe(DEFAULT_MECHANICS_PARAMS.gravityUp);
    expect(payload.patch.notes).toContain('grace');
    expect(payload.patch.changes).toEqual({ coyoteFrames: { old: 0, new: 4 } });
    expect(payload.patch.changeSize).toBeCloseTo(0.4, 6);
    expect(payload.contracts).toHaveLength(1);
    expect(payload.contracts[0].passed).toBe(true);
    expect(payload.contracts[0].metric).toBe('maxJumpHeight');
    expect(payload.metrics.personas.average.after.successRate).toBe(
      outcome.afterMetrics.average.successRate,
    );
    expect(payload.metrics.personas.novice.before.timingWindow).toBe(
      outcome.beforeMetrics.novice.timingWindow.width,
    );
    expect(payload.regressionTests[0].message).toMatch(/late-gap/);
    expect(payload.afterVerdict.success).toBe(true);
    expect(payload.loop.rounds).toBe(1);

    // Must be plain JSON-serializable.
    expect(() => JSON.stringify(payload)).not.toThrow();
  });

  it('builds a safe filename from the spot and patch name', () => {
    expect(patchExportFilename(makeOutcome())).toBe('rewind-late-gap-coyote-grace.json');
  });
});
