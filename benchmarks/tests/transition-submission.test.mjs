import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { includeSubmissionEntry, submissionHash } from '../recording/transition-submission.mjs';

test('control staging strips generated reports and verification rejects payload changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'transition-submission-'));
  try {
    const submission = path.join(root, 'submission');
    const testFile = path.join(submission, 'tests', 'save.spec.ts');
    fs.mkdirSync(path.dirname(testFile), { recursive: true });
    fs.writeFileSync(testFile, 'original test\n');
    const frozenSubmissionSha256 = submissionHash(submission);
    fs.mkdirSync(path.join(submission, 'test-results'));
    fs.writeFileSync(path.join(submission, 'test-results', 'report.txt'), 'generated report\n');
    assert.equal(submissionHash(submission), frozenSubmissionSha256);
    const staged = path.join(root, 'staged');
    fs.cpSync(submission, staged, { recursive: true, filter: includeSubmissionEntry });

    const provenance = path.join(root, 'provenance.json');
    const evidence = path.join(root, 'submission-identity.json');
    fs.writeFileSync(provenance, JSON.stringify({ frozenSubmissionSha256 }));
    const script = fileURLToPath(new URL('../recording/transition-submission.mjs', import.meta.url));
    const verify = () => spawnSync(process.execPath, [script, staged, provenance, evidence], { encoding: 'utf8' });

    const intact = verify();
    assert.equal(intact.status, 0, intact.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(evidence, 'utf8')), {
      submissionSha256: frozenSubmissionSha256,
    });
    fs.unlinkSync(evidence);
    fs.mkdirSync(path.join(staged, 'test-results'));
    fs.writeFileSync(path.join(staged, 'test-results', 'unexpected.spec.ts'), 'added after preparation\n');
    assert.notEqual(verify().status, 0);
    fs.rmSync(path.join(staged, 'test-results'), { recursive: true });
    fs.writeFileSync(path.join(staged, 'tests', 'save.spec.ts'), 'changed test\n');
    const edited = verify();
    assert.notEqual(edited.status, 0);
    assert.match(edited.stderr, /Control submission changed before verification/);
    assert.equal(fs.existsSync(evidence), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
