import type { Page } from '@playwright/test';
import type { Rect } from './types.js';
import type { OcrStrategy } from './utils/ocr.js';
export type { OcrStrategy };

// ─── Strategy interfaces ──────────────────────────────────────────────────────

/** Convert a screenshot region once, before passing it to a Playwright input strategy. */
export function cssInputRect(rect: Rect, deviceScale: number): Rect {
  return {
    x: rect.x / deviceScale,
    y: rect.y / deviceScale,
    width: rect.width / deviceScale,
    height: rect.height / deviceScale,
  };
}

export interface ClickStrategy {
  /** Returns the point to click in CSS pixels given the live element's CSS rectangle. */
  getPoint(rect: Rect): { x: number; y: number };
}

export interface FillStrategy {
  /** Full fill sequence: focus, select, type. Owns all keyboard/mouse steps. */
  fill(page: Page, rect: Rect, text: string): Promise<void>;
}

export interface HoverStrategy {
  /** Full hover lifetime: move to the element, wait, done. */
  hover(page: Page, rect: Rect, actions?: ActionStrategies): Promise<void>;
}

export interface DblClickStrategy {
  /** Full double-click lifetime. */
  dblclick(page: Page, rect: Rect, actions?: ActionStrategies): Promise<void>;
}

export interface SelectOptionContext {
  page: Page;
  /** Screenshot pixels for comparison with findText bounds. Use open() to dispatch input. */
  rect: Rect;
  value: string;
  open(): Promise<void>;
  /** Open once and read only new options in an attached visual menu. */
  openMenu?(): ReturnType<SelectOptionContext['findText']>;
  findText(value: string): Promise<Array<{ bounds(): Rect; click(): Promise<void> }>>;
}

/** Explicit selection recipes are verified by the selected-value reader. */
export interface SelectOptionStrategy {
  select(context: SelectOptionContext): Promise<void>;
}

/** Interaction recipes scoped to a fixture, screen, or initialized page. */
export interface ActionStrategies {
  click?: ClickStrategy | undefined;
  fill?: FillStrategy | undefined;
  selectOption?: SelectOptionStrategy | undefined;
  hover?: HoverStrategy | undefined;
  dblclick?: DblClickStrategy | undefined;
}

/** Undefined overrides inherit; they never erase a configured action recipe. */
export function mergeActionStrategies(base?: ActionStrategies, overrides?: ActionStrategies): ActionStrategies {
  return { ...base, ...Object.fromEntries(Object.entries(overrides ?? {}).filter(([, value]) => value !== undefined)) };
}

let pageActions = new WeakMap<Page, ActionStrategies>();
export function setPageActionStrategies(page: Page, actions: ActionStrategies): void {
  pageActions.set(page, mergeActionStrategies(pageActions.get(page), actions));
}
export function clearPageActionStrategies(): void { pageActions = new WeakMap(); }

export interface CaptureStrategy {
  unhover: boolean;
  unhoverPoint?: { x: number; y: number };
}

// ─── Module-level state ───────────────────────────────────────────────────────

let globalClickStrategy: ClickStrategy | undefined;
let globalFillStrategy: FillStrategy | undefined;
let globalHoverStrategy: HoverStrategy | undefined;
let globalDblClickStrategy: DblClickStrategy | undefined;

export function setClickStrategy(s: ClickStrategy | undefined): void {
  globalClickStrategy = s;
}
export function setFillStrategy(s: FillStrategy | undefined): void {
  globalFillStrategy = s;
}
export function setHoverStrategy(s: HoverStrategy | undefined): void {
  globalHoverStrategy = s;
}
export function setDblClickStrategy(s: DblClickStrategy | undefined): void {
  globalDblClickStrategy = s;
}

