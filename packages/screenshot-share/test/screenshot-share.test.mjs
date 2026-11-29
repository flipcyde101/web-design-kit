import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../tools/screenshot-share.mjs';
import { InputError } from '../src/common.mjs';

test('pixels inside a mask are opaque and completely independent of original values', () => {
  const first = analyze({
    width: 2,
    height: 2,
    rgba: [
      10, 20, 30, 255,
      199, 88, 77, 45,
      15, 25, 35, 0,
      250, 12, 99, 255,
    ],
    masks: [{ x: 1, y: 0, width: 1, height: 2 }],
  });

  const second = analyze({
    width: 2,
    height: 2,
    rgba: [
      10, 20, 30, 255,
      1, 2, 3, 255,
      15, 25, 35, 0,
      4, 5, 6, 0,
    ],
    masks: [{ x: 1, y: 0, width: 1, height: 2 }],
  });

  assert.deepEqual(first.rgba, second.rgba);
  assert.equal(first.sha256, second.sha256);

  // Pixel (0, 1) had alpha 0 with non-zero RGB; flattening onto white discards hidden RGB
  assert.deepEqual(first.rgba.slice(8, 12), [255, 255, 255, 255]);
  // Masked pixels (1, 0) and (1, 1) are solid opaque black
  assert.deepEqual(first.rgba.slice(4, 8), [0, 0, 0, 255]);
  assert.deepEqual(first.rgba.slice(12, 16), [0, 0, 0, 255]);
  assert.ok(first.rgba.every((_, idx) => idx % 4 !== 3 || first.rgba[idx] === 255));
  assert.match(first.browserSurfaceHtml, /<!doctype html>/i);
});

test('out-of-bounds masks and excessive canvas sizes are rejected', () => {
  const baseRgba = new Array(2 * 2 * 4).fill(255);
  assert.throws(
    () => analyze({ width: 2, height: 2, rgba: baseRgba, masks: [{ x: 1, y: 1, width: 2, height: 1 }] }),
    InputError,
  );
  assert.throws(
    () => analyze({ width: 2, height: 2, rgba: baseRgba, masks: [{ x: -1, y: 0, width: 1, height: 1 }] }),
    InputError,
  );
  assert.throws(
    () => analyze({ width: 5000, height: 5000, rgba: [], masks: [] }),
    InputError,
  );
});

test('channel bounds and raster length mismatches throw InputError', () => {
  assert.throws(() => analyze({ width: 1, height: 1, rgba: [0, 0, 0], masks: [] }), InputError);
  assert.throws(() => analyze({ width: 1, height: 1, rgba: [0, 0, 0, 256], masks: [] }), InputError);
});
