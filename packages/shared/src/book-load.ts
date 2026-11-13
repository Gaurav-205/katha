import type { Sql, TransactionSql } from 'postgres';
// Server-only entry (`@storybook/shared/book`): reads the database; never import from apps/web.
import type { Passage } from './chapter';
import type { BookChapter, BookInput, BookPhoto, PhotoDecision } from './layout';

export interface LoadedBook {
  book: BookInput;
  themeId: string;
  themeVersion: number;
  /** Chapters whose latest revision is not approved (print refuses these). */
  unapprovedChapters: string[];
  /** Fingerprint of everything that shapes the files: revisions, photos and decisions. */
  fingerprint: string;
}

export interface PhotoRef {
  id: string;
  storageKey: string;
  mimeType: string;
}

/**
 * Collects the book from the approved outline: per chapter its latest revision, its photos (with any decision)
 * and its button number (= position).
 * `photoSrc` turns a photo into something an <img> can load: a data URI for print (self-contained HTML),
 * a short-lived presigned URL for the screen proof. Returns null if the file is missing.
 */
export async function loadBook(
  sql: Sql | TransactionSql,
  photoSrc: (p: PhotoRef) => Promise<string | null>,
  projectId: string,
): Promise<LoadedBook | null> {
  const [p] = await sql<
    {
      title: string;
      group_name: string;
      period_text: string;
      theme_id: string;
      theme_version: number;
    }[]
  >`
    select title, group_name, period_text, theme_id, theme_version from public.projects where id = ${projectId}`;
  const [o] = await sql<{ id: string; version: number }[]>`
    select id, version from public.outlines where project_id = ${projectId} and status = 'approved' order by version desc limit 1`;
  if (!p || !o) return null;
  const episodes = await sql<{ id: string; position: number; title: string }[]>`
    select id, position, title from public.episodes where outline_id = ${o.id} order by position`;
  const chapters: BookChapter[] = [];
  const unapproved: string[] = [];
  const fp: string[] = [`outline:${o.id}:${o.version}`];
  for (const e of episodes) {
    const [rev] = await sql<
      { id: string; version: number; title: string; passages: Passage[]; status: string }[]
    >`
      select id, version, title, passages, status from public.chapter_revisions where episode_id = ${e.id} order by version desc limit 1`;
    if (!rev || rev.status !== 'approved') unapproved.push(e.title);
    const photos = await sql<
      {
        id: string;
        width: number | null;
        height: number | null;
        caption: string;
        storage_key: string;
        mime_type: string;
        sha256: string;
        decision: PhotoDecision | null;
        note: string | null;
      }[]
    >`
      select a.id, a.width, a.height, a.caption, a.storage_key, a.mime_type, a.sha256, d.decision, d.note
        from public.episode_items i join public.assets a on a.id = i.item_id
        left join public.photo_decisions d on d.project_id = a.project_id and d.asset_id = a.id
       where i.episode_id = ${e.id} and i.item_type = 'photo' and a.status = 'ingested' order by i.position`;
    const bookPhotos: BookPhoto[] = [];
    for (const ph of photos) {
      const src = await photoSrc({ id: ph.id, storageKey: ph.storage_key, mimeType: ph.mime_type });
      if (!src) continue;
      bookPhotos.push({
        assetId: ph.id,
        widthPx: ph.width ?? 1,
        heightPx: ph.height ?? 1,
        caption: ph.caption,
        src,
        ...(ph.decision ? { decision: { decision: ph.decision, note: ph.note ?? '' } } : {}),
      });
      fp.push(`photo:${ph.id}:${ph.sha256}:${ph.decision ?? ''}:${ph.note ?? ''}`);
    }
    fp.push(`rev:${rev?.id ?? 'none'}:${rev?.version ?? 0}`);
    chapters.push({
      button: e.position,
      title: rev?.title ?? e.title,
      passages: rev?.passages ?? [],
      photos: bookPhotos,
    });
  }
  return {
    book: {
      title: p.title,
      subtitle: [p.group_name, p.period_text].filter(Boolean).join(' · '),
      chapters,
      coverPhoto: chapters[0]?.photos[0],
    },
    themeId: p.theme_id,
    themeVersion: p.theme_version,
    unapprovedChapters: unapproved,
    fingerprint: fp.join('|'),
  };
}
