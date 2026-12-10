export function classifyRun(result, outcome) {
  let entries = [];
  try {
    function tests(suite) {
      return [
        ...(suite.specs ?? []).flatMap(spec => spec.tests.flatMap(test => test.results)),
        ...(suite.suites ?? []).flatMap(tests),
      ];
    }
    entries = JSON.parse(result.stdout).suites.flatMap(tests);
  } catch {
    // Missing or invalid reporter output is an infrastructure failure.
  }
  if (entries.length !== 1) return { status: 'invalid', passed: false, error: result.error?.message };
  const [entry] = entries;
  const error = entry.errors?.map(item => item.message).join('\n') ?? '';
  const step = entry.steps?.findLast(item => item.error)?.title;
  const failed = result.status === 1 && entry.status === 'failed';
  const passed = {
    green: result.status === 0 && entry.status === 'passed',
    selection: failed && /Canada/i.test(error) && /Actual: ["']Mexico/i.test(error),
    confirmation: failed && /["']Saved Ada (?:\(CA\)|CA)["']/.test(error) &&
      /Actual: ["']Saved Ada (?:\(MX\)|MX)(?:[ \t]+[^"'\r\n]*)?["']/.test(error),
    diagnostic: ['passed', 'failed'].includes(entry.status),
  }[outcome];
  return { status: entry.status, passed, error, step };
}
