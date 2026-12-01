import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// The Owner Dashboard is served by the cloud API from its own origin (session cookie __Host-, SameSite=Strict);
// the cloud host sets the Content-Security-Policy. In development, /v1 is proxied to a local cloud API.
export default defineConfig({
  plugins: [react()],
  base: '/app/', // served by the cloud API under /app (CloudHost.DashboardPath)
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  server: { proxy: { '/v1': { target: process.env.POS_CLOUD_URL ?? 'https://localhost:7443', changeOrigin: false, secure: false } } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
