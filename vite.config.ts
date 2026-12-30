import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The robot bridge (bridge/server.mjs) listens on :8090. Vite proxies it under
// /rosbridge so the browser only ever talks to the origin it was served from —
// that keeps the app working behind the preview proxy and in production.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/rosbridge': {
        target: 'ws://127.0.0.1:8090',
        ws: true,
        rewrite: (path) => path.replace(/^\/rosbridge/, ''),
      },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
