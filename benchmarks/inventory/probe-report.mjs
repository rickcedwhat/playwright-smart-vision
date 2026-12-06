import fs from 'node:fs/promises';
import path from 'node:path';

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const score = value => Number(value).toFixed(3);
const cases = [
  {
    key: 'moved',
    title: 'The window moved',
    change: 'Inventory opened at a different position from the saved reference. The SKU header stayed visible.',
    expected: 'Find the header at its current location.',
    interpret: check => `The best match scored ${score(check.candidates[0].confidence)} at the visible header. The next candidate scored ${score(check.candidates[1].confidence)}, below the 0.80 cutoff.`,
  },
  {
    key: 'obscured',
    title: 'The header was covered',
    change: 'The evaluator covered the real header with the dark block. The rest of the Inventory window stayed visible.',
    expected: 'Report insufficient evidence.',
    interpret: check => `The best candidate scored ${score(check.candidates[0].confidence)}. The dotted boxes show weak similarities elsewhere on screen. Neither is a usable match.`,
  },
  {
    key: 'lookalike',
    title: 'Two copies of the header were visible',
    change: 'The evaluator copied the visible SKU pixels into the upper-left corner and left the real header visible in the list.',
    expected: 'Report ambiguity and show both locations.',
    interpret: check => `Both locations scored ${score(check.candidates[0].confidence)} after rounding. The probe has no positional prior that tells it which copy belongs to the actual list.`,
  },
];

function capture(check, moved) {
  const box = (bounds, className, label) => {
    const { x, y, width, height } = bounds;
    const style = [x / 12, y / 8, width / 12, height / 8];
    if (!style.every(Number.isFinite)) throw new Error('Invalid probe bounds');
    return `<span class="box ${className}" style="left:${style[0]}%;top:${style[1]}%;width:${style[2]}%;height:${style[3]}%"
      title="${escape(label)}"><b>${escape(label)}</b></span>`;
  };
  const hidden = check.name === 'obscured' ? box(moved.candidates[0].bounds, 'covered', 'Covered header') : '';
  const candidates = check.candidates.map(({ bounds, confidence }, index) => {
    const style = confidence < 0.8 ? 'weak' : check.status === 'ambiguous' ? 'competing' : 'strong';
    return box(bounds, style, `${index + 1} · ${score(confidence)}`);
  }).join('');
  const file = encodeURIComponent(path.basename(check.file));
  return `<figure><div class="shot"><a href="${file}"><img src="${file}" alt="Full Inventory capture"></a>${hidden}${candidates}</div>
    <figcaption>Click the capture to view it at full size. Labels show candidate rank and similarity.</figcaption></figure>`;
}

/** Render the fixed Inventory experiment from saved evidence without rerunning it. */
export async function renderProbeReport(output, templateFile) {
  const checks = JSON.parse(await fs.readFile(path.join(output, 'probe.json'), 'utf8'));
  await fs.copyFile(templateFile, path.join(output, 'sku-header-template.png'));
  const scenes = cases.map(scenario => {
    const observations = checks.filter(check => check.name === scenario.key);
    const [first, ...repeats] = observations;
    const getMoved = check => checks.find(row => row.name === 'moved' && row.seed === check.seed);
    return `<section id="${scenario.key}">
      <h2>${scenario.title}</h2><p>${scenario.change}</p>
      <p><strong>Expected</strong> ${scenario.expected}<br><strong>Observed</strong> ${escape(first.status)}.</p>
      ${capture(first, getMoved(first))}
      <p>${scenario.interpret(first)}</p>
      ${repeats.map(check => `<details><summary>See the same check with the window at its second position</summary>
        <p><strong>Observed</strong> ${escape(check.status)}.</p>${capture(check, getMoved(check))}</details>`).join('')}
    </section>`;
  }).join('');
  await fs.writeFile(path.join(output, 'review.html'), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Can PSV find Inventory’s SKU header?</title>
<style>
body{font:16px/1.55 system-ui,sans-serif;margin:40px auto;padding:0 20px;max-width:920px;color:#17283c;background:#f6f8fb}
header,section{margin-bottom:24px;padding:22px;background:white;border:1px solid #d8e1e8}
h1{font-size:32px;line-height:1.15;margin:0 0 16px}h2{margin:0}figure{margin:16px 0}
.reference{display:flex;gap:18px;align-items:center;background:#eff4f8;padding:10px 14px}
.reference img{width:120px;image-rendering:pixelated;border:1px solid #94a3b8}
.shot{position:relative}.shot img{display:block;width:100%}figcaption{font-size:13px;color:#52647a;margin-top:8px}
.box{position:absolute;box-sizing:border-box;border:2px solid var(--box);pointer-events:none}
.box b{position:absolute;bottom:100%;left:-2px;white-space:nowrap;font:600 12px system-ui;color:white;background:var(--box);padding:2px 5px}
.strong{--box:#087851}.competing{--box:#895500}.weak{--box:#53647d;border-style:dashed}.covered{--box:#762d70;border-style:dashed}
details{margin-top:12px}summary{cursor:pointer;color:#235985}nav{display:flex;gap:16px;flex-wrap:wrap}
</style>
<header><h1>Can PSV find Inventory’s SKU header?</h1>
<p>We gave <code>probeElement()</code> one saved crop and a full screenshot. We wanted to see whether it could find the header after the window moved and when it would decline to choose a location.</p>
<div class="reference"><img src="sku-header-template.png" alt="Saved SKU header template, enlarged"><p><strong>What PSV searched for</strong><br>The saved <code>inventory → skuHeader</code> crop, enlarged here. Every case uses this same crop.</p></div>
<p><strong>How to read the boxes</strong> Green marks a likely match. Amber marks competing locations. Dashes mark weak candidates or the evaluator’s labeled occlusion. Scores are visual similarity, with 0.80 as the cutoff for this probe.</p>
<nav><a href="#moved">Moved window</a><a href="#obscured">Covered header</a><a href="#lookalike">Lookalike</a><a href="probe.json">Raw evidence</a></nav>
</header>${scenes}</html>`);
}
