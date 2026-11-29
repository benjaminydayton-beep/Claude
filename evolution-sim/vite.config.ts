import { defineConfig } from 'vite';

export default defineConfig({
  server: { open: true, port: 5173 },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { main: 'index.html', gallery: 'gallery.html' } },
  },
});
