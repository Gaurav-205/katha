export interface TextModelRequest {
  /** Prompt file id, e.g. "extract-claims.v1". Lets the mock pick a fixture. */
  promptId: string;
  system: string;
  user: string;
  maxTokens: number;
}

export interface TextModelResult {
  provider: string;
  model: string;
  /** Raw text; callers must validate it with zod before use. */
  text: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

export interface TextModel {
  complete(req: TextModelRequest): Promise<TextModelResult>;
}

/**
 * Returns canned responses: a map keyed by promptId, or a function of the request (for per-input fixtures).
 * Unknown ids throw, so tests never pass by accident.
 */
export class MockTextModel implements TextModel {
  constructor(
    private readonly fixtures:
      Record<string, string> | ((req: TextModelRequest) => string | undefined) = {},
  ) {}

  async complete(req: TextModelRequest): Promise<TextModelResult> {
    const text =
      typeof this.fixtures === 'function' ? this.fixtures(req) : this.fixtures[req.promptId];
    if (text === undefined) throw new Error(`MockTextModel: no fixture for ${req.promptId}`);
    return {
      provider: 'mock',
      model: 'mock-text-1',
      text,
      inputTokens: 0,
      outputTokens: 0,
      costMicros: 0,
    };
  }
}
