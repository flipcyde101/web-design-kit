import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  SvgInputError,
  auditSvgContent,
  generateComponent,
  optimizePath,
  optimizeSvgContent,
  readSvg
} from '../src/index.js';
import { runCli } from '../src/cli.js';

// Every input below is an inert synthetic fixture. Nothing is executed or fetched.

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

function svg(body, attrs = '') {
  return `<svg ${NS} viewBox="0 0 24 24"${attrs}>${body}</svg>`;
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'svgtidy-safety-'));
}

function memoryIo() {
  const out = [];
  const err = [];
  return {
    io: {
      stdout: { write: (s) => out.push(s) },
      stderr: { write: (s) => err.push(s) }
    },
    stdout: () => out.join(''),
    stderr: () => err.join('')
  };
}

const REJECTED = [
  ['script element', svg('<script>window.__inert = 1;</script>'), 'unsafe-element'],
  ['foreignObject', svg('<foreignObject><div>x</div></foreignObject>'), 'unsafe-element'],
  ['style element', svg('<style>rect{fill:red}</style>'), 'unsafe-element'],
  ['external image', svg('<image href="https://example.invalid/a.png"/>'), 'unsafe-element'],
  ['animation element', svg('<path d="M0 0"><animate attributeName="d" to="M1 1"/></path>'), 'unsafe-element'],
  ['anchor element', svg('<a href="javascript:void(0)"><path d="M0 0"/></a>'), 'unsafe-element'],
  ['event handler on root', svg('<path d="M0 0"/>', ' onload="inert()"'), 'unsafe-attribute'],
  ['mixed case event handler', svg('<path d="M0 0" OnClick="inert()"/>'), 'unsafe-attribute'],
  ['external use href', svg('<use href="https://example.invalid/x.svg#a"/>'), 'unsafe-reference'],
  [
    'data URI xlink:href',
    `<svg ${NS} ${XLINK} viewBox="0 0 1 1"><use xlink:href="data:text/html,x"/></svg>`,
    'unsafe-reference'
  ],
  ['external paint server', svg('<path d="M0 0" fill="url(https://example.invalid/p)"/>'), 'unsafe-reference'],
  ['external url in style', svg('<path d="M0 0" style="fill:url(https://example.invalid/p)"/>'), 'unsafe-reference'],
  ['css import in style', svg('<path d="M0 0" style="@import url(x)"/>'), 'unsafe-reference'],
  ['css escape in style', svg('<path d="M0 0" style="fill:\\6a avascript"/>'), 'unsafe-attribute-value'],
  [
    'internal DTD subset with entity',
    `<!DOCTYPE svg [<!ENTITY inert "x">]>${svg('<title>&inert;</title>')}`,
    'unsupported-doctype'
  ],
  ['undefined entity', svg('<title>&inert;</title>'), 'undefined-entity'],
  ['processing instruction', `<?xml-stylesheet href="x.css"?>${svg('')}`, 'processing-instruction'],
  [
    'foreign namespace element',
    svg('<x:script xmlns:x="http://www.w3.org/1999/xhtml">inert</x:script>'),
    'unsupported-namespace'
  ],
  ['missing svg namespace', '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>', 'missing-svg-namespace'],
  ['non-svg root', '<html xmlns="http://www.w3.org/1999/xhtml"></html>', 'not-svg-root'],
  ['wrong-case root', `<SVG ${NS}></SVG>`, 'not-svg-root'],
  ['unsupported element', svg('<filter id="f"/>'), 'unsupported-element'],
  ['template braces in attribute', svg('<path d="M0 0" aria-label="{inert()}"/>'), 'unsafe-attribute-value'],
  ['quote breakout in width', `<svg ${NS} width="1';globalThis.__inert=1;'" height="24"/>`, 'invalid-length'],
  ['unclosed element', svg('<g>').replace('</svg>', ''), 'unclosed-element'],
  ['mismatched end tag', svg('<g></path></g>'), 'mismatched-end-tag'],
  ['duplicate attribute', svg('<path d="M0 0" d="M1 1"/>'), 'duplicate-attribute'],
  ['unquoted attribute', svg('<path d=M0/>'), 'malformed-start-tag'],
  ['second root', `${svg('')}${svg('')}`, 'multiple-roots'],
  ['text outside root', `junk${svg('')}`, 'content-outside-root'],
  ['bare ampersand', svg('<title>a & b</title>'), 'malformed-reference'],
  ['empty input', '   ', 'empty-input'],
  ['stray text in group', svg('<g>text</g>'), 'unexpected-text'],
  ['xml:base', svg('<path d="M0 0" xml:base="https://example.invalid/"/>'), 'unsupported-attribute']
];

