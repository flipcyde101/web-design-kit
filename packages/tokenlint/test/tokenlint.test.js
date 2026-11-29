import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseColor,
  relativeLuminance,
  contrastRatio,
  evaluateWcag,
  auditDirectory,
  startUiServer
} from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BIN_PATH = path.join(REPO_ROOT, 'bin', 'tokenlint.js');

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenlint-test-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test('WCAG 2.1 relative luminance and contrast ratio math is exact', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#ffffff'), 1);
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);

  const slateOnWhite = evaluateWcag('#767676', '#ffffff', 'normal');
  assert.ok(slateOnWhite.ratio >= 4.54 && slateOnWhite.ratio <= 4.55);
  assert.equal(slateOnWhite.aa, true);
  assert.equal(slateOnWhite.aaa, false);

  const lowContrast = evaluateWcag('#94a3b8', '#ffffff', 'normal');
  assert.ok(lowContrast.ratio < 3.0);
  assert.equal(lowContrast.aa, false);

  const largePass = evaluateWcag('hsl(215, 16%, 47%)', 'rgb(255, 255, 255)', 'large');
  assert.equal(largePass.aa, true);
  assert.ok(parseColor('rgba(15, 23, 42, 0.8)'));
});

test('detects missing dark token, undefined var(--x), and WCAG AA contrast failure across CSS + TSX', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'tokens.css'),
      `:root {
  --bg-primary: #ffffff;
  --fg-primary: #0f172a;
  --fg-muted: #cbd5e1;
  --accent-badge: #2563eb;
}

[data-theme="dark"] {
  --bg-primary: #0f172a;
  --fg-primary: #f8fafc;
  --fg-muted: #94a3b8;
}

.card {
  color: var(--fg-primary);
  border-color: var(--nonexistent-border);
}
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'Button.tsx'),
      `export function Button() {
  return (
    <button style={{ backgroundColor: '#ef4444', color: 'var(--missing-btn-fg)' }}>
      Action
    </button>
  );
}
`,
      'utf8'
    );

    const report = auditDirectory(dir);
    const rules = report.issues.map((i) => i.rule);

    assert.ok(
      report.issues.some((i) => i.rule === 'missing-dark-token' && i.token === '--accent-badge'),
      'expected missing dark counterpart for --accent-badge'
    );
    assert.ok(
      report.issues.some((i) => i.rule === 'undefined-token' && i.token === '--nonexistent-border'),
      'expected undefined-token for --nonexistent-border'
    );
    assert.ok(
      report.issues.some((i) => i.rule === 'undefined-token' && i.token === '--missing-btn-fg'),
      'expected undefined-token in TSX style'
    );
    assert.ok(
      report.issues.some((i) => i.rule === 'contrast-fail' && i.fg === '--fg-muted' && i.bg === '--bg-primary' && i.mode === 'light'),
      'expected WCAG contrast failure for #cbd5e1 on #ffffff'
    );
    assert.ok(
      report.issues.some((i) => i.rule === 'hardcoded-color' && i.literal === '#ef4444'),
      'expected hardcoded hex detection in TSX'
    );
    assert.ok(rules.length >= 5);
  });
});

test('hardcoded hex emits warning with exit code 0 by default and exit code 2 under --strict', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'theme.css'),
      `@theme {
  --color-brand: #1d4ed8;
}
:root {
  --bg-surface: #ffffff;
  --text-surface: #111827;
}
.dark {
  --bg-surface: #0f172a;
  --text-surface: #f8fafc;
}
/* @pair --text-surface on --bg-surface normal */
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'Banner.tsx'),
      `export function Banner() {
  return <div className="p-4" style={{ color: '#dc2626', background: 'var(--color-brand)' }}>Alert</div>;
}
`,
      'utf8'
    );

    const normalRun = spawnSync(process.execPath, [BIN_PATH, 'check', dir, '--json'], {
      encoding: 'utf8'
    });
    assert.equal(normalRun.status, 0, `expected exit 0 without --strict, got ${normalRun.status}: ${normalRun.stderr}`);
    const normalPayload = JSON.parse(normalRun.stdout);
    assert.equal(normalPayload.summary.errors, 0);
    assert.equal(normalPayload.summary.warnings, 1);
    assert.equal(normalPayload.issues[0].rule, 'hardcoded-color');

    const strictRun = spawnSync(process.execPath, [BIN_PATH, 'check', dir, '--strict', '--json'], {
      encoding: 'utf8'
    });
    assert.equal(strictRun.status, 2, 'expected exit 2 with --strict when hardcoded color warning exists');
    const strictPayload = JSON.parse(strictRun.stdout);
    assert.equal(strictPayload.passed, false);
  });
});

