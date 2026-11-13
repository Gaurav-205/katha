import type { Sql, TransactionSql } from 'postgres';
import type { CheckClaim } from '@storybook/shared';

export const DRAFT_PROMPT_ID = 'chapter-draft.v1';
export const CHECK_PROMPT_ID = 'chapter-check.v1';
import { CLASSIC_V1 } from '@storybook/shared';

/** From the theme config (classic@1, the only pilot theme, TBD-04). */
export const DEFAULT_WORD_BUDGET = CLASSIC_V1.chapterWordBudget;
export const VOICE = CLASSIC_V1.voice;

export interface EpisodeContext {
  episodeId: string;
  projectId: string;
  title: string;
  summary: string;
  claims: (CheckClaim & { people: string[]; resolution: string | null })[];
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
