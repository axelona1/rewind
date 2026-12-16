import {
  FIXED_HZ,
  MECHANICS_PARAMS,
  MECHANICS_PARAM_KEYS,
  type MechanicsParamKey,
  type MechanicsParams,
} from '../engine';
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
    origin: 'real' | 'synthetic';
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
    source: 'synthetic ghosts';
    personas: Record<
      string,
      {
        before: { successRate: number; timingWindow: number; maxJumpHeight: number };
        after: { successRate: number; timingWindow: number; maxJumpHeight: number };
      }
    >;
  };
  realPlayers: {
    source: 'real recorded deaths';
    spotId: string;
    total: number;
    beforeCleared: number;
    afterCleared: number;
    message: string;
    runs: Array<{ runId: string; clearedBefore: boolean; clearedAfter: boolean }>;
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
      origin: regression.origin,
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
      source: 'synthetic ghosts',
      personas,
    },
    realPlayers: {
      source: 'real recorded deaths',
      spotId: outcome.realPlayers.spotId,
      total: outcome.realPlayers.total,
      beforeCleared: outcome.realPlayers.beforeCleared,
      afterCleared: outcome.realPlayers.afterCleared,
      message: outcome.realPlayers.message,
      runs: outcome.realPlayers.runs.map((entry) => ({
        runId: entry.runId,
        clearedBefore: entry.clearedBefore,
        clearedAfter: entry.clearedAfter,
      })),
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

/* --------------------------------------------------------------------------
 * Engine snippets: ready-to-paste constants for Unity (C#) and Godot (GDScript)
 * ------------------------------------------------------------------------ */

const VELOCITY_PARAMS: ReadonlySet<MechanicsParamKey> = new Set([
  'jumpVelocity',
  'maxFallSpeed',
]);

const ACCELERATION_PARAMS: ReadonlySet<MechanicsParamKey> = new Set([
  'gravityUp',
  'gravityDown',
  'runAccel',
  'runFriction',
]);

const FRAME_PARAMS: ReadonlySet<MechanicsParamKey> = new Set([
  'apexHangFrames',
  'coyoteFrames',
  'jumpBufferFrames',
  'dashFrames',
]);

function formatDecimal(value: number, maxDecimals = 6): string {
  const rounded = Number(value.toFixed(maxDecimals));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function formatCSharpNumber(value: number, integer: boolean): string {
  return integer ? String(Math.round(value)) : `${formatDecimal(value)}f`;
}

function formatGodotNumber(value: number, integer: boolean): string {
  if (integer) {
    return String(Math.round(value));
  }
  const text = formatDecimal(value);
  return text.includes('.') ? text : `${text}.0`;
}

function commentLines(prefix: string, text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines.map((line) => `${prefix} ${line}`.trimEnd());
}

interface EngineParamLine {
  key: MechanicsParamKey;
  value: number;
  integer: boolean;
  description: string;
  /** Converted value in per-second units, if this param has one. */
  converted?: {
    suffix: 'PerSecond' | 'Seconds';
    value: number;
    unit: string;
    note: string;
  };
}

function engineParamLines(params: MechanicsParams): EngineParamLine[] {
  return MECHANICS_PARAM_KEYS.map((key) => {
    const spec = MECHANICS_PARAMS[key];
    const value = params[key];
    const integer = 'integer' in spec && Boolean(spec.integer);

    if (ACCELERATION_PARAMS.has(key)) {
      return {
        key,
        value,
        integer,
        description: spec.description,
        converted: {
          suffix: 'PerSecond',
          value: value * FIXED_HZ * FIXED_HZ,
          unit: 'px/s²',
          note: `×${FIXED_HZ * FIXED_HZ} at ${FIXED_HZ} Hz`,
        },
      };
    }
    if (VELOCITY_PARAMS.has(key)) {
      return {
        key,
        value,
        integer,
        description: spec.description,
        converted: {
          suffix: 'PerSecond',
          value: value * FIXED_HZ,
          unit: 'px/s',
          note: `×${FIXED_HZ} at ${FIXED_HZ} Hz`,
        },
      };
    }
    if (FRAME_PARAMS.has(key)) {
      return {
        key,
        value,
        integer,
        description: spec.description,
        converted: {
          suffix: 'Seconds',
          value: value / FIXED_HZ,
          unit: 's',
          note: `÷${FIXED_HZ} at ${FIXED_HZ} Hz`,
        },
      };
    }
    return { key, value, integer, description: spec.description };
  });
}

const ENGINE_SNIPPET_UNIT_HEADER = [
  `Units: REWIND values at ${FIXED_HZ} Hz (fixed 1/${FIXED_HZ} s timestep): px, frames, px/frame, px/frame².`,
  `Per-second conversions: velocities ×${FIXED_HZ}, accelerations ×${FIXED_HZ * FIXED_HZ}, frames ÷${FIXED_HZ} (seconds).`,
];

/** Build a ready-to-paste Unity (C#) constants snippet for an accepted patch. */
export function buildUnitySnippet(outcome: FixOutcome): string {
  const lines: string[] = [
    '// REWIND mechanics export — Unity (C#)',
    `// Patch: ${outcome.patchName}`,
    ...commentLines('//', `Notes: ${outcome.patchNotes || '(none)'}`),
    '//',
    ...ENGINE_SNIPPET_UNIT_HEADER.map((line) => `// ${line}`),
    'public static class RewindMechanics',
    '{',
  ];

  const paramLines = engineParamLines(outcome.afterParams);
  paramLines.forEach((param, index) => {
    const type = param.integer ? 'int' : 'float';
    lines.push(`    // ${param.key} — ${param.description}`);
    lines.push(
      `    public const ${type} ${param.key} = ${formatCSharpNumber(param.value, param.integer)}; // REWIND units`,
    );
    if (param.converted) {
      lines.push(
        `    public const float ${param.key}${param.converted.suffix} = ${formatCSharpNumber(
          param.converted.value,
          false,
        )}; // ${param.converted.unit} (${param.converted.note})`,
      );
    }
    if (index < paramLines.length - 1) {
      lines.push('');
    }
  });

  lines.push('}');
  return lines.join('\n');
}

/** Build a ready-to-paste Godot (GDScript) constants snippet for an accepted patch. */
export function buildGodotSnippet(outcome: FixOutcome): string {
  const lines: string[] = [
    '# REWIND mechanics export — Godot (GDScript)',
    `# Patch: ${outcome.patchName}`,
    ...commentLines('#', `Notes: ${outcome.patchNotes || '(none)'}`),
    '#',
    ...ENGINE_SNIPPET_UNIT_HEADER.map((line) => `# ${line}`),
    'class_name RewindMechanics',
    'extends RefCounted',
    '',
  ];

  const paramLines = engineParamLines(outcome.afterParams);
  paramLines.forEach((param, index) => {
    lines.push(`# ${param.key} — ${param.description}`);
    lines.push(
      `const ${param.key} := ${formatGodotNumber(param.value, param.integer)} # REWIND units`,
    );
    if (param.converted) {
      lines.push(
        `const ${param.key}${param.converted.suffix} := ${formatGodotNumber(
          param.converted.value,
          false,
        )} # ${param.converted.unit} (${param.converted.note})`,
      );
    }
    if (index < paramLines.length - 1) {
      lines.push('');
    }
  });

  return lines.join('\n');
}

/** Copy text to the clipboard, with a textarea fallback for non-secure contexts. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy path below.
    }
  }
  if (typeof document === 'undefined') {
    return false;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.append(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  textarea.remove();
  return copied;
}
