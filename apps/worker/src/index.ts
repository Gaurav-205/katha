import postgres from 'postgres';
import { MockTranscriber, parseEnv, workerEnvSchema } from '@storybook/shared';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { createQueue } from './queue';
import { handlers } from './handlers';
import { runOnce } from './runner';
import { closePdfBrowser } from './media/pdf';
import { SentenceMockTextModel } from './ai/sentence-mock';

const env = parseEnv(workerEnvSchema, process.env);
const sql = postgres(env.DATABASE_URL, { max: 3 });
const queue = createQueue(sql);
const store = s3StoreFromEnv(env);
// TBD-06: only the mock exists until a provider is chosen; add a case here per provider.
const transcriber = new MockTranscriber(env.TRANSCRIBE_MOCK_DELAY_MS);
// TBD-07: AnthropicTextModel comes after the founder reviews prompts/extract-claims.v1.md.
const textModel = new SentenceMockTextModel();
let stopping = false;

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    console.log(`${sig}: finishing current job, then exiting`);
    stopping = true;
  });
}

console.log(`worker ${env.WORKER_ID} started; operations: ${Object.keys(handlers).join(', ')}`);
while (!stopping) {
  try {
    const didWork = await runOnce({
      queue,
      sql,
      store,
      transcriber,
      textModel,
      handlers,
      workerId: env.WORKER_ID,
      leaseSeconds: env.WORKER_LEASE_SECONDS,
    });
    if (!didWork) await new Promise((r) => setTimeout(r, env.WORKER_POLL_MS));
  } catch (e) {
    console.error(`worker loop error: ${String(e)}`);
    await new Promise((r) => setTimeout(r, env.WORKER_POLL_MS * 5));
  }
}
await closePdfBrowser();
await sql.end();
