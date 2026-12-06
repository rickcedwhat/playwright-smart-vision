import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configure } from '../src/configure.js';
import { addScreenHandler } from '../src/screen-handler.js';
import { ensureOcrRuntime } from '../src/screen.js';
import { getOCRUtil, cleanupOCR } from '../src/utils/ocr.js';
import { FieldExtractor } from '../src/field-extractor.js';
import { Strategies } from '../src/strategies.js';
import { ScreenResult } from '../src/screen-result.js';
import { ValueReadConfigurationError, ElementType, type ElementConfig } from '../src/types.js';

// Evaluator-owned canvas fixture. Runtime assertions only receive screenshots.
async function draw(page: Page, value: string, x = 60, y = 40, disabled = false, title = 'Customer Preferences') {
  await page.evaluate(({ value, x, y, disabled, title }) => {
    const canvas = document.querySelector('canvas')!;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#173d65';ctx.fillRect(x, y, 260, 30);
    ctx.fillStyle = '#fff';ctx.font = 'bold 18px Arial';ctx.fillText(title, x + 8, y + 22);
    ctx.fillStyle = '#111';ctx.font = '16px Arial';ctx.fillText('Contact method:', x + 4, y + 65);
    // An unrelated label and open-menu options must never satisfy selected-value assertions.
    ctx.fillText('Phone', x + 280, y + 95);ctx.fillText('email   phone   mail', x + 4, y + 150);
    ctx.strokeStyle = '#999';ctx.strokeRect(x + 10, y + 79, 170, 27);
    ctx.fillStyle = disabled ? '#777' : '#111';ctx.fillText(value, x + 15, y + 99);
    ctx.fillText('▼', x + 160, y + 99);
  }, {value, x, y, disabled, title});
}

