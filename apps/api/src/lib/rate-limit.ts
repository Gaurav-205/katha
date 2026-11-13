import type { MiddlewareHandler } from 'hono';
import { ApiError } from './errors';
import type { Env } from '../deps';

/**
 * Fixed-window limit per signed-in user.
 * shortcut: in-memory, so limits are per API instance; move to Postgres or a KV store before running several instances (M11).
 */
export function rateLimitPerUser(limit: number, windowMs: number): MiddlewareHandler<Env> {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return async (c, next) => {
    const key = c.get('user').id;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.resetAt <= now) hits.set(key, { count: 1, resetAt: now + windowMs });
    else if (++h.count > limit)
      throw new ApiError(
        429,
        'rate_limited',
        'Too many tries. Please wait a minute and try again.',
      );
    await next();
  };
}
