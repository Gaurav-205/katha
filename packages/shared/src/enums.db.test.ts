import postgres from 'postgres';
import { afterAll, expect, it } from 'vitest';
import { SQL_ENUMS } from './enums';

const sql = postgres(
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:55322/postgres',
  { max: 1 },
);
afterAll(() => sql.end());

it('every SQL enum matches its TypeScript mirror exactly (values and order)', async () => {
  const rows = await sql<{ name: string; values: string[] }[]>`
    select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as values
      from pg_type t join pg_enum e on e.enumtypid = t.oid
      join pg_namespace n on n.oid = t.typnamespace
     where n.nspname = 'public'
     group by t.typname`;
  const fromDb = Object.fromEntries(rows.map((r) => [r.name, r.values]));
  const fromTs = Object.fromEntries(Object.entries(SQL_ENUMS).map(([k, v]) => [k, [...v]]));
  expect(fromTs).toEqual(fromDb);
});
