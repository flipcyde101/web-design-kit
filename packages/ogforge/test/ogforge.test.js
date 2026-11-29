import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  readPngHeader,
  renderProjectCards,
  startPreviewServer
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BIN_PATH = path.join(REPO_ROOT, 'bin', 'ogforge.js');

function makeTempProject(pkgData) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogforge-test-'));
  if (pkgData) {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkgData, null, 2), 'utf8');
  }
  return dir;
}

function assertWellFormedSvgXml(svg, expectedWidth, expectedHeight) {
  assert.match(svg, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(svg, new RegExp(`<svg[^>]+width="${expectedWidth}"`));
  assert.match(svg, new RegExp(`<svg[^>]+height="${expectedHeight}"`));
  assert.match(svg, new RegExp(`<svg[^>]+viewBox="0 0 ${expectedWidth} ${expectedHeight}"`));
  assert.match(svg, /<\/svg>\s*$/);

  // Check balanced XML tags (ignoring XML declaration and self-closing tags)
  const stripped = svg.replace(/<\?xml[^?]*\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const stack = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*?(\/?)>/g;
  let match;
  while ((match = tagRegex.exec(stripped)) !== null) {
    const full = match[0];
    const tagName = match[1];
    const selfClosing = match[2] === '/';
    if (full.startsWith('</')) {
      const top = stack.pop();
      assert.equal(top, tagName, `Mismatched closing tag </${tagName}> (expected </${top}>)`);
    } else if (!selfClosing) {
      stack.push(tagName);
    }
  }
  assert.equal(stack.length, 0, `Unclosed XML tags remaining: ${stack.join(', ')}`);
}

test('CLI --help and --version succeed cleanly', () => {
  const helpOut = execFileSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' });
  assert.match(helpOut, /ogforge render \[projectDir\]/);
  assert.match(helpOut, /--preset <github\|og\|hero>/);

  const verOut = execFileSync(process.execPath, [BIN_PATH, '--version'], { encoding: 'utf8' }).trim();
  assert.equal(verOut, '0.1.0');
});

test('render auto-reads package.json and outputs valid 1280x640 GitHub SVG + PNG', () => {
  const dir = makeTempProject({
    name: 'rocket-pack',
    version: '1.4.2',
    description: 'Lightning fast bundle analyzer & diagnostics CLI',
    bin: { 'rocket-pack': './bin/cli.js' }
  });

  try {
    const outDir = path.join(dir, 'cards');
    const rawJson = execFileSync(
      process.execPath,
      [BIN_PATH, 'render', dir, '--preset', 'github', '--theme', 'midnight', '--out-dir', outDir, '--json'],
      { encoding: 'utf8' }
    );
    const result = JSON.parse(rawJson);

    assert.equal(result.ok, true);
    assert.equal(result.name, 'rocket-pack');
    assert.equal(result.width, 1280);
    assert.equal(result.height, 640);
    assert.equal(path.basename(result.svgPath), 'rocket-pack-card.svg');
    assert.equal(path.basename(result.pngPath), 'rocket-pack-card.png');

    const svg = fs.readFileSync(result.svgPath, 'utf8');
    assertWellFormedSvgXml(svg, 1280, 640);
    assert.match(svg, /rocket-pack/);
    assert.match(svg, /v1\.4\.2/);
    assert.match(svg, /amp; diagnostics CLI/); // XML escaped '&'

    const png = fs.readFileSync(result.pngPath);
    assert.equal(png[0], 0x89);
    assert.equal(png[1], 0x50);
    assert.equal(png[2], 0x4e);
    assert.equal(png[3], 0x47);
    const header = readPngHeader(png);
    assert.equal(header.magicHex, '89504E47');
    assert.equal(header.width, 1280);
    assert.equal(header.height, 640);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('render supports OpenGraph 1200x630 and Hero 1600x900 presets with flag overrides', () => {
  const dir = makeTempProject({
    name: '@acme/nimbus',
    version: '0.9.0',
    description: 'Cloud workflow runner'
  });

  try {
    const ogRes = renderProjectCards({
      projectDir: dir,
      preset: 'og',
      theme: 'ember',
      title: 'Nimbus Engine',
      subtitle: 'Edge-ready deployment runner',
      cmd: 'npx nimbus deploy',
      badge: 'BETA'
    });

    assert.equal(path.basename(ogRes.svgPath), 'nimbus-card.svg');
    assert.equal(path.basename(ogRes.pngPath), 'nimbus-card.png');

    const ogSvg = fs.readFileSync(ogRes.svgPath, 'utf8');
    assertWellFormedSvgXml(ogSvg, 1200, 630);
    assert.match(ogSvg, /Nimbus Engine/);
    assert.match(ogSvg, /npx nimbus deploy/);
    assert.match(ogSvg, /BETA/);

    const ogPng = fs.readFileSync(ogRes.pngPath);
    const ogHdr = readPngHeader(ogPng);
    assert.equal(ogHdr.magicHex, '89504E47');
    assert.equal(ogHdr.width, 1200);
    assert.equal(ogHdr.height, 630);

    const heroOut = path.join(dir, 'hero-out');
    const heroRes = renderProjectCards({
      projectDir: dir,
      outDir: heroOut,
      preset: 'hero',
      theme: 'emerald'
    });
    const heroPng = fs.readFileSync(heroRes.pngPath);
    const heroHdr = readPngHeader(heroPng);
    assert.equal(heroHdr.width, 1600);
    assert.equal(heroHdr.height, 900);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preview HTTP server serves live studio, SVG, and PNG on --port 0', async () => {
  const dir = makeTempProject({
    name: 'studio-demo',
    version: '2.0.0',
    description: 'Interactive card studio verification'
  });

  // 1) Programmatic server test
  const studio = await startPreviewServer({ projectDir: dir, port: 0 });
  try {
    assert.ok(studio.port > 0);

    const htmlRes = await fetch(`${studio.url}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /ogforge Live Studio/);
    for (const preset of ['github', 'og', 'hero']) {
      assert.match(html, new RegExp(`preset=${preset}`));
    }
    for (const theme of ['midnight', 'ember', 'emerald', 'slate']) {
      assert.match(html, new RegExp(`theme=${theme}`));
    }

    const svgRes = await fetch(`${studio.url}/card.svg?preset=og&theme=slate`);
    assert.equal(svgRes.status, 200);
    const svg = await svgRes.text();
    assertWellFormedSvgXml(svg, 1200, 630);

    const pngRes = await fetch(`${studio.url}/card.png?preset=github&theme=emerald`);
    assert.equal(pngRes.status, 200);
    const pngBuf = Buffer.from(await pngRes.arrayBuffer());
    const hdr = readPngHeader(pngBuf);
    assert.equal(hdr.magicHex, '89504E47');
    assert.equal(hdr.width, 1280);
    assert.equal(hdr.height, 640);
  } finally {
    await studio.close();
  }

  // 2) CLI subprocess test with --port 0
  const child = spawn(process.execPath, [BIN_PATH, 'preview', dir, '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const url = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error(`Preview startup timed out: ${buf}`)), 5000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        const m = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (m) {
          clearTimeout(timer);
          resolve(m[0]);
        }
      });
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const metaRes = await fetch(`${url}/api/meta`);
    assert.equal(metaRes.status, 200);
    const meta = await metaRes.json();
    assert.equal(meta.name, 'studio-demo');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('close', resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repository contains zero U+2014 em dashes', () => {
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else {
        const text = fs.readFileSync(fullPath, 'utf8');
        assert.equal(
          text.includes('\u2014'),
          false,
          `Found forbidden U+2014 em dash in ${path.relative(REPO_ROOT, fullPath)}`
        );
      }
    }
  }
  walk(REPO_ROOT);
});
