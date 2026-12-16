import type { Run, SpotId } from '../engine';
import { isRun } from '../ui/runStore';
import lateJumpJson from './late-jump.json';
import floatyJumpJson from './floaty-jump.json';
import hardButFairJson from './hard-but-fair.json';

export interface PresetScenario {
  id: string;
  title: string;
  description: string;
  request: string;
  spotId: SpotId;
  run: Run;
}

function parsePreset(raw: unknown): PresetScenario {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid preset JSON.');
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    typeof record.title !== 'string' ||
    typeof record.description !== 'string' ||
    typeof record.request !== 'string' ||
    typeof record.spotId !== 'string' ||
    !isRun(record.run)
  ) {
    throw new Error('Invalid preset fields.');
  }
  return {
    id: record.id,
    title: record.title,
    description: record.description,
    request: record.request,
    spotId: record.spotId as SpotId,
    run: record.run,
  };
}

/** Recorded with scripted inputs through the real engine (default params). */
export const PRESETS: readonly PresetScenario[] = [
  parsePreset(lateJumpJson),
  parsePreset(floatyJumpJson),
  parsePreset(hardButFairJson),
];