test('live value reads defaults and changed selections, rejecting other labels and stale cached values', async ({page}, testInfo) => {
  test.setTimeout(90_000);
  await page.setContent('<canvas width="1000" height="600"></canvas><style>body{margin:0}</style>');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-dropdown-'));
  await ensureOcrRuntime();
  const extractor = new FieldExtractor(await getOCRUtil());
  try {
    await draw(page, 'email');
    const blank = path.join(root, 'blank.png');await page.screenshot({path:blank});
    const template = path.join(root, 'title.png');await page.screenshot({path:template,clip:{x:60,y:40,width:260,height:30}});
    const config: ElementConfig = {name:'contactMethod',type:ElementType.DROPDOWN,templatePath:template,
      ocrSource:'live',ocrRect:{x:14,y:82,width:130,height:22},options:['email','phone','mail']};
    const result = ScreenResult.bind(page,extractor,{name:'preferences',blankScreenPath:blank,elementConfigs:[config]},root);
    const field = result.element('contactMethod');
    await field.toHaveValue('email'); // Identical to reference: must not read an empty diff.
    await expect(field.toHaveValue('phone',{timeout:0})).rejects.toThrow(/Actual: "email"/);
    // Menu pixels are visible in this fixture. Initially ignore clicks to exercise
    // verification of the selected value after a successful visual option lookup.
    const strategy = Strategies.SelectOption.visualMenu({ x: -15, y: 45, width: 165, height: 35 });
    await expect(field.selectOption('phone', { strategy, timeout: 0 })).rejects.toThrow(/Actual: "email"/);
    await page.evaluate(() => {
      const canvas = document.querySelector('canvas')!;
      canvas.addEventListener('click', event => {
        const ctx = canvas.getContext('2d')!;
        ctx.font = '16px Arial';
        const phoneLeft = 64 + ctx.measureText('email   ').width;
        const phoneRight = phoneLeft + ctx.measureText('phone').width;
        if (event.offsetX < phoneLeft || event.offsetX > phoneRight ||
            event.offsetY < 174 || event.offsetY > 194) return;
        ctx.fillStyle = '#fff';
        ctx.fillRect(74, 122, 130, 22);
        ctx.fillStyle = '#111';
        ctx.font = '16px Arial';
        ctx.fillText('phone', 75, 139);
      });
    });
    await field.selectOption('phone', { strategy });
    await field.toHaveValue('phone');
    await draw(page,'phone',180,120); // External change + translated window, same ScreenResult cache.
    await field.toHaveValue('phone');
    await draw(page,'email',220,180,true);
    await expect(field.toHaveValue('phone',{timeout:0})).rejects.toThrow(/Actual: "email"/);
    await field.toHaveValue('email');
    await page.screenshot({path:testInfo.outputPath('selected-email.png')});
    await draw(page,'phon',220,180);
    await expect(field.toHaveValue('phone',{timeout:0})).rejects.toThrow(/Actual: "phon"/); // No nearest-option coercion.
    await draw(page,'',220,180);
    await field.toBeEmpty({timeout:0});
    await expect(field.toHaveValue('phone',{timeout:0})).rejects.toThrow();
    await draw(page,'email',220,180);
    const invalid = (overrides: Partial<ElementConfig>) => ScreenResult.bind(page,extractor,{name:'invalid',blankScreenPath:blank,elementConfigs:[{...config,...overrides}]},root).element('contactMethod');
    await expect(invalid({ocrSource:'guess' as 'live'}).toHaveValue('email',{timeout:0})).rejects.toThrow(/ocrSource must be/);
    await expect(invalid({ocrRect:undefined}).toHaveValue('email',{timeout:0})).rejects.toThrow(/explicit ocrRect/);
    await expect(invalid({ocrRect:{x:2000,y:0,width:80,height:20}}).toHaveValue('email',{timeout:0})).rejects.toThrow(/outside the screenshot/);
    await draw(page,'email',220,180);
    await result.refresh();
    const clipboard=ScreenResult.bind(page,extractor,{name:'clipboard',blankScreenPath:blank,elementConfigs:[{...config,read:'clipboard',ocrRect:undefined}]},root);
    await expect(clipboard.refresh()).resolves.toBeUndefined();
    await expect(invalid({animated:true}).toHaveValue('email',{timeout:0})).rejects.toThrow(/animated presence detection cannot use live OCR/);
    const aggregate=ScreenResult.bind(page,extractor,{name:'parts',blankScreenPath:blank,elementConfigs:[{...config,ocrSource:'changes',parts:[{name:'choice',x:14,y:82,width:130,height:22,ocrSource:'live'}]}]},root);
    await aggregate.element('contactMethod').toHaveValue('email');
    await draw(page,'phone',220,180);
    await expect(aggregate.element('contactMethod').toHaveValue('email',{timeout:0})).rejects.toThrow(/Actual: "phone"/);
    const mixed=ScreenResult.bind(page,extractor,{name:'mixed',blankScreenPath:blank,elementConfigs:[{...config,read:'clipboard',parts:[{name:'choice',read:'ocr',x:14,y:82,width:130,height:22,ocrSource:'live'}]}]},root);
    await mixed.element('contactMethod').toHaveValue('phone',{read:'ocr'});
    await draw(page,'email',220,180);
    await expect(mixed.element('contactMethod').toHaveValue('phone',{read:'ocr',timeout:0})).rejects.toThrow(/Actual: "email"/);
    await expect(mixed.element('contactMethod').toContainText('phone',{timeout:0})).rejects.toThrow();
    await draw(page,'email',220,180);
    await result.refresh();
    const parts=await extractor.extractElement({...config,ocrSource:'changes',parts:[{name:'selected',x:14,y:82,width:130,height:22,ocrSource:'live'}]},{locateOnly:true});
    expect(parts.parts?.[0]?.location.width).toBe(130);
    expect(parts.ocrLocation).toMatchObject({width:130,height:22});
    await draw(page,'email',220,180,false,'Different window');
    await field.toBeHidden({timeout:2000});
    const hiddenShot=path.join(root,'hidden.png');await page.screenshot({path:hiddenShot});await extractor.loadForms(blank,hiddenShot);
    const overlay=await extractor.extractElements([{...config,ocrRect:undefined},{...config,name:'other',ocrRect:{x:9000,y:0,width:40,height:20}}],{locateOnly:true});
    expect(overlay.elements).toHaveLength(2);expect(overlay.elements[0]!.ocrLocation).toBeUndefined();expect(overlay.elements[1]!.ocrLocation).toBeUndefined();expect(overlay.elements[0]!.confidence).toBeLessThan(0.7);
    await expect(extractor.extractElement({...config,ocrSource:'live',ocrRect:undefined,parts:[{name:'choice',x:14,y:82,width:130,height:22,ocrSource:'changes'}]})).resolves.toHaveProperty('parts');
    await expect(extractor.extractElement({...config,ocrSource:'changes',parts:[{name:'choice',x:14,y:82,width:130,height:22,ocrSource:'live'}]})).rejects.toThrow(/anchor was not located/);
    const unavailable=await extractor.extractElements([config,{...config,name:'present',ocrSource:'changes',ocrRect:undefined}]);
    expect(unavailable.elements).toHaveLength(2);
    expect(unavailable.elements[0]!.valueState).toBe('unavailable');
    expect(unavailable.filledElements+unavailable.emptyElements).toBe(1);
    await expect(field.toBeEmpty({timeout:0})).rejects.toThrow(/anchor was not located/);
    await expect(field.toHaveValue('',{timeout:0})).rejects.toThrow(/anchor was not located/);
    await expect(field.not.toContainText('phone',{timeout:0})).rejects.toThrow(/anchor was not located/);
    await expect(field.toHaveValue('email',{timeout:0})).rejects.toThrow(/anchor was not located/);
    const appears=(async()=>{await new Promise(r=>setTimeout(r,250));await draw(page,'email',220,180);})();
    await field.toHaveValue('email',{timeout:3000});
    await appears;
    // A handler callback may refresh the same extractor; capture must not hold
    // its frame queue while dispatching that callback.
    const handlerDir=path.join(root,'handler');fs.mkdirSync(path.join(handlerDir,'templates'),{recursive:true});
    fs.copyFileSync(blank,path.join(handlerDir,'blank.png'));fs.copyFileSync(template,path.join(handlerDir,'templates/title.png'));
    fs.writeFileSync(path.join(handlerDir,'index.json'),JSON.stringify({elements:[{name:'contactMethod',filename:'title.png',type:'dropdown',ocrSource:'live',ocrRect:config.ocrRect}]}));
    await configure({storage:{root}});let handled=0;
    const remove=addScreenHandler('handler',async matched=>{handled++;await matched.element('contactMethod').toHaveValue('email');},{times:1,noWaitAfter:true});
    try {await field.toHaveValue('email');expect(handled).toBe(1);} finally {remove();}

  } finally {extractor.cleanup();await cleanupOCR();fs.rmSync(root,{recursive:true,force:true});}
});

