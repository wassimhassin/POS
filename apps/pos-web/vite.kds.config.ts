import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Phase 2.4D (doc 25): the kitchen display, a separate bundle served by the branch gateway under /kds/.
// The gateway sends the strict Content-Security-Policy header with every file (KdsApi.Csp).
export default defineConfig({
  root: 'kds',
  base: '/kds/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist-kds',
    emptyOutDir: true,
    sourcemap: false,
  },
});
