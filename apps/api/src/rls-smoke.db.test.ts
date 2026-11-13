import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

// The M0 SQL smoke test as an automated assertion (scripts/db-smoke.mjs checks every expected value).
it('SQL smoke test: RLS isolation, private drafts, blocked writes, queue, invalidation', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const run = spawnSync('node', ['scripts/db-smoke.mjs'], { cwd: root, encoding: 'utf8' });
  expect(run.stdout + run.stderr).toContain('smoke test passed');
  expect(run.status).toBe(0);
});
