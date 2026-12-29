import { defineConfig, devices } from '@playwright/test';

// Needs local Supabase (`supabase start`) and .env. Starts `pnpm dev` unless it is already running.
export default defineConfig({
  testDir: './tests',
  // Several flows run at once and background jobs share one worker; give assertions room.
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // Recording tests replace getUserMedia with a Web Audio tone (see helpers.ts fakeMicrophone):
    // Chromium's own fake device hangs on macOS behind the system microphone permission.
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [
    { name: 'mobile-390', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      // API and worker together: uploads need the worker to check files.
      command: 'pnpm --parallel --filter @storybook/api --filter @storybook/worker dev',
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
    {
      // The built app: only builds carry the Content Security Policy (csp.spec.ts).
      command:
        'pnpm --filter @storybook/web exec vite build --outDir node_modules/.csp-test && pnpm --filter @storybook/web exec vite preview --outDir node_modules/.csp-test --host 127.0.0.1 --port 4173 --strictPort',
      cwd: '..',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: false,
    },
  ],
});
