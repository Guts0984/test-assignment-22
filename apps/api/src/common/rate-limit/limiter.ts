// Fixed window counters shared by both api copies through one atomic Redis script.
import type Redis from 'ioredis';

export type Limit = { readonly max: number; readonly windowSec: number };
export type Verdict = { readonly allowed: boolean; readonly retryAfterSec: number };

const SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('PTTL', KEYS[1])}
`;

export const verdict = (count: number, ttlMs: number, limit: Limit): Verdict => ({
  allowed: count <= limit.max,
  retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)),
});

export const createMemoryCounter = (now: () => number) => {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return (key: string, limit: Limit): Verdict => {
    const at = now();
    const current = windows.get(key);
    const window =
      current && current.resetAt > at
        ? { count: current.count + 1, resetAt: current.resetAt }
        : { count: 1, resetAt: at + limit.windowSec * 1000 };
    // Bounded: drop expired windows before the map can grow without limit.
    if (windows.size > 10_000) {
      for (const [k, w] of windows) if (w.resetAt <= at) windows.delete(k);
    }
    windows.set(key, window);
    return verdict(window.count, window.resetAt - at, limit);
  };
};

/**
 * When Redis is unavailable, "memory" policies keep limiting per process (auth endpoints)
 * and "open" policies let requests through (authenticated sync and uploads).
 */
export const createLimiter = (deps: { redis: Redis; prefix: string; now: () => number }) => {
  const memory = createMemoryCounter(deps.now);
  return async (key: string, limit: Limit, onOutage: 'memory' | 'open'): Promise<Verdict> => {
    const full = `${deps.prefix}:${key}`;
    try {
      if (deps.redis.status !== 'ready') throw new Error('redis not ready');
      const [count, ttl] = (await deps.redis.eval(SCRIPT, 1, full, limit.windowSec * 1000)) as [
        number,
        number,
      ];
      return verdict(count, ttl, limit);
    } catch {
      return onOutage === 'memory' ? memory(full, limit) : { allowed: true, retryAfterSec: 1 };
    }
  };
};

export type Limiter = ReturnType<typeof createLimiter>;
