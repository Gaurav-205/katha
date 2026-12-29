import { randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import type { Env } from '../deps';
import { audit } from './audit';
import { trySend } from './mail';
import { countHit } from './rate-limit';

/**
 * Something a person should look at: one log line to alert on, one audit row, and an email when
 * SECURITY_ALERT_EMAIL is set. Never pass tokens, emails or memory text in `detail`.
 */
export async function raiseAlert(
  c: Context<Env>,
  kind: 'repeated_denials' | 'staff_signed_in',
  detail: Record<string, unknown> = {},
) {
  const deps = c.get('deps');
  const actorId = c.get('user').id;
  deps.log(`SECURITY_ALERT ${kind} user=${actorId} request=${c.get('requestId')}`);
  await deps.sql.begin((tx) =>
    audit(tx, { projectId: null, actorId, action: `security.${kind}`, detail }),
  );
  if (deps.alertEmail) {
    await trySend(deps, `alert/${randomUUID()}`, [
      {
        to: deps.alertEmail,
        subject: `Security notice: ${kind.replaceAll('_', ' ')}`,
        text: `User ${actorId}. Request ${c.get('requestId')}. See docs/security.md, "When an alert arrives".`,
      },
    ]);
  }
}

const DENIALS_BEFORE_ALERT = 20;

/** Called for each refused request. Twenty in ten minutes looks like someone probing for other people's books. */
export async function noteDenial(c: Context<Env>) {
  const user = c.get('user');
  if (!user) return;
  c.get('deps').log(`denied user=${user.id} request=${c.get('requestId')}`);
  if ((await countHit(c, `denied:${user.id}`, 600)) === DENIALS_BEFORE_ALERT)
    await raiseAlert(c, 'repeated_denials', { count: DENIALS_BEFORE_ALERT, windowMinutes: 10 });
}

/** One notice per staff session, so an unexpected staff sign-in is seen. */
export async function noteStaffSession(c: Context<Env>, sessionId: string) {
  if ((await countHit(c, `staff-session:${sessionId}`, 24 * 3600)) === 1)
    await raiseAlert(c, 'staff_signed_in');
}
