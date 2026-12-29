import type { Context, MiddlewareHandler } from 'hono';
import type { Env } from '../deps';
import { clientKey } from './client-ip';
import { ApiError } from './errors';

const tooMany = () =>
  new ApiError(429, 'rate_limited', 'Too many tries. Please wait a while and try again.');

/** Counts hits in Postgres (shared by every API instance) and returns the total in this window. */
export async function countHit(c: Context<Env>, key: string, windowSeconds: number, times = 1) {
  const [r] = await c.get('deps').sql<{ hits: number }[]>`
    select max(public.hit_rate_limit(${key}, ${windowSeconds})) as hits from generate_series(1, ${times}::int)`;
  return r!.hits;
}

/** Fixed-window limit per signed-in user. Use after `requireUser`. */
export const rateLimitPerUser =
  (name: string, limit: number, windowSeconds: number): MiddlewareHandler<Env> =>
  async (c, next) => {
    if ((await countHit(c, `${name}:${c.get('user').id}`, windowSeconds)) > limit) throw tooMany();
    await next();
  };

/** Fixed-window limit per network address, for changes only. Skipped when the address is unknown. */
export const writeLimitPerAddress =
  (limit: number, windowSeconds: number): MiddlewareHandler<Env> =>
  async (c, next) => {
    const key = isRead(c) ? null : clientKey(c);
    if (key && (await countHit(c, `ip:${key}`, windowSeconds)) > limit) throw tooMany();
    await next();
  };

/** Every signed-in change counts here, so a new endpoint is limited even if nobody thinks of it. */
export async function limitWrites(c: Context<Env>, userId: string) {
  if (!isRead(c) && (await countHit(c, `write:${userId}`, 60)) > 240) throw tooMany();
}

const isRead = (c: Context<Env>) => ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);

const HOUR = 3600;
/** Work that costs money at an AI provider or minutes of rendering. */
export const limitHeavyJobs = rateLimitPerUser('heavy', 60, HOUR);
/** Emails strangers, so it must not become a spam tool. */
const INVITES_PER_DAY = 60;
export const limitInvites = rateLimitPerUser('invite', INVITES_PER_DAY, 24 * HOUR);
/** Counts several invitations sent at once towards the same daily limit. */
export async function countInvites(c: Context<Env>, times: number) {
  if (times === 0) return;
  if ((await countHit(c, `invite:${c.get('user').id}`, 24 * HOUR, times)) > INVITES_PER_DAY)
    throw tooMany();
}
/** Each request gives the team a call to arrange. */
export const limitRequests = rateLimitPerUser('request', 10, 24 * HOUR);
export const limitCheckout = rateLimitPerUser('checkout', 20, HOUR);
