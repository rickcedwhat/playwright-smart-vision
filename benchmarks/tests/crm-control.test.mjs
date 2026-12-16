import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crmControl } from '../recording/crm-control.mjs';

const app = readFileSync(new URL('../../packages/demo-app/index.html', import.meta.url), 'utf8');

test('each CRM control changes a single, independent behavior', () => {
  const saving = /if \(isSaving\) \{\s*\/\/ Loading state/;
  const ada = /formData\[openDropdown\] = openDropdown === 'contactMethod'/;
  const john = /if \(customer.vin === '1HGBH41JXMN109186'\) formData.contactMethod = 'phone'/;
  const state = /state: 'IN',/;
  const variants = [
    ['missing', 'missing-saving-appearance', [false, false, false, false]],
    ['ada', 'wrong-contact-ada', [true, true, false, false]],
    ['john', 'wrong-contact-john', [true, false, true, false]],
    ['state', 'wrong-state-john', [true, false, false, true]],
  ];
  for (const [id, expected, present] of variants) {
    const { name, html } = crmControl(app, id);
    assert.equal(name, expected);
    assert.deepEqual([saving, ada, john, state].map(pattern => pattern.test(html)), present);
    assert.throws(() => crmControl('', id), /exactly one/);
    assert.throws(() => crmControl(app + app, id), /exactly one/);
  }
  assert.throws(() => crmControl(app, 'unknown'), /Expected/);
});
