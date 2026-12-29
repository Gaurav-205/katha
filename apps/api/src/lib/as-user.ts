import type { TransactionSql } from 'postgres';
import type { AuthedUser } from '../deps';

/**
 * Makes auth.uid() and auth.jwt() answer for `user` for the rest of this transaction, so the API can reuse the
 * RLS helper functions (can_see_asset, can_see_contribution) instead of re-implementing them. `aal` goes along
 * because is_staff() only counts a session that passed the authenticator check.
 */
export async function actAs(tx: TransactionSql, user: Pick<AuthedUser, 'id' | 'aal'>) {
  const claims = JSON.stringify({ sub: user.id, role: 'authenticated', aal: user.aal });
  await tx`select set_config('request.jwt.claims', ${claims}, true)`;
}