test('optimize rejects unsafe, unsupported and malformed input with a stable code', () => {
  for (const [label, source, code] of REJECTED) {
    assert.throws(
      () => optimizeSvgContent(source),
      (err) => err instanceof SvgInputError && err.code === code,
      `${label}: expected ${code}`
    );
  }
});

test('component rejects the same input for every framework and never emits code for it', () => {
  for (const framework of ['react', 'svelte', 'vue', 'html']) {
    for (const [label, source, code] of REJECTED) {
      assert.throws(
        () => generateComponent(source, { framework, name: 'Probe' }),
        (err) => err instanceof SvgInputError && err.code === code,
        `${framework} ${label}: expected ${code}`
      );
    }
  }
});

test('size, depth and node limits fail closed', () => {
  assert.throws(
    () => optimizeSvgContent(svg(`<title>${'a'.repeat(1024 * 1024)}</title>`)),
    (err) => err.code === 'input-too-large'
  );
  assert.throws(
    () => optimizeSvgContent(svg('<g>'.repeat(100) + '</g>'.repeat(100))),
    (err) => err.code === 'too-deep'
  );
  assert.throws(
    () => optimizeSvgContent(svg('<g/>'.repeat(20001))),
    (err) => err.code === 'too-many-nodes'
  );
});

test('editor content, comments and metadata are dropped and never reach the output', () => {
  const source = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- <script>inert()</script> -->
<svg ${NS} xmlns:ink="http://www.inkscape.org/namespaces/inkscape" xmlns:sd="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ink:version="1.3" viewBox="0 0 24 24">
  <metadata><script>inert()</script><foreignObject/></metadata>
  <sd:namedview ink:zoom="2"><script>inert()</script></sd:namedview>
  <path d="M 0 0 L 1 1"/>
</svg>`;
  const out = optimizeSvgContent(source);
  assert.equal(out.includes('script'), false);
  assert.equal(out.includes('foreignObject'), false);
  assert.equal(out.includes('ink:'), false);
  assert.equal(out.includes('sodipodi'), false);
  assert.equal(
    out,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M 0 0 L 1 1"/></svg>`
  );
});

test('editor namespaces are matched by URI, not by prefix spelling', () => {
  const sneaky = `<svg ${NS} xmlns:svg="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 1 1"><svg:script>inert()</svg:script></svg>`;
  assert.equal(optimizeSvgContent(sneaky).includes('script'), false);
  const rebound = `<svg ${NS} xmlns:ink="http://www.w3.org/1999/xhtml" viewBox="0 0 1 1"><ink:script>inert()</ink:script></svg>`;
  assert.throws(() => optimizeSvgContent(rebound), (err) => err.code === 'unsupported-namespace');
});

test('text is re-escaped from parsed nodes so references and CDATA cannot form markup', () => {
  const out = optimizeSvgContent(
    svg('<title>&#x3C;script&#x3E;inert()&#x3C;/script&#x3E; &amp; <![CDATA[<b>]]></title>')
  );
  assert.equal(out.includes('<script'), false);
  assert.equal(out.includes('<b>'), false);
  assert.match(out, /<title>&lt;script&gt;inert\(\)&lt;\/script&gt; &amp; &lt;b&gt;<\/title>/);
  assert.doesNotThrow(() => readSvg(out));
});

test('attribute values are re-escaped, including quotes', () => {
  const out = optimizeSvgContent(svg('<path d="M0 0" aria-label="say &quot;hi&quot; &amp; bye"/>'));
  assert.match(out, /aria-label="say &quot;hi&quot; &amp; bye"/);
  assert.doesNotThrow(() => readSvg(out));
});

