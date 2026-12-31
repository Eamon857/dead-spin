import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist-client',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    port: 5178,
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:2688',
        ws: true,
      },
      '/health': 'http://127.0.0.1:2688',
      '/api': 'http://127.0.0.1:2688',
    },
  },
});
