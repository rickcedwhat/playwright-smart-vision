export async function withOcrTimeout<T>(
  timeout: number,
  run: (signal: AbortSignal) => T | Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`timed out after ${timeout}ms`));
          controller.abort();
        }, timeout);
      }),
      run(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
