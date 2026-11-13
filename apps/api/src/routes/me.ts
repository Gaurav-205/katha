import { Hono } from 'hono';
import { profileUpdateSchema } from '@storybook/shared';
import { audit } from '../lib/audit';
import { parseBody } from '../lib/validate';
import { requireUser } from '../middleware/auth';
import type { Env } from '../deps';

export const meRoutes = new Hono<Env>();

/** First-run: display name and 18+ attestation (D-10). Attestation time is kept from the first confirmation. */
meRoutes.post('/v1/me/profile', requireUser, async (c) => {
  const body = await parseBody(c, profileUpdateSchema);
  const { sql } = c.get('deps');
  const user = c.get('user');
  await sql.begin(async (tx) => {
    await tx`
      update public.profiles
         set display_name = ${body.displayName}, adult_attested_at = coalesce(adult_attested_at, now())
       where id = ${user.id}`;
    await audit(tx, {
      projectId: null,
      actorId: user.id,
      action: 'profile.updated',
      targetType: 'profile',
      targetId: user.id,
    });
  });
  return c.json({ ok: true });
});
