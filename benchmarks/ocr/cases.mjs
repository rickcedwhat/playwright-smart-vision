// Hand-checked against the committed PNGs. Pixel rectangles are benchmark annotations,
// never supplied to a locator or used to choose a recognition result.
const inventory = 'benchmarks/results/inventory-maintenance/theme/';
const crm = 'packages/core/tests/fixtures/';
const title = ['title', 'Warehouse Inventory', [87, 72, 320, 30], 'static'];
const stock = units => [
  ['search', 'LT240', [90, 161, 120, 40], 'text field'],
  ['row', 'LT240', [89, 253, 112, 50]],
  ['detail', 'LT240', [575, 226, 98, 42], 'static'],
  ['units', units + ' units', [744, 226, 102, 42], 'static'],
  ['apply', 'Apply status', [583, 493, 160, 42], 'button'],
];
const dropdown = (id, x, y) => [id, 'Email', [x, y, 110, 36], 'dropdown'];
export const cases = [
  ['crm', crm + 'crm-save-ocr.png', [
    ['save', 'Save', [370, 532, 102, 37], 'button'],
    ['close', 'Close', [490, 532, 102, 37], 'button'],
    ['email', 'ada@example.test', [373, 164, 174, 22], 'text field'],
    ['label', 'Contact Method:', [235, 468, 122, 32], 'static'],
  ]],
  ['inventory', inventory + 'reference-inventory-gold.png', [
    title, ['sku', 'SKU', [91, 211, 58, 32], 'static'],
    ['row', 'LT240', [89, 311, 112, 50]],
    ['close', 'Close', [919, 67, 62, 32], 'button'],
  ]],
  ['stock24', inventory + 'stock-24.png', stock(24)],
  ['stock0', inventory + 'stock-0.png', stock(0)],
  ['dropdowns', 'packages/demo-app/review/dropdowns-menu.png', [
    dropdown('type', 142, 294), dropdown('keys', 460, 294), dropdown('multi', 778, 294),
    dropdown('pointer', 142, 512), dropdown('disabled', 460, 512),
    ['option', 'Email', [778, 334, 280, 28], 'option'],
    ['phone', 'Phone', [778, 362, 280, 28], 'option'],
    ['mail', 'Mail', [778, 390, 280, 28], 'option'],
    ['heading', 'Arrow keys', [455, 230, 134, 30], 'static'],
  ]],
];
// Existing standalone crops. Reading the same label cannot establish checkbox state.
export const singles = [
  ['navy', inventory + 'warehouse-title.png', 'Warehouse Inventory'],
  ['gold', inventory + 'warehouse-title-gold.png', 'Warehouse Inventory'],
  ['checked', crm + 'crm-active-checkbox/checked.png', 'Active Customer'],
  ['unchecked', crm + 'crm-active-checkbox/unchecked.png', 'Active Customer'],
];
