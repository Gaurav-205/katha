import type { JobHandler } from '../handlers';

/** Removes the stored file of an asset nobody can use any more. The row stays, marked `purged_at`. */
export const assetDelete: JobHandler = async (job, ctx) => {
  const id = String(job.input.assetId ?? '');
  // Checked again here: only files that were removed, refused, or never finished uploading.
  const [a] = await ctx.sql<{ storage_key: string }[]>`
    update public.assets set status = case when status = 'pending_upload' then 'rejected' else status end,
                             rejection_reason = case when status = 'pending_upload' then 'upload_missing' else rejection_reason end
     where id = ${id} and purged_at is null
       and (status in ('deleted', 'rejected') or (status = 'pending_upload' and created_at < now() - interval '2 days'))
    returning storage_key`;
  if (!a) return { output: { skipped: true } };
  await ctx.store.delete(a.storage_key);
  await ctx.sql`update public.assets set purged_at = now() where id = ${id}`;
  return { output: { purged: true } };
};
