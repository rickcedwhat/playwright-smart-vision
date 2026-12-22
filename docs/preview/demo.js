const $ = (id) => document.getElementById(id),
  canvas = $('desktop'),
  ctx = canvas.getContext('2d', { willReadFrequently: true }),
  bg = wallpaper();
const playground = document.documentElement.classList.contains('playground');
const fields = [
  { key: 'name', title: 'Full name', y: 65, value: 'Maya Chen' },
  { key: 'email', title: 'Email address', y: 135, value: 'maya@example.com' },
];
const customer = Object.fromEntries(fields.map((f) => [f.key, f.value]));
let values = {},
  focusField;
const tabs = [...$('methods').children],
  home = { x: 115, y: 55 },
  w = 310,
  h = 262;
let at = { ...home },
  mode = 0,
  running = false,
  state = 'Save changes',
  drag,
  step = 0;
const saved = 'Saved',
  saving = 'Saving…',
  blue = '#2850e2',
  btn = { x: 151, y: 206, w: 139, h: 38 };
const anchor = [home.x + btn.x + 69, home.y + btn.y + 19];
const fillExample = [
  `test('add customer', async ({ vision }) => {`,
  `  const crm = vision.screen('customer');`,
  `  const save = crm.element('save');`,
  `  const email = '${fields[1].value}';`,
  `  await save.toBeDisabled();`,
  `  await crm.element('name').fill('${fields[0].value}');`,
  `  await crm.element('email').fill(email);`,
  `  await save.toBeEnabled();`,
  `  await save.click();`,
  `  await save.toHaveVariant('saved');`,
  `});`,
];
const snippets = [
  [
    `test('save customer', async ({ vision }) => {`,
    `  const crm = vision.screen('customer');`,
    `  const save = crm.element('save');`,
    '',
    `  await save.click();`,
    `  await save.toHaveVariant('saving');`,
    `  await save.toHaveVariant('saved');`,
    `});`,
  ],
  [
    `test('save customer', async ({ page }) => {`,
    '',
    `  await page.mouse.click(${anchor.join(', ')});`,
    `});`,
  ],
  [
    `test('save customer', async ({ page }) => {`,
    `  const save = page.getByRole('button', {`,
    `    name: 'Save changes'`,
    `  });`,
    '',
    `  await save.click();`,
    `});`,
  ],
];
function complete(content) {
  return fields.every(({ key }) => content[key]?.trim());
}

function paint() {
  document.querySelector('.chip').hidden = at.x < 85 && at.y < 40;
  drawCustomer(ctx, at, state, playground ? customer : values, focusField);
}

function drawCustomer(ctx, position, buttonText, content, focus) {
  function box(x, y, w, h, r, fill, line) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (line) {
      ctx.strokeStyle = line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  function label(s, x, y, size, color = '#1c2434', weight = 500, align = 'left') {
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px -apple-system,BlinkMacSystemFont,Arial';
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  }
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bg, 0, 0);
  ctx.save();
  ctx.translate(position.x, position.y);
  ctx.shadowColor = '#0c103e6b';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 18;
  box(0, 0, w, h, 12, '#fff');
  ctx.shadowColor = 'transparent';
  box(0, 0, w, 37, 12, '#f3f4f7');
  box(0, 24, w, 13, 0, '#f3f4f7');
  for (let i = 0; i < 3; i++) box(14 + 15 * i, 14, 9, 9, 5, ['#fb6d66', '#ffc050', '#45c579'][i]);
  label('Customer details', 155, 23, 13, '#3c4251', 600, 'center');
  for (const { key, title, y } of fields) {
    const text = focus?.key === key ? focus.text : content[key] || '';
    label(title, 20, y, 13, '#3e4558', 600);
    box(20, y + 9, 270, 36, 6, '#fff', focus?.key === key ? blue : '#d1d5df');
    label(text, 31, y + 32, 14);
    if (focus?.key === key) box(32 + ctx.measureText(text).width, y + 19, 1, 17, 0, blue);
  }
  box(0, 191, 310, 1, 0, '#e7e8ee');
  const disabled = buttonText === 'Save changes' && !complete(content);
  const color = disabled
    ? '#e2e5ec'
    : buttonText === saved
      ? '#097654'
      : buttonText === 'Save failed'
        ? '#b52b42'
        : blue;
  box(btn.x, btn.y, btn.w, btn.h, 7, color);
  if (disabled) {
    ctx.beginPath();
    ctx.arc(btn.x + 20, btn.y + 17, 3.5, Math.PI, 2 * Math.PI);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#626b80';
    ctx.stroke();
    box(btn.x + 14.5, btn.y + 17, 11, 8, 2, '#626b80');
  }
  label(
    buttonText,
    btn.x + btn.w / 2 + (disabled ? 9 : 0),
    230,
    14,
    disabled ? '#545c70' : '#fff',
    600,
    'center',
  );
  ctx.restore();
}
const grab = () => ctx.getImageData(2 * (at.x + btn.x), 2 * (at.y + btn.y), btn.w * 2, btn.h * 2);
const templates = {};
for (const value of [saving, saved, 'Save changes']) {
  drawCustomer(ctx, home, value, customer);
  templates[value] = grab();
}
// Include the label above each empty box so identical input outlines stay distinct.
if (!playground) {
  paint();
  templates.disabled = grab();
  for (const field of fields) {
    templates[field.key] = ctx.getImageData(2 * (at.x + 20), 2 * (at.y + field.y - 13), 540, 116);
  }
}
// Check an ink pixel first to skip white space before comparing the full crop.

