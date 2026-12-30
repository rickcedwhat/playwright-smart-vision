import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script } from 'node:vm';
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

test('checkbox controls change one interaction or one loaded value and leave the other checkbox alone', () => {
  const toggle = 'formData[key] = !formData[key];';
  const load = 'Object.assign(formData, customer);';
  const cases = [
    ['ada-active', 'ignored-active-ada', toggle,
      "if (key !== 'activeCustomer' || originalFormData !== null) " + toggle],
    ['john-active', 'unchecked-active-john', load,
      load + "\n      if (customer.vin === '1HGBH41JXMN109186') formData.activeCustomer = false;"],
    ['john-dnc', 'checked-do-not-call-john', load,
      load + "\n      if (customer.vin === '1HGBH41JXMN109186') formData.doNotCall = true;"],
  ];
  for (const [id, expected, original, change] of cases) {
    const { name, html } = crmControl(app, id);
    assert.equal(name, expected);
    assert.ok(html.includes(change));
    assert.equal(html.replace(change, original), app);
    assert.throws(() => crmControl('', id), /exactly one/);
    assert.throws(() => crmControl(app + app, id), /exactly one/);
  }
});

test('editing Customer # cannot enable or suppress the new-form Active regression', () => {
  const { html } = crmControl('formData[key] = !formData[key];', 'ada-active');
  const click = new Script(html);
  const fresh = { customerNumber: 'typed', activeCustomer: false, doNotCall: false };
  click.runInNewContext({ key: 'activeCustomer', formData: fresh, originalFormData: null });
  assert.equal(fresh.activeCustomer, false);
  click.runInNewContext({ key: 'doNotCall', formData: fresh, originalFormData: null });
  assert.equal(fresh.doNotCall, true);

  const originalFormData = { customerNumber: 'CUST001', activeCustomer: true };
  const edited = { ...originalFormData, customerNumber: '' };
  click.runInNewContext({ key: 'activeCustomer', formData: edited, originalFormData });
  assert.equal(edited.activeCustomer, false);
});
