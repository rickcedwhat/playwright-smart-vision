import { stateFiles, validateCheckbox } from '../checkbox-states.js';
import { themeTargets } from '../appearance-check.js';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { ScreenConfig } from '../screen-config.js';
import { safeTemplatePath } from '../template-path.js';
import { templateFiles } from '../template-files.js';
import { digest } from './screen-evidence.js';

export interface TemplateIssue {
  severity: 'error' | 'warning';
  unreadable?: true;
  /** First pixel-identical template, relative to the screen directory. */
  duplicateOf?: string;
  file: string;
  message: string;
}

export function readPng(file: string, channels: 'rgb' | 'rgba' = 'rgba') {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error('Expected a regular PNG file.');
  if (stat.size > 64 * 1024 * 1024) throw new Error('PNG exceeds the 64 MiB validation limit.');
  const bytes = fs.readFileSync(file);
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('Invalid PNG header.');
  }
  // pngjs bounds inflation only for non-interlaced images. Keep the checked dimensions authoritative.
  if (bytes[28] !== 0) throw new Error('Export the PNG without interlacing.');
  for (let offset = 33; offset + 8 <= bytes.length; offset += 12 + bytes.readUInt32BE(offset)) {
    if (bytes.readUInt32BE(offset + 4) === 0x49484452) throw new Error('Repeated PNG header.');
  }
  const pixels = bytes.readUInt32BE(16) * bytes.readUInt32BE(20);
  if (!pixels || pixels > 32_000_000) throw new Error('PNG must contain between 1 and 32,000,000 pixels.');
  const { width, height, data } = PNG.sync.read(bytes);
  // The checkbox classifier ignores alpha. Normalize only the decoded pixels
  // for comparison, preserving the original PNG for Apply.
  if (channels === 'rgb') {
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
  }
  return { width, height, bytes, key: `${width}x${height}:${digest(data)}` };
}

/** Check a local defineScreen definition without capturing the page or modifying assets. */
export async function validateScreenTemplates(
  screen: ScreenConfig, options: { visual?: boolean } = {},
): Promise<TemplateIssue[]> {
  return (await checkTemplates(screen, options)).issues;
}

