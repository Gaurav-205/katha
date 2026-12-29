import postgres from 'postgres';
import { MockTranscriber, parseEnv, workerEnvSchema, type Transcriber } from '@storybook/shared';
import { SarvamTranscriber } from './transcribe/sarvam';
import { DeepgramTranscriber } from './transcribe/deepgram';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { createQueue } from './queue';
import { handlers } from './handlers';
import { runOnce } from './runner';
import { sweep } from './sweep';
import { closePdfBrowser } from './media/pdf';
import { SentenceMockTextModel } from './ai/sentence-mock';
import { AnthropicTextModel, DEFAULT_ANTHROPIC_MODEL } from './ai/anthropic';

const env = parseEnv(workerEnvSchema, process.env);
const sql = postgres(env.WORKER_DATABASE_URL || env.DATABASE_URL, { max: 3 });
const queue = createQueue(sql);
const store = s3StoreFromEnv(env);
// TBD-06: Sarvam and Deepgram are both built so they can be scored on real samples before one is chosen.
const transcriber: Transcriber =
  env.TRANSCRIBE_PROVIDER === 'sarvam'
    ? new SarvamTranscriber(env.TRANSCRIBE_API_KEY)
    : env.TRANSCRIBE_PROVIDER === 'deepgram'
      ? new DeepgramTranscriber(env.TRANSCRIBE_API_KEY)
      : new MockTranscriber(env.TRANSCRIBE_MOCK_DELAY_MS);
// TBD-07: Claude when AI_TEXT_PROVIDER=anthropic; the sentence mock otherwise.
const textModel =
  env.AI_TEXT_PROVIDER === 'anthropic'
    ? new AnthropicTextModel(env.AI_TEXT_MODEL || DEFAULT_ANTHROPIC_MODEL)
    : new SentenceMockTextModel();
let stopping = false;
let nextSweep = 0;

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    console.log(`${sig}: finishing current job, then exiting`);
    stopping = true;
  });
}

console.log(`worker ${env.WORKER_ID} started; operations: ${Object.keys(handlers).join(', ')}`);
while (!stopping) {
  try {
    if (Date.now() >= nextSweep) {
      nextSweep = Date.now() + 60_000;
      await sweep(sql, queue);
    }
    const didWork = await runOnce({
      queue,
      sql,
      store,
      transcriber,
      textModel,
      handlers,
      workerId: env.WORKER_ID,
      leaseSeconds: env.WORKER_LEASE_SECONDS,
      aiDailyCapMicros: env.AI_DAILY_CAP_MICROS,
    });
    if (!didWork) await new Promise((r) => setTimeout(r, env.WORKER_POLL_MS));
  } catch (e) {
    console.error(`worker loop error: ${String(e)}`);
    await new Promise((r) => setTimeout(r, env.WORKER_POLL_MS * 5));
  }
}
await closePdfBrowser();
await sql.end();
