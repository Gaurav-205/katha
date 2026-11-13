import { serve } from '@hono/node-server';
import postgres from 'postgres';
import { apiEnvSchema, ConsoleMailer, parseEnv } from '@storybook/shared';
import { s3StoreFromEnv } from '@storybook/shared/s3';
import { createApp } from './app';
import { supabaseTokenVerifier } from './lib/verify-token';

const env = parseEnv(apiEnvSchema, process.env);

const app = createApp({
  sql: postgres(env.DATABASE_URL, { max: 10 }),
  verifyToken: supabaseTokenVerifier(env.SUPABASE_URL),
  mailer: new ConsoleMailer(),
  store: s3StoreFromEnv(env),
  appBaseUrl: env.APP_BASE_URL,
  inviteTtlDays: env.INVITE_TTL_DAYS,
  textModelId: `${env.AI_TEXT_PROVIDER}/${env.AI_TEXT_MODEL || 'default'}`,
  log: console.log,
});

serve({ fetch: app.fetch, port: env.API_PORT, hostname: '0.0.0.0' }, (info) => {
  console.log(`api listening on http://127.0.0.1:${info.port}`);
});
