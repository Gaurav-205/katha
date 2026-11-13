/** Low-confidence words are wrapped as `[?word?]` in segment text (docs/ai-pipeline.md). */
const MARK = /\[\?(.+?)\?\]/g;

/** Wrap each uncertain word (first whole-word match per entry) in `[?…?]`. */
export function markUncertain(text: string, words: readonly string[]): string {
  let out = text;
  for (const w of words) {
    if (!w.trim()) continue;
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\w?])${escaped}(?![\\w?])`), `[?${w}?]`);
  }
  return out;
}

/** Text without the markers, for editing and for downstream use. */
export const stripUncertain = (text: string) => text.replace(MARK, '$1');

/** Split into plain and uncertain parts for display. */
export function uncertainParts(text: string): { text: string; uncertain: boolean }[] {
  const parts: { text: string; uncertain: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(MARK)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), uncertain: false });
    parts.push({ text: m[1]!, uncertain: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), uncertain: false });
  return parts;
}

export const formatClock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
