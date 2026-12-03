import type {
  TranscribeRequest,
  TranscribeResult,
  Transcriber,
  TranscriptSegmentResult,
} from '@storybook/shared';
import { z } from 'zod';
import { splitFlac } from '../media/ffmpeg';

const MODEL = 'saaras:v4';
/** Sarvam's REST endpoint is for clips under 30 s; longer files go through its Batch API. */
const CHUNK_SECONDS = 25;
/** ₹0.49/min pay-as-you-go (docs/transcription-providers.md), stored in US$ micros like every job cost. */
// shortcut: fixed ₹84 per US$; read the real rate from the Sarvam invoice when running pnpm cost:report.
const MICROS_PER_SECOND = ((0.49 / 84) * 1e6) / 60;

const responseSchema = z.object({
  transcript: z.string(),
  language_code: z.string().nullable(),
  segments: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })).nullish(),
});

/** Project language (free text, default 'en') to Sarvam's BCP-47 code; anything else is auto-detected. */
export function sarvamLanguage(language: string): string {
  if (language === 'en') return 'en-IN';
  if (language === 'hi') return 'hi-IN';
  return 'unknown';
}

/** TBD-06 candidate. Uses saaras:v4 with segment timestamps and project names/places as keyterms. */
export class SarvamTranscriber implements Transcriber {
  readonly id = `sarvam/${MODEL}`;

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly split: (
      audio: Uint8Array,
      seconds: number,
    ) => Promise<Uint8Array[]> = splitFlac,
  ) {}

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const chunks = await this.split(req.audio, CHUNK_SECONDS);
    const segments: TranscriptSegmentResult[] = [];
    let detected: string | null = null;
    for (const [i, chunk] of chunks.entries()) {
      const offsetMs = i * CHUNK_SECONDS * 1000;
      const r = await this.send(chunk, req);
      detected ??= r.language_code;
      const parts = r.segments?.length
        ? r.segments
        : [{ text: r.transcript, start: 0, end: CHUNK_SECONDS }];
      for (const p of parts) {
        if (!p.text.trim()) continue;
        segments.push({
          startMs: offsetMs + Math.round(p.start * 1000),
          endMs: offsetMs + Math.round(p.end * 1000),
          text: p.text.trim(),
          uncertainWords: [], // Sarvam returns no per-word confidence
        });
      }
    }
    const seconds = (req.durationMs ?? chunks.length * CHUNK_SECONDS * 1000) / 1000;
    return {
      provider: 'sarvam',
      model: MODEL,
      language: detected ?? req.language,
      segments,
      costMicros: Math.round(seconds * MICROS_PER_SECOND),
    };
  }

  private async send(chunk: Uint8Array, req: TranscribeRequest) {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(chunk)], { type: 'audio/flac' }), 'speech.flac');
    form.set('model', MODEL);
    form.set('language_code', sarvamLanguage(req.language));
    form.set('timestamp_granularity', 'segment');
    if (req.hints.length) form.set('keyterms', JSON.stringify(req.hints.slice(0, 50)));
    const res = await this.fetchFn('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: { 'api-subscription-key': this.apiKey },
      body: form,
    });
    // 4xx other than 429 will not fix itself, but the runner's retry limit stops it; keep body out of logs.
    if (!res.ok) throw new Error(`sarvam transcription failed: HTTP ${res.status}`);
    return responseSchema.parse(await res.json());
  }
}
