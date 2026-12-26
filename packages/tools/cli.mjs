#!/usr/bin/env node
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { parseArgs } from 'node:util';

const docs = 'https://rickcedwhat.github.io/playwright-smart-vision/';
const HELP = `Playwright Smart Vision · Template Manager

Usage: smart-vision [options]
       smart-vision example <new-screens-directory>
       smart-vision generate <screen-directory>
       smart-vision validate <screen-directory> [--visual]

  example          Copy the customer walkthrough into a new directory and exit
  validate         Check PNGs and generated references without running screen.mts
  --visual         Warn about ambiguous matches on blank.png

  generate         Refresh templates.generated.mts and create screen.mts once

  --port <number>  Local HTTP port (default: PORT or 2020; 0 picks a free port)
  --dir <path>     Screens directory, relative to the current directory or absolute
                   (default: SMART_VISION_SCREENS or ~/.smart-vision/screens)
  --open           Open the workspace in your default browser
  --help, -h       Show this help without starting the server

Try the walkthrough:
  smart-vision example ./sample-screens
  smart-vision --dir ./sample-screens --port 0

Guide: ${docs}templates.html
Press Ctrl+C to stop the server.
`;

async function copyExample(directory) {
  if (!directory?.trim() || directory !== directory.trim() || /^~[\\/]/.test(directory) || directory === '~') {
    throw new Error('Use a new relative or absolute directory for the example.');
  }
  const root = path.resolve(directory);
  // Reserve a new directory exclusively. Never merge the example into a project library.
  try {
    await mkdir(root);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Choose a new directory. Already exists: ${root}`);
    throw error;
  }
  // Only copy the public assets packaged for this walkthrough. The manifest
  // lists index.json last so the definition never appears newer than the index.
  const manifest = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  for (const file of manifest.files.filter(name => name.startsWith('example/customer/'))) {
    const target = path.join(root, file.slice('example/'.length));
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(new URL(file, import.meta.url), target, constants.COPYFILE_EXCL);
  }
  console.log(`Customer example copied to: ${root}`);
  console.log('Start smart-vision with --dir pointing to this directory. Select customer, then Elements and save.');
  console.log(`Walkthrough: ${docs}customer.html`);
}

function openBrowser(url) {
  if (process.env.TM_NO_OPEN || process.env.OCR_OPEN === '0' || process.env.CI) return;
  const [command, ...args] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
    : ['xdg-open', url];
  execFile(command, args, error => {
    if (error) console.error(`Could not open a browser automatically. Open ${url}.`);
  });
}

async function start(port, open) {
  // Load this after parsing so help never loads OCR or creates workspace files.
  const { handleTmV2Request, initTmV2, tmV2StartupLines, TM_V2_BASE } = await import('./tm/handler.mjs');
  let ready;
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const activePort = server.address().port;
      const allowedHosts = [`127.0.0.1:${activePort}`, `localhost:${activePort}`];
      if (activePort === 80) allowedHosts.push('127.0.0.1', 'localhost');
      if (!allowedHosts.includes(req.headers.host)) {
        res.writeHead(403).end('Template Manager accepts local hosts only.');
        return;
      }
      const origin = new URL(`http://${req.headers.host}`).origin;
      const url = new URL(req.url, origin);
      const entry = req.method === 'GET' && ['/', TM_V2_BASE, TM_V2_BASE + '/'].includes(url.pathname);
      // Even a GET of a saved screen can apply newer authoring data.
      const foreignRequest = (req.headers.origin && req.headers.origin !== origin)
        || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
      if (url.origin !== origin || (!entry && foreignRequest)) {
        res.writeHead(403).end('Open this action from the local Template Manager.');
        return;
      }
      await ready;
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(302, { Location: TM_V2_BASE }).end();
        return;
      }
      if (await handleTmV2Request(req, res, url, { standalone: true })) return;
      res.writeHead(404).end('Not found');
    } catch (error) {
      console.error(error.message);
      res.writeHead(500).end('Template Manager could not handle this request.');
    }
  });

  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  try {
    ready = initTmV2();
    await ready;
  } catch (error) {
    server.close();
    throw error;
  }
  const activePort = server.address().port;
  const url = `http://127.0.0.1:${activePort}${TM_V2_BASE}`;
  for (const line of tmV2StartupLines(activePort, '127.0.0.1')) console.log(line);
  console.log(`Guide: ${docs}templates.html`);
  console.log('Press Ctrl+C to stop.');
  if (open) openBrowser(url);
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      port: { type: 'string' },
      dir: { type: 'string' },
      open: { type: 'boolean' },
      visual: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(HELP);
  } else if (positionals[0] === 'example') {
    if (positionals.length !== 2 || Object.keys(values).length) {
      throw new Error('Expected smart-vision example <new-screens-directory>.');
    }
    await copyExample(positionals[1]);
  } else if (positionals.length || values.visual) {
    const [action, directory] = positionals;
    if (!['generate', 'validate'].includes(action) || positionals.length !== 2 || !directory.trim() ||
        Object.keys(values).some(key => key !== 'visual' || action !== 'validate')) {
      throw new Error('Expected smart-vision generate <screen-directory> or validate <screen-directory> [--visual].');
    }
    const { generate, validate } = await import('./generate.mjs');
    if (action === 'generate') generate(directory);
    else await validate(directory, values.visual);
  } else {
    const value = values.port ?? (process.env.PORT || '2020');
    const port = Number(value);
    if (!/^\d+$/.test(value) || port > 65535) throw new Error('Port must be an integer from 0 to 65535.');
    if (values.dir !== undefined) {
      if (!values.dir.trim()) throw new Error('--dir must name a screens directory.');
      process.env.SMART_VISION_SCREENS = values.dir;
    }
    await start(port, values.open);
  }
} catch (error) {
  if (error.code === 'EADDRINUSE') {
    console.error(`smart-vision: Port ${error.port} is already in use. Choose another with --port.`);
  } else {
    console.error(`smart-vision: ${error.message}\nRun smart-vision --help for usage.`);
  }
  process.exitCode = 1;
}
