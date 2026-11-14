// Server-only entry (`@storybook/shared/edition`): reads the database; never import from apps/web.
import type { Sql, TransactionSql } from 'postgres';
import { layoutBook, type PhotoDecision } from './layout';
import { DEFAULT_PRINT_SPEC, getTheme, type PrintSpec } from './theme';
import type { Passage } from './chapter';

/** A thing the edition depends on. `invalidate_dependants(type, id)` matches on {type, id}. */
export interface SnapshotRef {
  type:
    | 'outline'
    | 'chapter_revision'
    | 'claim'
    | 'contribution'
    | 'transcript_segment'
    | 'asset'
    | 'audio_track';
  id: string;
  version?: number;
  sha256?: string;
}

export interface Blocker {
  kind:
    | 'no_outline'
    | 'chapter_not_approved'
    | 'track_missing'
    | 'track_not_approved'
    | 'sensitive_objection'
    | 'photo_low_res';
  message: string;
}

export interface EditionSnapshot {
  outline: { id: string; version: number };
  chapters: {
    button: number;
    episodeId: string;
    title: string;
    revisionId: string | null;
    revisionVersion: number | null;
  }[];
  tracks: {
    button: number;
    trackId: string;
    version: number;
    sha256: string;
    assetId: string;
    durationMs: number;
    speaker: string;
    consentId: string;
  }[];
  refs: SnapshotRef[];
  approvals: { reviews: string[]; consents: string[] };
  blockers: Blocker[];
}

type Q = Sql | TransactionSql;

/**
 * What the book is made of right now, and everything that blocks approving it (product-spec "Blocking conditions"):
 * a chapter without an approved revision, a chapter without exactly one track approved by its speaker for the exact
 * processed file, an open sensitive objection, a low-resolution photo nobody decided on.
 */
