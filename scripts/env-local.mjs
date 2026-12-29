// Creates .env from .env.example, filling local values from `supabase status`.
// Never prints values. Refuses to overwrite an existing .env unless --force.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env') && !process.argv.includes('--force')) {
  console.error('.env already exists. Re-run with --force to replace it.');
  process.exit(1);
}

const status = Object.fromEntries(
  execFileSync('supabase', ['status', '-o', 'env'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .split('\n')
    .map((l) => l.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);

/** Same local database, signed in as one of the least-privilege roles (password from supabase/seed.sql). */
const asRole = (role) => {
  if (!status.DB_URL) return undefined;
  const u = new URL(status.DB_URL);
  u.username = role;
  u.password = 'katha-local-only';
  return u.toString();
};

const fill = {
  VITE_SUPABASE_URL: status.API_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
  SUPABASE_URL: status.API_URL,
  SUPABASE_SECRET_KEY: status.SECRET_KEY ?? status.SERVICE_ROLE_KEY,
  DATABASE_URL: status.DB_URL,
  API_DATABASE_URL: asRole('katha_api'),
  WORKER_DATABASE_URL: asRole('katha_worker'),
  STORAGE_ENDPOINT: status.STORAGE_S3_URL,
  STORAGE_REGION: status.S3_PROTOCOL_REGION,
  STORAGE_ACCESS_KEY_ID: status.S3_PROTOCOL_ACCESS_KEY_ID,
  STORAGE_SECRET_ACCESS_KEY: status.S3_PROTOCOL_ACCESS_KEY_SECRET,
};

const out = readFileSync('.env.example', 'utf8')
  .split('\n')
  .map((line) => {
    const m = line.match(/^([A-Z0-9_]+)=/);
    return m && fill[m[1]] ? `${m[1]}=${fill[m[1]]}` : line;
  })
  .join('\n');

writeFileSync('.env', out, { mode: 0o600 });
const missing = Object.entries(fill)
  .filter(([, v]) => !v)
  .map(([k]) => k);
console.log(
  `Wrote .env from .env.example.${missing.length ? ` Not found in supabase status: ${missing.join(', ')}` : ''}`,
);
