// Runs supabase/tests/rls_and_queue_smoke.sql inside the local db container and checks every expectation.
// Usage: pnpm db:smoke   (needs `supabase start`)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const container = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_katha';
// The SQL assumes empty jobs, editions and reviews tables. Clear it inside the script's own transaction (rolled back at the end).
const sql = readFileSync('supabase/tests/rls_and_queue_smoke.sql', 'utf8').replace(
  /^begin;$/m,
  'begin;\ndelete from public.jobs;\ndelete from public.device_units;\ndelete from public.orders;\ndelete from public.editions;\ndelete from public.reviews;',
);
const run = spawnSync(
  'docker',
  ['exec', '-i', container, 'psql', '-U', 'postgres', '-At', '-F', '|'],
  {
    input: sql,
    encoding: 'utf8',
  },
);
if (run.status !== 0 && !run.stdout) {
  console.error(
    `could not run psql in ${container}. Is \`supabase start\` running?\n${run.stderr}`,
  );
  process.exit(1);
}
// Expected ERROR lines (blocked writes) arrive on stderr.
const out = `${run.stdout}\n${run.stderr}`;

const rows = new Map(
  out
    .split('\n')
    .filter((l) => l.includes('|'))
    .map((l) => {
      const [label, ...vals] = l.split('|');
      return [label, vals];
    }),
);

// [label, expected first value]; labels come from the SQL file.
const checks = [
  ['B sees own draft (expect 1)', '1'],
  ['B sees own draft asset (expect 1)', '1'],
  ['A sees B draft (expect 0)', '0'],
  ['A sees B draft asset (expect 0)', '0'],
  ['A sees P1 (expect 1)', '1'],
  ['C sees projects (expect 1 = P2 only)', '1'],
  ['C sees P1 members (expect 1, own row only)', '1'],
  ['P1 title still', 'P1'],
  ['A sees submitted (expect 1)', '1'],
  ['A sees submitted asset (expect 1)', '1'],
  ['enqueue1', 'queued'],
  ['enqueue same key (idempotent)', 'queued'],
  ['credits after (expect 1)', '1'],
  ['jobs (expect 1)', '1'],
  ['claim again (expect none)', '0'],
  ['fail retry ->', 'queued'],
  ['final fail ->', 'failed'],
  ['credits refunded (expect 3)', '3'],
  ['reclaim after expired lease by w2', 'w2'],
  ['heartbeat by old worker (expect f)', 'f'],
  ['complete by w2 (expect t)', 't'],
  ['invalidated editions (expect 1)', '1'],
  ['edition status', 'invalidated'],
  ['review stale', 't'],
  ['unrelated target (expect 0)', '0'],
];

const failures = checks.filter(([label, want]) => rows.get(label)?.[0] !== want);
for (const [label, want] of failures)
  console.error(`FAIL ${label}: want ${want}, got ${rows.get(label)?.[0] ?? '(missing)'}`);
// The browser role has no write grant at all, so this fails before RLS is even asked (M12).
if (!/ERROR:\s+permission denied for table projects/.test(out))
  failures.push(['direct insert blocked']);
if (!/ERROR:\s+permission denied for function enqueue_job/.test(out))
  failures.push(['queue functions blocked']);
if (!/ERROR:\s+insufficient_credits/.test(out)) failures.push(['over-budget enqueue refused']);
console.log(
  failures.length
    ? `${failures.length} check(s) failed`
    : `smoke test passed: ${checks.length + 3} checks`,
);
process.exit(failures.length ? 1 : 0);
