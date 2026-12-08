import { defineConfig } from '@playwright/test';

// Self-contained canvas fixture: no server or generated reference files needed.
export default defineConfig({
  testDir: './tests',
  testMatch: ['dropdown-values.spec.ts', 'ui-strats.spec.ts', 'ocr-page-text.spec.ts', 'inventory-landmarks.spec.ts'],
  workers: 1,
  timeout: 90_000,
  use: { headless: true, viewport: { width: 1000, height: 600 }, trace: 'retain-on-failure' },
  outputDir: './test-results/dropdown',
  reporter: 'line',
});
