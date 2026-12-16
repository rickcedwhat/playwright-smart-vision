import { setTimeout as delay } from 'node:timers/promises';

// Registry metadata and tarballs can reach different npm edges at different times.
// Budget ten minutes of sleep, in addition to npm's own request time.
export async function packWithRetry(pack, { registry, packageSpec }, sleep = delay) {
  const waits = [...Array(12).fill(5000), ...Array(36).fill(15000)];
  for (let attempt = 0; ; attempt++) {
    const result = pack();
    if (result.error) throw result.error;
    if (result.status === 0) return result.stdout;
    const wait = waits[attempt];
    if (!registry || !wait || !/\b(?:E404|ETARGET)\b/.test(result.stderr)) {
      throw new Error(`npm pack failed for ${packageSpec}: ${result.stderr}`);
    }
    console.error(`Waiting for ${packageSpec} on npm (attempt ${attempt + 1}/${waits.length + 1}, retry in ${wait / 1000}s).`);
    await sleep(wait);
  }
}
