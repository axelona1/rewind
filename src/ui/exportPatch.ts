import type { MechanicsParams } from '../engine';
import { formatNumber } from '../sim/evaluate';
import { PERSONA_IDS } from '../sim/personas';
import type { FixOutcome } from './fixTypes';

export interface PatchExport {
  tool: 'REWIND';
  schemaVersion: 1;
  exportedAt: string;
  levelId: string;
  spotId: string;
  request: string;
  diagnosis: string;
  patch: {
    name: string;
    rationale: string;
    notes: string;
    changeSize: number;
    changes: Record<string, { old: number; new: number }>;
    tune?: {
      param: string;
      direction: string;
      min: number;
      max: number;
      value: number;
      steps: number;
      metric: string;
      persona: string;
      insideBand: boolean;
    };
  };
  acceptedParams: MechanicsParams;
  params: { before: MechanicsParams; after: MechanicsParams };
  contracts: Array<{
    label: string;
    metric: string;
    spotId: string;
    persona: string | null;
    op: string;
    value: number;
    tolerance: number | null;
    passed: boolean;
    actual: number | null;
    actualText: string;
    detail: string;
  }>;
  regressionTests: Array<{
    testId: string;
    label: string;
    spotId: string | null;
    passed: boolean;
    spotBefore: number | null;
    spotAfter: number | null;
    replayBefore: number;
    replayAfter: number;
    exactBefore: boolean;
    exactAfter: boolean;
    drop: number;
    targetSpot: boolean;
    message: string;
  }>;
  metrics: {
    spotId: string;
    personas: Record<
      string,
      {
        before: { successRate: number; timingWindow: number; maxJumpHeight: number };
        after: { successRate: number; timingWindow: number; maxJumpHeight: number };
      }
    >;
  };
  afterVerdict: {
    success: boolean;
    tone: string;
    statusText: string;
    detailText: string | null;
    averageGhostSuccess: number;
  };
  loop: {
    rounds: number;
    simulations: number;
    elapsedMs: number;
    aiMs: number;
    simMs: number;
  };
}

/** Build the JSON payload exported for the selected patch. */
export function buildPatchExport(outcome: FixOutcome): PatchExport {
  const changes: Record<string, { old: number; new: number }> = {};
  for (const key of Object.keys(outcome.patchChanges)) {
    const paramKey = key as keyof MechanicsParams;
    changes[key] = {
      old: outcome.beforeParams[paramKey],
      new: outcome.afterParams[paramKey],
    };
  }

  const personas: PatchExport['metrics']['personas'] = {};
  for (const persona of PERSONA_IDS) {
    const before = outcome.beforeMetrics[persona];
    const after = outcome.afterMetrics[persona];
    personas[persona] = {
      before: {
        successRate: before.successRate,
        timingWindow: before.timingWindow.width,
        maxJumpHeight: before.maxJumpHeight,
      },
      after: {
        successRate: after.successRate,
        timingWindow: after.timingWindow.width,
        maxJumpHeight: after.maxJumpHeight,
      },
    };
  }

  return {
    tool: 'REWIND',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    levelId: outcome.run.levelId,
    spotId: outcome.spotId,
    request: outcome.request,
    diagnosis: outcome.diagnosis,
    patch: {
      name: outcome.patchName,
      rationale: outcome.patchRationale,
      notes: outcome.patchNotes,
      changeSize: Number(outcome.changeSize.toFixed(6)),
      changes,
      ...(outcome.tune
        ? {
            tune: {
              param: outcome.tune.param,
              direction: outcome.tune.direction,
              min: outcome.tune.min,
              max: outcome.tune.max,
              value: outcome.tune.value,
              steps: outcome.tune.steps,
              metric: outcome.tune.metric,
              persona: outcome.tune.persona,
              insideBand: outcome.tune.insideBand,
            },
          }
        : {}),
    },
    acceptedParams: { ...outcome.afterParams },
    params: {
      before: { ...outcome.beforeParams },
      after: { ...outcome.afterParams },
    },
    contracts: outcome.contracts.map((contract) => ({
      label: contract.label,
      metric: contract.contract.metric,
      spotId: contract.contract.spotId ?? outcome.spotId,
      persona: contract.contract.persona ?? null,
      op: contract.contract.op,
      value: contract.contract.value,
      tolerance: contract.contract.tolerance ?? null,
      passed: contract.passed,
      actual: contract.actual,
      actualText: contract.actualText,
      detail: contract.detail,
    })),
    regressionTests: outcome.regressions.map((regression) => ({
      testId: regression.testId,
      label: regression.label,
      spotId: regression.spotId,
      passed: regression.passed,
      spotBefore: regression.spotBefore,
      spotAfter: regression.spotAfter,
      replayBefore: regression.replayBefore,
      replayAfter: regression.replayAfter,
      exactBefore: regression.exactBefore,
      exactAfter: regression.exactAfter,
      drop: Number(regression.drop.toFixed(6)),
      targetSpot: regression.targetSpot,
      message: regression.message,
    })),
    metrics: {
      spotId: outcome.spotId,
      personas,
    },
    afterVerdict: {
      success: outcome.afterVerdict.success,
      tone: outcome.afterVerdict.tone,
      statusText: outcome.afterVerdict.statusText,
      detailText: outcome.afterVerdict.detailText,
      averageGhostSuccess: outcome.afterVerdict.averageGhostSuccess,
    },
    loop: {
      rounds: outcome.rounds,
      simulations: outcome.simulations,
      elapsedMs: Math.round(outcome.elapsedMs),
      aiMs: Math.round(outcome.aiMs),
      simMs: Math.round(outcome.simMs),
    },
  };
}

export function patchExportFilename(outcome: FixOutcome): string {
  const slug = `${outcome.spotId}-${outcome.patchName}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `rewind-${slug || 'patch'}.json`;
}

/** Trigger a browser download of the exported patch JSON. */
export function downloadPatchExport(outcome: FixOutcome): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const payload = buildPatchExport(outcome);
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = patchExportFilename(outcome);
  anchor.dataset.role = 'export-download';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Small human-readable diff line used by the UI ("old -> new"). */
export function formatParamChange(oldValue: number, newValue: number): string {
  return `${formatNumber(oldValue)} → ${formatNumber(newValue)}`;
}
