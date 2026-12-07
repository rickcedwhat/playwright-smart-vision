import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { renderProbeReport } from '../inventory/probe-report.mjs';

test('renders Inventory probe evidence with zero or one candidate per capture', async () => {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'probe-report-'));
  try {
    const template = path.join(output, 'template.png');
    await fs.writeFile(template, '');
    const candidate = { bounds: { x: 30, y: 40, width: 40, height: 20 }, confidence: 0.91 };
    const checks = ['moved', 'obscured', 'lookalike'].flatMap(name => [0, 1].map(seed => ({
      name, seed, file: `${name}-${seed}.png`,
      status: seed ? 'likely match' : 'insufficient evidence',
      candidates: seed ? [candidate] : [],
    })));
    await fs.writeFile(path.join(output, 'probe.json'), JSON.stringify(checks));
    await renderProbeReport(output, template);
    const html = await fs.readFile(path.join(output, 'review.html'), 'utf8');
    assert.match(html, /No reliable location from the moved-window capture/);
    assert.match(html, /Location from the matching moved-window capture/);
    assert.equal([...html.matchAll(/No candidate returned/g)].length, 5);
    assert.doesNotMatch(html, /NaN|undefined/);
  } finally {
    await fs.rm(output, { recursive: true, force: true });
  }
});
