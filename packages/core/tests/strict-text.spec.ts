import { expect, test } from '@playwright/test';
import { FieldExtractor } from '../src/field-extractor.js';
import { ScreenResult } from '../src/screen-result.js';
import { ensureOcrRuntime } from '../src/screen.js';
import { cleanupOCR, getOCRUtil } from '../src/utils/ocr.js';
import { ElementType } from '../src/types.js';

test('duplicate Edit labels after sorting and before dispatch', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 440 });
  await page.setContent(`<style>body{margin:0}</style><canvas width="640" height="440"></canvas>
    <script>
    const canvas = document.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const clicks = window.recorded = [];
    function draw(rows) {
      ctx.fillStyle = 'white';
      ctx.fillRect(0,0,640,440);
      ctx.fillStyle = 'black';
      ctx.font = 'bold 30px Arial';
      ctx.fillText('Edit', 420, 50);
      ctx.fillText('Customers', 40, 135);
      rows.forEach((name,i) => {
        ctx.fillText(name, 40, 230+i*100);
        ctx.fillText('Edit', 420, 230+i*100);
      });
      canvas.onclick = e => clicks.push(e.offsetX < 415 || e.offsetX > 495 ? 'miss'
        : e.offsetY < 65 ? 'outside' : rows.find((_,i) => Math.abs(e.offsetY-220-i*100)<22) ?? 'miss');
    }
    </script>`);
  const draw = (names: string[]) => page.evaluate(rows => Reflect.get(window, 'draw')(rows), names);
  const clicks = () => page.evaluate(() => Reflect.get(window, 'recorded'));
  await draw(['Jane', 'John']);
  const blankScreenPath = info.outputPath('customers.png');
  const templatePath = info.outputPath('heading.png');
  await page.screenshot({ path: blankScreenPath });
  await page.screenshot({ path: templatePath, clip: { x: 34, y: 104, width: 178, height: 40 } });
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    const screen = ScreenResult.bind(page, extractor, {
      name: 'customers', blankScreenPath,
      elementConfigs: [{ name: 'heading', type: ElementType.LABEL, templatePath }],
    }, info.outputDir);
    const rows = screen.below('heading');
    expect(await screen.getAllByText('Edit')).toHaveLength(3);
    expect(await rows.getAllByText('Edit')).toHaveLength(2);
    // Legacy lookup follows the first row, even when sorting changes its identity.
    await (await rows.getByText('Edit')).click();
    const strict = { strict: true, timeout: 2500 };
    await expect(rows.getByText('Edit', strict)).rejects.toThrow(
      /Ambiguous text Edit in screen.below\("heading"\): 2 matches.*Candidate bounds.*"width".*Landmarks.*heading.*"height"/);
    await draw(['John', 'Jane']);
    await (await rows.getByText('Edit')).click();
    await expect(rows.getByText(/Edit/, strict)).rejects.toThrow(/Ambiguous text .*2 matches/);
    await expect(screen.getByText('Edit', strict)).rejects.toThrow(/Ambiguous text Edit in screen: 3 matches/);
    expect(await clicks()).toEqual(['Jane', 'John']);

    await draw(['Jane']);
    const edit = await rows.getByText('Edit', strict);
    await draw(['John', 'Jane']);
    await expect(edit.click()).rejects.toThrow(/Ambiguous text Edit.*2 matches/);
    await draw([]);
    await expect(edit.click()).rejects.toThrow(/no longer visible/);
    const outside = await screen.getByText('Edit', strict);
    await draw(['John']);
    await expect(outside.click()).rejects.toThrow(/Ambiguous text Edit.*2 matches/);
    expect(await clicks()).toEqual(['Jane', 'John']);

    await (await rows.getByText(/Edit/, strict)).click();
    expect(await clicks()).toEqual(['Jane', 'John', 'John']);

    await expect(rows.below('heading').getByText('Missing', { strict: true, timeout: 450 }))
      .rejects.toThrow(/Missing not found within 450ms/);
    expect(await clicks()).toEqual(['Jane', 'John', 'John']);
  } finally {
    extractor.cleanup();
    await cleanupOCR();
  }
});
