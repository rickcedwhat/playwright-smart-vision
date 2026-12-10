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
  const actual = error.match(/Actual: (["'])([^\r\n]*)\1[ \t]*$/m);
  const passed = {
    green: result.status === 0 && entry.status === 'passed',
    selection: failed && /Canada/i.test(error) && /Actual: ["']Mexico/i.test(error),
    confirmation: failed && actual !== null &&
      /(["'])Saved Ada (?:\(CA\)|CA)\1/.test(error.slice(0, actual.index)) &&
      /^Saved Ada (?:\(MX\)|MX(?=$|[ \t]))/.test(actual[2]),
    diagnostic: ['passed', 'failed'].includes(entry.status),
  }[outcome];
  return { status: entry.status, passed, error, step };
}