test('optimized output is stable: optimizing it again changes nothing', () => {
  const source = `<?xml version="1.0"?>
<svg ${NS} ${XLINK} width="24px" height="24px">
  <defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs>
  <g clip-path="url(#c)"><use xlink:href="#p"/></g>
  <path id="p" d="M 0   0 , L 4 4" style="fill:#111; stroke:#222"/>
  <text x="1" y="2">a <tspan>b</tspan> c</text>
</svg>`;
  const once = optimizeSvgContent(source, { currentColor: true, prefixIds: true, idPrefix: 'icon-' });
  const twice = optimizeSvgContent(once, { currentColor: true, prefixIds: true, idPrefix: 'icon-' });
  assert.equal(twice, once);
  assert.match(once, /viewBox="0 0 24 24"/);
  assert.match(once, /<use xlink:href="#icon-p"\/>/);
  assert.match(once, /style="fill:currentColor;stroke:currentColor"/);
  assert.match(once, /<text x="1" y="2">a <tspan>b<\/tspan> c<\/text>/);
});

test('same-document references are still supported', () => {
  const out = optimizeSvgContent(
    svg('<defs><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><use href="#c" clip-path="url(#c)"/>')
  );
  assert.match(out, /href="#c"/);
  assert.match(out, /clip-path="url\(#c\)"/);
});

test('id prefixing refuses collisions and unsafe prefixes', () => {
  const colliding = svg('<path id="a" d="M0 0"/><path id="p-a" d="M1 1"/>');
  assert.throws(
    () => optimizeSvgContent(colliding, { prefixIds: true, idPrefix: 'p-' }),
    (err) => err.code === 'id-prefix-collision'
  );
  assert.throws(
    () => optimizeSvgContent(svg('<path id="a" d="M0 0"/>'), { prefixIds: true, idPrefix: 'x" onload="' }),
    /Invalid id prefix/
  );
});

test('component output is generated from escaped nodes for every framework', () => {
  const source = `<svg ${NS} ${XLINK} viewBox="0 0 24 24" width="32" height="32">
    <title>Icon title</title>
    <path d="M0 0" style="fill:#abc;stroke-width:2" aria-label="say &quot;hi&quot;"/>
    <use xlink:href="#p"/>
  </svg>`;
  const react = generateComponent(source, { framework: 'react', name: 'Probe' });
  assert.match(react, /style=\{\{ fill: "#abc", strokeWidth: "2" \}\}/);
  assert.match(react, /aria-label="say &quot;hi&quot;"/);
  assert.match(react, /xlinkHref="#p"/);
  assert.match(react, /xmlnsXlink=/);
  assert.match(react, /"32"/);
  assert.equal(react.includes('Icon title'), false);

  const svelte = generateComponent(source, { framework: 'svelte', name: 'Probe' });
  assert.match(svelte, /width = '32'/);
  assert.match(svelte, /xlink:href="#p"/);
  assert.match(svelte, /style="fill:#abc;stroke-width:2"/);

  const vue = generateComponent(source, { framework: 'vue', name: 'Probe' });
  assert.match(vue, /width: '32'/);

  const html = generateComponent(source, { framework: 'html', name: 'Probe' });
  assert.match(html, /^<svg /);
  assert.match(html, /<title>Icon title<\/title>/);
  assert.doesNotThrow(() => readSvg(html), 'html output must itself be valid and policy clean');
});

