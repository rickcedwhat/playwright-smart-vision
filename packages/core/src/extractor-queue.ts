// A fixture shares one mutable extractor across bindings. Keep each load+read
// transaction together, without holding the queue while screen handlers run.
const queues = new WeakMap<object, Promise<void>>();

export async function withExtractorFrame<T>(extractor: object, read: () => Promise<T>): Promise<T> {
  const previous = queues.get(extractor) ?? Promise.resolve();
  const next = previous.then(read);
  const tail = next.then(() => undefined, () => undefined);
  queues.set(extractor, tail);
  try { return await next; }
  finally { if (queues.get(extractor) === tail) queues.delete(extractor); }
}
