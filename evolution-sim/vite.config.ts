import { defineConfig } from 'vite';

export default defineConfig({
  // relative asset paths, so the built game works from any folder or web address
  base: './',
  server: { open: true, port: 5173 },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: { main: 'index.html', gallery: 'gallery.html' } },
  },
});
