import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 90_000,
  reporter: process.env.CI ? 'line' : [['html', { open: 'never' }]],

  use: {
    trace: process.env.CI ? 'retain-on-failure' : 'on',
    video: process.env.CI ? 'retain-on-failure' : 'on',
    viewport: { width: 1280, height: 800 },
    baseURL: 'http://localhost:4321',
  },

  webServer: {
    command: 'node scripts/serve-fixtures.mjs',
    url: 'http://localhost:4321',
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
  },
  projects: [{
    name: 'chromium',
    // The desktop device descriptor's screen setting conflicts with PSV's screen fixture.
    use: { browserName: 'chromium', deviceScaleFactor: 1 },
  }],
});
