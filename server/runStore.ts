import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  MAX_PLAYTEST_RUNS_PER_PLAYER,
  type StoredRealRun,
} from '../src/playtest/protocol.js';

export const RUNS_REDIS_KEY = 'rewind:playtest:runs:v1';

export interface AddRunResult {
  ok: boolean;
  reason?: 'player_limit';
}

export interface RunStorage {
  readonly kind: 'upstash' | 'file';
  listRuns(): Promise<StoredRealRun[]>;
  addRun(run: StoredRealRun): Promise<AddRunResult>;
  deleteAllRuns(): Promise<number>;
}

export class RunStorageConfigError extends Error {}

export interface UpstashConfig {
  url: string;
  token: string;
}

export function resolveUpstashConfig(
  env: Record<string, string | undefined>,
): UpstashConfig | null {
  const kvUrl = env.KV_REST_API_URL?.trim();
  const kvToken = env.KV_REST_API_TOKEN?.trim();
  if (kvUrl && kvToken) {
    return { url: kvUrl.replace(/\/+$/, ''), token: kvToken };
  }
  const upstashUrl = env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return { url: upstashUrl.replace(/\/+$/, ''), token: upstashToken };
  }
  return null;
}

export function isProductionEnv(env: Record<string, string | undefined>): boolean {
  if (env.NODE_ENV === 'production') {
    return true;
  }
  if (env.VERCEL === '1' || env.VERCEL === 'true') {
    return true;
  }
  return typeof env.VERCEL_ENV === 'string' && env.VERCEL_ENV.trim().length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseStoredRun(value: unknown): StoredRealRun | null {
  if (!isRecord(value)) {
    return null;
  }
  if (
    typeof value.id !== 'string' ||
    typeof value.playerId !== 'string' ||
    typeof value.levelId !== 'string' ||
    (value.result !== 'died' && value.result !== 'goal') ||
    typeof value.paramsVersion !== 'string' ||
    !Array.isArray(value.inputs) ||
    !Array.isArray(value.events)
  ) {
    return null;
  }
  return value as unknown as StoredRealRun;
}

function parseRunList(raw: unknown): StoredRealRun[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map(parseStoredRun)
    .filter((run): run is StoredRealRun => run !== null);
}

function parseHashRuns(result: unknown): StoredRealRun[] {
  const values: unknown[] = [];
  if (Array.isArray(result)) {
    if (result.length > 0 && Array.isArray(result[0])) {
      for (const pair of result) {
        if (Array.isArray(pair) && pair.length >= 2) {
          values.push(pair[1]);
        }
      }
    } else {
      for (let index = 1; index < result.length; index += 2) {
        values.push(result[index]);
      }
    }
  } else if (isRecord(result)) {
    values.push(...Object.values(result));
  }

  const runs: StoredRealRun[] = [];
  for (const value of values) {
    if (typeof value !== 'string') {
      continue;
    }
    try {
      const parsed = parseStoredRun(JSON.parse(value) as unknown);
      if (parsed) {
        runs.push(parsed);
      }
    } catch {
      // Ignore a corrupt entry rather than failing the whole listing.
    }
  }
  return runs;
}

/** Upstash Redis REST store (no SDK): one hash of runId -> JSON. */
export function createUpstashRunStore(
  config: UpstashConfig,
  fetchImpl: typeof fetch = fetch,
): RunStorage {
  async function command(args: unknown[]): Promise<unknown> {
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      throw new Error(`Upstash REST request failed (${response.status})`);
    }
    const payload = (await response.json()) as { result?: unknown; error?: unknown };
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
      throw new Error('Upstash REST command failed');
    }
    return payload?.result;
  }

  return {
    kind: 'upstash',
    async listRuns(): Promise<StoredRealRun[]> {
      const result = await command(['HGETALL', RUNS_REDIS_KEY]);
      return parseHashRuns(result);
    },
    async addRun(run: StoredRealRun): Promise<AddRunResult> {
      const runs = await this.listRuns();
      const playerRuns = runs.filter((existing) => existing.playerId === run.playerId).length;
      if (playerRuns >= MAX_PLAYTEST_RUNS_PER_PLAYER) {
        return { ok: false, reason: 'player_limit' };
      }
      await command(['HSET', RUNS_REDIS_KEY, run.id, JSON.stringify(run)]);
      return { ok: true };
    },
    async deleteAllRuns(): Promise<number> {
      const runs = await this.listRuns();
      await command(['DEL', RUNS_REDIS_KEY]);
      return runs.length;
    },
  };
}

/**
 * Local JSON file store used only outside production (local dev and tests).
 * Writes are serialized and atomic (temp file + rename).
 */
export function createFileRunStore(filePath: string): RunStorage {
  let queue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function readAll(): Promise<StoredRealRun[]> {
    try {
      const text = await fs.readFile(filePath, 'utf8');
      return parseRunList(JSON.parse(text) as unknown);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return [];
      }
      if (error instanceof SyntaxError) {
        return [];
      }
      throw error;
    }
  }

  async function writeAll(runs: readonly StoredRealRun[]): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(runs, null, 2), 'utf8');
    await fs.rename(tempPath, filePath);
  }

  return {
    kind: 'file',
    listRuns(): Promise<StoredRealRun[]> {
      return enqueue(readAll);
    },
    addRun(run: StoredRealRun): Promise<AddRunResult> {
      return enqueue(async () => {
        const runs = await readAll();
        const playerRuns = runs.filter((existing) => existing.playerId === run.playerId).length;
        if (playerRuns >= MAX_PLAYTEST_RUNS_PER_PLAYER) {
          return { ok: false, reason: 'player_limit' as const };
        }
        runs.push(run);
        await writeAll(runs);
        return { ok: true };
      });
    },
    deleteAllRuns(): Promise<number> {
      return enqueue(async () => {
        const runs = await readAll();
        await writeAll([]);
        return runs.length;
      });
    },
  };
}

export function defaultDataFilePath(env: Record<string, string | undefined> = process.env): string {
  const dir = env.REWIND_DATA_DIR?.trim() || '.data';
  return path.resolve(process.cwd(), dir, 'playtest-runs.json');
}

/**
 * Choose storage: Upstash when REST env vars exist, otherwise a local file
 * store in dev/test. Production deployments never fall back to the file store.
 */
export function resolveRunStore(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): RunStorage {
  const upstash = resolveUpstashConfig(env);
  if (upstash) {
    return createUpstashRunStore(upstash, fetchImpl);
  }
  if (isProductionEnv(env)) {
    throw new RunStorageConfigError(
      'Playtest storage is not configured. Set Upstash Redis environment variables.',
    );
  }
  return createFileRunStore(defaultDataFilePath(env));
}
