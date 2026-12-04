import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-workspace-test-'));
const here = path.dirname(fileURLToPath(import.meta.url));
fs.cpSync(path.resolve(here, '../../demo-tests/screens'), path.join(root, 'screens'), { recursive: true });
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
