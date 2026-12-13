import { expect, test } from '@playwright/test';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ElementType } from '../src/types.js';
import { OCRUtil } from '../src/utils/ocr.js';
import { ensureCvReady } from '../src/utils/vision.js';

for (const scale of [1, 2]) {
  test.describe(`named actions at scale ${scale}`, () => {
    test.use({ deviceScaleFactor: scale, viewport: { width: 640, height: 400 } });

    test('clicks only the live target and refuses a missing target', async ({ page }, info) => {
      await page.setContent(`
        <style>button { position: absolute; width: 100px; height: 40px; }</style>
        <button style="left:80px;top:60px">Approve</button>
        <button style="left:210px;top:140px">Cancel</button>
      `);
      await page.evaluate(() => {
        const hits: string[] = [];
        Reflect.set(window, 'recordedClicks', hits);
        document.addEventListener('click', event => {
          const target = event.target as HTMLElement;
          hits.push(`${target.textContent} ${event.clientX},${event.clientY}`);
        });
      });
      const clicks = () => page.evaluate(() => Reflect.get(window, 'recordedClicks'));
      const blankScreenPath = info.outputPath('blank.png');
      const templatePath = info.outputPath('approve.png');
      const button = page.getByRole('button', { name: 'Approve' });
      await page.screenshot({ path: blankScreenPath });
      await button.screenshot({ path: templatePath });
      await ensureCvReady();
      const extractor = new FieldExtractor(new OCRUtil());
      try {
        const screen = ScreenResult.bind(page, extractor, {
          name: 'approval', blankScreenPath,
          elementConfigs: [
            { name: 'approve', templatePath, type: ElementType.BUTTON },
            { name: 'offset', templatePath, type: ElementType.BUTTON,
              ocrRect: { x: 2 * scale, y: 5 * scale, width: 40 * scale, height: 20 * scale } },
          ],
        }, info.outputDir);
        const approve = screen.element('approve');
        await approve.waitFor();
        await approve.click();
        expect(await clicks()).toEqual(['Approve 130,80']);
        await screen.element('offset').click({
          strategy: {
            getPoint(rect) {
              expect(rect).toEqual({ x: 82, y: 65, width: 40, height: 20 });
              return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            },
          },
        });
        expect(await clicks()).toEqual(['Approve 130,80', 'Approve 102,75']);

        await approve.waitFor();
        await button.evaluate(element => {
          element.style.left = '350px';
          Object.assign((element.nextElementSibling as HTMLElement).style, { left: '80px', top: '60px' });
        });
        await approve.click();
        const expected = ['Approve 130,80', 'Approve 102,75', 'Approve 400,80'];
        expect(await clicks()).toEqual(expected);

        await button.evaluate(element => element.remove());
        await expect(approve.click({ timeout: 500 })).rejects.toThrow(/approve.*visible/);
        expect(await clicks()).toEqual(expected);
      } finally {
        extractor.cleanup();
      }
    });
  });
}
