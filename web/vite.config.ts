import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development the Curefund server (8794) serves /api, and proxies /api/v1 to TrueForge.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:8794', changeOrigin: false } } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 6000 },
});
