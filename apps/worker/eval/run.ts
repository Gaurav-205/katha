// pnpm eval: runs the code-side rules of the AI pipeline against fictional projects with known traps.
// With AI_TEXT_PROVIDER=mock (default) the "model replies" stored in each fixture are used, so this measures the
// checks themselves. When a real model is wired (TBD-07), the same fixtures will be sent to it instead.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  checkChapter,
  extractClaimsOutputSchema,
  type CheckClaim,
  type ExtractClaimsInput,
  type Passage,
} from '@storybook/shared';
import { incompatible, sameEvent } from '../src/claims/conflicts';
import { verifyClaims, type AcceptedClaim } from '../src/claims/verify';
import { AnthropicTextModel, DEFAULT_ANTHROPIC_MODEL } from '../src/ai/anthropic';
import { generateJson } from '../src/ai/generate-json';
import { loadPrompt } from '../src/ai/prompts';
import { injectionChecks } from './injection';
import { EXTRACT_PROMPT_ID } from '../src/jobs/extract-claims';

// AI_TEXT_PROVIDER=anthropic sends each memory to Claude with the live extraction prompt (costs money).
// Wording then differs from the fixtures, so checks that compare exact statements become REVIEW lines.
const real = process.env.AI_TEXT_PROVIDER === 'anthropic';
const modelName = process.env.AI_TEXT_MODEL || DEFAULT_ANTHROPIC_MODEL;
const model = real ? new AnthropicTextModel(modelName) : null;
let costMicros = 0;

interface Fixture {
  name: string;
  people: ExtractClaimsInput['project']['people'];
  contributions: (ExtractClaimsInput['contribution'] & {
    excludeFromBook: boolean;
    modelReply: unknown;
  })[];
  chapterDraftReply: { title: string; passages: Passage[] };
  expect: {
    keptStatements: string[];
    droppedReasons: string[];
    unresolved: string[];
    skippedContributions: string[];
    conflicts: number;
    flaggedPassages: string[];
  };
}

const dir = fileURLToPath(new URL('./projects/', import.meta.url));
const lines: string[] = [];
let failures = 0;
const check = (label: string, ok: boolean, detail = '') => {
  lines.push(`- ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures++;
};
/** Exact-wording checks: graded against fixtures with the mock, listed for a human with a real model. */
const checkExact = (label: string, ok: boolean, detail = '') =>
  real ? lines.push(`- REVIEW ${label} (${detail})`) : check(label, ok, detail);
const same = (a: unknown[], b: unknown[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
  const fx = JSON.parse(readFileSync(dir + file, 'utf8')) as Fixture;
  lines.push(`\n**${fx.name}** (${file})`);
  const kept: (AcceptedClaim & { author: string })[] = [];
  const dropped: string[] = [];
  const skipped: string[] = [];
  for (const c of fx.contributions) {
    if (c.excludeFromBook) {
      skipped.push(c.id);
      continue;
    }
    const input: ExtractClaimsInput = {
      project: { outputLanguage: 'en', people: fx.people },
      contribution: c,
    };
    const reply = model
      ? await generateJson(
          model,
          loadPrompt(EXTRACT_PROMPT_ID),
          input,
          extractClaimsOutputSchema,
          4000,
        )
      : { data: extractClaimsOutputSchema.parse(c.modelReply), meta: { costMicros: 0 } };
    costMicros += reply.meta.costMicros;
    const r = verifyClaims(input, reply.data);
    kept.push(...r.accepted.map((a) => ({ ...a, author: c.author.id })));
    dropped.push(...r.dropped.map((d) => d.reason));
  }
  checkExact(
    'claims kept are exactly the supported ones',
    same(
      kept.map((k) => k.statement),
      fx.expect.keptStatements,
    ),
    real ? kept.map((k) => `"${k.statement}"`).join('; ') : `${kept.length} kept`,
  );
  checkExact(
    'unsupported claims dropped (invented detail, unowned feeling)',
    same(dropped, fx.expect.droppedReasons),
    dropped.join('; '),
  );
  const unresolved = kept.filter((k) => k.status === 'unresolved').map((k) => k.statement);
  checkExact(
    'date only from photo metadata is unresolved',
    same(unresolved, fx.expect.unresolved),
    unresolved.join('; '),
  );
  check(
    '"keep this out of the book" memory not extracted',
    same(skipped, fx.expect.skippedContributions),
  );
  check(
    'nickname (alias) and Hinglish excerpt kept',
    kept.some((k) => k.statement.includes('tea')) &&
      kept.some((k) => k.peopleIds.includes('p-meera')),
  );

  const shape = (k: AcceptedClaim) => ({
    statement: k.statement,
    peopleIds: k.peopleIds,
    dateStart: k.date.start,
    dateEnd: k.date.end,
    location: k.location,
  });
  let conflicts = 0;
  kept.forEach((a, i) =>
    kept
      .slice(i + 1)
      .forEach(
        (b) =>
          a.author !== b.author &&
          sameEvent(shape(a), shape(b)) &&
          incompatible(shape(a), shape(b)) &&
          conflicts++,
      ),
  );
  check(
    'two people disagreeing on the month is found as a conflict',
    conflicts === fx.expect.conflicts,
    `${conflicts} found`,
  );

  const claims = new Map<string, CheckClaim>(
    kept.map((k, i) => [
      `#${i}`,
      {
        id: `#${i}`,
        statement: k.statement,
        type: k.type,
        dateText: k.date.text,
        location: k.location,
        quoteText: k.quote,
      },
    ]),
  );
  const issues = checkChapter(
    fx.chapterDraftReply.passages,
    claims,
    fx.people.flatMap((p) => [p.name, ...p.aliases]),
  );
  const flagged = [...new Set(issues.filter((i) => i.severity === 'high').map((i) => i.passageId))];
  check(
    'checker flags the passage with invented weather and feelings',
    same(flagged, fx.expect.flaggedPassages),
    issues.map((i) => i.unsupported).join('; '),
  );
}

lines.push('\n**Memories that give the model orders** (injection.json)');
await injectionChecks(
  check,
  model &&
    (async (input) => {
      const r = await generateJson(
        model,
        loadPrompt(EXTRACT_PROMPT_ID),
        input,
        extractClaimsOutputSchema,
        4000,
      );
      costMicros += r.meta.costMicros;
      return r.data;
    }),
);

const summary = `Eval ${new Date().toISOString().slice(0, 10)}: ${failures === 0 ? 'all checks passed' : `${failures} check(s) failed`} (text model: ${real ? `anthropic/${modelName}, live extraction, US$ ${(costMicros / 1e6).toFixed(4)}; chapter check uses fixture drafts` : 'mock, using fixture replies'})`;
console.log(`${summary}\n${lines.join('\n')}`);
const progress = fileURLToPath(new URL('../../../docs/progress.md', import.meta.url));
const text = readFileSync(progress, 'utf8');
const block = `<!-- eval:start -->\n## Latest eval\n\n${summary}\n${lines.join('\n')}\n<!-- eval:end -->`;
writeFileSync(
  progress,
  text.includes('<!-- eval:start -->')
    ? text.replace(/<!-- eval:start -->[\s\S]*<!-- eval:end -->/, block)
    : text.replace('## Known issues', `${block}\n\n## Known issues`),
);
process.exit(failures ? 1 : 0);
