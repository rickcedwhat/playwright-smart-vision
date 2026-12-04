import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  workers: 1,
  fullyParallel: false,
  use: { baseURL: 'http://127.0.0.1:2025', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure' },
  webServer: { command: 'node tests/workspace-test-server.mjs', url: 'http://127.0.0.1:2025/template-manager', reuseExistingServer: false },
});
