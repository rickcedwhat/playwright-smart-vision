// Time the production OCR and authoring paths in separate processes.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const start = performance.now();
const [jobs, repeats] = JSON.parse(fs.readFileSync(0, 'utf8'));
const crop = process.argv[2] === 'field';
const detect = process.argv[2] === 'detect';
const core = createRequire(new URL('../../packages/core/package.json', import.meta.url));
const result = { versions: { node: process.version, tesseract: core('tesseract.js/package.json').version },
  frames: {} };
const row = b => [b.text ?? b.value ?? '', b.x, b.y, b.x + b.width, b.y + b.height];
let read, ocr;
if (detect) {
  const { configure } = await import('../../packages/core/dist/configure.js');
  const { detectScreen } = await import('../../packages/core/dist/author/detect.js');
  await configure({ storage: { root: process.argv[3] } });
  read = async () => {
    const { boxes, labels } = await detectScreen('demo');
    return { text: [...labels.map(row), ...boxes.filter(b => b.value).map(row)], boxes: boxes.map(row) };
  };
} else {
  const { OCRUtil } = await import('../../packages/core/dist/utils/ocr.js');
  ocr = new OCRUtil();
  await ocr.initialize('eng');
  read = crop ? async data => {
    let value = '';
    await ocr.extractText(data, { onRawText: text => { value = text; } });
    return { value };
  } : async (data, layout) => ({ text: (await ocr.extractPageWords(data, layout)).map(row) });
}
result.loadMs = Math.round(performance.now() - start);
try {
  for (const job of jobs) {
    const data = fs.readFileSync(job.file);
    if (detect) fs.writeFileSync(process.argv[3] + '/demo/blank.png', data);
    const runs = result.frames[job.id] = [];
    for (let i = 0; i <= repeats; i++) {
      const t = performance.now();
      const frame = await read(data, 'sparse');
      const ms = performance.now() - t;
      if (!detect && !crop) {
        const second = performance.now();
        frame.auto = (await read(data, 'auto')).text;
        frame.autoMs = +(performance.now() - second).toFixed(2);
      }
      runs.push([+ms.toFixed(2), frame]);
    }
  }
} finally {
  await ocr?.terminate();
}
const eng = fs.readFileSync('eng.traineddata');
result.models = { eng: [eng.length, createHash('sha256').update(eng).digest('hex')] };
result.peakMiB = Math.round(process.resourceUsage().maxRSS / 1024);
console.log(JSON.stringify(result));
