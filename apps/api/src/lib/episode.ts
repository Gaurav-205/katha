import type { TransactionSql } from 'postgres';
import type { CheckClaim } from '@storybook/shared';

/** A chapter (episode of the APPROVED outline) with its approved claims and the people names, for server-side checks. */
export async function loadEpisodeForCheck(
  tx: TransactionSql,
  projectId: string,
  episodeId: string,
) {
  const [e] = await tx<{ id: string }[]>`
    select e.id from public.episodes e join public.outlines o on o.id = e.outline_id
     where e.id = ${episodeId} and e.project_id = ${projectId} and o.status = 'approved'`;
  if (!e) return null;
  const claims = await tx<CheckClaim[]>`
    select c.id, c.statement, c.type::text as type, c.date_text as "dateText", c.location, c.quote_text as "quoteText"
      from public.episode_items i join public.claims c on c.id = i.item_id
     where i.episode_id = ${episodeId} and i.item_type = 'claim' and c.status = 'approved'`;
  const people = await tx<
    { name: string; aliases: string[] }[]
  >`select display_name as name, aliases from public.people where project_id = ${projectId}`;
  return {
    claims: new Map(claims.map((c) => [c.id, c])),
    names: people.flatMap((p) => [p.name, ...p.aliases]),
  };
}
