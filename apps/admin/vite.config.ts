import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// La app se sirve desde /admin/ en el mismo servidor de OpenFactory.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  server: { proxy: { '/api': 'http://127.0.0.1:8080', '/df-api-docs-ui': 'http://127.0.0.1:8080' } },
});
