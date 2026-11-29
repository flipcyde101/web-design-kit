import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/paint-order-proof.mjs';
import { FixtureInputError } from '../src/contract.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/paint-order-proof.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('positioned float does not obscure the captured text point', () => {
  const output = evaluate(fixture());
  assert.equal(output.status, 'pass');
  assert.equal(output.details.overlapClassification, 'positioned_float_false_overlap');
  assert.equal(output.details.derivedVerdict, 'pass');
});
test('incomplete from a false overlap is flagged on the same axe node', () => {
  const input = fixture();
  input.axe.outcome = 'incomplete';
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'POSITIONED_FLOAT_FALSE_OVERLAP'));
});
test('an actual overlay stays incomplete with a separate top layer classification', () => {
  const input = fixture();
  input.capture.stack.unshift({
    selector: 'aside#overlay', position: 'fixed', float: 'none', topLayer: false,
    opacity: 1, transparentBackground: false
  });
  input.axe.outcome = 'incomplete';
  let output = evaluate(input);
  assert.equal(output.status, 'pass');
  assert.equal(output.details.overlapClassification, 'true_overlay');
  assert.equal(output.details.derivedVerdict, 'incomplete');

  input.capture.stack[0].topLayer = true;
  output = evaluate(input);
  assert.equal(output.status, 'pass');
  assert.equal(output.details.overlapClassification, 'top_layer_modal');

  input.axe.outcome = 'pass';
  assert.ok(has(evaluate(input), 'TOP_LAYER_MODAL_VERDICT_MISMATCH'));
});
test('different observations and unmeasured contrast cannot prove a pass', () => {
  const unrelated = fixture();
  unrelated.axe.observationId = 'different-capture';
  assert.ok(has(evaluate(unrelated), 'OBSERVATION_ID_MISMATCH'));

  const missing = fixture();
  missing.capture.contrastRatio = null;
  assert.equal(evaluate(missing).status, 'unknown');
});

// Real-shaped synthetic Boxcheck CollectedPageSnapshot (url, full element fields) plus
// the supplied hit stack and axe observation this adapter still requires.
const boxcheckElement = (id, selector, extra = {}) => ({
  id, parentId: null, ancestorIds: [], selector, tag: 'div', role: null,
  text: 'Visit https://example.invalid/private for details', interactive: false, hasDirectText: true,
  rect: { x: 0, y: 0, w: 10, h: 10 }, scrollWidth: 10, clientWidth: 10, scrollHeight: 10,
  clientHeight: 10, overflowX: 'visible', overflowY: 'visible', textOverflow: 'clip',
  whiteSpace: 'normal', position: 'static', pointerEvents: 'auto', ariaHidden: false,
  visibility: 'visible', opacity: 1, zIndex: 0, occludedBySelector: null, occludedById: null,
  ...extra
});
const boxcheckInput = () => ({
  schemaVersion: 1,
  boxcheckSnapshot: {
    url: 'https://example.invalid/page?token=abc',
    observationId: 'obs-bc-01',
    viewport: { width: 390, height: 844, label: 'mobile' },
    documentScrollWidth: 390,
    documentClientWidth: 390,
    elements: [
      boxcheckElement(1, 'p#copy', { rect: { x: 16, y: 12, w: 320, h: 48 }, glyphRect: null }),
      boxcheckElement(2, 'section#card', { rect: { x: 0, y: 0, w: 360, h: 96 } }),
      boxcheckElement(3, 'dialog#far-modal', {
        position: 'fixed', topLayer: true, topLayerOrder: 1, rect: { x: 5000, y: 5000, w: 200, h: 100 }
      })
    ],
    hitStack: [
      { selector: 'p#copy', topLayer: false, transparentBackground: true },
      { selector: 'section#card', topLayer: false }
    ],
    intendedForegroundSelector: 'p#copy',
    intendedBackgroundSelector: 'section#card',
    contrastRatio: 8.4
  },
  axe: { observationId: 'obs-bc-01', ruleId: 'color-contrast', targetSelector: 'p#copy', outcome: 'pass' }
});

