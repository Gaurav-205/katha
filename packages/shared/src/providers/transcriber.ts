export interface TranscriptSegmentResult {
  startMs: number;
  endMs: number;
  text: string;
  /** Words the provider was unsure about (shown highlighted in M3). */
  uncertainWords: string[];
}

export interface TranscribeRequest {
  audio: Uint8Array;
  mimeType: string;
  language: string;
  /** Names and places from the project, to help spelling. */
  hints: string[];
}

export interface TranscribeResult {
  provider: string;
  model: string;
  language: string;
  segments: TranscriptSegmentResult[];
  costMicros: number;
}

export interface Transcriber {
  transcribe(req: TranscribeRequest): Promise<TranscribeResult>;
}

/** Deterministic fake: one segment per call, so tests are stable. */
export class MockTranscriber implements Transcriber {
  async transcribe(req: TranscribeRequest): Promise<TranscribeResult> {
    return {
      provider: 'mock',
      model: 'mock-transcriber-1',
      language: req.language,
      segments: [
        {
          startMs: 0,
          endMs: 5000,
          text: `[mock transcript of ${req.audio.byteLength} bytes]`,
          uncertainWords: [],
        },
      ],
      costMicros: 0,
    };
  }
}
