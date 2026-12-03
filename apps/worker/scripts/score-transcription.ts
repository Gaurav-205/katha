// TBD-06 test (docs/transcription-providers.md "How to test"): scores Sarvam and Deepgram on consented samples.
// Usage: SARVAM_API_KEY=... DEEPGRAM_API_KEY=... pnpm score:transcription <folder>
// The folder holds pairs `<name>.<audio ext>` + `<name>.txt` (hand-written correct transcript) and one
// `names.txt` (people, nicknames, places; one per line), used both as hints and for the name score.
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Transcriber } from '@storybook/shared';
import { toSpeechFlac } from '../src/media/ffmpeg';
import { DeepgramTranscriber } from '../src/transcribe/deepgram';
import { SarvamTranscriber } from '../src/transcribe/sarvam';

const words = (t: string) =>
  t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Word error rate: word-level edit distance divided by reference length. */
export function wer(reference: string, hypothesis: string): number {
  const r = words(reference);
  const h = words(hypothesis);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return r.length ? prev[h.length]! / r.length : 0;
}

/** Names from the list that appear in the reference, and how many of those the hypothesis spelled right. */
export function nameScore(names: string[], reference: string, hypothesis: string) {
  const has = (text: string, n: string) => words(text).join(' ').includes(words(n).join(' '));
  const expected = names.filter((n) => has(reference, n));
  return { expected: expected.length, right: expected.filter((n) => has(hypothesis, n)).length };
}

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: pnpm score:transcription <folder>');
  const names = readFileSync(join(dir, 'names.txt'), 'utf8')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const language = process.env.SAMPLE_LANGUAGE ?? 'en';
  const providers: Transcriber[] = [];
  if (process.env.SARVAM_API_KEY) providers.push(new SarvamTranscriber(process.env.SARVAM_API_KEY));
  if (process.env.DEEPGRAM_API_KEY)
    providers.push(new DeepgramTranscriber(process.env.DEEPGRAM_API_KEY));
  if (!providers.length) throw new Error('set SARVAM_API_KEY and/or DEEPGRAM_API_KEY');

  const samples = readdirSync(dir).filter((f) => !f.endsWith('.txt') && !f.startsWith('.'));
  const totals = new Map<
    string,
    { werSum: number; expected: number; right: number; cost: number }
  >();
  console.log('| Sample | Provider | WER | Names right |\n| --- | --- | --- | --- |');
  for (const file of samples) {
    const reference = readFileSync(
      join(dir, file.slice(0, -extname(file).length) + '.txt'),
      'utf8',
    );
    const audio = await toSpeechFlac(new Uint8Array(readFileSync(join(dir, file))));
    for (const p of providers) {
      const r = await p.transcribe({
        audio,
        mimeType: 'audio/flac',
        language,
        hints: names,
        durationMs: null,
      });
      const text = r.segments.map((s) => s.text).join(' ');
      const w = wer(reference, text);
      const n = nameScore(names, reference, text);
      const t = totals.get(p.id) ?? { werSum: 0, expected: 0, right: 0, cost: 0 };
      totals.set(p.id, {
        werSum: t.werSum + w,
        expected: t.expected + n.expected,
        right: t.right + n.right,
        cost: t.cost + r.costMicros,
      });
      console.log(`| ${file} | ${p.id} | ${(w * 100).toFixed(1)}% | ${n.right}/${n.expected} |`);
    }
  }
  console.log('\n| Provider | Mean WER | Names right | Cost (US$) |\n| --- | --- | --- | --- |');
  for (const [id, t] of totals) {
    console.log(
      `| ${id} | ${((t.werSum / samples.length) * 100).toFixed(1)}% | ${t.right}/${t.expected} | ${(t.cost / 1e6).toFixed(4)} |`,
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
