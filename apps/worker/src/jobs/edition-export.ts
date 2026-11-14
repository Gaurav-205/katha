import { createHash } from 'node:crypto';
import { getTheme, layoutBook, renderBookHtml, renderCoverHtml } from '@storybook/shared';
import { loadBook } from '@storybook/shared/book';
import type { EditionSnapshot } from '@storybook/shared/edition';
import type { PrintSpec } from '@storybook/shared';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';
import { htmlToPdf } from '../media/pdf';
import { makeTar } from '../media/tar';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Builds the production package for an APPROVED edition: interior.pdf, cover.pdf, tracks/NN.mp3, button-map.json,
 * edition-manifest.json, assembly-checklist.pdf, checksums.sha256 — one deterministic tar. Refuses if the edition is
 * not approved (e.g. invalidated) or if any file no longer matches the snapshot.
 */
export const editionExport: JobHandler = async (job, ctx) => {
  const [e] = await ctx.sql<
    {
      id: string;
      project_id: string;
      version: number;
      status: string;
      snapshot: EditionSnapshot;
      print_spec: PrintSpec;
      theme_id: string;
      theme_version: number;
      approved_at: Date | null;
      approver: string | null;
      title: string;
    }[]
  >`
    select e.id, e.project_id, e.version, e.status, e.snapshot, e.print_spec, e.theme_id, e.theme_version, e.approved_at,
           pr.display_name as approver, p.title
      from public.editions e join public.projects p on p.id = e.project_id left join public.profiles pr on pr.id = e.approved_by
     where e.id = ${String(job.input.editionId ?? '')}`;
  if (!e) throw new PermanentJobError('edition not found');
  if (e.status !== 'approved')
    throw new PermanentJobError(`export refused: edition is ${e.status}`);
  const snap = e.snapshot;

  const loaded = await loadBook(
    ctx.sql,
    async (p) => {
      const bytes = await ctx.store.get(p.storageKey);
      return bytes ? `data:${p.mimeType};base64,${Buffer.from(bytes).toString('base64')}` : null;
    },
    e.project_id,
  );
  if (!loaded) throw new PermanentJobError('outline missing');
  // The live book must still be exactly the snapshot (invalidation should already have caught any change).
  for (const ch of snap.chapters) {
    const [rev] = await ctx.sql<
      { id: string }[]
    >`select id from public.chapter_revisions where episode_id = ${ch.episodeId} order by version desc limit 1`;
    if (rev?.id !== ch.revisionId)
      throw new PermanentJobError(`export refused: chapter ${ch.button} changed after approval`);
  }
  const theme = getTheme(e.theme_id, e.theme_version);
  const { pages } = layoutBook(loaded.book, theme, e.print_spec);
  const files: { name: string; data: Uint8Array }[] = [];
  files.push({
    name: 'interior.pdf',
    data: await htmlToPdf(renderBookHtml(pages, theme, e.print_spec, 'print')),
  });
  files.push({
    name: 'cover.pdf',
    data: await htmlToPdf(renderCoverHtml(loaded.book, pages.length, theme, e.print_spec)),
  });

  const trackFiles: {
    file: string;
    button: number;
    chapter: string;
    speaker: string;
    durationMs: number;
    sha256: string;
  }[] = [];
  for (const t of [...snap.tracks].sort((a, b) => a.button - b.button)) {
    const [a] = await ctx.sql<
      { storage_key: string }[]
    >`select storage_key from public.assets where id = ${t.assetId}`;
    const bytes = a && (await ctx.store.get(a.storage_key));
    if (!bytes || sha(bytes) !== t.sha256)
      throw new PermanentJobError(
        `export refused: track for button ${t.button} does not match its approved checksum`,
      );
    const file = `tracks/${two(t.button)}.mp3`;
    files.push({ name: file, data: bytes });
    trackFiles.push({
      file,
      button: t.button,
      chapter: snap.chapters.find((c) => c.button === t.button)?.title ?? '',
      speaker: t.speaker,
      durationMs: t.durationMs,
      sha256: t.sha256,
    });
  }
  const buttonMap = {
    buttons: trackFiles.map((t) => ({ button: t.button, file: t.file, chapter: t.chapter })),
  };
  files.push({
    name: 'button-map.json',
    data: new TextEncoder().encode(JSON.stringify(buttonMap, null, 2) + '\n'),
  });

  const checklist = `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm}body{font-family:Georgia,serif;font-size:11pt}h1{font-size:18pt}li{margin:4px 0}td,th{border:1px solid #999;padding:4px 8px;text-align:left}table{border-collapse:collapse}</style></head><body>
<h1>Assembly checklist</h1><p><b>${esc(e.title)}</b> · edition ${e.version} · ${e.id}</p>
<p>Before loading anything, check the project, order, edition and unit serial on the assembly screen.</p>
<h2>Buttons</h2><table><tr><th>Button</th><th>File</th><th>Chapter</th><th>Speaker</th><th>SHA-256 (first 16)</th><th>Loaded ✓</th></tr>
${trackFiles.map((t) => `<tr><td>${t.button}</td><td>${t.file}</td><td>${esc(t.chapter)}</td><td>${esc(t.speaker)}</td><td>${t.sha256.slice(0, 16)}</td><td></td></tr>`).join('')}</table>
<h2>Checks</h2><ul>${['Page order', 'Crop and bleed', 'Colour', 'Binding', 'Button labels match chapters', 'Every track plays from its button', 'Volume', 'Power and battery'].map((x) => `<li>☐ ${x}</li>`).join('')}</ul></body></html>`;
  files.push({ name: 'assembly-checklist.pdf', data: await htmlToPdf(checklist) });

  const manifest = {
    project: { id: e.project_id, title: e.title },
    edition: { id: e.id, version: e.version, approvedAt: e.approved_at, approvedBy: e.approver },
    theme: `${e.theme_id}@${e.theme_version}`,
    printSpec: e.print_spec,
    chapters: snap.chapters.map((c) => ({
      button: c.button,
      title: c.title,
      revisionId: c.revisionId,
      revisionVersion: c.revisionVersion,
    })),
    tracks: trackFiles,
    interiorPages: pages.length,
    files: Object.fromEntries(
      files.map((f) => [f.name, { sha256: sha(f.data), bytes: f.data.length }]),
    ),
  };
  files.push({
    name: 'edition-manifest.json',
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2) + '\n'),
  });
  files.push({
    name: 'checksums.sha256',
    data: new TextEncoder().encode(files.map((f) => `${sha(f.data)}  ${f.name}`).join('\n') + '\n'),
  });

  const tar = makeTar(files);
  const key = `projects/${e.project_id}/editions/${e.version}/package-${sha(tar).slice(0, 12)}.tar`;
  await ctx.store.put(key, tar, 'application/x-tar');
  await ctx.sql.begin(async (tx) => {
    const [a] = await tx<{ id: string }[]>`
      insert into public.assets (project_id, kind, storage_key, mime_type, byte_size, sha256, status, caption)
      values (${e.project_id}, 'export', ${key}, 'application/x-tar', ${tar.length}, ${sha(tar)}, 'ingested', 'edition package')
      on conflict (storage_key) do update set byte_size = excluded.byte_size returning id`;
    await tx`update public.editions set manifest = ${tx.json(manifest as never)}, export_asset_id = ${a!.id} where id = ${e.id} and status = 'approved'`;
  });
  return {
    output: { files: files.length, tracks: trackFiles.length, sha256: sha(tar), bytes: tar.length },
  };
};
