import { serve } from '@hono/node-server';
import postgres from 'postgres';
import { apiEnvSchema, parseEnv } from '@storybook/shared';
import { createApp } from './app';

const env = parseEnv(apiEnvSchema, process.env);
const sql = postgres(env.DATABASE_URL, { max: 5 });

const app = createApp({
  webOrigin: env.APP_BASE_URL,
  checkDb: async () => (await sql`select 1 as ok`).length === 1,
});

serve({ fetch: app.fetch, port: env.API_PORT, hostname: '0.0.0.0' }, (info) => {
  console.log(`api listening on http://127.0.0.1:${info.port}`);
});
