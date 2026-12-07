import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeHash } from '../recovery/fingerprint.mjs';

export const includeSubmissionEntry = file => !['test-results', 'playwright-report'].includes(path.basename(file));

export function submissionHash(directory) {
  return treeHash(directory, includeSubmissionEntry);
}

// Verify the actual control source before Apply or Playwright can change it.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [submission, provenanceFile, evidenceFile] = process.argv.slice(2);
  const expected = JSON.parse(fs.readFileSync(provenanceFile, 'utf8')).frozenSubmissionSha256;
  const submissionSha256 = treeHash(submission);
  assert.equal(submissionSha256, expected, 'Control submission changed before verification.');
  fs.writeFileSync(evidenceFile, JSON.stringify({ submissionSha256 }) + '\n');
}
