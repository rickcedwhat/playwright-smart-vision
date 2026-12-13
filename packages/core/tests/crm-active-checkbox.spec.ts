import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

const fixture = fileURLToPath(new URL('./fixtures/crm-active-checkbox/', import.meta.url));

test('reads the recorded CRM checkbox and only clicks to change its state', async ({ page }, info) => {
  // Pixel crops from the original trial's blank and failed screenshots.
  // Keep margins around the checkbox so the extractor reads a nested Mat ROI.
  const imageFor = async (state: string) =>
    'data:image/png;base64,' + (await readFile(path.join(fixture, state + '.png'))).toString('base64');
  const checked = await imageFor('checked');
  const unchecked = await imageFor('unchecked');
  await page.setViewportSize({ width: 340, height: 48 });
  await page.setContent(`
    <body style="margin:0">
      <img id="active" style="display:block" src="${checked}">
      <script>
        let checked = true;
        window.activeClicks = 0;
        const image = document.querySelector('#active');
        image.addEventListener('click', event => {
          if (event.offsetX < 13 || event.offsetX >= 33 ||
              event.offsetY < 14 || event.offsetY >= 34) return;
          window.activeClicks++;
          checked = !checked;
          image.src = checked ? '${checked}' : '${unchecked}';
        });
      </script>
    </body>
  `);
  await page.locator('#active').evaluate((image: HTMLImageElement) => image.decode());

  await ensureCvReady();
  const extractor = new FieldExtractor(new OCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'crm-active-checkbox',
      blankScreenPath: path.join(fixture, 'unchecked.png'),
      elementConfigs: [{
        name: 'active',
        type: ElementType.CHECKBOX,
        ocrRect: { x: 1, y: 1, width: 20, height: 20 },
        variants: {
          checked: { template: path.join(fixture, 'checked-anchor.png') },
          unchecked: { template: path.join(fixture, 'unchecked-anchor.png') },
        },
      }],
    }, info.outputDir);
    const active = screen.element('active');
    const clicks = () => page.evaluate(() => Reflect.get(window, 'activeClicks'));

    await active.toHaveVariant('checked');
    await active.toBeChecked({ timeout: 1_000 });
    await active.check();
    expect(await clicks()).toBe(0);

    await active.uncheck();
    await active.toBeUnchecked();
    await active.toHaveVariant('unchecked');
    await active.uncheck();
    expect(await clicks()).toBe(1);

    await active.check();
    await active.check();
    await active.toBeChecked();
    expect(await clicks()).toBe(2);
  } finally {
    extractor.cleanup();
  }
});