test('scopes duplicate text below a visual header and follows it when the window moves', async ({ page }) => {
  await page.setContent('<canvas width="1000" height="600"></canvas><style>body{margin:0}</style>');
  const paint = (offset: number, result = true, header = true, sku = 'LT240') => page.evaluate(({ offset, result, header, sku }) => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 1000, 600);
    if (header) {
      ctx.fillStyle = '#173d65';
      ctx.fillRect(80, offset + 75, 110, 32);
      ctx.fillStyle = 'white';
      ctx.font = 'bold 22px Arial';
      ctx.fillText('SKU', 93, offset + 99);
    }
    ctx.fillStyle = 'black';
    ctx.font = '24px Arial';
    ctx.fillText('LT240', 93, offset + 49);
    if (result) ctx.fillText(sku, 93, offset + 150);
    ctx.fillText('Boundary item', 248, offset + 115);
  }, { offset, result, header, sku });

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'psv-scoped-text-'));
  try {
    await ensureOcrRuntime();
    await paint(30);
    const blank = path.join(root, 'blank.png');
    const template = path.join(root, 'sku.png');
    await page.screenshot({ path: blank });
    await page.screenshot({ path: template, clip: { x: 80, y: 105, width: 110, height: 32 } });
    const result = ScreenResult.bind(page, new FieldExtractor(await getOCRUtil()), {
      name: 'inventory', blankScreenPath: blank,
      elementConfigs: [{ name: 'skuHeader', type: ElementType.LABEL, templatePath: template }],
    }, root);
    const rows = result.below('skuHeader');
    expect(await result.getAllByText('LT240')).toHaveLength(2);
    expect(await rows.getAllByText('LT240')).toHaveLength(1);
    expect(await result.getAllByText('Boundary item')).toHaveLength(1);
    expect(await rows.getAllByText('Boundary item')).toEqual([]);
    const row = await rows.getByText(/LT240/g);
    expect(row.bounds().y).toBeGreaterThan(137);
    await paint(210);
    await page.evaluate(() => {
      document.querySelector('canvas')!.addEventListener('click', event => {
        document.title = String(event.offsetY);
      });
    });
    await row.click();
    expect(Number(await page.title())).toBeGreaterThan(317);
    const handlerDir = path.join(root, 'handler');
    fs.mkdirSync(path.join(handlerDir, 'templates'), { recursive: true });
    fs.copyFileSync(blank, path.join(handlerDir, 'blank.png'));
    fs.copyFileSync(template, path.join(handlerDir, 'templates/sku.png'));
    fs.writeFileSync(path.join(handlerDir, 'index.json'), JSON.stringify({
      elements: [{ name: 'skuHeader', filename: 'sku.png', type: 'label' }],
    }));
    await configure({ storage: { root } });
    const remove = addScreenHandler('handler.skuHeader', async () => paint(300), { times: 1, noWaitAfter: true });
    try {
      await row.click();
      expect(Number(await page.title())).toBeGreaterThan(407);
    } finally {
      remove();
    }

    const [pattern] = await rows.getAllByText(/^LT24[01]$/y);
    expect(pattern).toBeDefined();
    await paint(210, true, true, 'LT241');
    await pattern!.toBeVisible();
    await pattern!.toHaveText('LT241');
    await expect(pattern!.click()).rejects.toThrow('no longer visible');
    await paint(210, false);
    expect(await rows.getAllByText('LT240')).toEqual([]);
    await row.toBeHidden({ timeout: 0 });
    await expect(row.click()).rejects.toThrow('no longer visible');
    await expect(row.toHaveText('LT240', { timeout: 0 })).rejects.toThrow('no longer visible');
    await Promise.all([
      row.toHaveText('LT240', { timeout: 5_000 }),
      page.waitForTimeout(350).then(() => paint(210)),
    ]);
    await paint(210, true, false);
    await expect(rows.getAllByText('LT240')).rejects.toThrow('anchor "skuHeader" is not visible');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
