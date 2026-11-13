import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // .env lives at the repo root; only VITE_* names reach the browser.
  envDir: '../..',
  server: { port: 5173, strictPort: true },
});
