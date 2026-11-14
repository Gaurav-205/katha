// Database tests: load the repo-root .env (values are never printed), and start each test file with an empty
// job queue, so jobs left by an earlier file are not picked up by this file's worker.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const envPath = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

if (process.env.DATABASE_URL) {
  const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
  await sql`update public.jobs set status = 'cancelled', lease_owner = null where status in ('queued', 'running')`;
  await sql.end();
}
