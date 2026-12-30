import assert from 'node:assert/strict';

// Change one value before the demo snapshots the form for dirty checking.
function johnOverride(name, assignment) {
  return {
    name,
    pattern: /Object\.assign\(formData, customer\);/g,
    replacement: `Object.assign(formData, customer);
      if (customer.vin === '1HGBH41JXMN109186') formData.${assignment};`,
  };
}

// Mutate only the app. The verifier runs the exact same generated tests.
const controls = new Map([
  ['missing', {
    name: 'missing-saving-appearance',
    // Preserve the save delay and completion, omitting just the interim paint.
    pattern: /        if \(isSaving\) \{\r?\n          \/\/ Loading state[\s\S]*?\} else if \(!formIsDirty\) \{/g,
    replacement: '        if (!formIsDirty) {',
  }],
  ['ada', {
    name: 'wrong-contact-ada',
    pattern: /formData\[openDropdown\] = field\.options\[optionIndex\];/g,
    replacement: "formData[openDropdown] = openDropdown === 'contactMethod' && field.options[optionIndex] === 'phone' ? 'email' : field.options[optionIndex];",
  }],
  ['state', {
    name: 'wrong-state-john',
    pattern: /state: 'IL',/g,
    replacement: "state: 'IN',",
  }],
  ['john', johnOverride('wrong-contact-john', "contactMethod = 'phone'")],
  ['john-active', johnOverride('unchecked-active-john', 'activeCustomer = false')],
  ['john-dnc', johnOverride('checked-do-not-call-john', 'doNotCall = true')],
  ['ada-active', {
    name: 'ignored-active-ada',
    // A new form has no customer number. Existing records must still toggle.
    pattern: /formData\[key\] = !formData\[key\];/g,
    replacement: "if (key !== 'activeCustomer' || formData.customerNumber) formData[key] = !formData[key];",
  }],
]);

export function crmControl(html, id) {
  const control = controls.get(id);
  assert(control, `Expected one of ${[...controls.keys()].join(', ')}`);
  const { name, pattern, replacement } = control;
  assert.equal([...html.matchAll(pattern)].length, 1, `Expected exactly one app change site for ${name}`);
  return { name, html: html.replace(pattern, replacement) };
}
