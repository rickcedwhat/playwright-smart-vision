import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { treeHash } from './recovery/fingerprint.mjs';
import { validatePreparedInputs } from './negative-controls.mjs';

const [base, output] = process.argv.slice(2);
if (!base || !output) throw new Error('Usage: prepare-inventory.mjs <prepared plain guidance task> <new task>');
const benchmarks = fs.realpathSync(fileURLToPath(new URL('.', import.meta.url)));
const root = path.join(benchmarks, '.prepared');
const destination = path.resolve(output);
if (fs.realpathSync(root) !== root || path.dirname(destination) !== root) {
  throw new Error('Output must be a new child of benchmarks/.prepared.');
}
const source = fs.realpathSync(base);
if (destination.startsWith(source + path.sep)) throw new Error('Output must be outside the source task.');
treeHash(source);
const provenancePath = 'environment/payload/provenance.json';
const provenance = JSON.parse(fs.readFileSync(path.join(source, provenancePath)));
validatePreparedInputs(source, provenance);
fs.mkdirSync(destination);
fs.cpSync(source, destination, { recursive: true });
const payload = path.join(destination, 'environment/payload');
const recording = path.join(benchmarks, 'inventory/demo-flow.mp4');
const contractFile = path.join(benchmarks, 'inventory/contract.json');
const contract = JSON.parse(fs.readFileSync(contractFile));
for (const folder of [payload, destination, path.join(destination, 'tests')]) {
  fs.copyFileSync(contractFile, path.join(folder, 'acceptance-contract.json'));
}
fs.copyFileSync(contractFile, path.join(destination, 'tests/expected-behavior.json'));
for (const folder of [payload, destination]) {
  fs.copyFileSync(recording, path.join(folder, 'input/demo-flow.mp4'));
}
const demo = path.join(destination, 'environment/demo/index.html');
fs.copyFileSync(path.join(benchmarks, '../packages/demo-app/index.html'), demo);
const submission = path.join(payload, 'submission');
fs.rmSync(submission, { recursive: true, force: true });
for (const child of ['screens', 'tests']) fs.mkdirSync(path.join(submission, child), { recursive: true });
fs.writeFileSync(path.join(submission, 'coverage.json'), JSON.stringify({
  schemaVersion: 1,
  contractId: contract.id,
  revision: contract.revision,
  requirements: contract.required.map(({ id }) => ({ id, status: 'unresolved', evidence: [] })),
}, null, 2) + '\n');
fs.copyFileSync(path.join(destination, 'tests/coverage.mjs'), path.join(payload, 'coverage.mjs'));
fs.copyFileSync(path.join(benchmarks, 'recovery/check-coverage.mjs'), path.join(payload, 'check-coverage.mjs'));
const instruction = path.join(destination, 'instruction.md');
fs.writeFileSync(instruction, `Author a Playwright Smart Vision test from /app/input/demo-flow.mp4 and /app/acceptance-contract.json. The app is a canvas desktop at http://demo:3456/. Start with the empty submission screen and test directories. Follow /app/AGENTS.md and use the installed library, README and public types.

Use only visible UI pixels and ordinary user input. Do not inspect demo source, DOM internals or hidden state. Runtime actions must use visual targets rather than fixed screen coordinates. The inventory window moves between launches. Capture actual reference images, use Detect or reviewed boxes, write canonical first-pass definitions and validate Apply. Use ordinary assertions and the actual selected dropdown value, and check all required observations.

Save submission/AUTHORING-REPORT.md with choices, runs and gaps. Update submission/coverage.json with claimed, unmet or unresolved statuses and evidence paths relative to submission. Run node /app/check-coverage.mjs and fix any errors. If product intent is unclear, ask using node /app/ask-user.mjs with a JSON question on stdin. Do not invent answers.
`);
const toml = path.join(destination, 'task.toml');
const task = fs.readFileSync(toml, 'utf8')
  .replace('artifacts = [', 'artifacts = [\n  { source = "/app/input/demo-flow.mp4", destination = "input/demo-flow.mp4" },')
  .replaceAll('supervised-installed-guidance', 'supervised-inventory')
  .replace('playwright-smart-vision/recording-crm', 'playwright-smart-vision/inventory')
  .replace('Author maintainable visual tests from a CRM recording', 'Author maintainable visual tests from an inventory recording');
fs.writeFileSync(toml, task);
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
Object.assign(provenance, {
  scenario: 'inventory', interactionMode: 'supervised-inventory',
  videoSha256: hash(recording), appSha256: hash(demo), taskSha256: hash(toml),
  acceptanceContractSha256: hash(contractFile), instructionSha256: hash(instruction),
  verifierInputsSha256: treeHash(path.join(destination, 'tests')),
});
fs.writeFileSync(path.join(destination, provenancePath), JSON.stringify(provenance, null, 2) + '\n');
