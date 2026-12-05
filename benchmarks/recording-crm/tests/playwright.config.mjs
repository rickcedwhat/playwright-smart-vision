export default {
  testDir: '/app/submission/tests', workers: 1, retries: 0,
  outputDir: '/logs/verifier/test-results',
  reporter: [['json', { outputFile: '/logs/verifier/playwright.json' }], ['html', { outputFolder: '/logs/verifier/playwright-report', open: 'never' }]],
  use: { baseURL: 'http://demo:3456', viewport: { width: 1200, height: 800 }, headless: true, trace: 'on', screenshot: 'only-on-failure' },
};
