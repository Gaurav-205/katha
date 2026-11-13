import type { TransactionSql } from 'postgres';

/**
 * Makes auth.uid() return `userId` for the rest of this transaction, so the API can reuse the
 * RLS helper functions (can_see_asset, can_see_contribution) instead of re-implementing them.
 */
export async function actAs(tx: TransactionSql, userId: string) {
  await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
}
