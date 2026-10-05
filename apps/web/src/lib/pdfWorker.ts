import { pdfjs } from 'react-pdf';

// The legacy worker, matching the legacy pdf.js build that vite.config.ts aliases react-pdf to. It
// must come from the same pdfjs-dist version react-pdf uses (pinned in package.json).
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();
