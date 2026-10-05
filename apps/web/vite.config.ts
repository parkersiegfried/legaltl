import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { parse } from 'yaml';
import { defineConfig } from 'vite';

// The API server's address comes from config/app.yaml so the dev proxy never drifts from it.
// (Full validation happens when the server starts.)
function apiServerUrl(): string {
  const raw: unknown = parse(
    readFileSync(new URL('../../config/app.yaml', import.meta.url), 'utf8'),
  );
  const server =
    typeof raw === 'object' && raw !== null && 'server' in raw ? (raw.server as unknown) : {};
  const port =
    typeof server === 'object' && server !== null && 'port' in server ? server.port : 8787;
  if (typeof port !== 'number') {
    throw new Error('config/app.yaml: server.port must be a number');
  }
  return `http://127.0.0.1:${port}`;
}

export default defineConfig({
  plugins: [react()],
  resolve: {
    // react-pdf imports the modern pdf.js build, which needs browsers from 2026 on (e.g.
    // Map.prototype.getOrInsertComputed). The legacy build carries polyfills in both the main
    // thread and its worker (lib/pdfWorker.ts loads the matching worker).
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { '/api': apiServerUrl() },
  },
});
