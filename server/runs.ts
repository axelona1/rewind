import { checkAccessCode, checkPlaytestCode } from './access.js';
import { methodNotAllowed, readJsonBody } from './http.js';
import { SPOT_IDS } from './schemas.js';
import { validatePlaytestRunSubmission } from './playtestSchemas.js';
import {
  defaultRunRateLimiter,
  getClientIp,
  type CounterRateLimiter,
} from './rateLimit.js';
import {
  resolveRunStore,
  RunStorageConfigError,
  type RunStorage,
} from './runStore.js';
import {
  MAX_PLAYTEST_RUNS_PER_PLAYER,
  type GroupedRealRuns,
  type StoredRealRun,
} from '../src/playtest/protocol.js';
import type { SpotId } from '../src/engine/index.js';

export interface RunsHandlerDeps {
  env?: Record<string, string | undefined>;
  store?: RunStorage;
  fetchImpl?: typeof fetch;
  runRateLimiter?: CounterRateLimiter;
  now?: () => number;
}

let fallbackRunIdCounter = 0;

function createStoredRunId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `real-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to the timestamp/counter id.
  }
  fallbackRunIdCounter += 1;
  return `real-${Date.now().toString(36)}-${fallbackRunIdCounter}`;
}

function groupRuns(runs: readonly StoredRealRun[]): GroupedRealRuns {
  const bySpot = Object.fromEntries(SPOT_IDS.map((spotId) => [spotId, [] as StoredRealRun[]])) as Record<
    SpotId,
    StoredRealRun[]
  >;
  const goals: StoredRealRun[] = [];
  const players = new Set<string>();

  const sorted = [...runs].sort((a, b) => {
    const left = a.receivedAt ?? '';
    const right = b.receivedAt ?? '';
    return right.localeCompare(left);
  });

  for (const run of sorted) {
    players.add(run.playerId);
    if (run.result === 'goal' || run.spot === null) {
      goals.push(run);
    } else if (run.spot in bySpot) {
      bySpot[run.spot].push(run);
    }
  }

  return {
    total: runs.length,
    players: players.size,
    bySpot,
    goals,
    deathsBySpot: Object.fromEntries(
      SPOT_IDS.map((spotId) => [spotId, bySpot[spotId].length]),
    ) as Record<SpotId, number>,
  };
}

/**
 * Web-standard handler for /api/runs:
 * - POST: playtest submissions (X-Playtest-Code), rate limited, max 300/player.
 * - GET: real runs grouped by spot (X-Demo-Access-Code).
 * - DELETE: delete all playtest data (X-Demo-Access-Code).
 * IP addresses are used only transiently for rate limiting and never stored.
 */
export function createRunsHandler(deps: RunsHandlerDeps = {}) {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.runRateLimiter ?? defaultRunRateLimiter;
  const now = deps.now ?? (() => Date.now());
  let cachedStore: RunStorage | null = null;

  function getStore(): RunStorage {
    if (deps.store) {
      return deps.store;
    }
    if (!cachedStore) {
      cachedStore = resolveRunStore(env, fetchImpl);
    }
    return cachedStore;
  }

  async function handlePost(request: Request): Promise<Response> {
    const playtestError = checkPlaytestCode(request, env);
    if (playtestError) {
      return playtestError;
    }

    const limit = limiter.check(getClientIp(request), now());
    if (!limit.allowed) {
      return Response.json(
        {
          error: `Rate limit reached: at most ${limit.limit} playtest runs per IP per hour. Try again later.`,
          code: 'RATE_LIMITED',
          retryAfterSec: limit.retryAfterSec,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfterSec) },
        },
      );
    }

    const body = await readJsonBody(request);
    if (!body.ok) {
      return body.response;
    }

    const validation = validatePlaytestRunSubmission(body.value);
    if (!validation.ok) {
      return Response.json(
        { error: 'Invalid request body', details: validation.details },
        { status: 400 },
      );
    }

    const submission = validation.data;
    const record: StoredRealRun = {
      id: createStoredRunId(),
      playerId: submission.playerId,
      ...(submission.nickname ? { nickname: submission.nickname } : {}),
      levelId: submission.levelId,
      inputs: submission.inputs,
      events: submission.events,
      result: submission.result,
      spot: submission.spot,
      paramsVersion: submission.paramsVersion,
      receivedAt: new Date(now()).toISOString(),
    };

    let store: RunStorage;
    try {
      store = getStore();
    } catch (error) {
      if (error instanceof RunStorageConfigError) {
        return Response.json({ error: error.message }, { status: 500 });
      }
      return Response.json({ error: 'Playtest storage is unavailable.' }, { status: 500 });
    }

    try {
      const added = await store.addRun(record);
      if (!added.ok) {
        return Response.json(
          {
            error: `Player run limit reached: at most ${MAX_PLAYTEST_RUNS_PER_PLAYER} runs per player id.`,
            code: 'PLAYER_RUN_LIMIT',
          },
          { status: 429 },
        );
      }
    } catch {
      return Response.json({ error: 'Could not save the playtest run.' }, { status: 500 });
    }

    return Response.json(
      { ok: true, id: record.id, spot: record.spot, result: record.result },
      { status: 201 },
    );
  }

  async function handleGet(request: Request): Promise<Response> {
    const accessError = checkAccessCode(request, env);
    if (accessError) {
      return accessError;
    }
    try {
      const store = getStore();
      const runs = await store.listRuns();
      return Response.json(groupRuns(runs));
    } catch (error) {
      if (error instanceof RunStorageConfigError) {
        return Response.json({ error: error.message }, { status: 500 });
      }
      return Response.json({ error: 'Could not load playtest runs.' }, { status: 500 });
    }
  }

  async function handleDelete(request: Request): Promise<Response> {
    const accessError = checkAccessCode(request, env);
    if (accessError) {
      return accessError;
    }
    try {
      const store = getStore();
      const deleted = await store.deleteAllRuns();
      return Response.json({ ok: true, deleted });
    } catch (error) {
      if (error instanceof RunStorageConfigError) {
        return Response.json({ error: error.message }, { status: 500 });
      }
      return Response.json({ error: 'Could not delete playtest data.' }, { status: 500 });
    }
  }

  return async function runsHandler(request: Request): Promise<Response> {
    const method = (request.method ?? 'GET').toUpperCase();
    if (method === 'POST') {
      return handlePost(request);
    }
    if (method === 'GET') {
      return handleGet(request);
    }
    if (method === 'DELETE') {
      return handleDelete(request);
    }
    return methodNotAllowed('GET, POST, DELETE');
  };
}
