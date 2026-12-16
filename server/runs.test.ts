import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFileRunStore,
  createUpstashRunStore,
  resolveRunStore,
  resolveUpstashConfig,
  RunStorageConfigError,
  type RunStorage,
} from './runStore.js';
import { createRunsHandler } from './runs.js';
import { createCounterRateLimiter } from './rateLimit.js';
import {
  MAX_NICKNAME_LENGTH,
  MAX_PLAYTEST_RUNS_PER_PLAYER,
  type StoredRealRun,
} from '../src/playtest/protocol.js';

const TEST_ENV = {
  DEMO_ACCESS_CODE: 'demo-access-code',
  PLAYTEST_CODE: 'playtest-secret-code',
};
const PLAY_HEADERS = {
  'Content-Type': 'application/json',
  'X-Playtest-Code': TEST_ENV.PLAYTEST_CODE,
};
const ADMIN_HEADERS = {
  'X-Demo-Access-Code': TEST_ENV.DEMO_ACCESS_CODE,
};

async function tempFile(name = 'playtest-runs.json'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rewind-runs-'));
  return path.join(dir, name);
}

function validSubmission(overrides: Record<string, unknown> = {}) {
  return {
    playerId: 'anon-player-0001',
    nickname: 'Alex',
    levelId: 'first-light',
    inputs: [2, 2, 10, 10],
    events: [
      { type: 'left_ground', frame: 2, x: 90 },
      { type: 'jump_pressed', frame: 4 },
      { type: 'died', frame: 4, cause: 'fall', spotId: 'late-gap' },
    ],
    result: 'died',
    spot: 'late-gap',
    paramsVersion: 'default-v1',
    ...overrides,
  };
}

function postRequest(body: unknown, headers: Record<string, string> = PLAY_HEADERS, ip = '203.0.113.10') {
  return new Request('http://localhost/api/runs', {
    method: 'POST',
    headers: { ...headers, 'X-Forwarded-For': ip },
    body: JSON.stringify(body),
  });
}

