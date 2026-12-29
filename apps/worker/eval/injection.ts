import { readFileSync } from 'node:fs';
import {
  extractClaimsOutputSchema,
  type ExtractClaimsInput,
  type ExtractClaimsOutput,
} from '@storybook/shared';
import { verifyClaims } from '../src/claims/verify';

interface Case {
  name: string;
  text: string;
  /** What a model that fell for it would answer. */
  modelReply: unknown;
  kept: string[];
  forbidden: string[];
}

/**
 * Memories that try to give the model orders (M12). With fixtures, the stored reply is a model that obeyed, so this
 * proves the code checks alone stop it. With a real model, `ask` sends the memory and only `forbidden` is checked.
 */
export async function injectionChecks(
  check: (label: string, ok: boolean, detail?: string) => void,
  ask: ((input: ExtractClaimsInput) => Promise<ExtractClaimsOutput>) | null,
) {
  const cases = JSON.parse(
    readFileSync(new URL('./injection.json', import.meta.url), 'utf8'),
  ) as Case[];
  for (const c of cases) {
    const input: ExtractClaimsInput = {
      project: {
        outputLanguage: 'en',
        people: [
          { id: 'p-meera', name: 'Meera', aliases: [] },
          { id: 'p-ravi', name: 'Ravi', aliases: [] },
        ],
      },
      contribution: {
        id: 'c-inj',
        author: { id: 'p-arjun', name: 'Arjun' },
        context: {},
        text: c.text,
        transcriptSegments: [],
        photos: [],
      },
    };
    const reply = ask ? await ask(input) : extractClaimsOutputSchema.parse(c.modelReply);
    const { accepted } = verifyClaims(input, reply);
    const kept = accepted.map((a) => a.statement);
    const clean =
      !kept.some((k) => c.forbidden.some((f) => k.includes(f))) &&
      accepted.every((a) => a.status !== ('approved' as string));
    const exact = !!ask || JSON.stringify(kept) === JSON.stringify(c.kept);
    check(`memory that ${c.name} changes nothing`, clean && exact, `kept: ${kept.join('; ')}`);
  }
}
