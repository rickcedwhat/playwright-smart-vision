import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inspectCoverage } from './coverage.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(name, import.meta.url), 'utf8'));
try {
  const result = inspectCoverage(read('./acceptance-contract.json'), read('./submission/coverage.json'),
    fileURLToPath(new URL('./submission/', import.meta.url)));
  if (result.errors.length) {
    console.error(result.errors.join('\n'));
    process.exitCode = 1;
  } else {
    const counts = { claimed: 0, unmet: 0, unresolved: 0 };
    for (const row of result.requirements) counts[row.claimedStatus]++;
    console.log('Coverage manifest and evidence references are valid.', counts);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
