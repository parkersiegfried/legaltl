import './polyfills';
import { pdfjs } from 'react-pdf';

// The worker must come from the same pdfjs-dist version react-pdf uses (pinned in package.json).
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();
