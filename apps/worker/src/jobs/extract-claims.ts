import { extractClaimsOutputSchema, type ExtractClaimsInput } from '@storybook/shared';
import { generateJson } from '../ai/generate-json';
import { loadPrompt } from '../ai/prompts';
import { reconcileClaim } from '../claims/conflicts';
import { verifyClaims } from '../claims/verify';
import type { JobHandler } from '../handlers';
import { PermanentJobError } from '../handlers';

export const EXTRACT_PROMPT_ID = 'extract-claims.v2';

/**
 * Turns one submitted memory into source-linked claims. Model output is checked in code (verifyClaims):
 * failing claims are dropped and listed in the job output. New people become editor suggestions.
 */
export const extractClaims: JobHandler = async (job, ctx) => {
  const cid = String(job.input.contributionId ?? '');
  const [c] = await ctx.sql<
    {
      id: string;
      project_id: string;
      author_id: string;
      author_name: string;
      body_text: string;
      context: Record<string, string>;
      visibility: string;
      exclude_from_book: boolean;
      output_language: string;
    }[]
  >`
    select c.id, c.project_id, c.author_id, coalesce(nullif(p.display_name, ''), 'The author') as author_name,
           c.body_text, c.context, c.visibility, c.exclude_from_book, pj.output_language
      from public.contributions c join public.profiles p on p.id = c.author_id join public.projects pj on pj.id = c.project_id where c.id = ${cid}`;
  if (!c) throw new PermanentJobError('contribution not found');
  if (c.visibility !== 'submitted') return { output: { skipped: 'not submitted' } };
  if (c.exclude_from_book) return { output: { skipped: 'kept out of the book by its author' } };

  const people = await ctx.sql<{ id: string; name: string; aliases: string[] }[]>`
    select id, display_name as name, aliases from public.people where project_id = ${c.project_id} order by created_at`;
  const segments = await ctx.sql<{ id: string; text: string; startMs: number; endMs: number }[]>`
    select s.id, s.text, s.start_ms as "startMs", s.end_ms as "endMs"
      from public.transcript_segments s join public.transcripts t on t.id = s.transcript_id
      join public.assets a on a.id = t.asset_id
     where t.contribution_id = ${cid} and a.status = 'ingested' order by t.created_at, s.idx`;
  const photos = await ctx.sql<{ assetId: string; caption: string; exifDate: string | null }[]>`
    select id as "assetId", caption, to_char(exif_taken_at, 'YYYY-MM-DD') as "exifDate"
      from public.assets where contribution_id = ${cid} and kind = 'photo' and derived_from is null and status = 'ingested'`;

  const input: ExtractClaimsInput = {
    project: { outputLanguage: c.output_language, people },
    contribution: {
      id: c.id,
      author: { id: c.author_id, name: c.author_name },
      context: c.context ?? {},
      text: c.body_text,
      transcriptSegments: segments,
      photos,
    },
  };
  const prompt = loadPrompt(EXTRACT_PROMPT_ID);
  const { data, meta } = await generateJson(
    ctx.textModel,
    prompt,
    input,
    extractClaimsOutputSchema,
    4000,
  );
  const { accepted, dropped } = verifyClaims(input, data);
  for (const d of dropped)
    ctx.log(`extract.claims ${cid}: dropped "${d.statement.slice(0, 60)}" (${d.reason})`);
  if (ctx.signal.aborted) throw new Error('lease lost');

  const result = await ctx.sql.begin(async (tx) => {
    // Re-extraction replaces this memory's earlier claims that nobody has acted on yet.
    await tx`delete from public.claims where origin_contribution_id = ${cid} and status in ('contributor_reported', 'unresolved') and resolved_at is null`;
    await tx`delete from public.person_suggestions where contribution_id = ${cid} and status = 'pending'`;
    let authorPersonId: string | null = null;
    const ownerFor = async (owner: string | null) => {
      if (owner !== 'author') return owner;
      if (!authorPersonId) {
        const [p] = await tx<{ id: string }[]>`
          with found as (select id from public.people where project_id = ${c.project_id} and linked_user_id = ${c.author_id} limit 1),
          made as (insert into public.people (project_id, display_name, linked_user_id)
                   select ${c.project_id}, ${c.author_name}, ${c.author_id} where not exists (select 1 from found) returning id)
          select id from found union all select id from made`;
        authorPersonId = p!.id;
      }
      return authorPersonId;
    };
    const saved: string[] = [];
    const disputes: string[] = [];
    for (const cl of accepted) {
      const [row] = await tx<{ id: string }[]>`
        insert into public.claims (project_id, statement, type, date_text, date_start, date_end, date_precision, date_from_metadata_only,
                                   location, quote_text, feeling_owner_person_id, status, created_by_job, prompt_version, origin_contribution_id)
        values (${c.project_id}, ${cl.statement}, ${cl.type}, ${cl.date.text}, ${cl.date.start}, ${cl.date.end}, ${cl.date.precision},
                ${cl.date.fromMetadataOnly}, ${cl.location}, ${cl.type === 'quote' ? cl.quote : null}, ${await ownerFor(cl.type === 'feeling' ? cl.feelingOwner : null)},
                ${cl.status}, ${job.id}, ${EXTRACT_PROMPT_ID}, ${cid})
        returning id`;
      for (const pid of cl.peopleIds)
        await tx`insert into public.claim_people (claim_id, person_id) values (${row!.id}, ${pid}) on conflict do nothing`;
      for (const s of cl.sources) {
        await tx`
          insert into public.claim_sources (claim_id, contribution_id, transcript_segment_id, asset_id, excerpt)
          values (${row!.id}, ${s.contributionId ? cid : null}, ${s.transcriptSegmentId ?? null}, ${s.assetId ?? null}, ${s.excerpt})`;
      }
      saved.push(row!.id);
      if (cl.type === 'event' && cl.status === 'contributor_reported') {
        const r = await reconcileClaim(tx, c.project_id, row!.id, c.author_id);
        if (r.disputedWith) disputes.push(r.disputedWith);
      }
    }
    for (const np of data.newPeopleMentioned) {
      const known = people.some((p) =>
        [p.name, ...p.aliases].some((n) => n.toLowerCase() === np.name.toLowerCase()),
      );
      if (known) continue;
      await tx`
        insert into public.person_suggestions (project_id, name, context, contribution_id, created_by_job)
        values (${c.project_id}, ${np.name}, ${np.context}, ${cid}, ${job.id}) on conflict do nothing`;
    }
    return { saved: saved.length, disputes };
  });

  return {
    output: {
      ...result,
      dropped,
      possibleConflicts: data.possibleConflicts,
      prompt: EXTRACT_PROMPT_ID,
    },
    provider: meta.provider,
    model: meta.model,
    costMicros: meta.costMicros,
  };
};