export function getClickStrategy(page?: Page, actions?: ActionStrategies): ClickStrategy {
  return actions?.click ?? (page && pageActions.get(page)?.click) ?? globalClickStrategy ?? Strategies.Click.center();
}
export function getFillStrategy(page?: Page, actions?: ActionStrategies): FillStrategy {
  return actions?.fill ?? (page && pageActions.get(page)?.fill) ?? globalFillStrategy ?? Strategies.Fill.selectAllType();
}
export function getHoverStrategy(page?: Page, actions?: ActionStrategies): HoverStrategy | undefined {
  return actions?.hover ?? (page && pageActions.get(page)?.hover) ?? globalHoverStrategy;
}
export function getDblClickStrategy(page?: Page, actions?: ActionStrategies): DblClickStrategy | undefined {
  return actions?.dblclick ?? (page && pageActions.get(page)?.dblclick) ?? globalDblClickStrategy;
}

export function getSelectOptionStrategy(page: Page, actions?: ActionStrategies): SelectOptionStrategy | undefined {
  return actions?.selectOption ?? pageActions.get(page)?.selectOption;
}

// ─── Strategies namespace ─────────────────────────────────────────────────────

export const Strategies = {
  SelectOption: {
    keyboard(): SelectOptionStrategy {
      return {
        async select({ page, open, value }) {
          await open();
          await page.keyboard.type(value);
          await page.keyboard.press('Enter');
        },
      };
    },
    /** Controls where Home highlights the first option and ArrowDown visits each option in order. */
    arrowKeys(options: readonly string[]): SelectOptionStrategy {
      const order = [...options];
      if (!order.length || order.some(option => !option.trim()) || new Set(order).size !== order.length) {
        throw new Error('arrowKeys requires a nonempty list of unique option labels.');
      }
      return {
        async select({ page, open, value }) {
          const index = order.indexOf(value);
          if (index < 0) throw new Error(`Option ${JSON.stringify(value)} is missing from the configured key order.`);
          await open();
          await page.keyboard.press('Home');
          for (let step = 0; step < index; step++) await page.keyboard.press('ArrowDown');
          await page.keyboard.press('Enter');
        },
      };
    },
    /** Detect an attached menu, or pass explicit bounds relative to the live value. */
    visualMenu(region?: Rect): SelectOptionStrategy {
      if (region === undefined) return {
        async select({ openMenu, value }) {
          if (!openMenu) throw new Error('Automatic menu detection requires a live screen.');
          const matches = await openMenu();
          if (matches.length !== 1) {
            throw new Error(`Expected one menu option ${JSON.stringify(value)} in a newly opened menu; found ${matches.length}.`);
          }
          await matches[0]!.click();
        },
      };
      const { x, y, width, height } = region;
      if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
        throw new Error('visualMenu requires finite bounds with positive width and height.');
      }
      return {
        async select({ rect, value, open, findText }) {
          await open();
          const left = rect.x + x;
          const top = rect.y + y;
          const matches = (await findText(value)).filter(candidate => {
            const box = candidate.bounds();
            return box.x >= left && box.y >= top &&
              box.x + box.width <= left + width && box.y + box.height <= top + height;
          });
          if (matches.length !== 1) {
            throw new Error(`Expected one menu option ${JSON.stringify(value)} inside the configured region; found ${matches.length}.`);
          }
          await matches[0]!.click();
        },
      };
    },
  },

  Ocr: {
    /** Create an Ocr strategy with global charset defaults, name-inference, and swaps. */
    default(options: OcrStrategy): OcrStrategy {
      return options;
    },
  },

  Click: {
    /** Click the center of the element rect. Default behavior. */
    center(): ClickStrategy {
      return { getPoint: (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }) };
    },

    /**
     * Click at a fractional offset within the element rect.
     * `{ x: 0, y: 0.5 }` → left-center; `{ x: 0.5, y: 0.5 }` → center.
     */
    offset(pct: { x: number; y: number }): ClickStrategy {
      return { getPoint: (r) => ({ x: r.x + r.width * pct.x, y: r.y + r.height * pct.y }) };
    },

    /** Click at a custom point derived from the rect. */
    point(fn: (rect: Rect) => { x: number; y: number }): ClickStrategy {
      return { getPoint: fn };
    },
  },

  Fill: {
    /** Click → Ctrl/Cmd+A → Backspace → insertText. Default behavior. */
    selectAllType(): FillStrategy {
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.press('Backspace');
          await page.keyboard.insertText(text);
        },
      };
    },

    /**
     * Triple-click (selects all in remote/Guacamole envs) → insertText.
     * Preferred over selectAllType for environments that don't relay Ctrl+A.
     */
    tripleClickType(): FillStrategy {
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2, { clickCount: 3 });
          await page.keyboard.insertText(text);
        },
      };
    },

    /** Click → Ctrl/Cmd+A → Backspace → keyboard.type (slower, fires key events). */
    clearAndType(): FillStrategy {
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.keyboard.press('ControlOrMeta+A');
          await page.keyboard.press('Backspace');
          await page.keyboard.type(text);
        },
      };
    },

    /**
     * Focus → End → maxLength Backspaces → key events. For controls that support
     * Backspace but not select-all. Set a known field length; verify the value
     * after input. Requires end-of-field focus/End semantics in the target app.
     */
    backspaceAndType(options: { maxLength: number }): FillStrategy {
      if (!Number.isSafeInteger(options.maxLength) || options.maxLength <= 0) {
        throw new Error('backspaceAndType maxLength must be a positive safe integer');
      }
      const { maxLength } = options;
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.keyboard.press('End');
          for (let i = 0; i < maxLength; i++) await page.keyboard.press('Backspace');
          await page.keyboard.type(text);
        },
      };
    },

    /** Type into the currently focused element without clicking or clearing. */
    typeOnly(): FillStrategy {
      return {
        async fill(page, _rect, text) {
          await page.keyboard.type(text);
        },
      };
    },

    /**
     * Click to focus, then type one character at a time with a delay.
     * Use in environments where rapid key events are dropped.
     */
    charByChar(options: { delay: number }): FillStrategy {
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.keyboard.type(text, { delay: options.delay });
        },
      };
    },

    /** Click to focus, then use insertText without selecting/clearing first. */
    insertText(): FillStrategy {
      return {
        async fill(page, rect, text) {
          await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
          await page.keyboard.insertText(text);
        },
      };
    },
  },

  Hover: {
    /**
     * Hover over the element for `ms` milliseconds, then resolve.
     * Use in environments where hover-triggered UI needs time to appear
     * (tooltips, dropdowns) before the next action.
     */
    withDelay(ms: number): HoverStrategy {
      return {
        async hover(page, rect, actions) {
          const { x, y } = getClickStrategy(page, actions).getPoint(rect);
          await page.mouse.move(x, y);
          await page.waitForTimeout(ms);
        },
      };
    },

    /** Hover over the element with no additional delay. */
    default(): HoverStrategy {
      return {
        async hover(page, rect, actions) {
          const { x, y } = getClickStrategy(page, actions).getPoint(rect);
          await page.mouse.move(x, y);
        },
      };
    },
  },

  DblClick: {
    /** Double-click the center of the element rect. Default behavior. */
    default(): DblClickStrategy {
      return {
        async dblclick(page, rect, actions) {
          const { x, y } = getClickStrategy(page, actions).getPoint(rect);
          await page.mouse.dblclick(x, y);
        },
      };
    },

    /**
     * Double-click with a delay between the two clicks.
     * Use in remote desktop environments where rapid clicks may not register.
     */
    withDelay(ms: number): DblClickStrategy {
      return {
        async dblclick(page, rect, actions) {
          const { x, y } = getClickStrategy(page, actions).getPoint(rect);
          await page.mouse.dblclick(x, y, { delay: ms });
        },
      };
    },
  },

  Capture: {
    /** Move the mouse to a neutral corner before OCR screenshots. Default behavior. */
    unhover(options?: { point?: { x: number; y: number } }): CaptureStrategy {
      return { unhover: true, ...(options?.point !== undefined && { unhoverPoint: options.point }) };
    },

    /** Skip the unhover mouse move before capture. */
    noop(): CaptureStrategy {
      return { unhover: false };
    },
  },
};
