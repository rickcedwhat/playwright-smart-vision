import { expect, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createFixture, ElementType } from '../src/index.js';
import { applyScreen, validateScreenTemplates } from '../src/author/index.js';
import { configure, loadScreen } from '../src/configure.js';

const test = createFixture();
const names = ['Email alerts', 'Notifications', 'Billing', 'Privacy', 'Reports', 'SMS'];
const pair = { checked: 'states/tick.png', unchecked: 'states/empty.png' };

// Only fixture setup sees the DOM. Derive Detect input from the rendered
// controls and save the interior images once, independently of each label.
async function form(page: Page, info: TestInfo, oddSizes = false) {
  const dir = info.outputPath('screens', 'preferences');
  mkdirSync(dir + '/templates/states', { recursive: true });
  await configure({ storage: { root: info.outputPath('screens') } });
  await page.setViewportSize({ width: 480, height: 340 });
  await page.setContent(`
    <style>
      main { margin: 20px; width: fit-content }
      label { display:flex; align-items:center; gap:12px; padding:4px; margin:12px; width:fit-content }
      span { font: bold 18px/24px Arial; width:150px }
      b { border:2px solid #495668; display:block }
      i { display:block; width:20px; height:20px; background:white }
      ${oddSizes ? `
        i { width:19px; height:19px }
        span { line-height:25px }
        label:last-child b { align-self:flex-start }
      ` : ''}
      .tick i, .maybe i { background:#e7e7e7; color:white; font: bold 18px/20px Arial; text-align:center }
      .tick i::before, .maybe i::before { content:"✓" }
      .maybe i { background:#f3f3f3 }
      .dash i { background:linear-gradient(white 40%, #555 40% 60%, white 60%) }
      .absent { visibility:hidden }
      .unknown i { background:tomato }
      .noise i { background:repeating-linear-gradient(#fff, #fafafa 2px) }
      .focused b { outline: 3px solid #07f }
      .disabled span { color:#999 }
      .hover b { outline: 2px solid #099 }
    </style>
    <main>${names.map(name => `<label><b><i></i></b><span>${name}</span></label>`).join('')}</main>
    <script>
      window.clicks = [];
      document.addEventListener('click', e => {
        const row = e.target.closest('label');
        clicks.push(row?.textContent);
        if (e.target.closest('b') && row.className !== 'stuck') row.className = row.className === 'tick' ? '' : 'tick';
      });
    </script>
  `);
  const rows = page.locator('label');
  const display = (name: string, style: string) =>
    rows.nth(names.indexOf(name)).evaluate((row, style) => row.className = style, style);
  const save = async (name: string, style: string, file: string) => {
    await display(name, style);
    await rows.nth(names.indexOf(name)).locator('i').screenshot({ path: dir + '/templates/' + file });
  };
  await save('Email alerts', 'tick', pair.checked);
  await save('Email alerts', '', pair.unchecked);
  await save('Billing', 'dash', 'states/dash.png');
  await display('Notifications', 'focused');
  await display('Privacy', 'disabled');
  await display('Reports', 'hover');
  await page.screenshot({ path: dir + '/blank.png' });
  const detect = (selector: string) => page.locator(selector).evaluateAll(elements =>
    elements.map((el, index) => ({ ...el.getBoundingClientRect().toJSON(), id: index + 1 })));
  writeFileSync(dir + '/boxes.json', JSON.stringify({
    ...page.viewportSize(), boxes: await detect('b'), labels: await detect('span'),
  }));

  const appearances: Record<string, string> = {
    Notifications: 'focus-ring', Billing: 'horizontal-line', Privacy: 'gray-label', Reports: 'hover-border',
  };
  applyScreen('preferences', { elements: names.map((name, i) => ({
    name, type: 'checkbox', boxIds: [i + 1], labelIds: [i + 1],
    checkboxStates: name === 'Billing' ? { ...pair, indeterminate: 'states/dash.png' } : pair,
    ...(appearances[name] && { variants: {
      [appearances[name]!]: { filename: name.toLowerCase() + '.png', enabled: name !== 'Privacy' },
    } }),
  })) });
  applyScreen('preferences');
  const loaded = loadScreen('preferences');
  expect(loaded.elementConfigs.every(element => element.checkboxStates?.checked === dir + '/templates/' + pair.checked)).toBe(true);
  expect(await validateScreenTemplates(loaded)).toEqual([]);
  await display('Email alerts', 'tick');
  return { display, clicks: () => page.evaluate(() => Reflect.get(window, 'clicks')) };
}

