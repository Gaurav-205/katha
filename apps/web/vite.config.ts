import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { cspPlugin } from './csp';
import { unusedCssPlugin } from './unused-css';

const envDir = '../..';

export default defineConfig(({ mode }) => ({
  plugins: [react(), cspPlugin(loadEnv(mode, envDir, 'VITE_')), unusedCssPlugin()],
  // .env lives at the repo root; only VITE_* names reach the browser.
  envDir,
  // Fonts stay separate files, so a page downloads only the ones it uses.
  build: { assetsInlineLimit: (file: string) => (file.endsWith('.woff2') ? false : undefined) },
  server: { port: 5173, strictPort: true },
}));
