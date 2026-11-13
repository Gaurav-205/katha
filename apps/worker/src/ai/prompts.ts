import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface PromptFile {
  /** e.g. "extract-claims.v1": part of job idempotency keys and stored on outputs. */
  id: string;
  system: string;
  user: string;
}

/** Loads apps/worker/prompts/<id>.md, split into "## System" and "## User" sections. */
export function loadPrompt(id: string): PromptFile {
  const raw = readFileSync(
    fileURLToPath(new URL(`../../prompts/${id}.md`, import.meta.url)),
    'utf8',
  );
  const m = raw.match(/^## System\s*\n([\s\S]*?)\n## User\s*\n([\s\S]*)$/m);
  if (!m) throw new Error(`prompt ${id} needs "## System" and "## User" sections`);
  return { id, system: m[1]!.trim(), user: m[2]!.trim() };
}

export const fillPrompt = (template: string, input: unknown) =>
  template.replace('{{input}}', JSON.stringify(input));
