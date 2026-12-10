import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: path.resolve(__dirname, '../src/mindcraft/public'),
    // Preserve settings_spec.json in src/mindcraft/public/
    emptyOutDir: false,
    assetsDir: 'ui-assets',
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'ui-assets/app.js',
        chunkFileNames: 'ui-assets/[name].js',
        assetFileNames: 'ui-assets/[name][extname]',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/assets': 'http://localhost:8080',
      '/socket.io': {
        target: 'http://localhost:8080',
        ws: true,
      },
    },
  },
});
