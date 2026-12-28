// Original low-resolution landscape. Paint once and reuse it as a desktop background.
function wallpaper() {
  const img = document.createElement('canvas'),
    c = img.getContext('2d');
  img.width = 600;
  img.height = 376;
  let n = 58;
  const random = () => (n = (n * 16807) % 2147483647) / 2147483647;
  function rect(x, y, w, h, col) {
    c.fillStyle = col;
    c.fillRect(Math.floor(x), Math.floor(y), w, h);
  }
  const sky = c.createLinearGradient(0, 0, 0, 240);
  ['#6570cf', '#b59ddd', '#ffb9ae', '#ffd49c', '#ffecd3'].forEach((v, i) => sky.addColorStop(i / 4, v));
  rect(0, 0, 600, 240, sky);
  for (let i = 0; i < 45; i++) rect(random() * 600, random() * 91, 1, 1, '#fff7d7');
  for (let i = 0; i < 31; i++) {
    let x = random() * 660 - 65,
      y = random() * 112 + 15;
    for (let j = 0; j < 9; j++)
      rect(
        x + random() * 55,
        y + Math.floor(random() * 5) * 2,
        Math.floor(random() * 48) + 5,
        2,
        '#ffdfcb55',
      );
  }
  for (let y = -31; y <= 31; y++) {
    let r = Math.round(Math.sqrt(31 * 31 - y * y));
    rect(473 - r, y + 104, 2 * r, 1, '#fff9d2');
  }
  for (let i = 0; i < 7; i++)
    rect(424 + random() * 62, 108 + i * 5, Math.ceil(random() * 76), 2, '#ffdbb6be');
  function mountain(points, base, face, snow) {
    let noise = 0;
    for (let x = 0; x < 600; x++) {
      let k = points.findIndex((p) => p[0] > x),
        [u, v] = points[k - 1],
        [a, b] = points[k];
      noise = noise * 0.91 + random() * 4 - 2;
      let y = Math.floor(v + ((b - v) * (x - u)) / (a - u) + noise);
      rect(x, y, 1, 243 - y, base);
      if (face) {
        let h = (b < v ? 1 : 0.22) * Math.max(0, 185 - y);
        for (let j = 0; j < h; j++)
          if (
            Math.sin(0.08 * (x + j * 1.1) + Math.sin(x * 0.35) * 0.45) + random() * 0.65 >
            0.25 + j / h
          )
            rect(x, y + j, 1, 1, face);
        if (snow && y < 149) rect(x, y, 1, Math.ceil((149 - y) * random() * 0.42), snow);
      }
    }
  }
  mountain(
    [
      [0, 137],
      [50, 113],
      [114, 159],
      [185, 93],
      [226, 128],
      [390, 131],
      [435, 164],
      [492, 140],
      [541, 160],
      [601, 88],
    ],
    '#b782af',
    '#ffc1ae',
    '#ffddba',
  );
  mountain(
    [
      [0, 169],
      [49, 138],
      [65, 145],
      [110, 95],
      [168, 183],
      [345, 139],
      [402, 194],
      [458, 169],
      [499, 179],
      [552, 127],
      [601, 149],
    ],
    '#6b65b1',
    '#ac88c3',
    '#ffd6bf',
  );
  mountain(
    [
      [0, 144],
      [41, 171],
      [123, 196],
      [337, 182],
      [432, 212],
      [502, 197],
      [601, 154],
    ],
    '#434e9c',
    '#665ba6',
  );
  function pine(x, y, h, color) {
    rect(x, y - h, 1, h, color);
    for (let k = 2; k < h * 0.92; k++) {
      let w = Math.floor(k * 0.18 * (0.5 + random() * 0.5) + Math.sin(k * 0.76));
      rect(x - w, y - h + k, w * 2 + 1, 1, color);
    }
  }
  function shore(x, end, y, slope, col, size) {
    for (; x < end; x++) {
      let top = y + Math.round(slope(x) + random() * 3);
      rect(x, top, 1, y - top + 3, col);
      if (random() < 0.55) pine(x, top, Math.floor(random() * size + 3), col);
    }
  }
  shore(0, 600, 240, (x) => -Math.abs(x - 370) * 0.13, '#263976', 14);
  const lake = c.createLinearGradient(0, 240, 0, 376);
  lake.addColorStop(0, '#ffcca7');
  lake.addColorStop(0.25, '#a8a0df');
  lake.addColorStop(1, '#3765c3');
  rect(0, 240, 600, 136, lake);
  for (let i = 0; i < 1450; i++) {
    const x = random() * 600,
      y = 240 + random() * 136;
    rect(
      x,
      y,
      Math.ceil(random() * 23),
      1,
      Math.abs(x - 465) < random() * 58 ? '#ffe4abca' : random() < 0.5 ? '#343f962e' : '#ffdbdd4d',
    );
  }
  shore(0, 224, 273, (x) => x * 0.24 - 56, '#1e2d63', 34);
  shore(496, 600, 272, (x) => -(x - 496) * 0.25, '#1d306b', 26);
  for (let j = 0; j < 60; j++) {
    const x = random() * 160;
    pine(x, 344, Math.round(random() * (134 - x * 0.56) + 12), '#152450');
  }
  for (let j = 0; j < 50; j++) {
    const x = 500 + random() * 100;
    pine(x, 365, Math.round(random() * (x - 489) * 1.5 + 13), '#131f4d');
  }
  shore(0, 600, 379, (x) => -12 - Math.pow(Math.abs(x - 345) / 300, 2) * 60, '#101940', 19);
  for (const [x, h] of [
    [11, 224],
    [42, 165],
    [91, 140],
    [151, 94],
    [575, 175],
    [544, 117],
    [592, 218],
    [517, 96],
  ])
    pine(x, 369, h, '#0e1844');
  return img;
}
