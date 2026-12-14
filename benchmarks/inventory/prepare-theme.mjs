// Build a standalone replay from the same archived scoped Inventory task as #173.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePreparedInputs } from '../negative-controls.mjs';
import { treeHash } from '../recovery/fingerprint.mjs';

const [seed, library, output, mode, replay] = process.argv.slice(2);
assert(seed && library && output && ['baseline', 'theme', 'regression'].includes(mode),
  'Usage: prepare-theme.mjs <below-final-positive> <core.tgz> <new-directory> <baseline|theme|regression> [submission]');
const payload = path.join(seed, 'environment/payload');
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
function replaceOnce(text, from, to) {
  assert.equal(text.split(from).length, 2, 'Expected one occurrence of ' + from);
  return text.replace(from, () => to);
}
validatePreparedInputs(seed, json(path.join(payload, 'provenance.json')));
const original = path.join(payload, 'submission');
const seedHash = treeHash(original);
assert.equal(seedHash, '3ac34b5d8e89045d38c61b80082faf0708013d90dd9f2e764fea9308631daaad', 'Unexpected archived submission');
const destination = path.join(fs.realpathSync(path.dirname(output)), path.basename(output));
for (const source of [seed, replay].filter(Boolean)) {
  assert(!destination.startsWith(fs.realpathSync(source) + path.sep), 'Keep generated files outside source data');
}

const fixed = replaceOnce(read(path.join(seed, 'environment/demo/index.html')),
  'Object.assign(inventoryWindow, randomWindowPosition(inventoryWindow.width, inventoryWindow.height));',
  'Object.assign(inventoryWindow, { x: 65, y: 55 });');
const gold = replaceOnce(replaceOnce(fixed,
  "inventoryWindow.width, height: 56 }, '#173454'", "inventoryWindow.width, height: 56 }, '#f9ce65'"),
  "label('Warehouse Inventory', 24, 29, 24, '#ffffff'", "label('Warehouse Inventory', 24, 29, 24, '#17283c'");
const pages = { baseline: fixed, theme: gold, regression: replaceOnce(gold, "stock: '24 units'", "stock: '0 units'") };

const lock = json(path.join(payload, 'package-lock.json'));
const metadata = JSON.parse(execFileSync('tar', ['-xOf', library, 'package/package.json'], { encoding: 'utf8' }));
assert.equal(metadata.name, '@rickcedwhat/playwright-smart-vision');
const locked = lock.packages['node_modules/' + metadata.name];
for (const key of ['dependencies', 'peerDependencies']) assert.deepEqual(metadata[key], locked[key]);
assert.equal(locked.resolved, 'file:packages/below-final.tgz');
const packed = fs.readFileSync(library);
locked.version = metadata.version;
locked.integrity = 'sha512-' + createHash('sha512').update(packed).digest('base64');

fs.mkdirSync(output);
const app = path.join(output, 'app');
const tests = path.join(output, 'tests');
fs.mkdirSync(path.join(app, 'packages'), { recursive: true });
fs.mkdirSync(tests);
fs.mkdirSync(path.join(output, 'logs'));
fs.writeFileSync(path.join(output, 'index.html'), pages[mode]);
fs.writeFileSync(path.join(app, 'packages/below-final.tgz'), packed);
write(path.join(app, 'package-lock.json'), lock);
for (const file of ['package.json', 'acceptance-contract.json', 'coverage.mjs', 'check-coverage.mjs']) {
  fs.copyFileSync(path.join(payload, file), path.join(app, file));
}
const include = file => !['test-results', 'playwright-report'].includes(path.basename(file));
const submission = path.join(app, 'submission');
const replayHash = replay ? treeHash(replay, include) : null;
fs.cpSync(replay || original, submission, { recursive: true, filter: include });
const spec = 'tests/inventory.spec.ts';
const migrated = replaceOnce(read(path.join(original, spec)), 'page, screen', 'page, vision')
  .replaceAll('= screen(', '= vision.screen(');
if (replay) assert.equal(read(path.join(submission, spec)), migrated, 'The theme trial must preserve the original test');
else fs.writeFileSync(path.join(submission, spec), migrated);
// Keep the frozen acceptance contract but use the current timestamp-aware Apply verifier.
const verifier = fileURLToPath(new URL('../recording-crm/tests/', import.meta.url));
for (const file of ['test.sh', 'verify.mjs', 'coverage.mjs', 'budget.mjs']) {
  fs.copyFileSync(path.join(verifier, file), path.join(tests, file));
}
fs.copyFileSync(path.join(payload, 'acceptance-contract.json'), path.join(tests, 'acceptance-contract.json'));
for (const [from, to] of [[payload, app], [path.join(seed, 'tests'), tests]]) {
  const file = 'playwright.config.mjs';
  fs.writeFileSync(path.join(to, file), replaceOnce(read(path.join(from, file)), 'http://demo:3456', 'http://127.0.0.1:3456'));
}
write(path.join(output, 'inputs.json'), {
  mode, seedHash, replayHash, core: metadata.version, integrity: locked.integrity,
  appSha256: createHash('sha256').update(pages[mode]).digest('hex'),
});
if (mode === 'regression') {
  fs.mkdirSync(path.join(output, 'logs/artifacts'));
  write(path.join(output, 'logs/artifacts/negative-control.json'), {
    id: 'inventory-theme-stock', requirementId: 'item-details',
    description: 'The gold theme shows 0 units for LT240 instead of 24 units.',
    testTitle: 'opens the filtered Label Tape details',
    errorIncludes: ['Element "units"', '24 units', 'Actual: "0 units"'],
  });
}
