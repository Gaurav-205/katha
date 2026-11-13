export interface TranscriptSegmentResult {
  startMs: number;
  endMs: number;
  speaker?: string;
  text: string;
  /** Words the provider was unsure about (shown highlighted for the speaker to check). */
  uncertainWords: string[];
}

export interface TranscribeRequest {
  audio: Uint8Array;
  mimeType: string;
  language: string;
  /** Names and places from the project, to help spelling (docs/ai-pipeline.md `transcribe`). */
  hints: string[];
  durationMs: number | null;
}

export interface TranscribeResult {
  provider: string;
  model: string;
  language: string;
  segments: TranscriptSegmentResult[];
  costMicros: number;
}

/** TBD-06: real provider chosen later; swap by TRANSCRIBE_PROVIDER only. */
export interface Transcriber {
  /** Stable "provider/model" id, part of the job idempotency key. */
  readonly id: string;
  transcribe(req: TranscribeRequest): Promise<TranscribeResult>;
}

/**
 * Deterministic fake: one segment per 4 seconds of audio. The first segment uses the first hint as an
 * "uncertain" word, so the highlight-and-correct flow can be tried without a real provider.
 */
export class MockTranscriber implements Transcriber {
  readonly id = 'mock/mock-transcriber-1';
  constructor(private readonly delayMs = 0) {}

  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const total = Math.max(1000, req.durationMs ?? 4000);
    const count = Math.ceil(total / 4000);
    const hint = req.hints[0];
    const segments = Array.from({ length: count }, (_, i) => {
      const startMs = i * 4000;
      const endMs = Math.min(total, startMs + 4000);
      const withHint = i === 0 && hint;
      return {
        startMs,
        endMs,
        text: withHint
          ? `Mock transcript, part ${i + 1} of ${count}, about ${hint}.`
          : `Mock transcript, part ${i + 1} of ${count}.`,
        uncertainWords: withHint ? [hint] : [],
      };
    });
    return {
      provider: 'mock',
      model: 'mock-transcriber-1',
      language: req.language,
      segments,
      costMicros: 0,
    };
  }
}
