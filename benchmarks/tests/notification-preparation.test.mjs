import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { treeHash } from '../recovery/fingerprint.mjs';

test('notification authoring inputs differ only in transition evidence', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toast-preparation-'));
  const base = path.join(root, 'base');
  const payload = 'environment/payload';
  const recording = 'input/demo-flow.mp4';
  const provenancePath = payload + '/provenance.json';
  const transitionsPath = payload + '/input/transitions';
  const recordingOnly = path.join(root, 'recording-only');
  const withCrops = path.join(root, 'with-crops');
  const guidedCrops = path.join(root, 'guided-crops');
  const scanner = path.join(root, 'scanner');
  const prepare = fileURLToPath(new URL('../notifications/prepare.mjs', import.meta.url));
  const sha = contents => createHash('sha256').update(contents).digest('hex');
  const write = (parent, relative, content) => {
    const file = path.join(parent, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  const read = (parent, relative) => fs.readFileSync(path.join(parent, relative));

  try {
    const fixtureFiles = {
      videoSha256: [payload + '/' + recording, 'old recording'],
      appSha256: ['environment/demo/index.html', '<canvas></canvas>'],
      acceptanceContractSha256: [payload + '/acceptance-contract.json', '{}'],
      instructionSha256: ['instruction.md', 'Base instructions'],
      taskSha256: ['task.toml', 'name = "playwright-smart-vision/recording-crm"'],
      consumerLockSha256: [payload + '/package-lock.json', '{}'],
      tarballSha256: [payload + '/packages/library.tgz', 'same pinned package'],
    };
    const provenance = {};
    for (const [field, [relative, contents]] of Object.entries(fixtureFiles)) {
      write(base, relative, contents);
      provenance[field] = sha(contents);
    }
    write(base, 'tests/test.sh', 'node /app/.benchmark-verify.mjs');
    provenance.verifierInputsSha256 = treeHash(path.join(base, 'tests'));
    write(base, provenancePath, JSON.stringify(provenance));
    write(base, recording, 'old recording');

    const clip = 'same replacement recording';
    const image = 'event-0-frame-1.png';
    const frame = { image };
    write(root, 'toast-flow.mp4', clip);
    write(scanner, image, 'crop');
    write(scanner, 'review.html', 'review');
    write(scanner, 'transitions.json', JSON.stringify({
      source: { sha256: sha(clip) },
      events: [{ before: frame, start: frame, peak: frame, after: frame }],
    }));

    execFileSync(process.execPath, [prepare, base, recordingOnly, scanner, 'recording-only']);
    execFileSync(process.execPath, [prepare, base, withCrops, scanner]);
    execFileSync(process.execPath, [prepare, base, guidedCrops, scanner, 'guided-crops']);
    assert.equal(fs.existsSync(path.join(recordingOnly, transitionsPath)), false);
    assert.equal(read(withCrops, transitionsPath + '/' + image).toString(), 'crop');
    const { transitionEvidenceSha256, ...assisted } = JSON.parse(read(withCrops, provenancePath));
    assert.equal(transitionEvidenceSha256, treeHash(path.join(withCrops, transitionsPath)));
    assert.deepEqual(JSON.parse(read(recordingOnly, provenancePath)), assisted);
    assert.equal(read(recordingOnly, payload + '/' + recording).toString(), clip);
    const sharedFiles = task => fs.readdirSync(task, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(task, path.join(entry.parentPath, entry.name)))
      .filter(file => file !== provenancePath && !file.startsWith(transitionsPath + path.sep))
      .sort();
    assert.deepEqual(sharedFiles(recordingOnly), sharedFiles(withCrops));
    for (const file of sharedFiles(recordingOnly)) assert.deepEqual(read(recordingOnly, file), read(withCrops, file), file);
    const instructions = read(guidedCrops, 'instruction.md').toString();
    assert.ok(instructions.startsWith(read(withCrops, 'instruction.md').toString()));
    assert.match(instructions, /Open and visually inspect the actual before, start, peak, and after/);
    assert.match(instructions, /cite the\s+filenames and timestamps/);
    const { instructionSha256: guidedInstructions, ...guided } = JSON.parse(read(guidedCrops, provenancePath));
    assert.equal(guidedInstructions, sha(instructions));
    const passive = { ...assisted, transitionEvidenceSha256 };
    delete passive.instructionSha256;
    assert.deepEqual(guided, passive);
    assert.deepEqual(sharedFiles(guidedCrops), sharedFiles(withCrops));
    for (const file of sharedFiles(withCrops).filter(file => file !== 'instruction.md')) {
      assert.deepEqual(read(guidedCrops, file), read(withCrops, file), file);
    }
    assert.equal(treeHash(path.join(guidedCrops, transitionsPath)), transitionEvidenceSha256);

    const short = path.join(root, 'short-toast');
    execFileSync(process.execPath, [prepare, base, short, scanner, 'short-toast']);
    const brief = read(short, 'instruction.md').toString();
    assert.match(brief, /Select the 250 ms preset and verify it is active/);
    assert.match(brief, /visually inspect the actual before, start, peak, and after/);
    assert.match(brief, /intentionally deferred or uncertain/);
    assert.doesNotMatch(brief, /at the default duration|pollInterval|fps/i);
    const contract = read(short, payload + '/acceptance-contract.json');
    assert.deepEqual(contract, read(short, 'tests/acceptance-contract.json'));
    assert.deepEqual(contract, read(short, 'tests/expected-behavior.json'));
    const { id, required, optional } = JSON.parse(contract);
    assert.equal(id, 'canvas-notification-250ms');
    assert.deepEqual(required.map(r => r.id), ['open-fixture', 'short-preset', 'show-feedback']);
    assert.deepEqual(optional, []);
    const meta = JSON.parse(read(short, provenancePath));
    assert.equal(meta.instructionSha256, sha(brief));
    assert.equal(meta.acceptanceContractSha256, sha(contract));
    assert.equal(meta.verifierInputsSha256, treeHash(path.join(short, 'tests')));
    assert.equal(meta.transitionEvidenceSha256, transitionEvidenceSha256);
    assert.equal(meta.appSha256, guided.appSha256);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