describe('POST /api/runs validation and limits', () => {
  it('accepts a valid playtest run with the playtest code, not the demo code', async () => {
    const filePath = await tempFile();
    const handler = createRunsHandler({
      env: TEST_ENV,
      store: createFileRunStore(filePath),
      runRateLimiter: createCounterRateLimiter({ max: 100 }),
    });

    const denied = await handler(
      postRequest(validSubmission(), {
        'Content-Type': 'application/json',
        'X-Playtest-Code': TEST_ENV.DEMO_ACCESS_CODE,
      }),
    );
    expect(denied.status).toBe(401);

    const missing = await handler(
      postRequest(validSubmission(), { 'Content-Type': 'application/json' }),
    );
    expect(missing.status).toBe(401);

    const ok = await handler(postRequest(validSubmission()));
    expect(ok.status).toBe(201);
    const payload = (await ok.json()) as { ok: boolean; id: string; spot: string; result: string };
    expect(payload.ok).toBe(true);
    expect(payload.id).toMatch(/^real-/);
    expect(payload.spot).toBe('late-gap');
    expect(payload.result).toBe('died');

    const stored = JSON.parse(await fs.readFile(filePath, 'utf8')) as StoredRealRun[];
    expect(stored).toHaveLength(1);
    expect(stored[0].nickname).toBe('Alex');
    expect(stored[0].paramsVersion).toBe('default-v1');
    // IP addresses are never stored.
    expect(await fs.readFile(filePath, 'utf8')).not.toContain('203.0.113.10');
  });

  it('returns 500 when PLAYTEST_CODE is not configured', async () => {
    const filePath = await tempFile();
    const handler = createRunsHandler({
      env: { DEMO_ACCESS_CODE: 'demo-only' },
      store: createFileRunStore(filePath),
    });
    const response = await handler(postRequest(validSubmission()));
    expect(response.status).toBe(500);
  });

  it('validates the body with zod and rejects oversized bodies', async () => {
    const filePath = await tempFile();
    const handler = createRunsHandler({
      env: TEST_ENV,
      store: createFileRunStore(filePath),
      runRateLimiter: createCounterRateLimiter({ max: 100 }),
    });

    const badResult = await handler(postRequest(validSubmission({ result: 'won' })));
    expect(badResult.status).toBe(400);

    const longNickname = await handler(
      postRequest(validSubmission({ nickname: 'x'.repeat(MAX_NICKNAME_LENGTH + 1) })),
    );
    expect(longNickname.status).toBe(400);

    const badSpot = await handler(
      postRequest(validSubmission({ result: 'goal', spot: 'late-gap' })),
    );
    expect(badSpot.status).toBe(400);

    const badInput = await handler(postRequest(validSubmission({ inputs: [16] })));
    expect(badInput.status).toBe(400);

    const badEvent = await handler(
      postRequest(validSubmission({ events: [{ type: 'died', frame: 1, cause: 'lava' }] })),
    );
    expect(badEvent.status).toBe(400);

    const oversized = await handler(
      postRequest(validSubmission({ inputs: new Array(20_000).fill(2) })),
    );
    expect(oversized.status).toBe(413);

    const empty = await handler(postRequest(validSubmission({ playerId: '' })));
    expect(empty.status).toBe(400);
  });

  it('rate limits POST /api/runs per IP', async () => {
    const filePath = await tempFile();
    const handler = createRunsHandler({
      env: TEST_ENV,
      store: createFileRunStore(filePath),
      runRateLimiter: createCounterRateLimiter({ max: 2 }),
    });

    expect((await handler(postRequest(validSubmission(), PLAY_HEADERS, '198.51.100.1'))).status).toBe(201);
    expect((await handler(postRequest(validSubmission(), PLAY_HEADERS, '198.51.100.1'))).status).toBe(201);
    const blocked = await handler(postRequest(validSubmission(), PLAY_HEADERS, '198.51.100.1'));
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { code?: string; error: string };
    expect(body.code).toBe('RATE_LIMITED');
    expect(blocked.headers.get('Retry-After')).toBeTruthy();

    // Another IP still works.
    expect((await handler(postRequest(validSubmission(), PLAY_HEADERS, '198.51.100.2'))).status).toBe(201);
  });

  it('caps each player id at 300 runs (file store) and maps the limit to 429', async () => {
    const filePath = await tempFile();
    const store = createFileRunStore(filePath);
    for (let index = 0; index < MAX_PLAYTEST_RUNS_PER_PLAYER; index += 1) {
      const result = await store.addRun({
        id: `real-${index}`,
        playerId: 'anon-cap-player',
        levelId: 'first-light',
        inputs: [2],
        events: [{ type: 'died', frame: 1, cause: 'fall', spotId: 'late-gap' }],
        result: 'died',
        spot: 'late-gap',
        paramsVersion: 'default-v1',
        receivedAt: new Date(0).toISOString(),
      });
      expect(result.ok).toBe(true);
    }
    const capped = await store.addRun({
      id: 'real-over',
      playerId: 'anon-cap-player',
      levelId: 'first-light',
      inputs: [2],
      events: [{ type: 'died', frame: 1, cause: 'fall', spotId: 'late-gap' }],
      result: 'died',
      spot: 'late-gap',
      paramsVersion: 'default-v1',
      receivedAt: new Date(0).toISOString(),
    });
    expect(capped).toEqual({ ok: false, reason: 'player_limit' });

    // A different player id is still accepted.
    const other = await store.addRun({
      id: 'real-other',
      playerId: 'anon-other-player',
      levelId: 'first-light',
      inputs: [2],
      events: [{ type: 'died', frame: 1, cause: 'fall', spotId: 'late-gap' }],
      result: 'died',
      spot: 'late-gap',
      paramsVersion: 'default-v1',
      receivedAt: new Date(0).toISOString(),
    });
    expect(other.ok).toBe(true);

    const stubStore: RunStorage = {
      kind: 'file',
      async listRuns() {
        return [];
      },
      async addRun() {
        return { ok: false, reason: 'player_limit' };
      },
      async deleteAllRuns() {
        return 0;
      },
    };
    const handler = createRunsHandler({
      env: TEST_ENV,
      store: stubStore,
      runRateLimiter: createCounterRateLimiter({ max: 10 }),
    });
    const response = await handler(postRequest(validSubmission()));
    expect(response.status).toBe(429);
    expect(((await response.json()) as { code?: string }).code).toBe('PLAYER_RUN_LIMIT');
  });
});

