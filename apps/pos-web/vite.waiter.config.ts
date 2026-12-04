import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Phase 2.4E (doc 26): the waiter app, a separate bundle served by the branch gateway under /waiter/ (phones and
// tablets on the LAN). The gateway sends the strict Content-Security-Policy header with every file (WaiterApi.Csp).
export default defineConfig({
  root: 'waiter',
  base: '/waiter/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist-waiter',
    emptyOutDir: true,
    sourcemap: false,
  },
});
