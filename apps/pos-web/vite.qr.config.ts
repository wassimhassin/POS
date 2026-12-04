import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Phase 2.4F (doc 27): the customer QR ordering page, a separate bundle served by the cloud under /q/ (public HTTPS).
// The cloud sends the strict Content-Security-Policy header with every file (CloudHost.UseDashboard).
export default defineConfig({
  root: 'qr',
  base: '/q/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist-qr',
    emptyOutDir: true,
    sourcemap: false,
  },
});
