export const RATE_LIMIT_MAX_LOOPS = 20;
export const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
export const LOOP_ID_HEADER = 'x-loop-id';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(ip: string, loopId?: string | null, now?: number): RateLimitResult;
}

interface RateLimiterOptions {
  maxLoops?: number;
  windowMs?: number;
}

/**
 * Best-effort in-memory per-IP limiter. One AI loop is counted once even when
 * it makes several calls (diagnose, propose, refine) by sending the same
 * X-Loop-Id header. Requests without a loop id each count as one loop.
 */
export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const maxLoops = options.maxLoops ?? RATE_LIMIT_MAX_LOOPS;
  const windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;
  const buckets = new Map<string, Map<string, number>>();
  let anonymousCounter = 0;

  function prune(bucket: Map<string, number>, now: number): void {
    for (const [id, timestamp] of bucket) {
      if (now - timestamp >= windowMs) {
        bucket.delete(id);
      }
    }
  }

  return {
    check(ip: string, loopId?: string | null, now: number = Date.now()): RateLimitResult {
      let bucket = buckets.get(ip);
      if (!bucket) {
        bucket = new Map<string, number>();
        buckets.set(ip, bucket);
      }
      prune(bucket, now);

      const normalizedLoopId = loopId?.trim().slice(0, 128) ?? '';
      const id =
        normalizedLoopId.length > 0 ? `loop:${normalizedLoopId}` : `anon:${++anonymousCounter}`;

      if (bucket.has(id)) {
        return {
          allowed: true,
          limit: maxLoops,
          remaining: Math.max(0, maxLoops - bucket.size),
          retryAfterSec: 0,
        };
      }

      if (bucket.size >= maxLoops) {
        let oldest = now;
        for (const timestamp of bucket.values()) {
          if (timestamp < oldest) {
            oldest = timestamp;
          }
        }
        const retryAfterMs = Math.max(0, oldest + windowMs - now);
        return {
          allowed: false,
          limit: maxLoops,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        };
      }

      bucket.set(id, now);
      return {
        allowed: true,
        limit: maxLoops,
        remaining: Math.max(0, maxLoops - bucket.size),
        retryAfterSec: 0,
      };
    },
  };
}

export const defaultRateLimiter = createRateLimiter();

export const RUN_RATE_LIMIT_MAX = 60;
export const RUN_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export interface CounterRateLimiter {
  check(ip: string, now?: number): RateLimitResult;
}

interface CounterRateLimiterOptions {
  max?: number;
  windowMs?: number;
}

/**
 * Sliding-window per-IP limiter for playtest run submissions. Counts every
 * request. The IP is only used as an in-memory bucket key and is never stored.
 */
export function createCounterRateLimiter(
  options: CounterRateLimiterOptions = {},
): CounterRateLimiter {
  const max = options.max ?? RUN_RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? RUN_RATE_LIMIT_WINDOW_MS;
  const buckets = new Map<string, number[]>();

  return {
    check(ip: string, now: number = Date.now()): RateLimitResult {
      const timestamps = (buckets.get(ip) ?? []).filter((timestamp) => now - timestamp < windowMs);
      if (timestamps.length >= max) {
        buckets.set(ip, timestamps);
        const oldest = timestamps[0] ?? now;
        const retryAfterMs = Math.max(0, oldest + windowMs - now);
        return {
          allowed: false,
          limit: max,
          remaining: 0,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        };
      }
      timestamps.push(now);
      buckets.set(ip, timestamps);
      return {
        allowed: true,
        limit: max,
        remaining: Math.max(0, max - timestamps.length),
        retryAfterSec: 0,
      };
    },
  };
}

export const defaultRunRateLimiter = createCounterRateLimiter();

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }
  const cfIp = request.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) {
    return cfIp;
  }
  return 'unknown';
}

export function checkRateLimit(
  request: Request,
  limiter: RateLimiter = defaultRateLimiter,
): Response | null {
  const result = limiter.check(getClientIp(request), request.headers.get(LOOP_ID_HEADER));
  if (result.allowed) {
    return null;
  }
  return Response.json(
    {
      error: `Rate limit reached: at most ${result.limit} AI loops per IP per hour. Try again later.`,
      code: 'RATE_LIMITED',
      retryAfterSec: result.retryAfterSec,
    },
    {
      status: 429,
      headers: { 'Retry-After': String(result.retryAfterSec) },
    },
  );
}
