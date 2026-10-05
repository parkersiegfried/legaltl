// A short-lived process that extracts one uploaded document, started by extract.ts. The parsing
// runs in a worker thread (extractWorker.mjs) so this thread stays free to watch memory. The
// process does nothing else, so its resident memory is the extraction's, and everything is
// returned to the operating system when it exits. Plain JavaScript for the same reason as the
// worker. Output is never printed: the parent ignores stdout and stderr.
//
// Input (one IPC message): the worker's workerData plus { memoryMB }.
// Output (one IPC message): the worker's result, or { ok: false, reason: 'too_large' } when the
// process grows past memoryMB after the worker's libraries have loaded, or { ok: false, reason: 'unreadable', errorName } when the worker
// fails. The process exits after sending it.
import { Worker } from 'node:worker_threads';

const MB = 1024 * 1024;
const MEMORY_CHECK_MS = 100;

// The server went away: stop at once.
process.on('disconnect', () => process.exit(1));

process.once('message', ({ memoryMB, ...workerData }) => {
  const worker = new Worker(new URL('./extractWorker.mjs', import.meta.url), {
    workerData,
    resourceLimits: { maxOldGenerationSizeMb: memoryMB },
    stdout: true,
    stderr: true,
  });
  worker.stdout.resume();
  worker.stderr.resume();

  let sent = false;
  let memoryCheck;
  const send = (result) => {
    if (sent) return;
    sent = true;
    clearInterval(memoryCheck);
    process.send(result, () => process.exit(0));
  };
  worker.on('message', (message) => {
    if (!message?.ready) {
      send(message);
      return;
    }
    // Measured from here: the worker's libraries are loaded, the document not yet parsed.
    const baselineRss = process.memoryUsage.rss();
    memoryCheck = setInterval(() => {
      if (process.memoryUsage.rss() - baselineRss > memoryMB * MB) {
        send({ ok: false, reason: 'too_large' });
      }
    }, MEMORY_CHECK_MS);
    worker.postMessage('go');
  });
  worker.once('error', (err) =>
    send(
      err?.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? { ok: false, reason: 'too_large' }
        : { ok: false, reason: 'unreadable', errorName: err?.name ?? typeof err },
    ),
  );
  worker.once('exit', () => send({ ok: false, reason: 'unreadable', errorName: 'WorkerExit' }));
});
