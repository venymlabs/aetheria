import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5250,
    strictPort: true,
    // Never steal desktop focus — the preview tooling opens the page itself.
    open: false,
  },
  preview: { host: '127.0.0.1', port: 5250, strictPort: true },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 900 },
});
