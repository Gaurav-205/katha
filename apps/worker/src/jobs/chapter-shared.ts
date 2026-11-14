import type { Sql, TransactionSql } from 'postgres';
import type { CheckClaim } from '@storybook/shared';

export const DRAFT_PROMPT_ID = 'chapter-draft.v2';
export const CHECK_PROMPT_ID = 'chapter-check.v2';
import { CLASSIC_V1 } from '@storybook/shared';

/** From the theme config (classic@1, the only pilot theme, TBD-04). */
export const MAX_WORDS = CLASSIC_V1.chapterWordBudget;
export const VOICE = CLASSIC_V1.voice;

export interface EpisodeContext {
  episodeId: string;
  projectId: string;
  title: string;
  summary: string;
  claims: (CheckClaim & {
    people: string[];
    resolution: string | null;
    /** Who told it (display names). The draft attributes with these, never guesses. */
    reportedBy: string[];
    /** Only for claims settled as "both perspectives": each account with its teller. */
    accounts?: { by: string; dateText?: string; location?: string; excerpt: string }[];
  })[];
  people: {
    id: string;
    name: string;
    aliases: string[];
    preferredPhrases: string[];
    dislikedPhrases: string[];
  }[];
}

/** An episode of the APPROVED outline, with only its approved claims. Null if not part of the approved outline. */
export async function loadEpisode(
  sql: Sql | TransactionSql,
  episodeId: string,
): Promise<EpisodeContext | null> {
  const [e] = await sql<{ id: string; project_id: string; title: string; summary: string }[]>`
    select e.id, e.project_id, e.title, e.summary from public.episodes e join public.outlines o on o.id = e.outline_id
     where e.id = ${episodeId} and o.status = 'approved'`;
  if (!e) return null;
  const claims = await sql<EpisodeContext['claims']>`
    select c.id, c.statement, c.type::text as type, c.date_text as "dateText", c.location, c.quote_text as "quoteText", c.resolution::text as resolution,
           coalesce(array(select person_id::text from public.claim_people where claim_id = c.id), '{}') as people
      from public.episode_items i join public.claims c on c.id = i.item_id
     where i.episode_id = ${episodeId} and i.item_type = 'claim' and c.status = 'approved' order by i.position`;
  const sources = await sql<
    {
      claim_id: string;
      by: string;
      excerpt: string;
      account: { dateText?: string; location?: string };
    }[]
  >`
    select s.claim_id, coalesce(nullif(pr.display_name, ''), 'Someone') as by, s.excerpt, s.account
      from public.claim_sources s
      left join public.contributions sc on sc.id = s.contribution_id
      left join public.transcript_segments ts on ts.id = s.transcript_segment_id
      left join public.transcripts t on t.id = ts.transcript_id
      left join public.contributions tc on tc.id = t.contribution_id
      left join public.assets a on a.id = s.asset_id
      left join public.contributions ac on ac.id = a.contribution_id
      join public.profiles pr on pr.id = coalesce(sc.author_id, tc.author_id, ac.author_id)
     where s.claim_id = any(${claims.map((c) => c.id)}::uuid[]) order by 2, s.excerpt`;
  for (const c of claims) {
    const mine = sources.filter((x) => x.claim_id === c.id);
    c.reportedBy = [...new Set(mine.map((x) => x.by))];
    if (c.resolution === 'both_perspectives') {
      c.accounts = mine.map((x) => ({ by: x.by, ...x.account, excerpt: x.excerpt }));
    }
  }
  const people = await sql<EpisodeContext['people']>`
    select id, display_name as name, aliases, preferred_phrases as "preferredPhrases", disliked_phrases as "dislikedPhrases"
      from public.people where project_id = ${e.project_id}`;
  return {
    episodeId: e.id,
    projectId: e.project_id,
    title: e.title,
    summary: e.summary,
    claims,
    people,
  };
}

export const peopleNames = (ctx: EpisodeContext) =>
  ctx.people.flatMap((p) => [p.name, ...p.aliases]);