function locate(name) {
  const ref = templates[name],
    data = ctx.getImageData(0, 0, 1200, 752).data,
    chip = ref.data;
  const width = ref.width / 2,
    height = ref.height / 2;
  const probe = chip.findIndex(
    (v, i) =>
      i % 4 === 0 && v < 100 && i % (ref.width * 4) >= 64 && i % (ref.width * 4) < ref.width * 4 - 64,
  );
  const offset = Math.floor(probe / (ref.width * 4)) * canvas.width * 4 + (probe % (ref.width * 4));
  for (let y = 0; y <= 376 - height; y++) {
    outer: for (let x = 0; x <= 600 - width; x++) {
      const start = (y * 1200 + x) * 8;
      if (probe >= 0 && data[start + offset] !== chip[probe]) continue;
      for (let j = 0; j < ref.height; j++) {
        const a = j * ref.width * 4,
          b = start + j * canvas.width * 4;
        for (let i = 64; i < ref.width * 4 - 64; i++) if (data[b + i] !== chip[a + i]) continue outer;
      }
      return [x + Math.floor(width / 2), y + height / 2];
    }
  }
}
function marker(x, y, bad = false, width = btn.w, height = btn.h) {
  const t = $('target'),
    p = $('pointer');
  t.hidden = p.hidden = false;
  t.className = bad ? 'bad' : '';
  Object.assign(t.style, {
    left: (x - Math.floor(width / 2)) / 6 + '%',
    top: canvas.offsetTop + ((y - height / 2) * canvas.clientHeight) / 376 + 'px',
    width: width / 6 + '%',
    height: (height * canvas.clientHeight) / 376 + 'px',
  });
  Object.assign(p.style, {
    left: x / 6 + '%',
    top: canvas.offsetTop + (y * canvas.clientHeight) / 376 + 'px',
  });
}
function status(t, desc, color = '#515b70') {
  $('title').textContent = t;
  $('title').style.color = color;
  $('hint').textContent = desc;
}
function select(m) {
  mode = m;
  tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', i === m));
  $('code').innerHTML = (playground ? snippets[m] : fillExample)
    .map(
      (row) =>
        '<div>' +
        row.replace(/'[^']*'|\b(?:async|await|const|test)\b|\b\w+(?=\()|\b\d+\b/g, (word) => {
          const tag = word[0] === "'" ? 'span' : /^(async|await|const)$/.test(word) ? 'b' : 'u';
          return '<' + tag + '>' + word + '</' + tag + '>';
        }) +
        '</div>',
    )
    .join('');
  clear();
}
let evidence;
function clear() {
  evidence = null;
  values = {};
  focusField = undefined;
  $('proof').hidden = mode !== 0;
  $('proof').textContent = 'Where does ‘save’ come from?';

  state = 'Save changes';
  paint();
  $('pointer').hidden = $('target').hidden = true;
  active(-1);
  status(
    'Playwright simulation',
    [
      $('skip').checked ? 'The app will skip the Saving state.' : 'Drag the form or run it as is.',
      'This click always lands at the original point.',
      'Can Playwright find a button inside a canvas?',
    ][mode],
  );
  if (mode === 1) marker(...anchor);
}
function active(n, fail = false) {
  [...$('code').children].forEach(
    (line, i) =>
      (line.className =
        n === i
          ? fail
            ? 'fail'
            : 'active'
          : mode === 0 && i >= 4 && i < n && i < (playground ? 7 : fillExample.length - 1)
            ? 'done'
            : ''),
  );
}
const pause = (ms) =>
  new Promise((r) => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));
