import type { TransactionSql } from 'postgres';

export interface AuditEvent {
  projectId: string | null;
  /** null for provider events (payment webhooks). */
  actorId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  detail?: Record<string, unknown>;
}

/** Every API write records one of these, in the same transaction as the write. Never put tokens or emails' secrets here. */
export async function audit(sql: TransactionSql, e: AuditEvent): Promise<void> {
  await sql`
    insert into public.audit_events (project_id, actor_id, action, target_type, target_id, detail)
    values (${e.projectId}, ${e.actorId}, ${e.action}, ${e.targetType ?? null}, ${e.targetId ?? null},
            ${sql.json((e.detail ?? {}) as never)})`;
}
