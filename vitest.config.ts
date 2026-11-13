import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
          exclude: ['**/*.db.test.ts', '**/node_modules/**'],
        },
      },
      {
        // Needs local Supabase: `supabase start`. Runs files one at a time: they share one database.
        test: {
          name: 'db',
          include: ['**/*.db.test.ts'],
          setupFiles: ['./vitest.setup.ts'],
          exclude: ['**/node_modules/**'],
          fileParallelism: false,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
