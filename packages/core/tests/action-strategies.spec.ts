import { expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFixture, Strategies, bindOcrScreen, createOcrExtractor, init, release, screen as initializedScreen, presets } from '../src/index.js';
import { ElementType, type ElementConfig } from '../src/types.js';
import type { ScreenConfig } from '../src/screen-config.js';

const test=createFixture();
test.use({ actionStrategies: {fill:Strategies.Fill.backspaceAndType({maxLength:2})} });

// Evaluator-owned event-only canvas, matching the demo's append/Backspace model.
// It deliberately ignores select-all and insertText. Runtime actions/assertions
// below use authored visual targets and OCR, not fixture state.
async function canvas(page:Page,root:string,value:string,name:string):Promise<ScreenConfig> {
  await page.setContent(`<canvas tabindex="0" width="1000" height="600"></canvas><style>body{margin:0}</style>`);
  await page.evaluate(value=>{
    const c=document.querySelector('canvas')!;const ctx=c.getContext('2d')!;let text=value;
    const draw=()=>{ctx.fillStyle='#fff';ctx.fillRect(0,0,1000,600);ctx.fillStyle='#173d65';ctx.fillRect(80,50,280,35);ctx.font='bold 20px Arial';ctx.fillStyle='#fff';ctx.fillText('Customer birth month',90,75);ctx.strokeStyle='#999';ctx.strokeRect(90,110,120,32);ctx.fillStyle='#111';ctx.font='22px Arial';ctx.fillText(text,98,134);};
    c.addEventListener('keydown',e=>{e.preventDefault();if(e.key==='Backspace')text=text.slice(0,-1);else if(e.key.length===1&&text.length<2)text+=e.key;draw();});draw();
  },value);
  const blank=path.join(root,`${name}-blank.png`),template=path.join(root,`${name}-title.png`);
  await page.screenshot({path:blank});await page.screenshot({path:template,clip:{x:80,y:50,width:280,height:35}});
  const config:ElementConfig={name:'month',type:ElementType.FIELD,templatePath:template,ocrSource:'live',ocrRect:{x:14,y:65,width:95,height:25}};
  return {name,blankScreenPath:blank,elementConfigs:[config]};
}
async function html(page:Page,root:string):Promise<ScreenConfig> {
  await page.setContent('<style>body{margin:0}label{position:absolute;left:80px;top:50px;font:bold 20px Arial;background:#173d65;color:white;width:280px;height:35px}input{position:absolute;left:90px;top:110px;width:120px;height:32px;font:22px Arial}</style><label>Native month input</label><input value="123456">');
  const blank=path.join(root,'html-blank.png'),template=path.join(root,'html-title.png');await page.screenshot({path:blank});await page.screenshot({path:template,clip:{x:80,y:50,width:280,height:35}});
  return {name:'native',blankScreenPath:blank,elementConfigs:[{name:'month',type:ElementType.FIELD,templatePath:template,ocrSource:'live',ocrRect:{x:14,y:65,width:100,height:28}}]};
}

test('fixture replacement, per-call override and simultaneous native/canvas pages retain their own actions',async({page,context,vision},info)=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-actions-'));
  const second=await context.newPage();const extractor=await createOcrExtractor();
  try {
    const canvasConfig=await canvas(page,root,'03','canvas');
    const nativeConfig=await html(second,root);
    const native=bindOcrScreen(second,nativeConfig,extractor,info.outputPath('native-shots'),{actions:presets.webview.strategies.actions});
    const field=vision.screen(canvasConfig,{actions:{fill:undefined}}).element('month');
    await Promise.all([field.fill('04'),native.element('month').fill('08')]);
    await Promise.all([field.toHaveValue('04'),native.element('month').toHaveValue('08')]);
    await field.fill('09',{strategy:Strategies.Fill.clearAndType()});await field.toHaveValue('00');
    await field.fill('09');await field.toHaveValue('09');
    // A per-screen override never mutates the fixture's recipe.
    const override=vision.screen(canvasConfig,{actions:{fill:Strategies.Fill.clearAndType()}}).element('month');
    await override.fill('04');await override.toHaveValue('00'); // Known unsupported select-all behavior stays explicit.
    await field.fill('12');await field.toHaveValue('12');
    await native.element('month').fill('11');await native.element('month').toHaveValue('11');
  } finally {extractor.cleanup();await second.close();fs.rmSync(root,{recursive:true,force:true});}
});

test.describe('default fixture actions',()=>{
  test.use({actionStrategies:{}});
  test('a later fixture can replace a longer native value with the default insertText strategy',async({page,vision})=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-actions-default-'));
    try {const config=await html(page,root);await vision.screen(config).element('month').fill('08');await vision.screen(config).element('month').toHaveValue('08');}finally{fs.rmSync(root,{recursive:true,force:true});}
  });
});

test('empty canvas entry uses the configured key-event recipe',async({page,vision})=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-actions-empty-'));
  try {const config=await canvas(page,root,'','empty');const field=vision.screen(config,{actions:{fill:Strategies.Fill.clearAndType()}}).element('month');await field.fill('03');await field.toHaveValue('03');}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('init page strategies keep an earlier binding stable when another page is initialized',async({page,context})=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'psv-actions-init-'));const second=await context.newPage();
  try {
    const a=await canvas(page,root,'03','init-a'),b=await html(second,root);
    await init({page,strategies:{actions:{fill:Strategies.Fill.backspaceAndType({maxLength:2})}}});
    await init({page,strategies:{actions:{fill:undefined}}});
    const first=initializedScreen(a,{wait:false});
    await init({page:second,...presets.webview});const other=initializedScreen(b,{wait:false});
    await Promise.all([first.element('month').fill('04'),other.element('month').fill('08')]);
    await Promise.all([first.element('month').toHaveValue('04'),other.element('month').toHaveValue('08')]);
  } finally {await release();await second.close();fs.rmSync(root,{recursive:true,force:true});}
});