test('shared state images follow each label and verify transitions without a second click', async ({ page, vision }, info) => {
  const { clicks, display } = await form(page, info);
  const prefs = vision.screen('preferences');
  const email = prefs.element('Email alerts');
  const notifications = prefs.element('Notifications');
  const billing = prefs.element('Billing');
  const privacy = prefs.element('Privacy');
  const sms = prefs.element('SMS');
  const reports = prefs.element('Reports');
  await email.toBeChecked({ timeout: 0 });
  await sms.toBeUnchecked({ timeout: 0 });
  await notifications.toHaveVariant('focus-ring');
  await notifications.toBeUnchecked({ timeout: 0 });
  await reports.toHaveVariant('hover-border');
  await reports.toBeUnchecked({ timeout: 0 });
  await billing.toHaveVariant('horizontal-line');
  expect(billing.value()).toBe('indeterminate');
  await billing.not.toBeChecked({ timeout: 0 });
  await billing.not.toBeUnchecked({ timeout: 0 });
  await expect(billing.check()).rejects.toThrow(/indeterminate/);
  await expect(billing.uncheck()).rejects.toThrow(/indeterminate/);
  await privacy.toBeDisabled();
  await privacy.toBeUnchecked({ timeout: 0 });
  await expect(privacy.check()).rejects.toThrow(/disabled/);
  await email.check();
  await notifications.uncheck();
  expect(await clicks()).toEqual([]);

  const before = email.location();
  await page.locator('main').evaluate(el => el.style.marginLeft = 'auto');
  await email.uncheck();
  expect(email.location()).not.toEqual(before);
  await email.uncheck();
  await email.toBeUnchecked({ timeout: 0 });
  await email.check();
  await email.check();
  await email.toBeChecked({ timeout: 0 });
  await notifications.toBeUnchecked({ timeout: 0 });
  expect(await clicks()).toEqual(['Email alerts', 'Email alerts']);

  await sms.check();
  await sms.check();
  await sms.toBeChecked({ timeout: 0 });
  await email.toBeChecked({ timeout: 0 });
  expect(await clicks()).toEqual(['Email alerts', 'Email alerts', 'SMS']);

  await display('Email alerts', 'stuck');
  await expect(email.check({ timeout: 0 })).rejects.toThrow(/is not checked.*Checkbox unchecked/);
  expect(await clicks()).toHaveLength(4);
});

test('a caption that includes only part of the box stays anchored when it changes', async ({ page, vision }, info) => {
  await page.setViewportSize({ width: 320, height: 180 });
  await page.setContent(`
    <style>
      button { font:16px Arial; margin:3em; display:flex; align-items:center; padding:0; border:0; background:white }
      i { margin-left:-1em; margin-right:1em; width:4em; height:4em; background:white }
      .selected i { background:black }
    </style>
    <button onclick="this.classList.toggle('selected')"><i></i>Alerts</button>
  `);
  const row = page.locator('button');
  const box = row.locator('i');
  const blank = info.outputPath('blank.png');
  const templatePath = info.outputPath('caption.png');
  const checked = info.outputPath('selected.png');
  const unchecked = info.outputPath('empty.png');
  await page.screenshot({ path: blank });
  await row.screenshot({ path: templatePath });
  await box.screenshot({ path: unchecked });
  await row.evaluate(el => el.classList.add('selected'));
  await box.screenshot({ path: checked });
  await row.evaluate(el => el.classList.remove('selected'));
  // Derive the partial overlap from the rendered fixture, including the
  // portion of the value that extends past the caption's left edge.
  const ocrRect = await box.evaluate(el => {
    const anchor = el.parentElement!.getBoundingClientRect();
    const value = el.getBoundingClientRect();
    return { x: value.left - anchor.left, y: value.top - anchor.top, width: value.width, height: value.height };
  });
  const alerts = vision.screen({ name: 'alerts', blankScreenPath: blank, elementConfigs: [
    { name: 'alerts', type: ElementType.CHECKBOX, templatePath, ocrRect, checkboxStates: { checked, unchecked } },
  ] }).element('alerts');
  await alerts.check({ timeout: 0 });
  await alerts.toBeChecked({ timeout: 0 });
  await alerts.uncheck({ timeout: 0 });
  await alerts.toBeUnchecked({ timeout: 0 });
});

test('a duplicate revealed by a click cannot confirm the transition', async ({ page, vision }, info) => {
  const { display, clicks } = await form(page, info);
  await display('Email alerts', 'stuck');
  await page.locator('label').first().evaluate(row => {
    row.addEventListener('click', () => {
      const copy = row.cloneNode(true) as HTMLElement;
      copy.className = 'tick';
      row.before(copy);
    }, { once: true });
  });
  const email = vision.screen('preferences').element('Email alerts');
  await expect(email.check({ timeout: 0 })).rejects.toThrow(/Ambiguous placement.*after one click/);
  expect(await clicks()).toEqual(['Email alerts']);
});

