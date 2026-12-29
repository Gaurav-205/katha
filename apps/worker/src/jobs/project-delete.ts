import type { JobHandler } from '../handlers';

/**
 * Deletes a book whose grace period is over: rows and files together. The row delete is not committed until every
 * file is gone, so a storage failure leaves the book in place and the job retries.
 */
export const projectDelete: JobHandler = async (job, ctx) => {
  const id = String(job.input.projectId ?? '');
  const files = await ctx.sql.begin(async (tx) => {
    const assets = await tx<{ storage_key: string }[]>`
      select storage_key from public.assets where project_id = ${id}`;
    const gone = await tx`
      delete from public.projects p
       where p.id = ${id} and p.delete_after <= now()
         and not exists (select 1 from public.orders o where o.project_id = p.id)
      returning id`;
    if (!gone.length) return null; // cancelled, ordered meanwhile, or already deleted
    for (const a of assets) await ctx.store.delete(a.storage_key);
    await tx`insert into public.audit_events (action, target_type, target_id, detail)
             values ('project.deleted', 'project', ${id}, ${tx.json({ files: assets.length })})`;
    return assets.length;
  });
  return { output: files === null ? { skipped: true } : { files } };
};
