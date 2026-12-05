import fs from 'node:fs';
import path from 'node:path';

// Task preparation entry points share the generated payload and core build output.
// Fail fast rather than let another preparer consume partially written files.
export function withPreparationLock(repo, prepare) {
  const lock = path.join(repo, 'benchmarks/.prepared/preparation.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code === 'EEXIST') error.message = `Another preparation owns ${lock}; retry after it finishes. ${error.message}`;
    throw error;
  }
  try { return prepare(); }
  finally { fs.rmdirSync(lock); }
}

export function reserveDestination(destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.mkdirSync(destination); // EEXIST is intentional; never merge preparations.
}