test('supports Tailwind v3 config and tokens.json explicit pairs', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'tailwind.config.js'),
      `export default {
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#1d4ed8',
          soft: '#dbeafe'
        }
      }
    }
  }
};
`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'tokens.json'),
      JSON.stringify({
        light: { '--hero-fg': '#475569', '--hero-bg': '#ffffff' },
        dark: { '--hero-fg': '#e2e8f0', '--hero-bg': '#0f172a' },
        pairs: [{ fg: '--hero-fg', bg: '--hero-bg', size: 'large' }]
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'Hero.jsx'),
      `export const Hero = () => <h1 style={{ color: 'var(--color-brand-soft)' }}>Hi</h1>;\n`,
      'utf8'
    );

    const report = auditDirectory(dir);
    assert.equal(report.summary.errors, 0);
    assert.ok(report.pairs.some((p) => p.fg === '--hero-fg' && p.size === 'large' && p.aa === true));
  });
});

test('var(--name, fallback) accepts valid fallbacks and inspects nested fallbacks only when required', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'tokens.css'),
      `:root {
  --bg-primary: #ffffff;
  --fg-primary: var(--missing-fg-override, rgb(15, 23, 42));
  --border-default: #cbd5e1;
}
.dark {
  --bg-primary: #0f172a;
  --fg-primary: #f8fafc;
  --border-default: #334155;
}
.panel {
  color: var(--missing-color, currentColor);
  font-family: var(--missing-font, "Inter", sans-serif);
  content: var(--missing-quoted-double, "a)b \\"c\\"");
  --single-quoted: var(--missing-quoted-single, 'x)y', var(--border-default));
  --quoted-skip-double: var(--bg-primary, "a) \\"b)\\"" var(--unused-after-double-quote));
  --quoted-skip-single: var(--bg-primary, 'a) \\'b)\\'' var(--unused-after-single-quote));
  border-color: var(--missing-border, var(--border-default));
  outline-color: var(--missing-a, var(--missing-b, currentColor));
  background: var(--bg-primary, var(--unused-missing-fallback));
}
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'Card.vue'),
      `<template><div class="card">Card</div></template>
<style scoped>
.card {
  gap: var(--missing-gap, 12px);
  color: var(--missing-vue-fg, var(--fg-primary));
}
</style>
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'Chip.svelte'),
      `<div class="chip">Chip</div>
<style>
.chip {
  padding: var(--missing-pad, calc(4px + 2px));
}
</style>
`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(dir, 'Badge.tsx'),
      `export function Badge() {
  return <span style={{ color: 'var(--missing-tsx-fg, currentColor)' }}>OK</span>;
}
`,
      'utf8'
    );

    const report = auditDirectory(dir);
    const undefinedIssues = report.issues.filter((i) => i.rule === 'undefined-token');
    assert.deepEqual(undefinedIssues, [], `Expected zero undefined-token issues, got: ${JSON.stringify(undefinedIssues)}`);
    assert.equal(report.summary.errors, 0);
    assert.ok(
      report.pairs.some((p) => p.fg === '--fg-primary' && p.bg === '--bg-primary' && p.mode === 'light' && p.aa === true),
      'expected nested rgb() fallback inside --fg-primary to resolve for WCAG contrast'
    );
  });
});

