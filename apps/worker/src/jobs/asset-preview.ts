import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { MAX_PHOTO_PIXELS } from '@storybook/shared';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';

/**
 * Makes a resized WebP preview as a new derived asset. The original is never touched (rule 9).
 * Metadata (including GPS) is stripped from the preview; the original keeps it.
 */
export const assetPreview: JobHandler = async (job, ctx) => {
  const assetId = String(job.input.assetId ?? '');
  const [a] = await ctx.sql<
    {
      id: string;
      project_id: string;
      contribution_id: string | null;
      storage_key: string;
      status: string;
    }[]
  >`
    select id, project_id, contribution_id, storage_key, status from public.assets where id = ${assetId} and kind = 'photo'`;
  if (!a) throw new PermanentJobError('photo not found');
  if (a.status !== 'ingested') return { output: { skipped: a.status } };
  const key = `projects/${a.project_id}/${a.id}/preview.webp`;
  const [existing] = await ctx.sql`select 1 from public.assets where storage_key = ${key}`;
  if (existing) return { output: { skipped: 'exists' } };

  const original = await ctx.store.get(a.storage_key);
  if (!original) throw new Error('original missing from storage'); // retryable: storage may be briefly unavailable
  const { data, info } = await sharp(original, { limitInputPixels: MAX_PHOTO_PIXELS })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  await ctx.store.put(key, data, 'image/webp');
  const sha256 = createHash('sha256').update(data).digest('hex');
  await ctx.sql`
    insert into public.assets (project_id, contribution_id, derived_from, uploaded_by, kind, storage_key, mime_type,
                               byte_size, sha256, width, height, status)
    values (${a.project_id}, ${a.contribution_id}, ${a.id}, null, 'photo', ${key}, 'image/webp',
            ${info.size}, ${sha256}, ${info.width}, ${info.height}, 'ingested')
    on conflict (storage_key) do nothing`;
  return { output: { key, width: info.width, height: info.height } };
};
