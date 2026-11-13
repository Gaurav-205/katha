import type { z } from 'zod';
import type { TextModel } from '@storybook/shared';
import { PermanentJobError } from '../handlers';
import { fillPrompt, type PromptFile } from './prompts';

export interface GenerationMeta {
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
}

const stripFences = (t: string) =>
  t
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

/**
 * Asks for JSON, parses, validates with zod. On a parse or validation failure retries once with the error
 * appended (docs/ai-pipeline.md), then fails the job permanently.
 */
export async function generateJson<T extends z.ZodTypeAny>(
  model: TextModel,
  prompt: PromptFile,
  input: unknown,
  schema: T,
  maxTokens: number,
): Promise<{ data: z.infer<T>; meta: GenerationMeta }> {
  const meta: GenerationMeta = {
    provider: '',
    model: '',
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
  };
  let user = fillPrompt(prompt.user, input);
  let lastError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await model.complete({ promptId: prompt.id, system: prompt.system, user, maxTokens });
    Object.assign(meta, { provider: r.provider, model: r.model });
    meta.inputTokens += r.inputTokens;
    meta.outputTokens += r.outputTokens;
    meta.costMicros += r.costMicros;
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFences(r.text));
    } catch {
      lastError = 'The reply was not valid JSON.';
      user = `${fillPrompt(prompt.user, input)}\n\nYour previous reply was rejected: ${lastError} Reply with JSON only.`;
      continue;
    }
    const v = schema.safeParse(parsed);
    if (v.success) return { data: v.data, meta };
    lastError = v.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    user = `${fillPrompt(prompt.user, input)}\n\nYour previous reply was rejected: ${lastError}. Reply with corrected JSON only.`;
  }
  throw new PermanentJobError(`model output failed validation twice: ${lastError}`);
}