test('react, svelte and vue reject braces in text; html escapes and keeps them', () => {
  for (const body of ['<title>{inert()}</title>', '<text x="0" y="0">{{ inert }}</text>']) {
    // Title is dropped from generated markup but still validated.
    const source = svg(`<path d="M0 0"/>${body}`);
    for (const framework of ['react', 'svelte', 'vue']) {
      assert.throws(
        () => generateComponent(source, { framework, name: 'Probe' }),
        (err) => err.code === 'unsafe-template-text',
        `${framework} should reject braces in ${body}`
      );
    }
    const html = generateComponent(source, { framework: 'html', name: 'Probe' });
    assert.match(html, /[{][{]?\s?inert/);
    assert.doesNotThrow(() => readSvg(html));
  }
});

test('component does not duplicate role or aria-hidden already present on the root', () => {
  const code = generateComponent(svg('<path d="M0 0"/>', ' role="img" aria-hidden="true"'), {
    framework: 'svelte',
    name: 'Probe'
  });
  const svgLine = code.split('\n').find((l) => l.startsWith('<svg '));
  assert.equal((svgLine.match(/\brole=/g) || []).length, 1);
  assert.equal((svgLine.match(/aria-hidden=/g) || []).length, 1);
});

test('audit reports files that optimize and component would reject', () => {
  const unsafe = auditSvgContent(svg('<script>inert()</script>'));
  assert.equal(unsafe.ok, false);
  const issue = unsafe.issues.find((i) => i.code === 'unsupported-svg');
  assert.equal(issue.severity, 'error');
  assert.equal(issue.reason, 'unsafe-element');

  const unsupported = auditSvgContent(svg('<filter id="f"/>'));
  const soft = unsupported.issues.find((i) => i.code === 'unsupported-svg');
  assert.equal(soft.severity, 'warning');
  assert.equal(unsupported.ok, true);

  const clean = auditSvgContent(svg('<path d="M4 12h16" stroke="currentColor"/>'));
  assert.equal(clean.issues.some((i) => i.code === 'unsupported-svg'), false);
});

test('optimize on a directory rejects unsafe files, writes only safe output, and exits non-zero', async () => {
  const dir = makeTempDir();
  try {
    const src = path.join(dir, 'src');
    const out = path.join(dir, 'out');
    fs.mkdirSync(src);
    const good = svg('<path d="M0 0   L 1 1"/>');
    const bad = svg('<script>inert()</script><path d="M0 0"/>');
    fs.writeFileSync(path.join(src, 'good.svg'), good, 'utf8');
    fs.writeFileSync(path.join(src, 'bad.svg'), bad, 'utf8');

    const report = optimizePath(src, { outDir: out });
    assert.equal(report.ok, false);
    assert.equal(report.totalFiles, 1);
    assert.equal(report.rejectedFiles, 1);
    assert.equal(report.rejected[0].code, 'unsafe-element');
    assert.equal(fs.existsSync(path.join(out, 'good.svg')), true);
    assert.equal(fs.existsSync(path.join(out, 'bad.svg')), false);

    const cli = memoryIo();
    const code = await runCli(['optimize', src, '--out-dir', path.join(dir, 'out2')], cli.io);
    assert.equal(code, 1);
    assert.match(cli.stderr(), /REJECTED .*bad\.svg: \[unsafe-element\]/);
    assert.equal(fs.existsSync(path.join(dir, 'out2', 'bad.svg')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('optimize --in-place leaves a rejected file byte for byte unchanged', async () => {
  const dir = makeTempDir();
  try {
    const bad = svg('<path d="M0 0" onclick="inert()"/>');
    const file = path.join(dir, 'bad.svg');
    fs.writeFileSync(file, bad, 'utf8');
    const cli = memoryIo();
    const code = await runCli(['optimize', file, '--in-place'], cli.io);
    assert.equal(code, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), bad);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('component CLI exits non-zero, names the reason and writes no file for rejected input', async () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'bad.svg');
    const outFile = path.join(dir, 'Bad.jsx');
    fs.writeFileSync(file, svg('<script>inert()</script>'), 'utf8');
    const cli = memoryIo();
    const code = await runCli(['component', file, '--framework', 'react', '--out', outFile], cli.io);
    assert.equal(code, 1);
    assert.match(cli.stderr(), /\[unsafe-element\]/);
    assert.equal(fs.existsSync(outFile), false);
    assert.equal(cli.stdout(), '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('oversized files are rejected before they are read into memory', () => {
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'big.svg');
    fs.writeFileSync(file, svg(`<title>${'a'.repeat(1024 * 1024 + 10)}</title>`), 'utf8');
    const report = optimizePath(file);
    assert.equal(report.ok, false);
    assert.equal(report.rejected[0].code, 'input-too-large');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('audit marks an oversized file as failed instead of crashing', async () => {
  const { auditPath } = await import('../src/index.js');
  const dir = makeTempDir();
  try {
    const file = path.join(dir, 'big.svg');
    fs.writeFileSync(file, svg(`<title>${'a'.repeat(1024 * 1024 + 10)}</title>`), 'utf8');
    const report = auditPath(file);
    assert.equal(report.ok, false);
    assert.equal(report.files[0].ok, false);
    assert.equal(report.files[0].issues[0].code, 'unsupported-svg');
    assert.equal(report.files[0].issues[0].reason, 'input-too-large');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI only prefixes reason codes for rejected input, not for ordinary errors', async () => {
  const cli = memoryIo();
  const code = await runCli(['component', path.join(os.tmpdir(), 'svgtidy-missing-file.svg'), '--framework', 'react'], cli.io);
  assert.equal(code, 1);
  assert.match(cli.stderr(), /^Error: SVG file does not exist/);
  assert.equal(cli.stderr().includes('undefined'), false);
});

test('react output keeps unmapped attribute names and maps hyphenated ones', () => {
  const react = generateComponent(
    svg('<path id="p" class="a b" d="M0 0" stroke-width="2" data-x="1"/>'),
    { framework: 'react', name: 'Probe' }
  );
  assert.match(react, /viewBox="0 0 24 24"/);
  assert.match(react, /id="p"/);
  assert.match(react, / d="M0 0"/);
  assert.match(react, /className="a b"/);
  assert.match(react, /strokeWidth="2"/);
  assert.match(react, /data-x="1"/);
  assert.equal(react.includes('undefined='), false);
});

test('html component keeps exactly one aria-label and its output passes the reader', () => {
  const withLabel = generateComponent(
    svg('<path d="M0 0"/>', ' aria-label="Save document" role="img" class="icon"'),
    { framework: 'html', name: 'SaveIcon' }
  );
  assert.equal((withLabel.match(/aria-label=/g) || []).length, 1);
  assert.match(withLabel, /aria-label="Save document"/);
  assert.equal((withLabel.match(/\brole=/g) || []).length, 1);
  assert.equal((withLabel.match(/\bclass=/g) || []).length, 1);
  assert.doesNotThrow(() => readSvg(withLabel));

  const without = generateComponent(svg('<path d="M0 0"/>'), { framework: 'html', name: 'SaveIcon' });
  assert.equal((without.match(/aria-label=/g) || []).length, 1);
  assert.match(without, /aria-label="SaveIcon"/);
  assert.doesNotThrow(() => readSvg(without));
});

test('xml:space is kept, with exact whitespace, whenever rendered text depends on it', () => {
  const source = svg(
    '<text x="1" y="2" xml:space="preserve">  a  <tspan xml:space="default"> b  c </tspan>  d  </text>'
  );
  const once = optimizeSvgContent(source);
  assert.match(once, /<text x="1" y="2" xml:space="preserve">  a  <tspan xml:space="default"> b {2}c <\/tspan>  d  <\/text>/);
  assert.equal(optimizeSvgContent(once), once);
  assert.doesNotThrow(() => readSvg(once));

  // Whitespace-only runs between tspans survive under preserve.
  const between = optimizeSvgContent(
    svg('<text xml:space="preserve"><tspan>a</tspan>   <tspan>b</tspan></text>')
  );
  assert.match(between, /<\/tspan> {3}<tspan>/);

  // Root-level declaration is kept because rendered text exists below it.
  const root = optimizeSvgContent(svg('<text>x  y</text>', ' xml:space="preserve"'));
  assert.match(root, /xml:space="preserve"/);
  assert.match(root, /x {2}y/);
});

test('xml:space is dropped only when no rendered text exists, and invalid values are rejected', () => {
  const editorBloat = optimizeSvgContent(
    svg('<g xml:space="preserve"><path d="M0 0"/><title> kept as is </title></g>', ' xml:space="preserve"')
  );
  assert.equal(editorBloat.includes('xml:space'), false);

  assert.throws(
    () => optimizeSvgContent(svg('<text xml:space="bogus">a</text>')),
    (err) => err instanceof SvgInputError && err.code === 'invalid-xml-space'
  );
  assert.throws(
    () => optimizeSvgContent(svg('<text xml:lang="en">a</text>')),
    (err) => err.code === 'unsupported-attribute'
  );
});

test('components carry xml:space for each framework', () => {
  const source = svg('<text x="0" y="0" xml:space="preserve">a  b</text>');
  assert.match(generateComponent(source, { framework: 'react', name: 'T' }), /xmlSpace="preserve"/);
  for (const framework of ['svelte', 'vue', 'html']) {
    assert.match(generateComponent(source, { framework, name: 'T' }), /xml:space="preserve"/);
  }
  assert.match(generateComponent(source, { framework: 'html', name: 'T' }), /a {2}b/);
});

test('empty text elements and title text do not count as rendered text for xml:space', () => {
  const out = optimizeSvgContent(svg('<text xml:space="preserve"><tspan/></text><title>t</title>'));
  assert.equal(out.includes('xml:space'), false);
});
