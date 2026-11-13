import type { TransactionSql } from 'postgres';

const STOP = new Set([
  'the',
  'and',
  'was',
  'were',
  'with',
  'that',
  'this',
  'for',
  'from',
  'into',
  'our',
  'his',
  'her',
  'their',
  'they',
  'when',
  'then',
  'had',
  'have',
  'has',
  'all',
  'met',
  'went',
]);
const MONTH_WORDS =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter|monsoon)\b/g;

/** Content words of a statement, without dates, so "met in August" and "met in September" compare equal. */
export function contentWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(MONTH_WORDS, ' ')
      .replace(/\b\d+\b/g, ' ')
      .split(/[^a-z']+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

export function similarity(a: string, b: string): number {
  const A = contentWords(a);
  const B = contentWords(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both);
}

export interface ClaimShape {
  statement: string;
  peopleIds: string[];
  dateStart: string | null;
  dateEnd: string | null;
  location: string;
}

const samePeople = (a: string[], b: string[]) =>
  a.length > 0 && a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Same people and much the same words: probably the same event told twice. */
export const sameEvent = (a: ClaimShape, b: ClaimShape) =>
  samePeople(a.peopleIds, b.peopleIds) && similarity(a.statement, b.statement) >= 0.5;

/** Accounts that cannot both be true: date ranges that do not overlap, or clearly different places. */
export function incompatible(a: ClaimShape, b: ClaimShape): 'date' | 'place' | null {
  if (
    a.dateStart &&
    a.dateEnd &&
    b.dateStart &&
    b.dateEnd &&
    (a.dateEnd < b.dateStart || b.dateEnd < a.dateStart)
  )
    return 'date';
  const la = a.location.trim().toLowerCase();
  const lb = b.location.trim().toLowerCase();
  if (la && lb && !la.includes(lb) && !lb.includes(la)) return 'place';
  return null;
}

function widerDate(a: string | null, b: string | null): string {
  const ya = a?.slice(0, 4);
  const yb = b?.slice(0, 4);
  if (!ya || !yb) return 'an approximate date';
  return ya === yb ? ya : `${[ya, yb].sort().join('–')}`;
}

/**
 * Deterministic conflict detection for one newly saved claim (docs/ai-pipeline.md "Conflicts and questions").
 * If another author's claim describes the same event incompatibly, the new claim's sources join the existing
 * claim, which becomes `disputed`, and each author gets one short, neutral question. Returns the claim id kept.
 */
export async function reconcileClaim(
  tx: TransactionSql,
  projectId: string,
  claimId: string,
  authorId: string,
): Promise<{ disputedWith?: string }> {
  const [mine] = await tx<(ClaimShape & { date_text: string })[]>`
    select c.statement, c.date_start::text as "dateStart", c.date_end::text as "dateEnd", c.location, c.date_text,
           coalesce(array(select person_id::text from public.claim_people where claim_id = c.id), '{}') as "peopleIds"
      from public.claims c where c.id = ${claimId}`;
  if (!mine || mine.peopleIds.length === 0) return {};
  const others = await tx<
    (ClaimShape & { id: string; date_text: string; author_id: string; author_name: string })[]
  >`
    select c.id, c.statement, c.date_start::text as "dateStart", c.date_end::text as "dateEnd", c.location, c.date_text,
           o.author_id, coalesce(nullif(pr.display_name, ''), 'Someone') as author_name,
           coalesce(array(select person_id::text from public.claim_people where claim_id = c.id), '{}') as "peopleIds"
      from public.claims c
      join public.contributions o on o.id = c.origin_contribution_id
      join public.profiles pr on pr.id = o.author_id
     where c.project_id = ${projectId} and c.id <> ${claimId} and c.type = 'event'
       and c.status in ('contributor_reported', 'corroborated', 'disputed') and o.author_id <> ${authorId}`;
  const match = others.find((o) => sameEvent(mine, o) && incompatible(mine, o));
  if (!match) return {};
  const kind = incompatible(mine, match)!;
  const [me] = await tx<
    { name: string }[]
  >`select coalesce(nullif(display_name, ''), 'You') as name from public.profiles where id = ${authorId}`;

  // Keep each account on its sources, then fold the new claim into the existing one.
  await tx`update public.claim_sources set account = ${tx.json({ dateText: match.date_text, dateStart: match.dateStart, dateEnd: match.dateEnd, location: match.location })}
            where claim_id = ${match.id} and account = '{}'::jsonb`;
  await tx`update public.claim_sources set claim_id = ${match.id},
            account = ${tx.json({ dateText: mine.date_text, dateStart: mine.dateStart, dateEnd: mine.dateEnd, location: mine.location })}
            where claim_id = ${claimId}`;
  await tx`delete from public.claims where id = ${claimId}`;
  await tx`update public.claims set status = 'disputed', version = version + 1 where id = ${match.id}`;

  const a = {
    name: match.author_name,
    value: kind === 'date' ? match.date_text || 'another date' : match.location,
  };
  const b = {
    name: me!.name,
    value: kind === 'date' ? mine.date_text || 'another date' : mine.location,
  };
  const text =
    kind === 'date'
      ? `${a.name} remembers this as ${a.value} and ${b.name} as ${b.value}. Which do you remember, or should the book say "${widerDate(match.dateStart, mine.dateStart)}"?`
      : `${a.name} remembers this at ${a.value} and ${b.name} at ${b.value}. Which do you remember, or should the book leave the place out?`;
  for (const askedTo of [match.author_id, authorId]) {
    await tx`
      insert into public.questions (project_id, claim_id, asked_to, text)
      select ${projectId}, ${match.id}, ${askedTo}, ${text}
       where not exists (select 1 from public.questions where claim_id = ${match.id} and asked_to = ${askedTo} and status = 'open')`;
  }
  return { disputedWith: match.id };
}
