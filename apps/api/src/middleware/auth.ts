import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { Env } from '../deps';

/** Verifies the bearer token and loads the caller's profile. 401 if missing or invalid. */
export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  const header = c.req.header('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new ApiError(401, 'unauthenticated', 'Please sign in.');
  const { sql, verifyToken } = c.get('deps');
  let claims;
  try {
    claims = await verifyToken(token);
  } catch {
    throw new ApiError(401, 'unauthenticated', 'Your sign-in has expired. Please sign in again.');
  }
  const [p] = await sql<{ is_staff: boolean; adult_attested_at: Date | null }[]>`
    select is_staff, adult_attested_at from public.profiles where id = ${claims.userId}`;
  if (!p) throw new ApiError(401, 'unauthenticated', 'Please sign in again.');
  c.set('user', {
    id: claims.userId,
    email: claims.email,
    isStaff: p.is_staff,
    adult: p.adult_attested_at !== null,
  });
  await next();
};

/** D-10: nothing beyond the profile screen until the caller confirms they are 18 or older. */
export const requireAdult: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get('user').adult) {
    throw new ApiError(
      403,
      'attestation_required',
      'Please confirm your name and that you are 18 or older first.',
    );
  }
  await next();
};
