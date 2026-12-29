import type { TransactionSql } from 'postgres';
import type { Deps } from '../deps';
import { audit } from './audit';
import { hashToken, inviteLink, newInviteToken } from './tokens';

export interface NewInvite {
  projectId: string;
  email: string;
  role: string;
  invitedBy: string;
}

/** Stores an invitation. The link holds the only copy of the token; the database keeps its hash. */
export async function insertInvitation(tx: TransactionSql, deps: Deps, i: NewInvite) {
  const { token, hash } = newInviteToken();
  const [inv] = await tx<{ id: string; email: string; role: string; expires_at: Date }[]>`
    insert into public.invitations (project_id, email, role, token_hash, expires_at, created_by, last_sent_at)
    values (${i.projectId}, ${i.email}, ${i.role}, ${hash},
            now() + make_interval(days => ${deps.inviteTtlDays}), ${i.invitedBy}, now())
    returning id, email, role, expires_at`;
  await audit(tx, {
    projectId: i.projectId,
    actorId: i.invitedBy,
    action: 'invitation.created',
    targetType: 'invitation',
    targetId: inv!.id,
    detail: { role: i.role },
  });
  return { ...inv!, link: inviteLink(deps.appBaseUrl, token) };
}

/** One key per link: a resend makes a new link, so it is a new email. */
export const inviteMailKey = (link: string) => `invite/${hashToken(link).slice(0, 32)}`;
