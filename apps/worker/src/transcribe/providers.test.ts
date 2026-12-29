import { describe, expect, it } from 'vitest';
import { costMicros } from '../ai/anthropic';
import { DeepgramTranscriber } from './deepgram';
import { SarvamTranscriber, sarvamLanguage } from './sarvam';

const req = {
  audio: new Uint8Array([1, 2, 3]),
  mimeType: 'audio/flac',
  language: 'en',
  hints: ['Meera', 'Manali'],
  durationMs: 40_000,
};

function fakeFetch(replies: unknown[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(replies.shift()), { status: 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe('SarvamTranscriber', () => {
  it('offsets segment times by chunk and sends names as keyterms', async () => {
    const { fn, calls } = fakeFetch([
      {
        transcript: 'a',
        language_code: 'en-IN',
        segments: [{ text: 'We met Meera', start: 1, end: 3 }],
      },
      {
        transcript: 'b',
        language_code: 'en-IN',
        segments: [{ text: 'in Manali', start: 0.5, end: 2 }],
      },
    ]);
    const t = new SarvamTranscriber('key', fn, async () => [
      new Uint8Array([1]),
      new Uint8Array([2]),
    ]);
    const r = await t.transcribe(req);
    expect(r.segments.map((s) => [s.startMs, s.endMs, s.text])).toEqual([
      [1000, 3000, 'We met Meera'],
      [25_500, 27_000, 'in Manali'],
    ]);
    expect(r.language).toBe('en-IN');
    expect(r.costMicros).toBeGreaterThan(0);
    const form = calls[0]!.init.body as FormData;
    expect(form.get('keyterms')).toBe('["Meera","Manali"]');
    expect(new Headers(calls[0]!.init.headers).get('api-subscription-key')).toBe('key');
  });

  it('maps project languages', () => {
    expect(sarvamLanguage('en')).toBe('en-IN');
    expect(sarvamLanguage('hinglish')).toBe('unknown');
  });

  it('fails on HTTP errors without echoing the body', async () => {
    const fn = (async () =>
      new Response('secret detail', { status: 500 })) as unknown as typeof fetch;
    const t = new SarvamTranscriber('key', fn, async () => [new Uint8Array([1])]);
    await expect(t.transcribe(req)).rejects.toThrow('HTTP 500');
  });
});

describe('DeepgramTranscriber', () => {
  it('opts out of training, marks low-confidence words, labels speakers', async () => {
    const { fn, calls } = fakeFetch([
      {
        metadata: { duration: 60 },
        results: {
          utterances: [
            {
              start: 0.2,
              end: 2.4,
              transcript: 'We went to Manali.',
              speaker: 0,
              words: [
                { word: 'we', punctuated_word: 'We', confidence: 0.99 },
                { word: 'manali', punctuated_word: 'Manali.', confidence: 0.41 },
              ],
            },
          ],
        },
      },
    ]);
    const r = await new DeepgramTranscriber('key', fn).transcribe(req);
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get('mip_opt_out')).toBe('true');
    expect(url.searchParams.getAll('keyterm')).toEqual(['Meera', 'Manali']);
    expect(r.segments).toEqual([
      {
        startMs: 200,
        endMs: 2400,
        speaker: 'speaker 1',
        text: 'We went to Manali.',
        uncertainWords: ['Manali'],
      },
    ]);
    expect(r.costMicros).toBe(6500);
  });
});

describe('Anthropic cost', () => {
  it('prices Opus 5.5 at $4/$20 per million tokens', () => {
    expect(costMicros('claude-opus-5-5', 1_000_000, 100_000)).toBe(6_000_000);
    expect(costMicros('unknown-model', 10, 10)).toBe(300);
  });
});

describe('transcription scoring', () => {
  it('computes WER and name accuracy', async () => {
    const { wer, nameScore } = await import('../../scripts/score-transcription');
    expect(wer('we went to Manali', 'we went to manali')).toBe(0);
    expect(wer('we went to Manali', 'we want to Manila')).toBe(0.5);
    expect(nameScore(['Manali', 'Meera'], 'Meera went to Manali', 'Mira went to Manali')).toEqual({
      expected: 2,
      right: 1,
    });
  });
});
