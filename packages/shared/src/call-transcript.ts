import { z } from 'zod';

/** Turns a call transcript into each person's own words. Pure functions; nothing here is stored or logged. */

export interface CallTurn {
  speaker: string;
  text: string;
}
export interface ParsedCall {
  /** In speaking order; one person's back-to-back lines are joined. */
  turns: CallTurn[];
  /** Everyone who spoke, in order of first words. */
  speakers: { name: string; words: number }[];
  /** Lines nobody's name is on. They are left out and counted, never given to whoever spoke before. */
  unnamed: string[];
}

/** Two hours of talk is about 150 KB; subtitle files repeat times and names. */
export const MAX_TRANSCRIPT_CHARS = 600_000;
/** Long enough for a few stories, short enough to check on a phone and for fact extraction. */
export const DRAFT_CHARS = 6_000;

const CUE_TIME = /^(?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->/;
const LEADING_TIME = /^[[(]?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?[\])]?\s*[-–]?\s*/;
/** "Meera Shah: text". A name is short, starts with a letter and has no sentence punctuation. */
const NAMED = /^(\p{L}[^:?!,;"“”<>]{0,59}?)\s*:\s+(\S.*)$/u;
// Tag patterns stop at the next "<"; without that, a file full of "<" takes hours to read.
const VOICE_TAG = /<v(?:\.[^\s<>]*)?\s([^<>]+)>/g;

const clean = (s: string) =>
  s
    .replace(/<[^<>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

type Line = { speaker: string | null; text: string };

function named(line: string): Line {
  const m = NAMED.exec(line);
  return m ? { speaker: clean(m[1]!), text: clean(m[2]!) } : { speaker: null, text: clean(line) };
}

/** WebVTT and SRT: blocks separated by blank lines, each with a time line and then the words. */
function readCues(blocks: string[][]): Line[] {
  const out: Line[] = [];
  for (const block of blocks) {
    const at = block.findIndex((l) => CUE_TIME.test(l.trim()));
    if (at < 0) continue; // header, NOTE, STYLE
    const lines: Line[] = [];
    for (const raw of block.slice(at + 1)) {
      const tags = [...raw.matchAll(VOICE_TAG)];
      if (tags.length) {
        const before = clean(raw.slice(0, tags[0]!.index));
        if (before) lines.push({ speaker: null, text: before });
        tags.forEach((t, i) =>
          lines.push({
            speaker: clean(t[1]!),
            text: clean(raw.slice(t.index + t[0].length, tags[i + 1]?.index)),
          }),
        );
        continue;
      }
      const line = named(raw.trim());
      // A cue's second line is the same person still talking; a new cue starts fresh.
      if (!line.speaker && lines.at(-1)?.speaker) lines.at(-1)!.text += ` ${line.text}`;
      else lines.push(line);
    }
    out.push(...lines);
  }
  return out;
}

/** "Name: words", with or without a time in front. A line that wraps continues; after a gap it needs a name. */
function readPlain(blocks: string[][]): Line[] {
  const out: Line[] = [];
  for (const block of blocks)
    block.forEach((raw, i) => {
      const line = named(raw.trim().replace(LEADING_TIME, ''));
      if (!line.speaker && i > 0 && out.at(-1)?.speaker) out.at(-1)!.text += ` ${line.text}`;
      else out.push(line);
    });
  return out;
}

export function parseCallTranscript(input: string): ParsedCall {
  const blocks = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((b) => b.split('\n').filter((l) => l.trim()))
    .filter((b) => b.length);
  const isCues = blocks.some((b) => b.some((l) => CUE_TIME.test(l.trim())));
  const lines = (isCues ? readCues(blocks) : readPlain(blocks)).filter((l) => l.text);

  const turns: CallTurn[] = [];
  const unnamed: string[] = [];
  const words = new Map<string, number>();
  let last: string | null = null;
  for (const { speaker, text } of lines) {
    if (!speaker) unnamed.push(text);
    else {
      if (speaker === last) turns.at(-1)!.text += ` ${text}`;
      else turns.push({ speaker, text });
      words.set(speaker, (words.get(speaker) ?? 0) + text.split(' ').length);
    }
    last = speaker;
  }
  return { turns, speakers: [...words].map(([name, n]) => ({ name, words: n })), unnamed };
}

/** Cuts one long turn, at the end of a sentence if there is one, else between words. */
function cut(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const sentence = Math.max(...['. ', '? ', '! ', '। '].map((e) => head.lastIndexOf(e)));
    const space = head.lastIndexOf(' ');
    const at = sentence > max / 2 ? sentence + 1 : space > 0 ? space : max;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Joins one person's turns into drafts of at most `max` characters, split between turns wherever possible. */
export function toDrafts(texts: string[], max = DRAFT_CHARS): string[] {
  const drafts: string[] = [];
  for (const piece of texts.flatMap((t) => cut(t, max))) {
    const current = drafts.at(-1);
    if (current !== undefined && current.length + 2 + piece.length <= max)
      drafts[drafts.length - 1] = `${current}\n\n${piece}`;
    else drafts.push(piece);
  }
  return drafts;
}

export const callImportSchema = z.object({
  transcript: z
    .string()
    .min(1, 'Paste the transcript')
    .max(MAX_TRANSCRIPT_CHARS, 'This transcript is too long for one import'),
  /** Who each name in the transcript is. Null = leave their words out. Every speaker needs an answer. */
  speakers: z
    .array(z.object({ name: z.string().min(1).max(60), userId: z.uuid().nullable() }))
    .min(1)
    .max(100),
  consentConfirmed: z.literal(true, {
    error: 'Confirm that everyone on the call agreed to be recorded',
  }),
  version: z.number().int().positive(),
});
