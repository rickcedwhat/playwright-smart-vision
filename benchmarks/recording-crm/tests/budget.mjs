import { spawnSync } from 'node:child_process';

// All verifier executions share this budget; no individual suite has a 70s cap.
export function createSuiteRunner(milliseconds, { now = () => performance.now(), spawn = spawnSync } = {}) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) throw new Error('Playwright execution budget must be positive.');
  const deadline = now() + milliseconds;
  return (command, args, options) => {
    const remaining = Math.floor(deadline - now());
    if (remaining <= 0) return { status: null, stdout: '', stderr: '', error: new Error('Shared Playwright execution budget exhausted before this run.') };
    return spawn(command, args, { ...options, timeout: remaining });
  };
}
