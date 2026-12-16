import type { RunResult, SimEvent, SpotId } from '../engine/index.js';

/** Version tag for the mechanics params used by the playtest build. */
export const PLAYTEST_PARAMS_VERSION = 'default-v1';

export const MAX_NICKNAME_LENGTH = 20;
export const MAX_PLAYER_ID_LENGTH = 64;
export const MAX_PLAYTEST_RUNS_PER_PLAYER = 300;

export const PLAYTEST_CODE_HEADER = 'X-Playtest-Code';
export const PLAYTEST_CODE_STORAGE_KEY = 'rewind.playtestCode.v1';
export const PLAYTEST_PLAYER_ID_STORAGE_KEY = 'rewind.playtest.playerId.v1';

/** Body accepted by POST /api/runs from the playtest screen. */
export interface PlaytestRunSubmission {
  playerId: string;
  nickname?: string;
  levelId: string;
  inputs: number[];
  events: SimEvent[];
  result: RunResult;
  spot: SpotId | null;
  paramsVersion: string;
}

/** A real human run as stored on the server. Never contains an IP address. */
export interface StoredRealRun extends PlaytestRunSubmission {
  id: string;
  receivedAt: string;
}

/** Response shape of GET /api/runs: real runs grouped by death spot. */
export interface GroupedRealRuns {
  total: number;
  players: number;
  bySpot: Record<SpotId, StoredRealRun[]>;
  goals: StoredRealRun[];
  deathsBySpot: Record<SpotId, number>;
}

export function buildPlaytestSubmission(
  run: {
    levelId: string;
    inputs: readonly number[];
    events: readonly SimEvent[];
    result: RunResult;
    deathSpotId?: SpotId;
  },
  playerId: string,
  nickname?: string,
  paramsVersion: string = PLAYTEST_PARAMS_VERSION,
): PlaytestRunSubmission {
  const trimmedNickname = nickname?.trim();
  const spot = run.result === 'died' ? (run.deathSpotId ?? null) : null;
  return {
    playerId,
    ...(trimmedNickname ? { nickname: trimmedNickname.slice(0, MAX_NICKNAME_LENGTH) } : {}),
    levelId: run.levelId,
    inputs: [...run.inputs],
    events: run.events.map((event) => ({ ...event })),
    result: run.result,
    spot,
    paramsVersion,
  };
}
