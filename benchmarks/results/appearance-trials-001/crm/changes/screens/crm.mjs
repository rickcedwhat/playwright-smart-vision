import { fileURLToPath } from 'node:url'
import { defineScreen, ElementType } from '@rickcedwhat/playwright-smart-vision'

function screen(name, elements) {
  return defineScreen({
    name,
    baseDir: fileURLToPath(new URL(name, import.meta.url)),
    ready: elements[0].name,
    elements,
  })
}

export const desktop = screen('desktop', [
  { name: 'crm', type: ElementType.ICON, template: 'crm.png' },
])

export const crm = screen('crm', [
  { name: 'addCustomer', type: ElementType.BUTTON, template: 'addCustomer.png' },
])

export const customer = screen('customer', [
  {
    name: 'firstName', type: ElementType.FIELD, template: 'firstName.png',
    ocrSource: 'live',
    ocrRect: { x: 140, y: 3, width: 144, height: 20 },
  },
  {
    name: 'save', type: ElementType.BUTTON,
    variants: {
      disabled: { template: 'disabled.png', enabled: false },
      enabled: { template: 'edited.png', enabled: true },
      saving: { template: ['saving.png', 'savingNow.png'], enabled: false },
    },
  },
])