test('flags unresolved nested fallback var() references when required and empty fallbacks', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'tokens.css'),
      `:root {
  --bg-primary: #ffffff;
  --fg-primary: #0f172a;
}
.dark {
  --bg-primary: #0f172a;
  --fg-primary: #f8fafc;
}
.broken {
  border-color: var(--missing-outer, var(--missing-inner));
  outline-color: var(--missing-c1, var(--missing-c2, var(--missing-c3)));
  background: var(--missing-mix, color-mix(in srgb, var(--bg-primary) 50%, var(--missing-mix-arg)));
  content: var(--missing-quoted-nested, "ok) \\"q\\"" var(--missing-after-quoted));
  padding: var(--missing-empty, );
  margin: var(--missing-plain);
}
`,
      'utf8'
    );

    const report = auditDirectory(dir);
    const undefinedTokens = report.issues
      .filter((i) => i.rule === 'undefined-token')
      .map((i) => i.token)
      .sort();

    assert.deepEqual(undefinedTokens, [
      '--missing-after-quoted',
      '--missing-c3',
      '--missing-empty',
      '--missing-inner',
      '--missing-mix-arg',
      '--missing-plain'
    ]);
  });
});

test('ui server runs on --port 0 and serves HTML, /api/report, and /api/contrast', async () => {
  await withTempDir(async (dir) => {
    fs.writeFileSync(
      path.join(dir, 'app.css'),
      `:root { --bg: #ffffff; --fg: #111827; }\n.dark { --bg: #111827; --fg: #f9fafb; }\n`,
      'utf8'
    );

    const handle = await startUiServer(dir, { port: 0 });
    try {
      assert.ok(handle.port > 0);
      const htmlRes = await fetch(`${handle.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /tokenlint Studio/);

      const reportRes = await fetch(`${handle.url}/api/report`);
      assert.equal(reportRes.status, 200);
      const report = await reportRes.json();
      assert.equal(report.summary.errors, 0);
      assert.equal(report.pairs.length, 2);

      const contrastRes = await fetch(`${handle.url}/api/contrast?fg=%23111827&bg=%23ffffff`);
      assert.equal(contrastRes.status, 200);
      const contrast = await contrastRes.json();
      assert.equal(contrast.normal.aa, true);
    } finally {
      await handle.close();
    }

    const child = spawn(process.execPath, [BIN_PATH, 'ui', dir, '--port', '0'], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
      const line = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for CLI ui stdout')), 5000);
        child.stdout.on('data', (chunk) => {
          const text = chunk.toString('utf8');
          if (text.includes('http://127.0.0.1:')) {
            clearTimeout(timer);
            resolve(text.trim());
          }
        });
        child.once('error', reject);
      });
      const match = line.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      assert.ok(match, `expected localhost URL in "${line}"`);
      const res = await fetch(match[0]);
      assert.equal(res.status, 200);
    } finally {
      child.kill();
    }
  });
});

test('CLI --help and --version succeed', () => {
  const helpRun = spawnSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' });
  assert.equal(helpRun.status, 0);
  assert.match(helpRun.stdout, /tokenlint check/);

  const verRun = spawnSync(process.execPath, [BIN_PATH, '--version'], { encoding: 'utf8' });
  assert.equal(verRun.status, 0);
  assert.match(verRun.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('repository contains zero U+2014 em dashes', () => {
  const emDash = String.fromCodePoint(0x2014);
  function checkDir(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        checkDir(full);
      } else if (entry.isFile()) {
        const text = fs.readFileSync(full, 'utf8');
        assert.equal(
          text.includes(emDash),
          false,
          `Found forbidden U+2014 character in ${path.relative(REPO_ROOT, full)}`
        );
      }
    }
  }
  checkDir(REPO_ROOT);
});
