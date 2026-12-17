// Frozen input selection and hand-authored assets. Runtime queries never receive the answer boxes.
const stock = '../results/inventory-maintenance/theme/stock-';
export const frames = {
  crm: '../../packages/core/tests/fixtures/crm-save-ocr.png',
  inventory: stock + '24.png', zero: stock + '0.png',
  toast: '../results/notification-toast/recorded-toast.png',
  empty: '../results/notification-toast/before-toast.png',
  light: 'frames/original.png', dark: 'frames/dark.png', red: 'frames/wrong-color.png',
  classic: 'frames/classic.png', modern: 'frames/modern.png',
  moved: 'frames/moved-frame.png', scaled: 'frames/scaled-frame.png',
};

// Crop catalog. Coordinates live only in the authoring fixture.
export const assets = {
  save: ['crm', 370, 532, 102, 38], contact: ['crm', 235, 468, 122, 32],
  firstName: ['crm', 235, 119, 105, 30], customer: ['crm', 210, 24, 155, 20],
  ada: ['crm', 373, 123, 37, 22],
  apply: ['inventory', 583, 493, 160, 42], sku: ['inventory', 105, 222, 40, 18],
  details: ['inventory', 584, 151, 132, 28], row: ['inventory', 96, 262, 72, 33],
  stock: ['inventory', 744, 226, 102, 42], tape: ['inventory', 580, 190, 180, 32],
  toast: ['toast', 9, 10, 434, 60],
  saving: ['classic', 360, 352, 180, 48], now: ['modern', 360, 352, 180, 48],
  title: ['light', 26, 26, 205, 44], darkTitle: ['dark', 26, 26, 205, 44],
  green: ['light', 26, 272, 142, 26], star: ['light', 470, 24, 54, 47],
};

// Relative value regions belong to the screen definition. Neither includes the value in the anchor.
export const fields = {
  firstName: { x: 138, y: 0, width: 143, height: 28 },
  tape: { x: 164, y: 36, width: 102, height: 42 },
};

const belowTitle = [['below', 'title']];
const rowScope = [['below', 'sku'], ['leftOf', 'details']];
const stockScope = [['below', 'details']];
const saveBox = [360, 352, 180, 48];
const stockBox = [744, 226, 102, 42];
// Fixture ground truth from the rendered layout. null means the requested target is absent.
// "value" is the actual field content, independent of the expected query.
export const cases = [
  { id: 'crm-save', frame: 'crm', query: 'Save', target: 'save', scope: [['below','contact']], box: [370,532,102,37] },
  { id: 'crm-label', frame: 'crm', query: 'First Name', target: 'firstName', scope: [['below','customer']], box: [236,119,104,30] },
  { id: 'crm-value', frame: 'crm', query: 'Ada', target: 'ada', scope: [['below','customer']], box: [370,115,150,34], field: 'firstName', value: 'Ada' },
  { id: 'apply', frame: 'inventory', query: 'Apply status', target: 'apply', scope: stockScope, box: [583,493,160,42] },
  { id: 'repeated-sku', frame: 'inventory', query: 'LT240', target: 'row', scope: rowScope, box: [89,253,112,50] },
  { id: 'stock', frame: 'inventory', query: '24 units', target: 'stock', scope: stockScope, box: stockBox, field: 'tape', value: '24 units' },
  { id: 'wrong-stock', frame: 'zero', query: '24 units', target: 'stock', scope: stockScope, box: null, field: 'tape', value: '0 units', valueBox: stockBox },
  { id: 'unseen-stock', frame: 'zero', query: '0 units', scope: stockScope, box: stockBox, field: 'tape', value: '0 units' },
  { id: 'icon', frame: 'light', target: 'star', box: [478,28,40,39] },
  { id: 'light', frame: 'light', query: 'Project settings', target: 'title', box: [26,26,205,44] },
  { id: 'dark', frame: 'dark', query: 'Project settings', target: 'title', box: [26,26,205,44] },
  { id: 'status', frame: 'light', query: 'Connected', target: 'green', scope: belowTitle, box: [26,272,142,26] },
  { id: 'red-status', frame: 'red', query: 'Connected', target: 'green', scope: belowTitle, box: [26,272,142,26] },
  { id: 'progress', frame: 'classic', query: 'Saving', target: 'saving', scope: belowTitle, box: saveBox },
  { id: 'moved', frame: 'moved', query: 'Saving', target: 'saving', scope: belowTitle, box: [528,456,180,48] },
  { id: 'scaled', frame: 'scaled', query: 'Saving', target: 'saving', scope: belowTitle, box: [482,472,225,60] },
  { id: 'new-copy', frame: 'modern', query: 'Saving', target: 'saving', scope: belowTitle, box: saveBox },
  { id: 'missing-progress', frame: 'light', query: 'Saving', target: 'saving', scope: belowTitle, box: null },
  { id: 'toast', frame: 'toast', query: 'Settings saved', target: 'toast', box: [9,10,434,60] },
  { id: 'no-toast', frame: 'empty', query: 'Settings saved', target: 'toast', box: null },
];
