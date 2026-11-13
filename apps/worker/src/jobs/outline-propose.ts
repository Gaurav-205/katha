import {
  checkOutline,
  outlineProposalSchema,
  type OutlineEpisode,
  type OutlineKnown,
} from '@storybook/shared';
import { generateJson } from '../ai/generate-json';
import { loadPrompt } from '../ai/prompts';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';

export const OUTLINE_PROMPT_ID = 'outline.v1';

export interface OutlineInput {
  brief: {
    title: string;
    occasion: string;
    intendedReader: string;
    periodText: string;
    episodeCount: number;
  };
  claims: {
    id: string;
    statement: string;
    type: string;
    people: string[];
    date: string;
    dateStart: string | null;
    location: string;
  }[];
  people: { id: string; name: string }[];
  photos: { assetId: string; caption: string; contributionId: string | null }[];
  transcriptSegments: { id: string; text: string; startMs: number; endMs: number }[];
}

/** Everything the outline may use: approved claims, people, photos and recordings of submitted memories that are not kept out. */
export async function loadOutlineInput(
  sql: Parameters<JobHandler>[1]['sql'],
  projectId: string,
): Promise<{ input: OutlineInput; known: OutlineKnown }> {
  const [p] = await sql<
    {
      title: string;
      occasion: string;
      intended_reader: string;
      period_text: string;
      episode_count: number;
    }[]
  >`
    select title, occasion, intended_reader, period_text, episode_count from public.projects where id = ${projectId}`;
  if (!p) throw new PermanentJobError('project not found');
  const claims = await sql<OutlineInput['claims']>`
    select c.id, c.statement, c.type::text, coalesce(array(select person_id::text from public.claim_people where claim_id = c.id), '{}') as people,
           c.date_text as date, c.date_start::text as "dateStart", c.location
      from public.claims c where c.project_id = ${projectId} and c.status = 'approved' order by c.date_start nulls last, c.created_at`;
  const all = await sql<
    { id: string }[]
  >`select id from public.claims where project_id = ${projectId}`;
  const people = await sql<
    OutlineInput['people']
  >`select id, display_name as name from public.people where project_id = ${projectId} order by created_at`;
  const photos = await sql<OutlineInput['photos']>`
    select a.id as "assetId", a.caption, a.contribution_id as "contributionId"
      from public.assets a join public.contributions c on c.id = a.contribution_id
     where a.project_id = ${projectId} and a.kind = 'photo' and a.derived_from is null and a.status = 'ingested'
       and c.visibility = 'submitted' and not c.exclude_from_book order by a.created_at`;
  const transcriptSegments = await sql<OutlineInput['transcriptSegments']>`
    select s.id, s.text, s.start_ms as "startMs", s.end_ms as "endMs"
      from public.transcript_segments s join public.transcripts t on t.id = s.transcript_id
      join public.contributions c on c.id = t.contribution_id
     where t.project_id = ${projectId} and c.visibility = 'submitted' and not c.exclude_from_book order by t.created_at, s.idx`;
  return {
    input: {
      brief: {
        title: p.title,
        occasion: p.occasion,
        intendedReader: p.intended_reader,
        periodText: p.period_text,
        episodeCount: p.episode_count,
      },
      claims,
      people,
      photos,
      transcriptSegments,
    },
    known: {
      episodeCount: p.episode_count,
      approvedClaimIds: new Set(claims.map((c) => c.id)),
      allClaimIds: new Set(all.map((c) => c.id)),
      peopleIds: new Set(people.map((x) => x.id)),
      photoIds: new Set(photos.map((x) => x.assetId)),
      segmentIds: new Set(transcriptSegments.map((x) => x.id)),
    },
  };
}

