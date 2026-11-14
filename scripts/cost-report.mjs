// Cost report (M11): processing cost per book and per operation from jobs.cost_micros, for one month.
//   pnpm cost:report [YYYY-MM]          (default: current month; needs `supabase start` locally)
// For staging/production, run the same SQL in the Supabase SQL editor. Add provider bills by hand to compare.
import { spawnSync } from 'node:child_process';

const month = process.argv[2] ?? new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(month)) {
  console.error('Usage: pnpm cost:report YYYY-MM');
  process.exit(2);
}
const container = process.env.SUPABASE_DB_CONTAINER ?? 'supabase_db_katha';
const query = (sql) => {
  const r = spawnSync(
    'docker',
    ['exec', '-i', container, 'psql', '-U', 'postgres', '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim()
    ? r.stdout
        .trim()
        .split('\n')
        .map((l) => l.split('\t'))
    : [];
};
// `month` is validated above, so it is safe inside the SQL text.
const inMonth = (col) =>
  `${col} >= date '${month}-01' and ${col} < date '${month}-01' + interval '1 month'`;
const usd = (micros) => `$${(Number(micros) / 1e6).toFixed(4)}`;

const byOp =
  query(`select operation, coalesce(provider, '-'), coalesce(model, '-'), count(*), sum(cost_micros), count(*) filter (where status = 'failed')
  from public.jobs where ${inMonth('created_at')} group by 1, 2, 3 order by 5 desc, 4 desc;`);
const byBook = query(`select coalesce(p.title, '(no book)'), count(j.*), sum(j.cost_micros)
  from public.jobs j left join public.projects p on p.id = j.project_id where ${inMonth('j.created_at')} group by 1 order by 3 desc limit 20;`);
const books = Number(
  query(
    `select count(distinct project_id) from public.jobs where ${inMonth('created_at')} and project_id is not null;`,
  )[0]?.[0] ?? 0,
);
const total = byOp.reduce((n, r) => n + Number(r[4]), 0);

console.log(`# Processing cost report, ${month}\n`);
console.log(
  `Total recorded: ${usd(total)} across ${books} book(s); average per book ${usd(books ? total / books : 0)}.\n`,
);
console.log(
  '| Operation | Provider | Model | Jobs | Cost | Failed |\n| --- | --- | --- | --- | --- | --- |',
);
for (const [op, prov, model, n, cost, failed] of byOp)
  console.log(`| ${op} | ${prov} | ${model} | ${n} | ${usd(cost)} | ${failed} |`);
console.log('\n| Book | Jobs | Cost |\n| --- | --- | --- |');
for (const [title, n, cost] of byBook) console.log(`| ${title} | ${n} | ${usd(cost)} |`);
console.log(
  '\nNot included: infrastructure (Supabase, storage, hosting) and anything a provider bills that the job did not record. Paste the provider bills next to this table to compare.',
);
