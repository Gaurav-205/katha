// Builds the web app and checks the browser bundle contains no server-only secret (values are never printed).
//   pnpm check:bundle
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');
execFileSync('pnpm', ['--filter', '@storybook/web', 'build'], { stdio: 'ignore' });

const files = [];
const walk = (d) =>
  readdirSync(d).forEach((f) =>
    statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f)),
  );
walk('apps/web/dist');
const bundle = files.map((f) => readFileSync(f, 'latin1')).join('\n');

const SERVER_ONLY = [
  'SUPABASE_SECRET_KEY',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
  'ANTHROPIC_API_KEY',
  'TRANSCRIBE_API_KEY',
  'PAYMENT_WEBHOOK_SECRET',
];
const problems = [];
for (const name of SERVER_ONLY) {
  const value = process.env[name];
  if (value && value.length >= 8 && bundle.includes(value))
    problems.push(`${name} value found in the bundle`);
}
const dbPassword = process.env.DATABASE_URL?.match(/:\/\/[^:]+:([^@]+)@/)?.[1];
// The local default password is the word "postgres", which appears in library code; only check real passwords.
if (
  dbPassword &&
  dbPassword !== 'postgres' &&
  dbPassword.length >= 8 &&
  bundle.includes(dbPassword)
)
  problems.push('DATABASE_URL password found in the bundle');
// (supabase-js itself contains the text "sb_secret_" in a browser-safety check, so that prefix is not a signal; values are.)
for (const pattern of ['service_role', 'postgresql://', '@storybook/shared/s3', 'S3Client']) {
  if (bundle.includes(pattern)) problems.push(`"${pattern}" found in the bundle`);
}
console.log(`checked ${files.length} files, ${(bundle.length / 1024).toFixed(0)} KB`);
if (problems.length) {
  console.error(problems.map((p) => `FAIL ${p}`).join('\n'));
  process.exit(1);
}
console.log('OK: no server-only secrets or server modules in the browser bundle.');
