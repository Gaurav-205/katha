import { createHash } from 'node:crypto';
import exifr from 'exifr';
import { fileTypeFromBuffer } from 'file-type';
import sharp from 'sharp';
import { MAX_BYTES, MAX_PHOTO_PIXELS, REAL_TYPES, type UploadKind } from '@storybook/shared';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { probeAudio } from '../media/probe';

interface Asset {
  id: string;
  project_id: string;
  kind: UploadKind;
  storage_key: string;
  byte_size: string | null;
  status: string;
}

/**
 * Checks an uploaded original: it arrived, its size matches what was signed, its SHA-256 matches what the
 * browser computed, and its real type (from its bytes, not its name) is allowed. Reads photo dimensions and
 * EXIF date (a suggestion only) or audio duration. Result: `ingested` or `rejected` with a reason code.
 */
export const assetVerify: JobHandler = async (job, ctx) => {
  const assetId = String(job.input.assetId ?? '');
  const claimed = String(job.input.sha256 ?? '');
  const [a] = await ctx.sql<Asset[]>`
    select id, project_id, kind, storage_key, byte_size, status from public.assets where id = ${assetId}`;
  if (!a) throw new PermanentJobError('asset not found');
  if (a.status !== 'pending_upload') return { output: { status: a.status, skipped: true } }; // idempotent re-run

  const reject = async (reason: string) => {
    await ctx.sql`update public.assets set status = 'rejected', rejection_reason = ${reason}
                   where id = ${a.id} and status = 'pending_upload'`;
    ctx.log(`asset ${a.id} rejected: ${reason}`);
    return { output: { status: 'rejected', reason } };
  };

  const head = await ctx.store.head(a.storage_key);
  if (!head) return reject('upload_missing');
  if (head.size > MAX_BYTES[a.kind]) return reject('too_large');
  if (head.size !== Number(a.byte_size)) return reject('size_mismatch');

  const bytes = await ctx.store.get(a.storage_key);
  if (!bytes) return reject('upload_missing');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== claimed) return reject('checksum_mismatch');

  const sniffed = await fileTypeFromBuffer(bytes);
  if (!sniffed || !REAL_TYPES[a.kind].includes(sniffed.mime)) return reject('wrong_type');

  let width: number | null = null;
  let height: number | null = null;
  let takenAt: Date | null = null;
  let durationMs: number | null = null;
  let mime = sniffed.mime;

  if (a.kind === 'photo') {
    try {
      const meta = await sharp(bytes).metadata();
      // Report the size as people see it (EXIF orientation 5–8 swaps width and height).
      const swap = (meta.orientation ?? 1) >= 5;
      width = (swap ? meta.height : meta.width) ?? null;
      height = (swap ? meta.width : meta.height) ?? null;
    } catch {
      return reject('unreadable');
    }
    if ((width ?? 0) * (height ?? 0) > MAX_PHOTO_PIXELS) return reject('too_many_pixels');
    const exif = (await exifr.parse(bytes, ['DateTimeOriginal']).catch(() => null)) as {
      DateTimeOriginal?: Date;
    } | null;
    takenAt =
      exif?.DateTimeOriginal instanceof Date && !Number.isNaN(exif.DateTimeOriginal.getTime())
        ? exif.DateTimeOriginal
        : null;
  } else {
    const probe = await probeAudio(bytes);
    if (!probe.hasAudio || probe.hasVideo) return reject('wrong_type');
    durationMs = probe.durationMs;
    if (mime === 'video/webm') mime = 'audio/webm';
    if (mime === 'video/mp4') mime = 'audio/mp4';
  }

  const [done] = await ctx.sql<{ id: string }[]>`
    update public.assets
       set status = 'ingested', sha256 = ${sha256}, mime_type = ${mime}, byte_size = ${head.size},
           width = ${width}, height = ${height}, exif_taken_at = ${takenAt}, duration_ms = ${durationMs}
     where id = ${a.id} and status = 'pending_upload'
    returning id`;
  if (done) {
    // Photos get a preview; recordings get a speech copy and then a transcript.
    const operation = a.kind === 'photo' ? 'asset.preview' : 'audio.transcode';
    await ctx.queue.enqueue({
      projectId: a.project_id,
      operation,
      idempotencyKey: `${operation}:${a.id}`,
      input: { assetId: a.id },
    });
  }
  return { output: { status: 'ingested', mime, width, height, durationMs, exifTakenAt: takenAt } };
};
