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
