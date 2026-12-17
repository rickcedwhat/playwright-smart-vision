import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-workspace-test-'));
const here = path.dirname(fileURLToPath(import.meta.url));
fs.cpSync(path.resolve(here, '../../demo-tests/screens'), path.join(root, 'screens'), { recursive: true });
const { generate } = await import('../generate.mjs');
const generated = path.join(root, 'screens', 'generated-form');
const crm = path.join(root, 'screens', 'customer-information');
fs.mkdirSync(path.join(generated, 'templates', 'save'), { recursive: true });
fs.copyFileSync(path.join(crm, 'blank.png'), path.join(generated, 'blank.png'));
for (const [oldName, newName] of [['enabled', 'ready'], ['disabled', 'locked'], ['loading', 'loading.classic'], ['loading', 'loading.copy']]) {
  fs.copyFileSync(path.join(crm, 'templates/save', oldName + '.png'), path.join(generated, 'templates/save', newName + '.png'));
}
generate(generated);
const review = path.join(root, 'screens', 'review-form');
const samples = path.resolve(here, '../../../benchmarks/results/crm-maintenance-002');
fs.mkdirSync(path.join(review, 'templates/save'), { recursive: true });
fs.copyFileSync(path.join(crm, 'blank.png'), path.join(review, 'blank.png'));
for (const [file, source] of [
  ['save/loading.classic', 'save-loading'], ['save/loading.copy', 'save-loading'],
  ['save/loading.modern', 'save-loading-now'],
  ['submit', 'save-loading'],
]) {
  fs.copyFileSync(path.join(samples, source + '.png'), path.join(review, 'templates', file + '.png'));
}
for (const name of ['ready.primary', 'ready.copy']) {
  fs.copyFileSync(path.join(crm, 'templates/save/enabled.png'), path.join(review, 'templates/save', name + '.png'));
}
generate(review);
// A runtime-valid but authoring-invalid legacy screen must remain inspectable.
const invalidDir = path.join(root, 'screens', 'invalid-authoring');
fs.cpSync(path.join(root, 'screens', 'customer-information'), invalidDir, { recursive: true });
fs.rmSync(path.join(invalidDir, 'boxes.json'), { force: true });
fs.writeFileSync(path.join(invalidDir, 'first-pass.json'), JSON.stringify({ elements: [{ name: 'legacy', x: 10, y: 10, width: 20, height: 20 }] }));
process.env.SMART_VISION_SCREENS = path.join(root, 'screens');
process.env.PORT = '2025';
process.env.TM_NO_OPEN = '1';
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
await import('../template-manager-server.mjs');
