import { createHash } from 'node:crypto';
import {
  DEFAULT_PRINT_SPEC,
  getTheme,
  layoutBook,
  renderBookHtml,
  renderCoverHtml,
} from '@storybook/shared';
import { loadBook } from '@storybook/shared/book';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { htmlToPdf } from '../media/pdf';

/**
 * Interior and cover PDFs from approved chapters (TBD-08 renderer: Chromium printing HTML+CSS with explicit trim,
 * bleed and safe area). Refuses while a chapter is unapproved or a low-resolution photo has no decision.
 * Files are intermediate until they pass the chosen printer's preflight.
 */
export const renderPrint: JobHandler = async (job, ctx) => {
  const projectId = job.project_id!;
  // Print HTML must be self-contained: photos embedded as data URIs.
  const loaded = await loadBook(
    ctx.sql,
    async (p) => {
      const bytes = await ctx.store.get(p.storageKey);
      return bytes ? `data:${p.mimeType};base64,${Buffer.from(bytes).toString('base64')}` : null;
    },
    projectId,
  );
  if (!loaded) throw new PermanentJobError('The outline is not approved yet.');
  if (loaded.unapprovedChapters.length)
    throw new PermanentJobError(
      `Approve these chapters first: ${loaded.unapprovedChapters.join(', ')}`,
    );
  const theme = getTheme(loaded.themeId, loaded.themeVersion);
  const spec = DEFAULT_PRINT_SPEC;
  const { pages, photoIssues } = layoutBook(loaded.book, theme, spec);
  const undecided = photoIssues.filter((i) => i.decision !== 'accept');
  if (undecided.length)
    throw new PermanentJobError(
      `${undecided.length} photo(s) are too low-resolution and need a decision.`,
    );

  const interior = await htmlToPdf(renderBookHtml(pages, theme, spec, 'print'));
  const cover = await htmlToPdf(renderCoverHtml(loaded.book, pages.length, theme, spec));
  const key = createHash('sha256')
    .update(loaded.fingerprint + spec.id + `${theme.id}@${theme.version}`)
    .digest('hex')
    .slice(0, 16);
  const out: Record<string, { assetId: string; sha256: string; bytes: number }> = {};
  for (const [name, bytes] of [
    ['interior', interior],
    ['cover', cover],
  ] as const) {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const storageKey = `projects/${projectId}/renders/${key}/${name}.pdf`;
    await ctx.store.put(storageKey, bytes, 'application/pdf');
    const [a] = await ctx.sql<{ id: string }[]>`
      insert into public.assets (project_id, kind, storage_key, mime_type, byte_size, sha256, status, caption)
      values (${projectId}, 'render', ${storageKey}, 'application/pdf', ${bytes.length}, ${sha256}, 'ingested', ${name})
      on conflict (storage_key) do update set sha256 = excluded.sha256, byte_size = excluded.byte_size
      returning id`;
    out[name] = { assetId: a!.id, sha256, bytes: bytes.length };
  }
  return {
    output: {
      ...out,
      pages: pages.length,
      printSpec: spec.id,
      theme: `${theme.id}@${theme.version}`,
      acceptedLowRes: photoIssues.length,
    },
  };
};
