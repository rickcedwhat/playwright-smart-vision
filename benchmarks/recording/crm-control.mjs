import assert from 'node:assert/strict';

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
  ['john', {
    name: 'wrong-contact-john',
    pattern: /Object\.assign\(formData, customer\);/g,
    replacement: `Object.assign(formData, customer);
      if (customer.vin === '1HGBH41JXMN109186') formData.contactMethod = 'phone';`,
  }],
]);

export function crmControl(html, id) {
  const control = controls.get(id);
  assert(control, 'Expected missing, ada, john or state');
  const { name, pattern, replacement } = control;
  assert.equal([...html.matchAll(pattern)].length, 1, `Expected exactly one app change site for ${name}`);
  return { name, html: html.replace(pattern, replacement) };
}