test('verification waits for a slow transition without repeating input', async ({ page, vision }, info) => {
  const { display, clicks } = await form(page, info);
  await display('Email alerts', 'stuck');
  await page.locator('label').first().evaluate(row => {
    row.addEventListener('click', () => {
      setTimeout(() => { row.className = 'tick'; }, 300);
    }, { once: true });
  });
  const email = vision.screen('preferences').element('Email alerts');
  await email.check({ timeout: 3000 });
  expect(email.value()).toBe('checked');
  expect(await clicks()).toEqual(['Email alerts']);
});

test('a zero-timeout checkbox assertion refreshes a previously missing caption', async ({ page, vision }, info) => {
  const { display } = await form(page, info);
  const prefs = vision.screen('preferences');
  await display('SMS', 'absent');
  await prefs.element('Email alerts').toBeChecked({ timeout: 0 });
  expect(prefs.elementResult('SMS')?.valueState).toBe('unavailable');
  await expect(prefs.element('SMS').not.toBeChecked({ timeout: 0 })).rejects.toThrow(/not located/);
  await display('SMS', 'tick');
  await prefs.element('SMS').toBeChecked({ timeout: 0 });
});

test('an unused handle observes a change after another checkbox populated the screen cache', async ({ page, vision }, info) => {
  const { display } = await form(page, info);
  const prefs = vision.screen('preferences');
  const email = prefs.element('Email alerts');
  const sms = prefs.element('SMS');
  await email.toBeChecked({ timeout: 0 });
  await display('SMS', 'tick');
  await expect(sms.toBeUnchecked({ timeout: 0 })).rejects.toThrow(/is not unchecked/);
  await sms.toBeChecked({ timeout: 0 });
});

test('ambiguous and unfamiliar crops show both references and never trigger input', async ({ page, vision }, info) => {
  const { clicks, display } = await form(page, info);
  const prefs = vision.screen('preferences');
  const email = prefs.element('Email alerts');
  await display('Email alerts', 'noise');
  await email.toBeUnchecked({ timeout: 0 });
  await display('Email alerts', 'maybe');
  await expect(email.check()).rejects.toThrow(/unreadable.*ambiguous scores.*checked=.*unchecked=.*region/);
  expect(info.attachments.map(item => item.name)).toEqual(expect.arrayContaining([
    'Email alerts observed checkbox', 'Email alerts expected checked', 'Email alerts expected unchecked',
  ]));
  await expect(email.uncheck()).rejects.toThrow(/ambiguous scores/);
  await expect(email.not.toBeChecked({ timeout: 0 })).rejects.toThrow(/ambiguous scores/);
  await expect(email.not.toBeUnchecked({ timeout: 0 })).rejects.toThrow(/ambiguous scores/);
  await expect(email.toBeUnchecked({ timeout: 0 })).rejects.toThrow(/ambiguous scores/);
  await expect(email.toBeChecked({ timeout: 0 })).rejects.toThrow(/ambiguous scores/);
  // A recognized visual variant can coexist with an unreadable value.
  await display('Notifications', 'focused maybe');
  const notifications = prefs.element('Notifications');
  await notifications.toHaveVariant('focus-ring', { timeout: 0 });
  await expect(notifications.check()).rejects.toThrow(/ambiguous scores/);
  await display('Email alerts', 'unknown');
  await expect(email.check()).rejects.toThrow(/weak match/);
  expect(await clicks()).toEqual([]);
});

for (const oddSizes of [false, true]) {
  test(`a known scale resizes the shared pair with ${oddSizes ? 'odd' : 'even'} crop dimensions`, async ({ page, vision }, info) => {
    await form(page, info, oddSizes);
    const frame = await page.screenshot();
    const prefs = vision.screen('preferences');
    const email = prefs.element('Email alerts');
    await email.toBeChecked({ timeout: 0 });
    const scale = 1.5;
    const { width, height } = page.viewportSize()!;
    await page.setViewportSize({ width: width * scale, height: height * scale });
    await page.setContent(`<body style="margin:0"><img style="width:100%" src="data:image/png;base64,${frame.toString('base64')}">`);
    prefs.setScale(scale);
    await email.toBeChecked({ timeout: 0 });
    const sms = prefs.element('SMS');
    await sms.toBeUnchecked({ timeout: 0 });
    // Centering the first box and top-aligning the last produces different
    // rounded heights for the same shared image in the odd-sized fixture.
    if (oddSizes) expect(email.info().ocrLocation?.height).not.toEqual(sms.info().ocrLocation?.height);
  });
}
