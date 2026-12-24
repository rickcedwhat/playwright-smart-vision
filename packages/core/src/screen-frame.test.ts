import { test, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as scaled from './utils/scaled-ocr.js';
import * as ocr from './utils/ocr.js';
import { scaleScreen } from './screen-scale.js';
import { ScreenResult, type ScreenExtractor } from './screen-result.js';
import { AmbiguousPlacementError, ValueReadConfigurationError, type ElementConfig, type ElementResult } from './types.js';

vi.mock('./utils/scaled-ocr.js', () => ({ scaledWords: vi.fn() }));

function fixture(configs: ElementConfig[], ready?: string | {any:string[]}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-frame-'));
  let frame='',captures=0,active=0,maxActive=0,fail=false,hidden=false;
  const element=(name:string,value:string):ElementResult=>({name,value,isEmpty:false,confidence:1,location:{x:10,y:10,width:100,height:20}});
  const extractor:ScreenExtractor={
    supportsStrictPlacement: true,
    async loadForms(_blank,shot){active++;maxActive=Math.max(maxActive,active);frame=await fs.promises.readFile(shot,'utf8');},
    async extractElements(cs){
      const start=frame;
      try {
        await delay(5);expect(frame).toBe(start);
        if(fail){fail=false;throw new ValueReadConfigurationError('bad value geometry');}
        const elements=cs.map(c=>({...element(c.name,frame),parts:c.parts?.map(p=>element(p.name,frame))}));
        return {elements,totalElements:elements.length,filledElements:elements.length,emptyElements:0};
      } finally {active--;}
    },
    async locateOnScreenshot(_shot,c){return {...element(c.name,''),confidence:hidden?0:1,isEmpty:true};},
  };
  const clicks: number[][] = [];
  let interrupted = false;
  const page = {
    evaluate: async () => 1,
    isClosed: () => false,
    context: () => ({ grantPermissions: async () => {} }),
    mouse: {
      click: async (x: number, y: number) => { clicks.push([x, y]); },
      move: async () => {},
    },
    async screenshot({ path: file }: { path: string }) {
      const n = ++captures;
      if (interrupted) {
        interrupted = false;
        throw new Error('Navigation interrupted screenshot');
      }
      await fs.promises.writeFile(file, 'frame-' + n);
      const image = Buffer.alloc(24);
      image.writeUInt32BE(800, 16);
      image.writeUInt32BE(600, 20);
      return image;
    },
  };
  const config = {name:'same-screen',blankScreenPath:'/blank',elementConfigs:configs,...(ready?{ready}:{})};
  const bind=()=>ScreenResult.bind(page as never,extractor,config,root,{
    unhover:false, atScale: scale => scaleScreen(config, bytes => bytes, scale),
  });
  return {root,extractor,bind,clicks,interruptCapture:()=>{interrupted=true;},counts:()=>({captures,maxActive}),setHidden:(value=true)=>{hidden=value;},fail:()=>{fail=true;},close:()=>fs.rmSync(root,{recursive:true,force:true})};
}

test('overlapping bindings keep their own screenshot and load/extract transaction',async()=>{
  const f=fixture([{name:'selected',ocrSource:'live'}]);
  try {
    const a=f.bind(),b=f.bind();
    await Promise.all([a.refresh(),b.refresh()]);
    expect(a.elementResult('selected')!.value).toBe('frame-1');
    expect(b.elementResult('selected')!.value).toBe('frame-2');
    expect(f.counts().maxActive).toBe(1);
    expect(fs.readdirSync(f.root)).toEqual(['same-screen-live.png']);
  } finally {f.close();}
});

test('same-binding refreshes coalesce and failed extraction does not poison the shared queue',async()=>{
  const f=fixture([{name:'selected'}]);
  try {
    const a=f.bind();await Promise.all([a.refresh(),a.refresh()]);expect(f.counts().captures).toBe(1);
    f.fail();const b=f.bind();const outcomes=await Promise.allSettled([a.refresh(),b.refresh()]);
    expect(outcomes.map(x=>x.status).sort()).toEqual(['fulfilled','rejected']);
    const ok=outcomes.findIndex(x=>x.status==='fulfilled');expect([a,b][ok]!.elementResult('selected')!.value).toBe('frame-'+(ok+2));
  } finally {f.close();}
});

test('hidden waits invalidate existing part handles without mixing or partially publishing comparisons',async()=>{
  const f=fixture([{name:'row',parts:[{name:'choice',x:0,y:0,width:40,height:20,ocrSource:'live'}]},{name:'sibling'}]);
  try {
    const r=f.bind();await r.refresh();const part=r.element('row').part('choice');
    expect(part.confidence()).toBe(1);f.setHidden();await part.toBeHidden({timeout:200});
    expect(part.confidence()).toBe(0);expect(part.location().width).toBe(0);
    expect(r.count()).toBe(2);expect(r.allElements().map(e=>e.value())).toEqual(['frame-1','frame-1']);
    const fresh=f.bind();await fresh.waitFor({visible:false,timeout:200});
    expect(fresh.count()).toBe(0);expect(fresh.allElements()).toEqual([]);
  } finally {f.close();}
});

test.each([undefined,{any:['selected']}])('visible waits propagate permanent read errors (%j)',async ready=>{
  const f=fixture([{name:'selected'}],ready);
  try {f.fail();await expect(f.bind().waitFor({timeout:200})).rejects.toThrow('bad value geometry');expect(f.counts().captures).toBe(1);}
  finally {f.close();}
});

test('parent freshness follows effective part sources and respects part/clipboard overrides',()=>{
  const configs:ElementConfig[]=[{name:'row',ocrSource:'changes',parts:[{name:'choice',x:0,y:0,width:40,height:20,ocrSource:'live'}]}];
  const f=fixture(configs);
  try {
    expect(f.bind().matchOptions('row').ocrSource).toBe('live');
    configs[0]!.ocrSource='live';configs[0]!.parts![0]!.ocrSource='changes';expect(f.bind().matchOptions('row').ocrSource).toBe('changes');
    expect(f.bind().matchOptions('row','choice').ocrSource).toBe('changes');
    configs[0]!.parts![0]!.ocrSource='live';configs[0]!.parts![0]!.read='clipboard';expect(f.bind().matchOptions('row').ocrSource).toBe('changes');
  } finally {f.close();}
});

test('a newer invalidation is not consumed by an older in-flight refresh',async()=>{
  const f=fixture([{name:'selected'}]);
  let release!:()=>void,entered!:()=>void;
  const held=new Promise<void>(r=>{release=r;}),started=new Promise<void>(r=>{entered=r;});
  const extract=f.extractor.extractElements!;let first=true;
  f.extractor.extractElements=async configs=>{if(first){first=false;entered();await held;}return extract(configs);};
  try {
    const r=f.bind();const initial=r.refresh();await started;r.markDirty();const fresh=r.ensureFresh();release();await Promise.all([initial,fresh]);
    expect(f.counts().captures).toBe(2);expect(r.elementResult('selected')!.value).toBe('frame-2');
  } finally {release();f.close();}
});

test('an older value extraction cannot erase a newer hidden-part observation',async()=>{
  const f=fixture([{name:'row',parts:[{name:'choice',x:0,y:0,width:40,height:20}]}]);
  let release!:()=>void,entered!:()=>void;
  const held=new Promise<void>(r=>{release=r;}),started=new Promise<void>(r=>{entered=r;});
  const extract=f.extractor.extractElements!;
  f.extractor.extractElements=async configs=>{entered();await held;return extract(configs);};
  try {
    const r=f.bind(),pending=r.refresh();await started;f.setHidden();await r.waitForElement('row',{visible:false,timeout:200});release();await pending;
    expect(r.element('row').part('choice').confidence()).toBe(0);
    expect(r.element('row').part('choice').location().width).toBe(0);
  } finally {release();f.close();}
});

test('hidden invalidation includes parts supplied only by a custom extractor',async()=>{
  const f=fixture([{name:'row'}]);const extract=f.extractor.extractElements!;
  f.extractor.extractElements=async configs=>{const c=await extract(configs);c.elements[0]!.parts=[{name:'dynamic',value:'email',confidence:1,isEmpty:false,location:{x:10,y:10,width:40,height:20}}];return c;};
  try {
    const r=f.bind();await r.refresh();const part=r.element('row').part('dynamic');f.setHidden();await part.toBeHidden({timeout:200});
    expect(part.confidence()).toBe(0);expect(part.location().width).toBe(0);
  } finally {f.close();}
});

test('a fresh action keeps unavailable reads and named part values with the new geometry', async () => {
  const f = fixture([{ name: 'row' }]);
  const row: ElementResult = {
    name: 'row', location: { x: 0, y: 0, width: 100, height: 20 },
    confidence: 1, value: '', isEmpty: false, valueState: 'unavailable', unavailableReason: 'obscured',
  };
  try {
    f.extractor.extractElements = async (_, options) => {
      const city = { name: 'city', location: { ...row.location, x: 40 }, confidence: 1, value: 'Boston', isEmpty: false };
      const other = { ...city, name: 'state', value: 'MA' };
      const result: ElementResult = options?.locateOnly ? {
        name: row.name, location: row.location, confidence: 1, value: '', isEmpty: true,
        parts: [other, city].map(part => ({ ...part, location: { ...part.location, x: 80 }, value: '', isEmpty: true })),
      } : { ...row, parts: [city, other] };
      return { elements: [result], totalElements: 1, filledElements: 0, emptyElements: 0 };
    };
    const screen = f.bind();
    const target = screen.element('row');
    await screen.refresh();
    await target.hover();
    expect(() => target.value()).toThrow('obscured');
    expect(target.part('city').value()).toBe('Boston');
    expect(target.part('city').location().x).toBe(80);
    expect(target.part('state').value()).toBe('MA');
  } finally { f.close(); }
});

test('no-op check invalidates stale comparisons and custom toggles use the current state', async () => {
  const f = fixture([{ name: 'toggle', customMatcher: () => ({ value: 'checked', confidence: 1, isEmpty: false }) }]);
  try {
    let checked = false;
    f.extractor.extractElements = async () => ({
      elements: [{
        name: 'toggle', value: checked ? 'checked' : 'unchecked', isEmpty: false,
        confidence: 1, location: { x: 20, y: 30, width: 40, height: 20 },
      }],
      totalElements: 1, filledElements: 1, emptyElements: 0,
    });
    const screen = f.bind();
    await screen.refresh();
    const toggle = screen.element('toggle');
    checked = true;
    await toggle.check();
    expect(f.clicks).toHaveLength(0);
    await expect(screen.element('toggle').toBeUnchecked({ timeout: 0 })).rejects.toThrow(/not unchecked/);
    await toggle.uncheck();
    expect(f.clicks).toEqual([[40, 40]]);
  } finally { f.close(); }
});

test('action retries a failed capture once and propagates permanent configuration errors', async () => {
  const f = fixture([{ name: 'button' }]);
  try {
    const target = f.bind().element('button');
    f.interruptCapture();
    await target.click({ timeout: 2000 });
    expect(f.counts().captures).toBe(2);
    expect(f.clicks).toEqual([[60, 20]]);
    f.fail();
    await expect(target.click({ timeout: 2000 })).rejects.toThrow('bad value geometry');
    expect(f.counts().captures).toBe(3);
    expect(f.clicks).toHaveLength(1);
  } finally { f.close(); }
});

test('a successful observation may finish after the retry deadline', async () => {
  const f = fixture([{ name: 'button' }]);
  try {
    // The fixture spends at least 5ms extracting the frame.
    await f.bind().element('button').click({ timeout: 1 });
    expect(f.counts().captures).toBe(1);
    expect(f.clicks).toEqual([[60, 20]]);
  } finally { f.close(); }
});


test.each(['refresh', 'click'])('changing scale during %s discards the old frame before use', async operation => {
  const f = fixture([{ name: 'save' }]);
  try {
    const preview = f.bind();
    const save = preview.element('save');
    const original = f.extractor.extractElements!;
    f.extractor.extractElements = async (...args) => {
      const result = await original(...args);
      preview.setScale(1.25);
      return result;
    };
    const pending = operation === 'refresh' ? preview.refresh() : save.click();
    await expect(pending).rejects.toThrow(/scale changed/);
    expect(preview.count()).toBe(0);
    expect(f.clicks).toEqual([]);
    f.extractor.extractElements = original;
    await save.click();
    expect(f.clicks).toHaveLength(1);
  } finally { f.close(); }
});

test('a retained part cannot read a stale value after changing scale', async () => {
  const f = fixture([{ name: 'row', parts: [{ name: 'city', x: 0, y: 0, width: 12, height: 8 }] }]);
  try {
    const preview = f.bind();
    await preview.refresh();
    const city = preview.element('row').part('city');
    expect(city.value()).toBe('frame-1');
    expect(() => preview.setScale(0.001)).toThrow(/invalid value region/);
    expect(city.value()).toBe('frame-1');
    preview.setScale(1.25);
    expect(() => city.value()).toThrow(/scale changed/);
    await city.toHaveValue('frame-2', { timeout: 0 });
  } finally { f.close(); }
});

test.each(['click', 'clipboard'])('a scale change during the overlay cancels %s even if the handle is refreshed', async operation => {
  const f = fixture([{ name: 'save' }]);
  try {
    const preview = f.bind();
    const save = preview.element('save');
    preview.paintOverlay = async () => {
      preview.paintOverlay = async () => {};
      preview.setScale(1.25);
      await save.toBeVisible();
    };
    const pending = operation === 'click' ? save.click() : save.toHaveValue('Atlas', { read: 'clipboard', timeout: 0 });
    await expect(pending).rejects.toThrow(/scale changed before input/);
    expect(f.clicks).toEqual([]);
  } finally { f.close(); }
});

test('opening a menu cannot compare frames at different scales', async () => {
  const f = fixture([{ name: 'state' }]);
  try {
    const preview = f.bind();
    const rect = { x: 10, y: 10, width: 100, height: 20 };
    await expect(preview.openMenu(rect, 'Illinois', async () => {
      preview.setScale(1.25);
    })).rejects.toThrow(/scale changed/);
    expect(f.counts().captures).toBe(1);
  } finally { f.close(); }
});

test('a locate-only click after scaling leaves the retained handle ready for a new read', async () => {
  const f = fixture([{ name: 'field', ocrSource: 'live' }]);
  try {
    const screen = f.bind();
    await screen.refresh();
    const field = screen.element('field');
    screen.setScale(1.25);
    await field.click({ timeout: 0 });
    expect(() => field.value()).toThrow(/scale changed/);
    await screen.refresh();
    expect(field.value()).toBe('frame-3');
  } finally { f.close(); }
});

test.each(['screen', 'element'])('hidden %s geometry cannot complete a pending scale read', async source => {
  const f = fixture([{ name: 'field', ocrSource: 'live' }]);
  try {
    const screen = f.bind();
    await screen.refresh();
    const field = screen.element('field');
    screen.setScale(1.25);
    await field.click({ timeout: 0 });
    f.setHidden();
    if (source === 'screen') await screen.waitForElement('field', { visible: false, timeout: 200 });
    else await field.toBeHidden({ timeout: 200 });
    expect(field.confidence()).toBe(0);
    expect(() => field.value()).toThrow(/scale changed/);
    f.setHidden(false);
    await screen.refresh();
    expect(field.value()).toBe('frame-4');
  } finally { f.close(); }
});

test('visibility exposes the final capture failure but clears it after a normal miss', async () => {
  const f = fixture([{ name: 'toast' }]);
  try {
    const screen = f.bind();
    f.interruptCapture();
    await expect(screen.waitForElement('toast', { timeout: 0 })).rejects.toMatchObject({
      cause: expect.objectContaining({ message: 'Navigation interrupted screenshot' }),
    });
    f.setHidden();
    f.interruptCapture();
    await expect(screen.waitForElement('toast', { timeout: 320 })).rejects.toMatchObject({ cause: undefined });
    expect(f.counts().captures).toBeGreaterThanOrEqual(3);
  } finally { f.close(); }
});

test('two missing scope landmarks consume a single deadline across frames', async () => {
  const f = fixture(['header', 'footer'].map(name => ({ name, templatePath: name + '.png' })));
  const locate = f.extractor.locateOnScreenshot;
  const calls: string[] = [];
  let clock = 1000;
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  try {
    f.extractor.locateOnScreenshot = async (shot, anchor) => {
      calls.push(anchor.name);
      // The missing header returns on the next frame, but the footer is gone.
      clock += 100;
      const result = await locate(shot, anchor);
      return { ...result, confidence: calls.length === 2 ? 1 : 0 };
    };
    const scope = f.bind().below('header').above('footer');
    await expect(scope.getByText('SKU', { timeout: 300 })).rejects.toThrow(/within 300ms.*footer.*not visible/);
    expect(calls).toEqual(['header', 'header', 'footer']);
    expect(f.counts().captures).toBe(2);
  } finally {
    now.mockRestore();
    f.close();
  }
});

test('an exhausted OCR fallback cannot prove scoped text is hidden', async () => {
  const f = fixture([{ name: 'header', templatePath: 'header.png' }]);
  let now = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const engine = new ocr.OCRUtil();
  const provider = vi.spyOn(ocr, 'getOCRUtil').mockResolvedValue(engine);
  const read = vi.spyOn(engine, 'extractPageWords').mockResolvedValue([]);
  const expire = async () => { now += 100; return []; };
  try {
    const screen = f.bind();
    read.mockResolvedValueOnce([{ text: 'Ready', x: 20, y: 50, width: 70, height: 20, confidence: 99 }]);
    const target = await screen.below('header').getByText('Ready', { timeout: 0 });
    read.mockClear().mockImplementationOnce(expire);
    await expect(target.toBeHidden({ timeout: 100 })).rejects.toThrow('not hidden');
    expect(read).toHaveBeenCalledTimes(1);

    // Automatic segmentation finished, but the scaled pass could not start.
    read.mockClear().mockResolvedValueOnce([]).mockImplementationOnce(expire);
    await expect(target.toBeHidden({ timeout: 100 })).rejects.toThrow('not hidden');
    expect(read).toHaveBeenCalledTimes(2);

    read.mockClear().mockImplementationOnce(expire);
    await expect(screen.getByText('Ready', { timeout: 100 })).rejects.toThrow('within 100ms');
    expect(read).toHaveBeenCalledTimes(1);

    // Regex misses complete after sparse and automatic segmentation.
    read.mockClear().mockResolvedValueOnce([{ text: 'Ready', x: 20, y: 50, width: 70, height: 20, confidence: 99 }]);
    const regex = await screen.below('header').getByText(/Ready/, { timeout: 0 });
    await regex.toBeHidden({ timeout: 100 });
    expect(read).toHaveBeenCalledTimes(3);
  } finally {
    clock.mockRestore();
    provider.mockRestore();
    read.mockRestore();
    f.close();
  }
});

test('a legacy extractor cannot silently opt out of placement checks', async () => {
  const f = fixture([{ name: 'save' }]);
  try {
    Object.assign(f.extractor, { supportsStrictPlacement: false });
    await expect(f.bind().element('save').click()).rejects.toThrow(/competing template placements/);
    expect(f.clicks).toEqual([]);
  } finally { f.close(); }
});

for (const operation of ['copyFileSync', 'rmSync'] as const) {
  test(`a placement refusal survives ${operation} failure without retrying`, async () => {
    const f = fixture([{ name: 'save' }]);
    const refused = new AmbiguousPlacementError('same-screen.save', []);
    const original = f.extractor.extractElements!;
    let calls = 0;
    f.extractor.extractElements = async (...args) => {
      if (++calls > 1) return original(...args);
      if (operation === 'copyFileSync') {
        fs.mkdirSync(path.join(f.root, 'same-screen-live.png'));
      } else {
        const shot = path.join(f.root, fs.readdirSync(f.root)[0]!);
        fs.unlinkSync(shot);
        fs.mkdirSync(shot);
      }
      throw refused;
    };
    try {
      await expect(f.bind().element('save').click({ timeout: 500 })).rejects.toBe(refused);
      expect(f.counts().captures).toBe(1);
      expect(f.clicks).toEqual([]);
      if (operation === 'copyFileSync') expect(fs.readdirSync(f.root)).toEqual(['same-screen-live.png']);
    } finally { f.close(); }
  });
}

test('strict OCR refuses weak hits and incomplete checks, even after one strong native match', async () => {
  const f = fixture([]);
  let now = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const engine = new ocr.OCRUtil();
  const provider = vi.spyOn(ocr, 'getOCRUtil').mockResolvedValue(engine);
  const hit = { text: 'Confirm', x: 20, y: 50, width: 70, height: 20, confidence: 96 };
  const read = vi.spyOn(engine, 'extractPageWords').mockResolvedValue([]);
  const retry = vi.spyOn(scaled, 'scaledWords').mockResolvedValue([]);
  try {
    const screen = f.bind();
    read.mockResolvedValueOnce([hit]).mockImplementationOnce(async () => { now += 100; return []; });
    await expect(screen.getByText('Confirm', { strict: true, timeout: 100 })).rejects.toThrow(/within 100ms/);
    expect(retry).not.toHaveBeenCalled();
    expect(f.counts().captures).toBe(1);
    retry.mockResolvedValueOnce([{ ...hit, confidence: 50 }]);
    await expect(screen.getByText('Confirm', { strict: true, timeout: 0 })).rejects.toThrow(/not found/);
    read.mockResolvedValueOnce([hit]);
    retry.mockResolvedValueOnce([{ ...hit, y: 100 }]);
    await expect(screen.getByText('Confirm', { strict: true, timeout: 0 })).rejects.toThrow(/2 matches/);
    expect(f.clicks).toEqual([]);
  } finally {
    retry.mockRestore();
    read.mockRestore();
    provider.mockRestore();
    clock.mockRestore();
    f.close();
  }
});

test('strict hidden polling accepts one weak read only after a complete observation', async () => {
  const f = fixture([]);
  const engine = new ocr.OCRUtil();
  const provider = vi.spyOn(ocr, 'getOCRUtil').mockResolvedValue(engine);
  const hit = { text: 'Saved', x: 20, y: 50, width: 70, height: 20, confidence: 96 };
  const read = vi.spyOn(engine, 'extractPageWords').mockResolvedValue([]);
  const retry = vi.spyOn(scaled, 'scaledWords').mockResolvedValue([{ ...hit, confidence: 40 }]);
  try {
    read.mockResolvedValueOnce([hit]);
    const saved = await f.bind().getByText('Saved', { strict: true, timeout: 0 });
    await saved.toBeHidden({ timeout: 0 });
    await expect(saved.toBeVisible({ timeout: 0 })).rejects.toThrow(/not visible/);
    await expect(saved.click()).rejects.toThrow(/Weak OCR/);
    expect(f.clicks).toEqual([]);
    retry.mockRejectedValueOnce(new Error('interrupted'));
    await expect(saved.toBeHidden({ timeout: 0 })).rejects.toThrow(/not hidden/);
    read.mockResolvedValueOnce([hit, { ...hit, y: 100 }]);
    await expect(saved.toBeHidden({ timeout: 0 })).rejects.toThrow(/2 matches/);
  } finally {
    retry.mockRestore();
    read.mockRestore();
    provider.mockRestore();
    f.close();
  }
});

test('three shifted reads identify the same occurrence regardless of confidence order', async () => {
  const f = fixture([]);
  const engine = new ocr.OCRUtil();
  const provider = vi.spyOn(ocr, 'getOCRUtil').mockResolvedValue(engine);
  const word = (x: number, confidence: number) => ({ text: 'OK', x, y: 20, width: 10, height: 10, confidence });
  const read = vi.spyOn(engine, 'extractPageWords');
  const retry = vi.spyOn(scaled, 'scaledWords').mockResolvedValue([word(17, 60)]);
  try {
    const screen = f.bind();
    for (const [sparse, auto] of [[50, 96], [96, 50]] as const) {
      read.mockResolvedValueOnce([word(20, sparse)]).mockResolvedValueOnce([word(23, auto)]);
      const ok = await screen.getByText('OK', { strict: true, timeout: 0 });
      expect(ok.bounds().x).toBe(auto > sparse ? 23 : 20);
    }
  } finally {
    retry.mockRestore();
    read.mockRestore();
    provider.mockRestore();
    f.close();
  }
});