export async function checkTemplates(screen: ScreenConfig, options: { visual?: boolean } = {}) {
  const base = path.resolve(screen.baseDir ?? path.dirname(screen.blankScreenPath));
  const root = path.join(base, 'templates');
  const issues: TemplateIssue[] = [];
  const report = (file: string, message: string, severity: TemplateIssue['severity'] = 'error') =>
    issues.push({ file, message, severity });
  const relative = (file: string) => path.relative(base, file).split(path.sep).join('/');
  const used = new Set<string>();
  const images = new Map<string, { file: string; label: string }>();
  const names = new Set<string>();

  function check(file: string, label: string, template: boolean, channels: 'rgb' | 'rgba' = 'rgba') {
    const key = relative(file);
    if (template) used.add(key);
    try {
      const parent = template ? root : base;
      const filename = path.relative(parent, file).split(path.sep).join('/');
      if (fs.lstatSync(base).isSymbolicLink()) throw new Error('Screen directory is a symlink.');
      return readPng(safeTemplatePath(parent, filename), channels);
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      issues.push({ severity: 'error', file: key, unreadable: true, message: missing ? `${label} is missing. Restore the PNG or update its path.`
        : `${label} cannot be read. Check the path or replace the PNG. ${String(error)}` });
    }
  }

  const blank = check(screen.blankScreenPath, 'Reference screenshot', false);
  const visual = options.visual && blank ? await visualCheck(blank.bytes) : undefined;
  try {
    for (const element of screen.elementConfigs) {
      const local = new Map<string, { file: string; label: string }>();
      const name = element.name;
      if (names.has(name)) report(name, 'Duplicate element name. Rename one of the elements.');
      names.add(name);
      if (element.sectionTemplatePath) check(element.sectionTemplatePath, name + ' section', true);
      if (element.checkboxStates !== undefined) {
        try {
          validateCheckbox(element);
          const region = element.ocrRect!;
          const states = new Map<string, { file: string; label: string }>();
          for (const [state, file] of stateFiles(element.checkboxStates)) {
            const label = name + '.checkboxStates.' + state;
            const image = check(file, label, true, 'rgb');
            if (!image) continue;
            if (image.width !== region.width || image.height !== region.height) {
              report(relative(file), `Expected a ${region.width}×${region.height} checkbox region for ${name}.`);
            }
            const prior = states.get(image.key);
            if (prior) {
              issues.push({ severity: 'error', file: relative(file), duplicateOf: prior.file,
                message: `${label} duplicates ${prior.label}. Use distinct RGB images for each checkbox state.` });
            } else states.set(image.key, { file: relative(file), label });
          }
        } catch (error) { report(name, String(error)); }
      }
      const groups = [
        ...(element.templatePath !== undefined ? [{ label: name, input: element.templatePath }] : []),
        ...Object.entries(element.variants ?? {}).map(([state, variant]) => ({
          label: name + '.' + state, input: variant.template,
        })),
      ];
      if (!groups.length && !element.customMatcher) report(name, 'Declare a template or variants.');
      if (element.templatePath !== undefined && element.variants) report(name, 'Choose a template or variants, not both.');
      for (const { label, input } of groups) {
        let files: readonly string[];
        try { files = templateFiles(label, input); } catch (error) { report(label, String(error)); continue; }
        for (const file of files) {
          const image = check(file, label, true);
          if (!image) continue;
          const key = relative(file);
          const prior = local.get(image.key) ?? images.get(image.key);
          if (prior) {
            const sameElement = local.has(image.key);
            issues.push({
              file: key, duplicateOf: prior.file, severity: sameElement ? 'error' : 'warning',
              message: sameElement
                ? `${label} duplicates ${prior.file} (${prior.label}). Check the crop or remove the redundant reference.`
                : `${label} duplicates ${prior.file} (${prior.label}) across controls. Check whether sharing is intentional.`,
            });
          } else images.set(image.key, { file: key, label });
          if (!local.has(image.key)) local.set(image.key, { file: key, label });
          if (visual) {
            const probe = visual.probe(image.bytes);
            if (probe.status === 'ambiguous' || probe.errors.length) {
              report(key, probe.errors.join(' ') || 'Multiple strong locations on the reference. Review the crop.', 'warning');
            }
          }
        }
      }
    }
  } finally { visual?.frame.delete(); }

  for (const theme of Object.keys(screen.themes ?? {})) {
    try { themeTargets(screen, theme); } catch (error) { report('themes.' + theme, String(error)); }
  }
  const ready = screen.ready;
  const required = typeof ready === 'string' ? [ready] : Array.isArray(ready) ? ready : Array.isArray(ready?.any) ? ready.any : [];
  if (ready !== undefined && !required.length) {
    report('ready', 'Specify at least one ready element or omit ready to use the first element.');
  }
  for (const name of required) {
    if (!names.has(name)) report('ready', `Unknown element "${name}". Update ready or restore the element.`);
  }

  // Walk actual files rather than guessing which ones an authored screen includes.
  function scan(dir: string) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (name.startsWith('.')) continue;
      const file = path.join(dir, name);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) report(relative(file), 'Replace the symlink with a regular file or directory.');
      else if (stat.isDirectory()) scan(file);
      else if (/\.png$/i.test(name) && !used.has(relative(file))) {
        report(relative(file), 'Unreferenced PNG. Add it to the screen or move it out of templates/.', 'warning');
      }
    }
  }
  if (!fs.lstatSync(base, { throwIfNoEntry: false })?.isDirectory() || !fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    report('templates/', 'Expected a local templates directory.');
  } else scan(root);
  return { issues, reference: blank && { width: blank.width, height: blank.height } };
}

async function visualCheck(bytes: Buffer) {
  const { ensureCvReady, VisionUtil } = await import('../utils/vision.js');
  const { probeTarget } = await import('./probe.js');
  await ensureCvReady();
  const vision = new VisionUtil();
  const color = vision.loadImage(bytes);
  try {
    const frame = vision.toGrayscale(color);
    return { frame, probe: (image: Buffer) => probeTarget(vision, frame, { templates: [{ image }], errors: [] }) };
  } finally { color.delete(); }
}
