// Tesseract can reject language loading before it exposes a worker handle.
// Keep its worker inside a thread that PSV can always terminate.
import { parentPort, workerData } from 'node:worker_threads';
import { createWorker } from 'tesseract.js';

const worker = await new Promise((resolve, reject) => {
  createWorker(workerData, undefined, {
    langPath: '.',
    cacheMethod: 'readOnly',
    errorHandler: reject,
  }).then(resolve, reject);
});

parentPort.on('message', async args => {
  try {
    parentPort.postMessage(await worker.recognize(...args));
  } catch (error) {
    parentPort.postMessage(new Error(String(error)));
  }
});
parentPort.postMessage('ready');
