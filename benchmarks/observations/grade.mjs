// Answer key for the pinned demo screenshots. Never placed in a trial folder.
import fs from 'node:fs';
import assert from 'node:assert/strict';
const expected = {
  inventory: { findItem: ['field', 2], availability: ['dropdown', 5], applyStatus: ['button', 6] },
  crm: {
    email: ['field', 9],
    contactMethod: ['dropdown', 28],
    doNotCall: ['checkbox', 27],
    save: ['button', 29],
    close: ['button', 30],
  },
};
for (const file of process.argv.slice(2)) {
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  const correct = [],
    incorrect = [];
  for (const [screen, targets] of Object.entries(expected)) {
    assert(Array.isArray(result[screen]));
    for (const { name, type, boxIds } of result[screen]) {
      const key = screen + '.' + name;
      const target = Object.hasOwn(targets, name) && targets[name];
      if (
        target &&
        !correct.includes(key) &&
        target[0] === type &&
        Array.isArray(boxIds) &&
        boxIds.length === 1 &&
        boxIds[0] === target[1]
      )
        correct.push(key);
      else incorrect.push(key);
    }
  }
  const occurrences = { search: 'b2', row: 'b4', details: 'l9' };
  const found = Object.entries(occurrences).filter(([location, id]) =>
    result.sku.some((x) => x.location === location && x.id === id),
  ).length;
  console.log(
    file,
    JSON.stringify({
      correct,
      incorrect,
      occurrences: found,
      extraOccurrences: result.sku.length - found,
      quantity: result.units === '24 units',
      caption: result.phoneCaption === 'static',
      abstained: result.fragment === 'unknown',
      absent:
        !result.inventory.some((e) => e.name === 'refund') &&
        !result.crm.some((e) => e.name === 'deleteCustomer'),
    }),
  );
}
