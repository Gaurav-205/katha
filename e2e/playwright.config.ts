import { defineConfig, devices } from '@playwright/test';

// Needs local Supabase (`supabase start`) and .env. Starts `pnpm dev` unless it is already running.
export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'http://127.0.0.1:5173' },
  projects: [
    { name: 'mobile-390', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: 'pnpm --filter @storybook/api dev',
      cwd: '..',
      url: 'http://127.0.0.1:8787/health',
      reuseExistingServer: true,
    },
    {
      command: 'pnpm --filter @storybook/web dev',
      cwd: '..',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: true,
    },
  ],
});
