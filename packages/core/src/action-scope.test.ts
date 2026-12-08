import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Page } from '@playwright/test';
import { ScreenElement, type LiveScreen } from './element.js';
import { TextElement } from './text-element.js';
import { Strategies, mergeActionStrategies, setPageActionStrategies, clearPageActionStrategies, setClickStrategy, getClickStrategy, type ActionStrategies } from './strategies.js';
const rect={x:20,y:30,width:80,height:40};
const result={name:'field',value:'',location:rect,isEmpty:true,confidence:1};
const page=()=>({evaluate:vi.fn().mockResolvedValue(1),mouse:{click:vi.fn(),move:vi.fn(),dblclick:vi.fn()},keyboard:{press:vi.fn(),type:vi.fn(),insertText:vi.fn()}} as unknown as Page);
function element(p:Page,actions?:ActionStrategies) {
  const live:LiveScreen={actionStrategies:()=>actions,elementResult:()=>result,waitForElement:async()=>{},ensureFresh:async()=>{},markDirty:()=>{},paintOverlay:async()=>{},hideOverlay:async()=>{},matchOptions:()=>({})};
  return new ScreenElement(result,p,live);
}
afterEach(()=>{clearPageActionStrategies();setClickStrategy(undefined);});
describe('action strategy resolution',()=>{
  it('undefined slots inherit every configured recipe while defined slots still override',()=>{
    const base:ActionStrategies={click:Strategies.Click.offset({x:1,y:0}),fill:Strategies.Fill.backspaceAndType({maxLength:2}),hover:Strategies.Hover.default(),dblclick:Strategies.DblClick.default()};
    const inherited=mergeActionStrategies(base,{click:undefined,fill:undefined,hover:undefined,dblclick:undefined});
    expect(inherited).toEqual(base);
    const replacement=Strategies.Click.center();
    expect(mergeActionStrategies(base,{click:replacement,fill:undefined})).toEqual({...base,click:replacement});
    const p=page();setPageActionStrategies(p,base);setPageActionStrategies(p,{click:undefined,fill:undefined});
    expect(getClickStrategy(p).getPoint(rect)).toEqual({x:100,y:30});
  });
  it('keeps page, binding, call and text-locator clicks independent from legacy defaults',async()=>{
    const a=page(),b=page();setClickStrategy(Strategies.Click.offset({x:0,y:0}));
    setPageActionStrategies(a,{click:Strategies.Click.offset({x:1,y:0})});setPageActionStrategies(b,{click:Strategies.Click.offset({x:1,y:1})});
    const bound=element(a,{click:Strategies.Click.center()});
    await Promise.all([bound.click(),element(b).click()]);
    expect(a.mouse.click).toHaveBeenLastCalledWith(60,50);expect(b.mouse.click).toHaveBeenLastCalledWith(100,70);
    await bound.click({strategy:Strategies.Click.offset({x:0,y:1})});expect(a.mouse.click).toHaveBeenLastCalledWith(20,70);
    await bound.click();expect(a.mouse.click).toHaveBeenLastCalledWith(60,50);
    vi.mocked(a.evaluate).mockResolvedValueOnce(2);
    const screenshotRect = { x: 40, y: 60, width: 160, height: 80 };
    await new TextElement(
      { text: 'match', confidence: 1, location: screenshotRect }, 'match', a,
      undefined, undefined, undefined, { click: Strategies.Click.offset({ x: 0, y: 1 }) },
    ).click();
    expect(a.mouse.click).toHaveBeenLastCalledWith(20,70);
    expect(getClickStrategy().getPoint(rect)).toEqual({x:20,y:30});
    await element(a).click();expect(a.mouse.click).toHaveBeenLastCalledWith(100,30);
  });
  it('passes a binding click override through built-in hover and double-click recipes',async()=>{
    const p=page();const el=element(p,{click:Strategies.Click.offset({x:1,y:0}),hover:Strategies.Hover.default(),dblclick:Strategies.DblClick.default()});
    await el.hover();await el.dblclick();expect(p.mouse.move).toHaveBeenCalledWith(100,30);expect(p.mouse.dblclick).toHaveBeenCalledWith(100,30);
  });
  it('rejects invalid bounded-clear configuration before performing any input',()=>{
    for(const maxLength of [0,-1,1.5,Infinity,NaN])expect(()=>Strategies.Fill.backspaceAndType({maxLength})).toThrow(/positive safe integer/);
  });
});