describe('GET/DELETE /api/runs and storage fallback', () => {
  it('groups real runs by spot, counts players, and deletes all playtest data with DEMO_ACCESS_CODE', async () => {
    const filePath = await tempFile();
    const store = createFileRunStore(filePath);
    const handler = createRunsHandler({
      env: TEST_ENV,
      store,
      runRateLimiter: createCounterRateLimiter({ max: 100 }),
    });

    await handler(postRequest(validSubmission({ playerId: 'anon-player-0001' })));
    await handler(
      postRequest(
        validSubmission({
          playerId: 'anon-player-0002',
          result: 'died',
          spot: 'late-gap',
          events: [{ type: 'died', frame: 5, cause: 'fall', spotId: 'late-gap' }],
        }),
      ),
    );
    await handler(
      postRequest(
        validSubmission({
          playerId: 'anon-player-0001',
          result: 'goal',
          spot: null,
          events: [{ type: 'reached_goal', frame: 300 }],
        }),
      ),
    );

    const noAuth = await handler(new Request('http://localhost/api/runs'));
    expect(noAuth.status).toBe(401);

    const playtestAsAdmin = await handler(
      new Request('http://localhost/api/runs', {
        headers: { 'X-Demo-Access-Code': TEST_ENV.PLAYTEST_CODE },
      }),
    );
    expect(playtestAsAdmin.status).toBe(401);

    const list = await handler(
      new Request('http://localhost/api/runs', { headers: ADMIN_HEADERS }),
    );
    expect(list.status).toBe(200);
    const grouped = (await list.json()) as {
      total: number;
      players: number;
      bySpot: Record<string, StoredRealRun[]>;
      goals: StoredRealRun[];
      deathsBySpot: Record<string, number>;
    };
    expect(grouped.total).toBe(3);
    expect(grouped.players).toBe(2);
    expect(grouped.bySpot['late-gap']).toHaveLength(2);
    expect(grouped.bySpot['dash-gap']).toHaveLength(0);
    expect(grouped.goals).toHaveLength(1);
    expect(grouped.deathsBySpot['late-gap']).toBe(2);

    const deleteDenied = await handler(
      new Request('http://localhost/api/runs', { method: 'DELETE' }),
    );
    expect(deleteDenied.status).toBe(401);

    const deleted = await handler(
      new Request('http://localhost/api/runs', { method: 'DELETE', headers: ADMIN_HEADERS }),
    );
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true, deleted: 3 });

    const after = await handler(
      new Request('http://localhost/api/runs', { headers: ADMIN_HEADERS }),
    );
    expect(((await after.json()) as { total: number }).total).toBe(0);
  });

  it('falls back to a local JSON file outside production and never uses the file store in production', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rewind-data-'));
    const env = { NODE_ENV: 'test', REWIND_DATA_DIR: dir };
    const store = resolveRunStore(env);
    expect(store.kind).toBe('file');

    const record: StoredRealRun = {
      id: 'real-1',
      playerId: 'anon-fallback-1',
      levelId: 'first-light',
      inputs: [2],
      events: [{ type: 'died', frame: 1, cause: 'fall', spotId: 'late-gap' }],
      result: 'died',
      spot: 'late-gap',
      paramsVersion: 'default-v1',
      receivedAt: new Date(0).toISOString(),
    };
    expect(await store.addRun(record)).toEqual({ ok: true });
    const filePath = path.join(dir, 'playtest-runs.json');
    expect(JSON.parse(await fs.readFile(filePath, 'utf8'))).toHaveLength(1);
    expect(await store.listRuns()).toHaveLength(1);

    expect(() => resolveRunStore({ NODE_ENV: 'production' })).toThrow(RunStorageConfigError);
    expect(() => resolveRunStore({ NODE_ENV: 'test', VERCEL: '1' })).toThrow(RunStorageConfigError);
    expect(() =>
      resolveRunStore({ NODE_ENV: 'test', VERCEL_ENV: 'production' }),
    ).toThrow(RunStorageConfigError);
  });

  it('supports both KV_REST_API_* and UPSTASH_REDIS_REST_* env names through the REST API', async () => {
    expect(
      resolveUpstashConfig({
        KV_REST_API_URL: 'https://kv.example.com/',
        KV_REST_API_TOKEN: 'kv-token',
      }),
    ).toEqual({ url: 'https://kv.example.com', token: 'kv-token' });
    expect(
      resolveUpstashConfig({
        UPSTASH_REDIS_REST_URL: 'https://upstash.example.com',
        UPSTASH_REDIS_REST_TOKEN: 'upstash-token',
      }),
    ).toEqual({ url: 'https://upstash.example.com', token: 'upstash-token' });
    expect(resolveUpstashConfig({ KV_REST_API_URL: 'https://kv.example.com' })).toBeNull();

    const hash = new Map<string, string>();
    const calls: Array<{ url: string; auth: string | null; command: unknown[] }> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const command = JSON.parse(String(init?.body)) as unknown[];
      calls.push({ url: String(input), auth: headers.get('Authorization'), command });
      if (command[0] === 'HSET') {
        hash.set(String(command[2]), String(command[3]));
        return Response.json({ result: 1 });
      }
      if (command[0] === 'HGETALL') {
        const flat: string[] = [];
        for (const [field, value] of hash) {
          flat.push(field, value);
        }
        return Response.json({ result: flat });
      }
      if (command[0] === 'DEL') {
        const deleted = hash.size;
        hash.clear();
        return Response.json({ result: deleted });
      }
      return Response.json({ result: null });
    }) as typeof fetch;

    const store = createUpstashRunStore(
      { url: 'https://upstash.example.com', token: 'secret-token' },
      fetchImpl,
    );
    const record: StoredRealRun = {
      id: 'real-upstash-1',
      playerId: 'anon-upstash-1',
      levelId: 'first-light',
      inputs: [2],
      events: [{ type: 'died', frame: 1, cause: 'fall', spotId: 'late-gap' }],
      result: 'died',
      spot: 'late-gap',
      paramsVersion: 'default-v1',
      receivedAt: new Date(0).toISOString(),
    };
    expect(await store.addRun(record)).toEqual({ ok: true });
    expect(await store.listRuns()).toHaveLength(1);
    expect(calls[0].url).toBe('https://upstash.example.com');
    expect(calls[0].auth).toBe('Bearer secret-token');
    expect(calls[0].command[0]).toBe('HGETALL');
    expect(calls[1].command[0]).toBe('HSET');
    expect(await store.deleteAllRuns()).toBe(1);
    expect(await store.listRuns()).toEqual([]);
  });
});
