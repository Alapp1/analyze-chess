import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { APP_TITLE } from '../core/src/app.ts';

// In development the API runs on the local server (bun run dev starts both).
export default defineConfig({
  plugins: [
    react(),
    { name: 'app-title', transformIndexHtml: (html) => html.replace('%APP_TITLE%', APP_TITLE) },
  ],
  server: {
    port: 5173,
    proxy: {
      '/api/events': { target: 'ws://127.0.0.1:4321', ws: true },
      '/api': 'http://127.0.0.1:4321',
    },
  },
});
