const bg = wallpaper();
const fields = [
  { key: 'name', title: 'Full name', y: 65, value: 'Maya Chen' },
  { key: 'email', title: 'Email address', y: 135, value: 'maya@example.com' },
];
const customer = Object.fromEntries(fields.map((f) => [f.key, f.value]));
const home = { x: 115, y: 55 },
  w = 310,
  h = 262;
const saved = 'Saved',
  saving = 'Saving…',
  blue = '#2850e2',
  btn = { x: 151, y: 206, w: 139, h: 38 };
function complete(content) {
  return fields.every(({ key }) => content[key]?.trim());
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
