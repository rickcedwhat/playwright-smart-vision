import assert from 'node:assert/strict';

const original = "const notificationFixture = { show: true, message: 'Settings saved', distractor: false };";
const controls = {
  missing: "{ show: false, message: 'Settings saved', distractor: false }",
  wrong: "{ show: true, message: 'Settings failed', distractor: false }",
  duplicate: "{ show: false, message: 'Settings saved', distractor: true }",
};

export function notificationControl(html, mode) {
  assert(Object.hasOwn(controls, mode), `Unknown notification control: ${mode}`);
  assert.equal(html.split(original).length, 2, 'Expected one notification fixture declaration.');
  return html.replace(original, `const notificationFixture = ${controls[mode]};`);
}
