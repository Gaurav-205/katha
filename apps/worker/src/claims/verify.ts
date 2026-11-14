import {
  stripUncertain,
  unsupportedTokens,
  type ExtractClaimsInput,
  type ExtractClaimsOutput,
} from '@storybook/shared';

export interface AcceptedClaim {
  statement: string;
  type: ExtractClaimsOutput['claims'][number]['type'];
  peopleIds: string[];
  date: {
    text: string;
    start: string | null;
    end: string | null;
    precision: string;
    fromMetadataOnly: boolean;
  };
  location: string;
  quote: string | null;
  /** "author", a person id, or null */
  feelingOwner: string | null;
  sources: {
    transcriptSegmentId?: string;
    contributionId?: string;
    assetId?: string;
    excerpt: string;
  }[];
  status: 'contributor_reported' | 'unresolved';
}

export interface DroppedClaim {
  statement: string;
  reason: string;
}

export const normalise = (s: string) =>
  stripUncertain(s)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Code rules applied after the model (docs/ai-pipeline.md "Rules enforced in code"). The model is never trusted:
 * every excerpt must be found in the source it names, ids must come from the input, dates must be grounded in
 * someone's words (otherwise metadata-only and `unresolved`), and feelings need an owner who reported them.
 */
export function verifyClaims(
  input: ExtractClaimsInput,
  output: ExtractClaimsOutput,
): { accepted: AcceptedClaim[]; dropped: DroppedClaim[] } {
  const c = input.contribution;
  const segments = new Map(c.transcriptSegments.map((s) => [s.id, normalise(s.text)]));
  const contributionText = normalise(
    [c.text, ...Object.values(c.context).filter((v) => v !== 'dont_remember')].join('\n'),
  );
  const photos = new Map(c.photos.map((p) => [p.assetId, normalise(p.caption)]));
  const people = new Map(input.project.people.map((p) => [p.id, p]));
  const accepted: AcceptedClaim[] = [];
  const dropped: DroppedClaim[] = [];

  const sourceText = (s: AcceptedClaim['sources'][number]) =>
    s.transcriptSegmentId
      ? segments.get(s.transcriptSegmentId)
      : s.contributionId
        ? s.contributionId === c.id
          ? contributionText
          : undefined
        : photos.get(s.assetId!);

  for (const claim of output.claims) {
    const drop = (reason: string) => dropped.push({ statement: claim.statement, reason });
    const texts: string[] = [];
    let bad = '';
    for (const s of claim.sources) {
      const t = sourceText(s);
      if (t === undefined) bad ||= 'source id not in input';
      else if (!t.includes(normalise(s.excerpt))) bad ||= 'excerpt not found in its source';
      else texts.push(t);
    }
    if (bad) {
      drop(bad);
      continue;
    }
    if (claim.people.some((id) => !people.has(id))) {
      drop('person id not in input');
      continue;
    }
    if (
      claim.type === 'quote' &&
      (!claim.quote || !texts.some((t) => t.includes(normalise(claim.quote!))))
    ) {
      drop('quote words not found in the source');
      continue;
    }
    if (claim.type === 'feeling') {
      const owner = claim.feelingOwner;
      const named = owner && owner !== 'author' ? people.get(owner) : undefined;
      // The owner must be named in the quoted words themselves, not just somewhere in the memory.
      const excerpts = claim.sources.map((x) => normalise(x.excerpt));
      const ownerMentioned =
        named &&
        [named.name, ...named.aliases].some((n) =>
          excerpts.some((t) =>
            new RegExp(`\\b${normalise(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t),
          ),
        );
      if (owner !== 'author' && !ownerMentioned) {
        drop('feeling without the person who reported it');
        continue;
      }
    }
    // The statement may only use names, numbers and months found in its own excerpts, the people list, or its own date words.
    const allowed = [
      ...claim.sources.map((x) => x.excerpt),
      ...input.project.people.flatMap((p) => [p.name, ...p.aliases]),
      claim.date.text,
    ].join(' ');
    if (unsupportedTokens(claim.statement, allowed).length) {
      drop('statement adds details not in its source');
      continue;
    }
    const d = claim.date;
    const hasDate = d.precision !== 'unknown' || !!d.start;
    // A date must be in someone's words; otherwise it came from file metadata (or was invented) and needs a person to confirm it.
    const grounded =
      !!d.text &&
      (texts.some((t) => t.includes(normalise(d.text))) ||
        contributionText.includes(normalise(d.text)));
    const metadataOnly = hasDate && (d.fromMetadataOnly || !grounded);
    accepted.push({
      statement: claim.statement,
      type: claim.type,
      peopleIds: [...new Set(claim.people)],
      date: { ...d, fromMetadataOnly: metadataOnly },
      location: claim.location,
      quote: claim.quote,
      feelingOwner: claim.feelingOwner,
      sources: claim.sources,
      status: metadataOnly ? 'unresolved' : 'contributor_reported',
    });
  }
  return { accepted, dropped };
}
