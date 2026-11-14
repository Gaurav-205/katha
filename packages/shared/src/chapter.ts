import { z } from 'zod';

/** Chapter contracts (docs/ai-pipeline.md `chapter.draft`, `chapter.check`) and the deterministic checks. */

export const PASSAGE_KINDS = ['narration', 'remembered_quote', 'perspective'] as const;

export const passageSchema = z.object({
  id: z.string().min(1).max(40),
  text: z.string().trim().min(1).max(4000),
  claimIds: z.array(z.string()).default([]),
  kind: z.enum(PASSAGE_KINDS).default('narration'),
});

export const chapterDraftOutputSchema = z.object({
  title: z.string().trim().min(1).max(80),
  passages: z.array(passageSchema).min(1).max(80),
  gaps: z
    .array(
      z.object({
        afterPassageId: z.string().nullable().default(null),
        question: z.string().max(300),
      }),
    )
    .default([]),
  wordCount: z.number().int().nonnegative().optional(),
});

export const chapterModelCheckSchema = z.object({
  issues: z
    .array(
      z.object({
        passageId: z.string(),
        unsupported: z.string().max(500),
        severity: z.enum(['high', 'medium', 'low']),
      }),
    )
    .default([]),
});

export const revisionSaveSchema = z.object({
  baseVersion: z.number().int().min(0),
  title: z.string().trim().min(1).max(80),
  passages: z.array(passageSchema).min(1).max(80),
});

export const revisionStatusSchema = z.object({
  to: z.enum(['in_review', 'approved']),
  version: z.number().int().positive(),
});

export const reviewSchema = z
  .object({
    targetType: z.enum(['chapter_revision']),
    targetId: z.uuid(),
    targetVersion: z.number().int().positive(),
    decision: z.enum(['approved', 'objected']),
    reason: z.string().trim().max(1000).default(''),
    sensitive: z.boolean().default(false),
  })
  .refine((v) => v.decision === 'approved' || v.reason.length > 0, {
    path: ['reason'],
    message: 'Tell the editor what is wrong.',
  });

export const commentSchema = z.object({
  targetType: z.enum(['chapter_revision']),
  targetId: z.uuid(),
  body: z.string().trim().min(1).max(2000),
});

export type Passage = z.infer<typeof passageSchema>;
export type ChapterDraftOutput = z.infer<typeof chapterDraftOutputSchema>;

export interface CheckClaim {
  id: string;
  statement: string;
  type: string;
  dateText: string;
  location: string;
  quoteText: string | null;
}

export interface CheckIssue {
  passageId: string;
  unsupported: string;
  severity: 'high' | 'medium' | 'low';
  rule: 'links' | 'names_numbers' | 'banned_word' | 'quote' | 'length' | 'model';
}

/** Words that may start a sentence or are generic, so they are not treated as names. */
const COMMON = new Set(
  'a an and as at after before but by for from he her his how i if in into it its later me my next not now of on once one our she so some soon that the their them then there these they this those to two us was we were what when where which while who with year years you your later first last also again everyone everybody nobody someone something'.split(
    ' ',
  ),
);
const MONTHS =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi;
/** Configurable banned patterns (ai-pipeline.md): weather and inner states need a source. */
export const BANNED_WORDS = [
  'rain',
  'raining',
  'rained',
  'rainy',
  'sunny',
  'sunshine',
  'snow',
  'storm',
  'stormy',
  'thunder',
  'lightning',
  'fog',
  'foggy',
  'mist',
  'drizzle',
  'breeze',
  'windy',
  'cloudy',
  'felt',
  'feel',
  'feeling',
  'thought',
  'realised',
  'realized',
  'heart',
  'tears',
  'cried',
  'nervous',
  'excited',
  'scared',
  'afraid',
  'happy',
  'sad',
  'angry',
  'loved',
  "couldn't help",
];

const norm = (s: string) =>
  s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');

/** Whole-word (not substring) match inside already-normalised text. */
export const containsWord = (haystackNormalised: string, w: string) =>
  new RegExp(
    `(^|[^a-z0-9])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`,
  ).test(haystackNormalised);

/**
 * Capitalised names, numbers and months in `text` that do not appear in `source` (the facts it must stay within).
 * Shared by the chapter checker and by claim extraction, so both use the same rule.
 */
export function unsupportedTokens(text: string, source: string): string[] {
  const src = norm(source);
  const tokens = new Set<string>();
  for (const m of text.matchAll(/\b[A-Z][a-zA-Z'’-]+\b/g))
    if (!COMMON.has(m[0].toLowerCase())) tokens.add(m[0].replace(/['’]s$/, ''));
  for (const m of text.matchAll(/\b\d[\d,.]*\b/g)) tokens.add(m[0]);
  for (const m of text.matchAll(MONTHS)) tokens.add(m[0]);
  return [...tokens].filter((t) => !containsWord(src, t));
}

/**
 * Deterministic chapter checks. Every passage must link to approved claims of its own episode; capitalised
 * names, numbers, months and years must appear in the linked claims or the people list; banned words need a
 * linked claim that contains them; quotation marks only in remembered_quote passages, with words from a quote claim.
 * Checks flag; they never certify truth: humans approve.
 */
export function checkChapter(
  passages: Passage[],
  episodeClaims: Map<string, CheckClaim>,
  peopleNames: string[],
  maxWords?: number,
): CheckIssue[] {
  const issues: CheckIssue[] = [];
  const peopleText = norm(peopleNames.join(' '));
  for (const p of passages) {
    const add = (unsupported: string, severity: CheckIssue['severity'], rule: CheckIssue['rule']) =>
      issues.push({ passageId: p.id, unsupported, severity, rule });
    const linked = p.claimIds
      .map((id) => episodeClaims.get(id))
      .filter((c): c is CheckClaim => !!c);
    if (p.claimIds.length === 0) add('This passage is not linked to any fact.', 'high', 'links');
    for (const id of p.claimIds)
      if (!episodeClaims.has(id))
        add(`Linked fact ${id} is not an approved fact of this chapter.`, 'high', 'links');
    const source = norm(
      linked
        .map((c) => [c.statement, c.dateText, c.location, c.quoteText ?? ''].join(' '))
        .join(' ') +
        ' ' +
        peopleText,
    );
    const has = (w: string) => containsWord(source, w);

    const text = p.text;
    for (const t of unsupportedTokens(text, source))
      add(`"${t}" is not in the linked facts.`, 'high', 'names_numbers');

    const low = norm(text);
    for (const w of BANNED_WORDS) {
      if (new RegExp(`\\b${w}\\b`).test(low) && !has(w))
        add(`"${w}" needs a fact that says it.`, 'high', 'banned_word');
    }
    const quoted = [...text.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]!);
    if (quoted.length && p.kind !== 'remembered_quote')
      add('Quotation marks are only for remembered quotes.', 'high', 'quote');
    if (p.kind === 'remembered_quote') {
      const quotes = linked
        .filter((c) => c.type === 'quote' && c.quoteText)
        .map((c) => norm(c.quoteText!));
      if (!quoted.length || quoted.some((q) => !quotes.some((src) => src.includes(norm(q)))))
        add('Quoted words must come from a remembered quote.', 'high', 'quote');
    }
  }
  if (maxWords) {
    // A ceiling, not a target: a short chapter is fine when the facts are thin.
    const words = passages.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0);
    if (words > maxWords * 1.15)
      issues.push({
        passageId: '',
        unsupported: `About ${words} words; the layout fits at most ${maxWords}.`,
        severity: 'low',
        rule: 'length',
      });
  }
  return issues;
}
