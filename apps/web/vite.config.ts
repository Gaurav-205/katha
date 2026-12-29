import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { cspPlugin } from './csp';

const envDir = '../..';

export default defineConfig(({ mode }) => ({
  plugins: [react(), cspPlugin(loadEnv(mode, envDir, 'VITE_'))],
  // .env lives at the repo root; only VITE_* names reach the browser.
  envDir,
  server: { port: 5173, strictPort: true },
}));
