import type {
  TranscribeRequest,
  TranscribeResult,
  Transcriber,
  TranscriptSegmentResult,
} from '@storybook/shared';
import { z } from 'zod';

const MODEL = 'nova-3';
/** Words below this confidence are highlighted for the speaker to check. */
const UNCERTAIN_BELOW = 0.6;
/** US$/min: multilingual $0.0052 + keyterm prompting $0.0013 (docs/transcription-providers.md). */
const MICROS_PER_MINUTE = 5200;
const KEYTERM_MICROS_PER_MINUTE = 1300;

const responseSchema = z.object({
  metadata: z.object({ duration: z.number() }),
  results: z.object({
    utterances: z
      .array(
        z.object({
          start: z.number(),
          end: z.number(),
          transcript: z.string(),
          speaker: z.number().nullish(),
          words: z.array(
            z.object({
              word: z.string(),
              punctuated_word: z.string().nullish(),
              confidence: z.number(),
            }),
          ),
        }),
      )
      .default([]),
  }),
});

/** Project language to Deepgram's: English stays 'en'; everything else uses Nova-3 code-switching ('multi'). */
export function deepgramLanguage(language: string): string {
  return language === 'en' ? 'en' : 'multi';
}

/**
 * TBD-06 candidate. Always sends mip_opt_out=true so audio is not used for model training
 * (docs/transcription-providers.md: privacy is the deciding check).
 */
export class DeepgramTranscriber implements Transcriber {
  readonly id = `deepgram/${MODEL}`;

  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    const q = new URLSearchParams({
      model: MODEL,
      language: deepgramLanguage(req.language),
      utterances: 'true',
      smart_format: 'true',
      diarize_model: 'latest',
      mip_opt_out: 'true',
    });
    for (const h of req.hints) q.append('keyterm', h);
    const res = await this.fetchFn(`https://api.deepgram.com/v1/listen?${q}`, {
      method: 'POST',
      headers: { Authorization: `Token ${this.apiKey}`, 'Content-Type': req.mimeType },
      body: req.audio,
    });
    if (!res.ok) throw new Error(`deepgram transcription failed: HTTP ${res.status}`);
    const body = responseSchema.parse(await res.json());

    const segments: TranscriptSegmentResult[] = body.results.utterances
      .filter((u) => u.transcript.trim())
      .map((u) => ({
        startMs: Math.round(u.start * 1000),
        endMs: Math.round(u.end * 1000),
        speaker: u.speaker == null ? undefined : `speaker ${u.speaker + 1}`,
        text: u.transcript.trim(),
        uncertainWords: u.words
          .filter((w) => w.confidence < UNCERTAIN_BELOW)
          .map((w) => (w.punctuated_word ?? w.word).replace(/[.,!?;:]+$/, '')),
      }));
    const minutes = body.metadata.duration / 60;
    const perMinute = MICROS_PER_MINUTE + (req.hints.length ? KEYTERM_MICROS_PER_MINUTE : 0);
    return {
      provider: 'deepgram',
      model: MODEL,
      language: req.language,
      segments,
      costMicros: Math.round(minutes * perMinute),
    };
  }
}
