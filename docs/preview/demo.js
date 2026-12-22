const $ = (id) => document.getElementById(id),
  canvas = $('desktop'),
  ctx = canvas.getContext('2d', { willReadFrequently: true }),
  bg = wallpaper();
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
function paint() {
  document.querySelector('.chip').hidden = at.x < 85 && at.y < 40;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bg, 0, 0);
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.shadowColor = '#0c103e6b';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 18;
  box(0, 0, w, h, 12, '#fff');
  ctx.shadowColor = 'transparent';
  box(0, 0, w, 37, 12, '#f3f4f7');
  box(0, 24, w, 13, 0, '#f3f4f7');
  for (let i = 0; i < 3; i++) box(14 + 15 * i, 14, 9, 9, 5, ['#fb6d66', '#ffc050', '#45c579'][i]);
  label('Customer details', 155, 23, 13, '#3c4251', 600, 'center');
  for (const [y, title, value] of [
    [65, 'Full name', 'Maya Chen'],
    [135, 'Email address', 'maya@example.com'],
  ]) {
    label(title, 20, y, 13, '#3e4558', 600);
    box(20, y + 9, 270, 36, 6, '#fff', '#d1d5df');
    label(value, 31, y + 32, 14);
  }
  box(0, 191, 310, 1, 0, '#e7e8ee');
  box(btn.x, btn.y, btn.w, btn.h, 7, state === saved ? '#097654' : blue);
  label(state, btn.x + btn.w / 2, 230, 14, '#fff', 600, 'center');
  ctx.restore();
}
const grab = () => ctx.getImageData(2 * (at.x + btn.x), 2 * (at.y + btn.y), btn.w * 2, btn.h * 2);
const templates = {};
for (const value of [saving, saved, 'Save changes']) {
  state = value;
  paint();
  templates[value] = grab();
}
// Match the interior, excluding rounded corners whose backing pixels may vary.
function locate(name) {
  const ref = templates[name],
    data = ctx.getImageData(0, 0, 1200, 752).data,
    chip = ref.data;
  for (let y = 0; y <= 376 - btn.h; y++) {
    outer: for (let x = 0; x <= 600 - btn.w; x++) {
      const start = (y * 1200 + x) * 8;
      for (let j = 0; j < ref.height; j++) {
        const a = j * ref.width * 4,
          b = start + j * canvas.width * 4;
        for (let i = 64; i < ref.width * 4 - 64; i++) if (data[b + i] !== chip[a + i]) continue outer;
      }
      return [x + 69, y + 19];
    }
  }
}
function marker(x, y, bad = false) {
  const t = $('target'),
    p = $('pointer');
  t.hidden = p.hidden = false;
  t.className = bad ? 'bad' : '';
  Object.assign(t.style, {
    left: (x - 69) / 6 + '%',
    top: canvas.offsetTop + ((y - 19) * canvas.clientHeight) / 376 + 'px',
    width: btn.w / 6 + '%',
    height: (btn.h * canvas.clientHeight) / 376 + 'px',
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
  $('code').innerHTML = snippets[m]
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
  $('proof').hidden = mode !== 0;
  $('proof').textContent = 'Where does ‘save’ come from?';

  state = 'Save changes';
  paint();
  $('pointer').hidden = $('target').hidden = true;
  active(-1);
  status(
    'Simulated Playwright run',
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
        n === i ? (fail ? 'fail' : 'active') : mode === 0 && i >= 4 && i < n && i < 7 ? 'done' : ''),
  );
}
const pause = (ms) =>
  new Promise((r) => setTimeout(r, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));
function fail(n, title, hint) {
  active(n, true);
  status(title, hint, '#bd293b');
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
    active(mode === 1 ? 2 : 4);
    const hit = mode === 1 ? anchor : locate('Save changes');
    if (!hit) return fail(4, 'Button not found', 'The saved pixels didn’t match the current button.');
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
    if (mode === 0) {
      active(5);
      status('Checking Saving…', 'Comparing the button with its saved state images.');
      await pause(640);
      $('proof').textContent = 'Compare expected and observed images →';
      if (!locate(saving))
        return fail(5, 'Expected “Saving…” · saw “Saved”', 'The app skipped the required state.');
      active(6);
    } else await pause(500);
    state = saved;
    paint();
    await pause(300);
    if (mode === 0 && !locate(saved)) return fail(6, 'Expected Saved', 'The final state did not match.');
    active(8);
    $('target').hidden = true;
    status(
      mode === 0 ? 'Test passed' : 'Click delivered',
      mode === 0
        ? 'Found the button and verified Saving → Saved.'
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

if (document.documentElement.classList.contains('playground')) {
  document.title = 'Playground · Playwright Smart Vision';
  document.querySelector('h1').textContent = 'Compare three approaches';
  document.querySelector('.intro p').textContent =
    'Move the window, switch methods or skip the Saving state. Run the test after each change.';
  document.querySelector('.demoNav').textContent = 'Home';
  document.querySelector('.demoNav').href = './';
  document.querySelector('.learn').href = '#how';
}