/** Proposes an outline. Code checks run inside validation, so a bad proposal is retried once, then the job fails: nothing invalid is saved. */
export const outlinePropose: JobHandler = async (job, ctx) => {
  const projectId = job.project_id!;
  const { input, known } = await loadOutlineInput(ctx.sql, projectId);
  if (known.approvedClaimIds.size === 0)
    throw new PermanentJobError('No approved facts yet. Approve some facts on the timeline first.');
  const toEpisodes = (v: {
    episodes: (Omit<OutlineEpisode, 'audioSegmentIds'> & {
      position: number;
      audioCandidates: { transcriptSegmentIds: string[] }[];
    })[];
  }) =>
    [...v.episodes]
      .sort((a, b) => a.position - b.position)
      .map((e) => ({
        ...e,
        audioSegmentIds: e.audioCandidates.flatMap((a) => a.transcriptSegmentIds),
      }));
  const schema = outlineProposalSchema.superRefine((v, c) => {
    for (const problem of checkOutline(toEpisodes(v), known).problems)
      c.addIssue({ code: 'custom', message: problem });
  });
  const { data, meta } = await generateJson(
    ctx.textModel,
    loadPrompt(OUTLINE_PROMPT_ID),
    input,
    schema,
    4000,
  );
  const episodes = toEpisodes(data);
  const { gaps } = checkOutline(episodes, known);
  if (ctx.signal.aborted) throw new Error('lease lost');

  const outline = await ctx.sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${`outline:${projectId}`}))`;
    const next = await nextOutlineVersion(tx, projectId);
    await tx`update public.outlines set status = 'superseded' where project_id = ${projectId} and status = 'draft'`;
    const [o] = await tx<{ id: string; version: number }[]>`
      insert into public.outlines (project_id, version, ordering, created_by_job) values (${projectId}, ${next}, ${data.ordering}, ${job.id}) returning id, version`;
    await saveEpisodes(tx, projectId, o!.id, episodes);
    for (const g of data.gaps) {
      const users = await tx<
        { uid: string | null }[]
      >`select linked_user_id as uid from public.people where id = any(${g.askPersonIds.filter((id) => known.peopleIds.has(id))}::uuid[])`;
      const targets = users.map((u) => u.uid).filter(Boolean);
      for (const uid of targets.length ? targets : [null]) {
        await tx`insert into public.questions (project_id, asked_to, text) values (${projectId}, ${uid}, ${g.question})`;
      }
    }
    return o!;
  });
  return {
    output: {
      outlineId: outline.id,
      version: outline.version,
      gaps,
      unusedClaimIds: data.unusedClaimIds,
      prompt: OUTLINE_PROMPT_ID,
    },
    provider: meta.provider,
    model: meta.model,
    costMicros: meta.costMicros,
  };
};

export async function saveEpisodes(
  tx: import('postgres').TransactionSql,
  projectId: string,
  outlineId: string,
  episodes: OutlineEpisode[],
) {
  for (const [i, e] of episodes.entries()) {
    const [ep] = await tx<{ id: string }[]>`
      insert into public.episodes (outline_id, project_id, position, title, summary) values (${outlineId}, ${projectId}, ${i + 1}, ${e.title}, ${e.summary}) returning id`;
    const items: [string, string[]][] = [
      ['claim', e.claimIds],
      ['person', e.peopleIds],
      ['photo', e.photoAssetIds],
      ['audio_segment', e.audioSegmentIds],
    ];
    for (const [type, ids] of items) {
      for (const [pos, id] of [...new Set(ids)].entries()) {
        await tx`insert into public.episode_items (episode_id, item_type, item_id, position) values (${ep!.id}, ${type}, ${id}, ${pos})`;
      }
    }
  }
}

/** Next outline version for a project. Call inside a transaction holding the project's outline lock. */
export async function nextOutlineVersion(
  tx: import('postgres').TransactionSql,
  projectId: string,
): Promise<number> {
  const rows = await tx<
    { next: number }[]
  >`select coalesce(max(version), 0) + 1 as next from public.outlines where project_id = ${projectId}`;
  return rows[0]!.next;
}
