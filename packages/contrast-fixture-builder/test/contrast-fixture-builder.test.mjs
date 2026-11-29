import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/contrast-fixture-builder.mjs';
import { FixtureInputError } from '../src/contract.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/contrast-fixture-builder.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('identical typed inputs yield identical HTML and overlap controls', () => {
  const first = evaluate(fixture());
  const second = evaluate(fixture());
  assert.equal(first.status, 'pass');
  assert.equal(first.details.html, second.details.html);
  assert.equal(first.details.htmlSha256, second.details.htmlSha256);
  const low = first.details.cases.find(item => item.id === 'low-contrast-control');
  const overlap = first.details.cases.find(item => item.id === 'true-overlap-control');
  assert.ok(low.contrastRatio < low.threshold);
  assert.equal(overlap.geometry.overlapsTarget, true);
});
test('invalid color cannot inject attributes or script markup', () => {
  const input = fixture();
  input.cases[0].foreground = '#ffffff"><script>noop</script>';
  assert.throws(() => evaluate(input), TypeError);
});
test('unobserved modal opening order leaves that case unknown', () => {
  const input = fixture();
  input.cases.at(-1).dialog.openingOrder = 'unknown';
  const output = evaluate(input);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'DIALOG_OPENING_ORDER_UNKNOWN'));
});

const solid = (over = {}) => ({
  schemaVersion: 1,
  cases: [{
    id: 'alpha-case', kind: 'solid-control', sampleText: 'Alpha sample',
    foreground: '#000000', background: '#ffffff',
    targetRect: { x: 10, y: 10, width: 100, height: 20 }, ...over
  }]
});
const cssRule = (html, selector) => {
  const line = html.split('\n').find(row => row.trim().startsWith(selector));
  assert.ok(line, `missing css rule ${selector}`);
  return line.trim();
};

test('translucent foreground is composited, not rated as its opaque color', () => {
  const opaque = evaluate(solid()).details.cases[0];
  assert.equal(opaque.contrastRatio, 21);
  const output = evaluate(solid({ foreground: { r: 0, g: 0, b: 0, alpha: 0.5 } }));
  const receipt = output.details.cases[0];
  assert.equal(receipt.foregroundHex, '#7f7f7f');
  assert.equal(receipt.foregroundAlpha, 0.5);
  assert.ok(receipt.contrastRatio < 4.5 && receipt.contrastRatio > 3);
  assert.equal(output.status, 'fail');
  const rule = cssRule(output.details.html, '#case-alpha-case .target-text');
  assert.ok(rule.includes('color: rgba(0, 0, 0, 0.5);'));
  assert.ok(!rule.includes('color: #000000'));
});
test('translucent foreground over a translucent layer uses the proven layer composition', () => {
  const input = fixture();
  const c = input.cases.find(item => item.id === 'true-overlap-control');
  c.foreground = { r: 255, g: 255, b: 255, alpha: 0.8 };
  c.layer.color = { r: 0, g: 0, b: 0, alpha: 0.5 };
  delete c.expected;
  const receipt = evaluate(input).details.cases.find(item => item.id === 'true-overlap-control');
  assert.equal(receipt.effectiveBackgroundHex, '#7f7f7f');
  assert.notEqual(receipt.foregroundHex, '#ffffff');
});
test('translucent base backgrounds are rejected because the underlying color is unknown', () => {
  assert.throws(() => evaluate(solid({ background: { r: 0, g: 0, b: 0, alpha: 0.5 } })), FixtureInputError);
  const dialogInput = fixture();
  dialogInput.cases.at(-1).dialog.secondBackground = { r: 0, g: 0, b: 0, alpha: 0.9 };
  assert.throws(() => evaluate(dialogInput), FixtureInputError);
  assert.throws(() => evaluate(solid({ foreground: { r: 0, g: 0, b: 0, alpha: 0.123 } })), FixtureInputError);
});
test('positioned float renders as position relative with a real float and correct offsets', () => {
  const html = evaluate(fixture()).details.html;
  const left = cssRule(html, '#case-positioned-float-adjacent .layer-box-float');
  assert.ok(left.includes('float: left;'));
  assert.ok(left.includes('left: 24px; top: 120px;'));
  assert.ok(html.includes('.layer-box-float { position: relative; }'));
  assert.ok(!left.includes('position: absolute'));
  assert.ok(html.includes('<div class="layer-box-float" aria-hidden="true"></div>'));

  const input = fixture();
  input.cases.find(item => item.id === 'positioned-float-adjacent').layer.floatSide = 'right';
  const right = cssRule(evaluate(input).details.html, '#case-positioned-float-adjacent .layer-box-float');
  assert.ok(right.includes('float: right;'));
  // viewport 800 wide, 140 wide box: natural x is 660, target x is 24.
  assert.ok(right.includes('left: -636px; top: 120px;'));
});
test('true overlap layers stay absolute and unfloated', () => {
  const html = evaluate(fixture()).details.html;
  const rule = cssRule(html, '#case-true-overlap-control .layer-box-overlap');
  assert.ok(!rule.includes('float:'));
  assert.ok(html.includes('.layer-box-overlap, dialog.fixture-dialog { position: absolute; }') ||
    html.includes('.target-text, .layer-box-overlap, dialog.fixture-dialog { position: absolute; }'));
});
