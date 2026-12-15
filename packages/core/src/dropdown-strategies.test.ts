import { expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import { Strategies } from './strategies.js';

it('clicks only a unique match within the menu relative to a translated control', async () => {
  const option = { bounds: () => ({ x: 212, y: 240, width: 40, height: 16 }), click: vi.fn() };
  const label = { bounds: () => ({ x: 150, y: 240, width: 40, height: 16 }), click: vi.fn() };
  const open = vi.fn();
  const findText = vi.fn().mockResolvedValue([label, option]);
  const context = { page: {} as Page, rect: { x: 205, y: 200, width: 120, height: 22 }, value: 'phone', open, findText };
  const strategy = Strategies.SelectOption.visualMenu({ x: 0, y: 30, width: 130, height: 90 });
  await strategy.select(context);
  expect(open).toHaveBeenCalledOnce();
  expect(findText).toHaveBeenCalledWith('phone');
  expect(option.click).toHaveBeenCalledOnce();
  expect(label.click).not.toHaveBeenCalled();

  findText.mockResolvedValue([option, option]);
  await expect(strategy.select(context)).rejects.toThrow(/found 2/);
  findText.mockResolvedValue([label]);
  await expect(strategy.select(context)).rejects.toThrow(/found 0/);
  expect(option.click).toHaveBeenCalledOnce();
});

it('navigates a known arrow-key order and rejects unknown values before opening', async () => {
  const press = vi.fn();
  const open = vi.fn();
  const strategy = Strategies.SelectOption.arrowKeys(['Email', 'Phone', 'Mail']);
  const context = {
    page: { keyboard: { press } } as unknown as Page,
    rect: { x: 0, y: 0, width: 100, height: 24 },
    value: 'Mail', open, findText: vi.fn(),
  };
  await expect(strategy.select({ ...context, value: 'Fax' })).rejects.toThrow(/missing from the configured key order/);
  expect(open).not.toHaveBeenCalled();
  await strategy.select(context);
  expect(open).toHaveBeenCalledOnce();
  expect(press.mock.calls).toEqual([['Home'], ['ArrowDown'], ['ArrowDown'], ['Enter']]);
  expect(() => Strategies.SelectOption.arrowKeys(['Email', 'Email'])).toThrow(/unique/);
});

it('refuses missing and duplicate options in a detected menu without clicking', async () => {
  const option = { bounds: vi.fn(), click: vi.fn() };
  const context = {
    page: {} as Page, rect: { x: 10, y: 10, width: 60, height: 15 },
    value: 'phone', open: vi.fn(), findText: vi.fn(), openMenu: vi.fn(),
  };
  for (const matches of [[], [option, option]]) {
    context.openMenu.mockResolvedValue(matches);
    await expect(Strategies.SelectOption.visualMenu().select(context)).rejects.toThrow(/Expected one menu option/);
  }
  expect(option.click).not.toHaveBeenCalled();
  expect(context.findText).not.toHaveBeenCalled();
});