function fail(n, title, hint) {
  active(n, true);
  status(title, hint, '#bd293b');
}
async function checkAvailability(enabled) {
  const line = enabled ? 7 : 4;
  active(line);
  const hit = locate(enabled ? 'Save changes' : 'disabled');
  if (!hit)
    return fail(
      line,
      enabled ? 'Expected Save to be enabled' : 'Expected Save to be disabled',
      'The button image didn’t match.',
    );
  marker(...hit);
  $('pointer').hidden = true;
  status(
    enabled ? 'Save is enabled' : 'Save is disabled',
    enabled ? 'Both fields are filled.' : 'The form is empty.',
  );
  await pause(720);
  $('target').hidden = true;
  return true;
}
async function fillForm() {
  for (const [index, field] of fields.entries()) {
    const line = 5 + index;
    active(line);
    const hit = locate(field.key);
    if (!hit) return fail(line, 'Field not found', field.title);
    // The input center sits 11 pixels below the center of the label + box.
    const [x, center] = hit;
    const y = center + 11;
    const input = fields.find(
      (f) => x >= at.x + 20 && x < at.x + 290 && y >= at.y + f.y + 9 && y < at.y + f.y + 45,
    );
    if (input !== field) return fail(line, 'Field mismatch', field.title);
    status('Filling ' + field.title.toLowerCase() + '…', 'Found the field by its label.');
    marker(x, y, false, 270, 36);
    await pause(230);
    $('pointer').hidden = true;
    focusField = { key: field.key, text: '' };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (let n = reduced ? field.value.length : 1; n <= field.value.length; n++) {
      focusField.text = field.value.slice(0, n);
      paint();
      if (!reduced) await pause(46);
    }
    await pause(150);
    values[field.key] = field.value;
    focusField = undefined;
    paint();
  }
  return true;
}
async function run() {
  if (running) return;
  drag = null;
  running = true;
  const controls = [$('proof'), ...tabs, $('skip'), $('moveBtn'), $('resetBtn'), $('run')];
  controls.forEach((b) => (b.disabled = true));
  try {
    clear();
    active(1);
    status('Running…', mode === 0 ? 'Searching the canvas pixels.' : 'Checking the canvas.');
    await pause(390);
    if (mode === 2) {
      active(5);
      await pause(430);
      return fail(
        5,
        'No button in the DOM',
        'Save changes is painted inside a canvas. Try Smart Vision.',
      );
    }
    if (!playground) {
      if (!(await checkAvailability(false))) return;
      if (!(await fillForm())) return;
      if (!(await checkAvailability(true))) return;
    }
    const clickLine = playground ? (mode === 1 ? 2 : 4) : 8;
    active(clickLine);
    if (!playground) status('Saving customer…', 'Finding the Save button.');
    const hit = mode === 1 ? anchor : locate('Save changes');
    if (!hit)
      return fail(clickLine, 'Button not found', 'The saved pixels didn’t match the current button.');
    const [x, y] = hit,
      dx = x - at.x - btn.x,
      dy = y - at.y - btn.y;
    const miss = dx < 0 || dy < 0 || dx >= btn.w || dy >= btn.h;
    marker(x, y, miss);
    await pause(420);
    if (miss)
      return fail(
        2,
        'Click missed · test still passes',
        'The click ran, but nothing saved. Try Smart Vision.',
      );
    const skip = $('skip').checked;
    state = skip ? saved : saving;
    paint();
    $('pointer').hidden = true;
    evidence = grab();
    if (!playground) {
      active(9);
      status('Checking result…', 'Waiting for Saved.');
      await pause(480);
    } else if (mode === 0) {
      active(5);
      status('Checking Saving…', 'Checking the button image.');
      await pause(640);
      $('proof').textContent = 'Compare expected and observed images';
      if (!locate(saving))
        return fail(5, 'Expected “Saving…” · saw “Saved”', 'The app skipped the required state.');
      active(6);
    } else await pause(500);
    state = saved;
    paint();
    await pause(300);
    if (mode === 0 && !locate(saved))
      return fail(playground ? 6 : 9, 'Expected Saved', 'The final state did not match.');
    active(playground ? 8 : fillExample.length);
    $('target').hidden = true;
    status(
      mode === 0 ? 'Test passed' : 'Click delivered',
      mode === 0
        ? playground
          ? 'Verified Saving → Saved.'
          : 'Both fields filled. Save confirmed.'
        : 'The test never checks whether saving succeeded.',
      '#087351',
    );
  } finally {
    running = false;
    controls.forEach((b) => (b.disabled = false));
  }
}
$('run').onclick = run;
tabs.forEach((t, i) => (t.onclick = () => select(i)));
function moveWindow() {
  at = [{ x: 264, y: 97 }, { x: 28, y: 19 }, home][step++ % 3];
  paint();
}
$('moveBtn').onclick = () => {
  moveWindow();
  clear();
};
$('skip').onchange = clear;
$('resetBtn').onclick = () => {
  step = 0;
  at = { ...home };
  $('skip').checked = false;
  select(0);
};
function point(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.x) * 600) / r.width, ((e.clientY - r.y) * 376) / r.height];
}
canvas.onkeydown = (event) => {
  const delta = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[
    event.key
  ];
  if (!delta || running) return;
  event.preventDefault();
  at = {
    x: Math.max(4, Math.min(596 - w, at.x + delta[0])),
    y: Math.max(4, Math.min(372 - h, at.y + delta[1])),
  };
  clear();
};
canvas.onpointerdown = (e) => {
  if (running) return;
  const [x, y] = point(e);
  if (x < at.x || x > at.x + w || y < at.y || y > at.y + h) return;
  canvas.setPointerCapture(e.pointerId);
  drag = [x - at.x, y - at.y];
  clear();
};
canvas.onpointermove = (e) => {
  if (!drag || running) return;
  const [x, y] = point(e);
  at = {
    x: Math.max(4, Math.min(596 - w, Math.round(x - drag[0]))),
    y: Math.max(4, Math.min(372 - h, Math.round(y - drag[1]))),
  };
  paint();
};
canvas.onlostpointercapture = () => (drag = null);
$('proof').onclick = () => {
  $('eTitle').textContent = evidence ? 'The Saving assertion' : 'Where does ‘save’ come from?';
  $('eIntro').textContent = evidence
    ? 'The test expects a loading state immediately after the click. These are the actual pixels from this simulation.'
    : 'You or an agent give the button a name in a screen definition. Each visual state has a reference image. Here’s the set this simulation uses.';
  $('crops').replaceChildren();
  const examples = evidence
    ? [
        ['Expected', templates[saving]],
        ['Observed', evidence],
      ]
    : [
        ['ready', templates['Save changes']],
        ['saving', templates[saving]],
        ['saved', templates[saved]],
      ];
  for (const [name, image] of examples) {
    const line = document.createElement('div'),
      sample = document.createElement('canvas');
    line.textContent = name;
    sample.width = image.width;
    sample.height = image.height;
    sample.setAttribute(
      'aria-label',
      name +
        ' button showing ' +
        (image === evidence
          ? $('skip').checked
            ? saved
            : saving
          : Object.keys(templates).find((key) => templates[key] === image)),
    );
    sample.getContext('2d').putImageData(image, 0, 0);
    line.append(sample);
    $('crops').append(line);
  }
  $('eText').textContent = evidence
    ? $('skip').checked
      ? 'The app went straight to Saved. The final label looks right, but the required intermediate state was missing.'
      : 'The pixels matched the loading reference. The test then checked the final Saved state.'
    : 'Moving the window keeps these images intact. If the button changes, review and update the affected reference. The test still uses the same name.';
  $('evidence').showModal();
};
$('explain').onclick = () => $('about').showModal();
for (const a of document.querySelectorAll('[data-file]'))
  a.href = 'https://github.com/rickcedwhat/playwright-smart-vision/blob/main/' + a.dataset.file;
