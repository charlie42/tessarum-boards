import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/boards/api': 'http://127.0.0.1:3100',
      '/boards/llms.txt': 'http://127.0.0.1:3100',
      '/boards/.well-known': 'http://127.0.0.1:3100',
      '/.well-known': 'http://127.0.0.1:3100',
      '/llms.txt': 'http://127.0.0.1:3100',
      '/images': 'http://127.0.0.1:3100',
      '/swipe/data': 'http://127.0.0.1:3100'
    }
  },
  build: {
    outDir: 'dist',
    assetsDir: 'boards-assets',
    sourcemap: false
  }
});