export async function buildEditionSnapshot(
  sql: Q,
  projectId: string,
): Promise<EditionSnapshot | null> {
  const [o] = await sql<{ id: string; version: number }[]>`
    select id, version from public.outlines where project_id = ${projectId} and status = 'approved' order by version desc limit 1`;
  if (!o) return null;
  const [p] = await sql<
    { theme_id: string; theme_version: number }[]
  >`select theme_id, theme_version from public.projects where id = ${projectId}`;
  const refs: SnapshotRef[] = [{ type: 'outline', id: o.id, version: o.version }];
  const blockers: Blocker[] = [];
  const chapters: EditionSnapshot['chapters'] = [];
  const tracks: EditionSnapshot['tracks'] = [];
  const reviews: string[] = [];
  const consents: string[] = [];
  const photosForLayout: {
    button: number;
    title: string;
    photos: {
      assetId: string;
      widthPx: number;
      heightPx: number;
      caption: string;
      src: string;
      decision?: { decision: PhotoDecision; note: string };
    }[];
  }[] = [];

  const episodes = await sql<{ id: string; position: number; title: string }[]>`
    select id, position, title from public.episodes where outline_id = ${o.id} order by position`;
  for (const e of episodes) {
    const [rev] = await sql<
      { id: string; version: number; title: string; status: string; passages: Passage[] }[]
    >`
      select id, version, title, status, passages from public.chapter_revisions where episode_id = ${e.id} order by version desc limit 1`;
    const approved = rev?.status === 'approved' ? rev : null;
    if (!approved)
      blockers.push({
        kind: 'chapter_not_approved',
        message: `Chapter ${e.position} "${e.title}" is not approved yet.`,
      });
    chapters.push({
      button: e.position,
      episodeId: e.id,
      title: approved?.title ?? e.title,
      revisionId: approved?.id ?? null,
      revisionVersion: approved?.version ?? null,
    });
    if (approved) {
      refs.push({ type: 'chapter_revision', id: approved.id, version: approved.version });
      const claimIds = [...new Set(approved.passages.flatMap((x) => x.claimIds))];
      const claims = await sql<
        { id: string; version: number; origin: string | null; ov: number | null }[]
      >`
        select c.id, c.version, c.origin_contribution_id as origin, oc.version as ov
          from public.claims c left join public.contributions oc on oc.id = c.origin_contribution_id where c.id = any(${claimIds}::uuid[])`;
      for (const c of claims) {
        refs.push({ type: 'claim', id: c.id, version: c.version });
        if (c.origin) refs.push({ type: 'contribution', id: c.origin, version: c.ov ?? undefined });
      }
      const sources = await sql<
        {
          contribution_id: string | null;
          transcript_segment_id: string | null;
          asset_id: string | null;
        }[]
      >`
        select contribution_id, transcript_segment_id, asset_id from public.claim_sources where claim_id = any(${claimIds}::uuid[])`;
      for (const s of sources) {
        if (s.contribution_id) refs.push({ type: 'contribution', id: s.contribution_id });
        if (s.transcript_segment_id)
          refs.push({ type: 'transcript_segment', id: s.transcript_segment_id });
        if (s.asset_id) refs.push({ type: 'asset', id: s.asset_id });
      }
      const objections = await sql<{ id: string }[]>`
        select id from public.reviews where target_type = 'chapter_revision' and target_id = ${approved.id}
           and decision = 'objected' and sensitive and not stale and resolved_at is null`;
      if (objections.length)
        blockers.push({
          kind: 'sensitive_objection',
          message: `Chapter ${e.position} has an open sensitive objection.`,
        });
      reviews.push(
        ...(
          await sql<
            { id: string }[]
          >`select id from public.reviews where target_id = ${approved.id} and not stale`
        ).map((r) => r.id),
      );
    }

    const photos = await sql<
      {
        id: string;
        width: number | null;
        height: number | null;
        sha256: string | null;
        decision: PhotoDecision | null;
        note: string | null;
      }[]
    >`
      select a.id, a.width, a.height, a.sha256, d.decision, d.note
        from public.episode_items i join public.assets a on a.id = i.item_id
        left join public.photo_decisions d on d.project_id = a.project_id and d.asset_id = a.id
       where i.episode_id = ${e.id} and i.item_type = 'photo' and a.status = 'ingested'`;
    photosForLayout.push({
      button: e.position,
      title: e.title,
      photos: photos.map((x) => ({
        assetId: x.id,
        widthPx: x.width ?? 1,
        heightPx: x.height ?? 1,
        caption: '',
        src: '',
        ...(x.decision ? { decision: { decision: x.decision, note: x.note ?? '' } } : {}),
      })),
    });
    for (const x of photos)
      if (x.decision !== 'exclude' && x.decision !== 'replace')
        refs.push({ type: 'asset', id: x.id, sha256: x.sha256 ?? undefined });

    // Exactly one track per chapter, approved by its speaker for the exact processed file.
    const ts = await sql<
      {
        id: string;
        version: number;
        status: string;
        sha256: string | null;
        processed_asset_id: string | null;
        source_asset_id: string;
        duration_ms: number | null;
        speaker: string;
        consent_id: string | null;
      }[]
    >`
      select t.id, t.version, t.status, t.sha256, t.processed_asset_id, t.source_asset_id, t.duration_ms,
             coalesce(nullif(pr.display_name, ''), 'A friend') as speaker,
             (select c.id from public.consents c where c.target_type = 'audio_track' and c.target_id = t.id and c.purpose = 'publish_voice'
                 and c.decision = 'granted' and not c.stale and c.withdrawn_at is null and c.target_version = t.version and c.target_sha256 = t.sha256
               order by c.created_at desc limit 1) as consent_id
        from public.audio_tracks t join public.assets a on a.id = t.source_asset_id join public.profiles pr on pr.id = a.uploaded_by
       where t.episode_id = ${e.id} and t.status <> 'rejected' order by t.created_at`;
    const good = ts.filter(
      (t) => t.status === 'approved' && t.consent_id && t.sha256 && t.processed_asset_id,
    );
    if (ts.length === 0)
      blockers.push({
        kind: 'track_missing',
        message: `Chapter ${e.position} has no audio track.`,
      });
    else if (good.length !== 1)
      blockers.push({
        kind: 'track_not_approved',
        message: `Chapter ${e.position} needs exactly one track approved by its speaker (has ${good.length}).`,
      });
    const t = good[0];
    if (t && good.length === 1) {
      tracks.push({
        button: e.position,
        trackId: t.id,
        version: t.version,
        sha256: t.sha256!,
        assetId: t.processed_asset_id!,
        durationMs: t.duration_ms ?? 0,
        speaker: t.speaker,
        consentId: t.consent_id!,
      });
      consents.push(t.consent_id!);
      refs.push(
        { type: 'audio_track', id: t.id, version: t.version, sha256: t.sha256! },
        { type: 'asset', id: t.source_asset_id },
      );
    }
  }

  const theme = getTheme(p!.theme_id, p!.theme_version);
  const { photoIssues } = layoutBook(
    {
      title: '',
      subtitle: '',
      chapters: photosForLayout.map((c) => ({
        button: c.button,
        title: c.title,
        passages: [],
        photos: c.photos,
      })),
    },
    theme,
    DEFAULT_PRINT_SPEC,
  );
  for (const i of photoIssues.filter((x) => x.decision !== 'accept'))
    blockers.push({
      kind: 'photo_low_res',
      message: `A photo in chapter ${i.chapter} is too low-resolution (${i.ppi} ppi) and needs a decision.`,
    });

  const seen = new Set<string>();
  const unique = refs.filter((r) =>
    seen.has(`${r.type}:${r.id}`) ? false : (seen.add(`${r.type}:${r.id}`), true),
  );
  return { outline: o, chapters, tracks, refs: unique, approvals: { reviews, consents }, blockers };
}

export const printSpecOf = (): PrintSpec => DEFAULT_PRINT_SPEC;