select(0);

if (playground) {
  document.title = 'Playground · Playwright Smart Vision';
  document.querySelector('h1').textContent = 'Compare three approaches';
  document.querySelector('.intro p').textContent =
    'Move the window, switch methods or skip the Saving state. Run the test after each change.';
  document.querySelector('.demoNav').textContent = 'Home';
  document.querySelector('.demoNav').href = './';
  document.querySelector('.learn').href = '#how';
}

if (!playground) {
  $('capture').getContext('2d').drawImage(canvas, 0, 0);
  $('template').getContext('2d').putImageData(templates['Save changes'], 0, 0);
  drawCustomer($('original').getContext('2d'), home, 'Save changes', customer);
  drawCustomer($('moved').getContext('2d'), { x: 264, y: 97 }, 'Save changes', customer);
  // Show the bottom of the same form, including the email for context.
  for (const [id, text] of Object.entries({
    oldLabel: 'Save changes',
    newLabel: 'Save customer',
    success: saved,
    failure: 'Save failed',
  })) {
    drawCustomer($(id).getContext('2d'), { x: 0, y: -115 }, text, customer);
  }
}

const choices = document.querySelectorAll('.decision button');
for (const choice of choices) {
  choice.onclick = () => {
    for (const option of choices) {
      option.setAttribute('aria-pressed', String(option === choice));
      $(option.getAttribute('aria-controls')).hidden = option !== choice;
    }
  };
}
