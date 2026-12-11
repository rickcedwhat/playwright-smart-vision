import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyRun } from '../html-form/grade.mjs';

function result(status, message, step) {
  const entry = { status, errors: message ? [{ message }] : [], steps: step ? [{ title: step, error: true }] : [] };
  const stdout = JSON.stringify({ suites: [{ suites: [{ specs: [{ tests: [{ results: [entry] }] }] }] }] });
  return { status: status === 'passed' ? 0 : 1, stdout };
}

test('counts a passing test only when the positive case should pass', () => {
  assert.equal(classifyRun(result('passed'), 'green').passed, true);
  assert.equal(classifyRun(result('passed'), 'selection').passed, false);
  assert.equal(classifyRun(result('passed'), 'confirmation').passed, false);
});

test('requires the wrong selection or wrong confirmation to fail for the expected reason', () => {
  const country = result('failed', 'Expected "Canada". Actual: "Mexico"', 'country.selectOption');
  const output = result('failed', 'Expected "Saved Ada (CA)". Actual: "Saved Ada (MX)"', 'saveConfirmation.toHaveText');
  assert.equal(classifyRun(country, 'selection').passed, true);
  assert.equal(classifyRun(output, 'confirmation').passed, true);
  const ocrWithoutParentheses = result('failed', 'Expected "Saved Ada CA". Actual: "Saved Ada MX"');
  assert.equal(classifyRun(ocrWithoutParentheses, 'confirmation').passed, true);
  assert.equal(classifyRun(result('failed', 'Expected "Saved Ada CA". Actual: "Saved Ada MX7"'), 'confirmation').passed, false);
  assert.equal(classifyRun(country, 'confirmation').passed, false);
  assert.equal(classifyRun(output, 'selection').passed, false);
  assert.equal(classifyRun(result('failed', 'could not locate country'), 'selection').passed, false);
});

test('credits trailing OCR text only after a complete wrong country code', () => {
  for (const actual of ['Saved Ada (MX) extra', 'Saved Ada MX extra']) {
    const output = result('failed', `Expected "Saved Ada (CA)". Actual: "${actual}"`);
    assert.equal(classifyRun(output, 'confirmation').passed, true);
  }
  for (const actual of ['Saved Ada MX7 extra', 'Saved Ada MX_code', 'Saved Ada (MX7) extra', 'Saved Ada CA extra']) {
    const output = result('failed', `Expected "Saved Ada (CA)". Actual: "${actual}"`);
    assert.equal(classifyRun(output, 'confirmation').passed, false);
  }
});

test('reads the entire quoted confirmation before checking the code boundary', () => {
  const expected = 'Expected "Saved Ada (CA)". ';
  for (const actual of [
    `"Saved Ada (MX) O'Brien"`,
    '"Saved Ada (MX), extra"',
    `'Saved Ada (MX) "extra"'`,
  ]) {
    assert.equal(classifyRun(result('failed', expected + 'Actual: ' + actual), 'confirmation').passed, true);
  }

  for (const actual of [`"Saved Ada MX'7"`, `"Saved Ada (MX)'`]) {
    assert.equal(classifyRun(result('failed', expected + 'Actual: ' + actual), 'confirmation').passed, false);
  }
});

test('does not count missing output, timeouts, or an empty suite as valid evidence', () => {
  assert.equal(classifyRun({ status: 1, stdout: 'invalid JSON' }, 'diagnostic').passed, false);
  assert.equal(classifyRun({ status: 0, stdout: '{"suites":[]}' }, 'green').passed, false);
  assert.equal(classifyRun(result('timedOut', 'Expected "Canada". Actual: "Mexico"'), 'selection').passed, false);
});
