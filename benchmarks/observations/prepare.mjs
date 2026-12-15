// Run under the installed package in a disposable directory.
import { configure } from '@rickcedwhat/playwright-smart-vision/configure';
import { detectScreen } from '@rickcedwhat/playwright-smart-vision/author';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('baseline');
await configure({ storage: { root } });
for (const screen of ['inventory', 'crm']) {
  const dir = path.join(root, screen);
  const other = path.resolve('assisted', screen);
  await detectScreen(screen);
  fs.cpSync(dir, other, { recursive: true });
  const report = await detectScreen({ screenshot: path.join(dir, 'blank.png') });
  fs.writeFileSync(path.join(other, 'observations.json'), JSON.stringify(report));
  fs.mkdirSync(path.join(other, 'crops'));
  for (const { id } of report.observations)
    fs.writeFileSync(path.join(other, 'crops', id + '.png'), report.crop(id));
}
