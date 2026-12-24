import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../routes/auth.ts';
import { AppError } from './errors.ts';
import type { RedisConfig } from './redis.ts';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSec: number;
}

/**
 * Fixed-window Upstash Redis rate limiter (1 /pipeline subrequest: INCR + EXPIRE).
 */
export async function checkRateLimit(
  cfg: RedisConfig,
  key: string,
  limit: number,
  windowSec: number,
  nowMs = Date.now(),
): Promise<RateLimitResult> {
  const windowId = Math.floor(nowMs / (windowSec * 1000));
  const redisKey = `rl:${key}:${windowId}`;
  const resetSec = (windowId + 1) * windowSec - Math.floor(nowMs / 1000);

  const res = await fetch(`${cfg.url.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([
      ['INCR', redisKey],
      ['EXPIRE', redisKey, windowSec + 5],
    ]),
  });

  if (!res.ok) {
    // Fail open on transient Redis error so core API never hard-fails.
    return { allowed: true, limit, remaining: limit, resetSec };
  }

  const data = (await res.json()) as Array<{ result?: unknown }>;
  const count = Number(data[0]?.result ?? 1);
  const remaining = Math.max(0, limit - count);
  return {
    allowed: count <= limit,
    limit,
    remaining,
    resetSec: Math.max(1, resetSec),
  };
}

export function rateLimit(opts: {
  bucket: string;
  limit: number;
  windowSec: number;
}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.env.UPSTASH_REDIS_REST_URL || !c.env.UPSTASH_REDIS_REST_TOKEN) {
      await next();
      return;
    }
    const actor = c.get('actor');
    const subject = actor?.id ?? c.req.header('CF-Connecting-IP') ?? 'anon';
    const res = await checkRateLimit(
      { url: c.env.UPSTASH_REDIS_REST_URL, token: c.env.UPSTASH_REDIS_REST_TOKEN },
      `${opts.bucket}:${subject}`,
      opts.limit,
      opts.windowSec,
    );

    c.header('X-RateLimit-Limit', String(res.limit));
    c.header('X-RateLimit-Remaining', String(res.remaining));
    c.header('X-RateLimit-Reset', String(res.resetSec));

    if (!res.allowed) {
      c.header('Retry-After', String(res.resetSec));
      throw new AppError(429, 'RATE_LIMITED', `Rate limit exceeded for ${opts.bucket}`, {
        limit: res.limit,
        retry_after_sec: res.resetSec,
      });
    }
    await next();
  };
}
