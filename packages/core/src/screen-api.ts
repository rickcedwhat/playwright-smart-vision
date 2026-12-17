import { screen as rawScreen } from './screen.js';
import type { BindOcrScreenOptions } from './screen.js';
import type { ScreenResult } from './screen-result.js';
import type { ScreenElement } from './element.js';

type ScreenKey<
  T extends Record<string, { name: string; elements: Record<string, string> }>,
  S extends T[keyof T]['name'],
> = { [K in keyof T]: T[K]['name'] extends S ? K : never }[keyof T];

type CatalogElementName<
  T extends Record<string, { name: string; elements: Record<string, string> }>,
  S extends T[keyof T]['name'],
> = keyof T[ScreenKey<T, S>]['elements'] & string;

export type TypedResult<
  T extends Record<string, { name: string; elements: Record<string, string> }>,
  S extends T[keyof T]['name'],
> = Pick<
  ScreenResult,
  | 'waitFor'
  | 'refresh'
  | 'setScale'
  | 'waitForElement'
  | 'allElements'
  | 'filledElements'
  | 'emptyElements'
  | 'count'
  | 'filledCount'
  | 'emptyCount'
  | 'hasElement'
  | 'raw'
  | 'elementResult'
  | 'matchOptions'
> & {
  element(name: CatalogElementName<T, S>): ScreenElement;
};

/**
 * Create a typed screen() function bound to a generated.ts catalog.
 * Call once with your imported `screens` const; the returned function
 * replaces the untyped `screen()` import for compile-time element-name checking.
 *
 *   import { createScreen } from '@rickcedwhat/playwright-smart-vision';
 *   import { screens } from '../helpers/screens.generated';
 *
 *   const screen = createScreen(screens);
 *
 *   // In a test (after await init(...)):
 *   const customerInfo = await screen('customer-info');
 *   await customerInfo.element('customerNumber').toHaveValue('SEA314535');
 *   // TypeScript error: customerInfo.element('typo') ← won't compile
 */
export function createScreen<
  const T extends Record<string, { name: string; elements: Record<string, string> }>,
>(_catalog: T) {
  type Name = T[keyof T]['name'];
  function screen<S extends Name>(name: S, options: BindOcrScreenOptions & { wait: false }): TypedResult<T, S>;
  function screen<S extends Name>(name: S, options?: BindOcrScreenOptions & { wait?: true }): Promise<TypedResult<T, S>>;
  function screen<S extends Name>(name: S, options: BindOcrScreenOptions | undefined): TypedResult<T, S> | Promise<TypedResult<T, S>>;
  function screen<S extends Name>(name: S, options?: BindOcrScreenOptions): TypedResult<T, S> | Promise<TypedResult<T, S>> {
    return rawScreen(name, options);
  }
  return screen;
}
