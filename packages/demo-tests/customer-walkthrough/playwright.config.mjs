export default {
  outputDir: './test-results',
  testMatch: ['customer.spec.mjs', 'accounts.spec.mjs', 'placement.spec.mjs'],
  use: { video: { mode: 'on', size: { width: 600, height: 376 } }, screenshot: 'on' },
};
