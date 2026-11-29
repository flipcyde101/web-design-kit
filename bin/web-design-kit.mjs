#!/usr/bin/env node
// Single entry point: `web-design-kit <tool> [args...]` runs the matching package's own CLI.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// entry: path inside packages/<tool>; sub: the tool's CLI expects its own name as the first argument.
const tools = {
  'tokenlint': { entry: 'bin/tokenlint.js', about: 'Audit design tokens and color contrast against your theme' },
  'svgtidy': { entry: 'bin/svgtidy.js', about: 'Audit SVG structure and preview optimizations' },
  'ogforge': { entry: 'bin/ogforge.js', about: 'Render social preview (Open Graph) cards locally' },
  'traceguide': { entry: 'dist/cli.js', about: 'Turn Playwright traces into redacted click-through guides', build: true },
  'paint-order-proof': { entry: 'cli.mjs', sub: true, about: 'Check paint order, overlap and contrast evidence at one observation' },
  'contrast-fixture-builder': { entry: 'cli.mjs', sub: true, about: 'Generate deterministic HTML contrast and overlap test fixtures' },
  'accessible-label-oracle': { entry: 'cli.mjs', sub: true, about: 'Compare label association and ARIA precedence with a captured accessible name' },
  'browser-clock-events': { entry: 'cli.mjs', sub: true, about: 'Check native vs fake-clock event dispatch order and listener removal' },
  'bidi-lifecycle-check': { entry: 'cli.mjs', sub: true, about: 'Inspect WebDriver BiDi navigation and post-load title evidence' },
  'print-fit': { entry: 'cli.mjs', sub: true, about: 'Find print overflow, missing footers and stranded headings' },
  'crop-proof': { entry: 'cli.mjs', sub: true, about: 'Show which protected image areas a cover crop would cut' },
  'screenshot-share': { entry: 'cli.mjs', sub: true, about: 'Flatten transparency and bake masks into a shareable screenshot' },
};

function usage() {
  const width = Math.max(...Object.keys(tools).map((name) => name.length));
  console.log('Usage: web-design-kit <tool> [args...]\n       web-design-kit <tool> --help\n\nTools:');
  for (const [name, tool] of Object.entries(tools)) console.log(`  ${name.padEnd(width)}  ${tool.about}`);
}

const [name, ...args] = process.argv.slice(2);
if (!name || name === '--help' || name === '-h' || name === '--list') {
  usage();
  process.exit(name ? 0 : 1);
}

const tool = tools[name];
if (!tool) {
  console.error(`Unknown tool: ${name}\n`);
  usage();
  process.exit(1);
}

const packageDir = join(root, 'packages', name);
const entry = join(packageDir, tool.entry);
if (!existsSync(entry)) {
  console.error(tool.build
    ? `${name} is not built yet. Run "npm run build" in ${root} first.`
    : `Missing entry point: ${entry}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, [entry, ...(tool.sub ? [name] : []), ...args], {
  cwd: process.cwd(),
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
