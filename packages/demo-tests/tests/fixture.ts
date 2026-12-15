import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixture, Strategies } from '@rickcedwhat/playwright-smart-vision';

const screensRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'screens');

export const test = createFixture();
export { expect } from '@playwright/test';

test.use({
  storageRoot: screensRoot,
  ocrOverlay: true,
  actionStrategies: { fill: Strategies.Fill.clearAndType(), selectOption: Strategies.SelectOption.visualMenu() },
});

test.setTimeout(180_000);