test('real-shaped boxcheck snapshot with url and a far modal adapts without echoing the url', () => {
  const output = evaluate(boxcheckInput());
  assert.equal(output.status, 'pass');
  assert.equal(output.details.layerContext, 'document_flow');
  assert.equal(output.details.overlapClassification, 'none');
  assert.ok(!JSON.stringify(output).includes('example.invalid'));
});
test('boxcheck adapter validates viewport, glyphRect null, and topLayer booleans', () => {
  const zero = boxcheckInput();
  zero.boxcheckSnapshot.viewport.width = 0;
  assert.throws(() => evaluate(zero), FixtureInputError);
  const badTop = boxcheckInput();
  badTop.boxcheckSnapshot.elements[2].topLayer = 'yes';
  assert.throws(() => evaluate(badTop), FixtureInputError);
  const badHitTop = boxcheckInput();
  badHitTop.boxcheckSnapshot.hitStack[0].topLayer = 1;
  assert.throws(() => evaluate(badHitTop), FixtureInputError);
  const capped = boxcheckInput();
  capped.boxcheckSnapshot.elements = Array.from({ length: 1401 }, (_, i) => boxcheckElement(i + 1, `div#e${i}`));
  assert.throws(() => evaluate(capped), FixtureInputError);
  const atMax = boxcheckInput();
  const filler = Array.from({ length: 1397 }, (_, i) => boxcheckElement(i + 4, `div#e${i}`, { rect: { x: 9000, y: 9000, w: 1, h: 1 } }));
  atMax.boxcheckSnapshot.elements.push(...filler);
  assert.equal(evaluate(atMax).status, 'pass');
});
test('boxcheck adapter preserves topLayerOrder from the hit stack', () => {
  const input = boxcheckInput();
  input.boxcheckSnapshot.hitStack.unshift(
    { selector: 'dialog#a', topLayer: true, topLayerOrder: 1 },
    { selector: 'dialog#b', topLayer: true, topLayerOrder: 2 }
  );
  input.axe.outcome = 'incomplete';
  assert.ok(has(evaluate(input), 'TOP_LAYER_ORDER_INVERSION'));
  const bad = boxcheckInput();
  bad.boxcheckSnapshot.hitStack[0].topLayerOrder = 0;
  assert.throws(() => evaluate(bad), FixtureInputError);
});
test('boxcheck hit stack and axe remain required', () => {
  const noStack = boxcheckInput();
  delete noStack.boxcheckSnapshot.hitStack;
  const output = evaluate(noStack);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_PAINT_STACK'));
  const noAxe = boxcheckInput();
  delete noAxe.axe;
  assert.throws(() => evaluate(noAxe), FixtureInputError);
});
test('missing overlap rect cannot prove float or modal geometry', () => {
  const modal = boxcheckInput();
  delete modal.boxcheckSnapshot.elements[2].rect;
  let output = evaluate(modal);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_OVERLAP_RECT'));
  assert.equal(output.details.overlapClassification, 'undetermined');
  assert.equal(output.details.layerContext, 'document_flow');

  const float = boxcheckInput();
  float.boxcheckSnapshot.elements.push(boxcheckElement(4, 'aside#float', { position: 'relative', float: 'left' }));
  delete float.boxcheckSnapshot.elements[3].rect;
  output = evaluate(float);
  assert.equal(output.status, 'unknown');
  assert.notEqual(output.details.overlapClassification, 'positioned_float_false_overlap');

  const direct = fixture();
  delete direct.capture.overlappingElements[0].rect;
  assert.equal(evaluate(direct).status, 'unknown');
});
test('a far top-layer modal is not an overlapping modal in direct capture', () => {
  const input = fixture();
  input.capture.overlappingElements.push({
    selector: 'dialog#far', position: 'fixed', float: 'none', topLayer: true, opacity: 1,
    transparentBackground: false, rect: { x: 4000, y: 4000, w: 50, h: 50 }
  });
  const output = evaluate(input);
  assert.equal(output.status, 'pass');
  assert.equal(output.details.layerContext, 'document_flow');
  assert.equal(output.details.overlapClassification, 'positioned_float_false_overlap');
});
