import type { Sql } from 'postgres';
import type { Queue } from './queue';

/** Queues clean-up that no request triggers: files to remove from storage and books whose grace period is over. */
export async function sweep(sql: Sql, queue: Queue) {
  const assets = await sql<{ id: string }[]>`
    select id from public.assets
     where purged_at is null
       and (status in ('deleted', 'rejected') or (status = 'pending_upload' and created_at < now() - interval '2 days'))
     order by created_at limit 200`;
  for (const a of assets)
    await queue.enqueue({
      projectId: null,
      operation: 'asset.delete',
      idempotencyKey: `asset.delete:${a.id}`,
      input: { assetId: a.id },
    });
  const books = await sql<{ id: string; delete_after: Date }[]>`
    select id, delete_after from public.projects where delete_after <= now() limit 20`;
  for (const p of books)
    await queue.enqueue({
      // Not tied to the book: a job row that belongs to it would be deleted together with it.
      projectId: null,
      operation: 'project.delete',
      idempotencyKey: `project.delete:${p.id}:${p.delete_after.toISOString()}`,
      input: { projectId: p.id },
      maxAttempts: 10,
    });
  return assets.length + books.length;
}
