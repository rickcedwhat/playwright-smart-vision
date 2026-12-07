import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests', testMatch: ['action-strategies.spec.ts', 'devtools-recording.spec.ts'], workers: 1,
  timeout: 90_000, use: { headless: true, viewport: { width: 1000, height: 600 }, trace: 'retain-on-failure' },
  outputDir: './test-results/actions', reporter: 'line',
});
