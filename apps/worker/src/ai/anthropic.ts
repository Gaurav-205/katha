import Anthropic from '@anthropic-ai/sdk';
import type { TextModel, TextModelRequest, TextModelResult } from '@storybook/shared';
import { PermanentJobError } from '../handlers';

/** US$ per million tokens [input, output]; first-party API rates read 2026-12-03. */
const PRICES: Record<string, [number, number]> = {
  'claude-opus-5-5': [4, 20],
  'claude-opus-5': [5, 25],
  'claude-opus-4-8': [5, 25],
  'claude-sonnet-5-5': [2, 10],
  'claude-haiku-5-5': [0.1, 0.5],
};

export const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-5';

/** Cost in micro-dollars (1e-6 US$), the unit jobs.cost_micros stores. */
export function costMicros(model: string, inputTokens: number, outputTokens: number): number {
  // An unknown model counts at the highest rate we know, so the daily spending cap still works.
  const p = PRICES[model] ?? [5, 25];
  return Math.round(inputTokens * p[0] + outputTokens * p[1]);
}

/**
 * TBD-07: Claude via the official SDK. Thinking is always on for Opus 5.5 and counts against max_tokens,
 * so the request gets headroom above the prompt's output budget, and streams to avoid HTTP timeouts.
 * A refusal is permanent for that input: retrying the same memory would refuse again.
 */
export class AnthropicTextModel implements TextModel {
  private readonly client: Anthropic;

  constructor(
    private readonly model: string = DEFAULT_ANTHROPIC_MODEL,
    client?: Anthropic,
  ) {
    this.client = client ?? new Anthropic();
  }

  async complete(req: TextModelRequest): Promise<TextModelResult> {
    const msg = await this.client.beta.messages
      .stream({
        model: this.model,
        max_tokens: Math.max(req.maxTokens, 32000),
        output_config: { effort: 'high' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
      })
      .finalMessage();

    if (msg.stop_reason === 'refusal') {
      throw new PermanentJobError(
        `model declined (${req.promptId}): ${msg.stop_details?.category ?? 'no category'}`,
      );
    }
    const text = msg.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    const inputTokens =
      msg.usage.input_tokens +
      (msg.usage.cache_read_input_tokens ?? 0) +
      (msg.usage.cache_creation_input_tokens ?? 0);
    const outputTokens = msg.usage.output_tokens;
    return {
      provider: 'anthropic',
      model: msg.model,
      text,
      inputTokens,
      outputTokens,
      costMicros: costMicros(msg.model, inputTokens, outputTokens),
    };
  }
}
