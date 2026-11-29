import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../tools/crop-proof.mjs';
import { InputError } from '../src/common.mjs';

test('protected logo outside a square crop is flagged while full-ratio crop preserves it', () => {
  const result = analyze({
    image: { width: 1600, height: 900 },
    targets: [
      { width: 1080, height: 1080 },
      { width: 800, height: 450 },
    ],
    protected: [
      { x: 1350, y: 40, width: 200, height: 100 },
    ],
  });

  assert.equal(result.allSafe, false);
  const [square, fullRatio] = result.results;

  assert.equal(square.safe, false);
  assert.deepEqual(square.crop, { x: 350, y: 0, width: 900, height: 900 });
  assert.equal(square.protectedChecks[0].cut, true);
  assert.equal(square.protectedChecks[0].extents.right, 200);
  assert.equal(square.protectedChecks[0].extents.cutArea, 20_000);
  assert.equal(square.protectedChecks[0].extents.cutFraction, 1);

  assert.equal(fullRatio.safe, true);
  assert.deepEqual(fullRatio.crop, { x: 0, y: 0, width: 1600, height: 900 });
  assert.equal(fullRatio.protectedChecks[0].cut, false);
  assert.equal(fullRatio.protectedChecks[0].extents.cutArea, 0);
});

test('partial vertical crop computes exact numeric top and bottom extents', () => {
  const result = analyze({
    image: { width: 1000, height: 1000 },
    targets: [{ width: 1000, height: 500 }],
    protected: [{ x: 100, y: 200, width: 200, height: 100 }],
  });

  const check = result.results[0].protectedChecks[0];
  // Centered 1000x500 crop on 1000x1000 is y: 250..750, cutting 50px off top of y: 200..300
  assert.equal(check.cut, true);
  assert.equal(check.extents.top, 50);
  assert.equal(check.extents.bottom, 0);
  assert.equal(check.extents.cutArea, 10_000);
});

test('invalid image, empty targets, or out-of-bounds protected boxes throw InputError', () => {
  assert.throws(() => analyze({ image: { width: 0, height: 100 }, targets: [{ width: 10, height: 10 }], protected: [] }), InputError);
  assert.throws(() => analyze({ image: { width: 100, height: 100 }, targets: [], protected: [] }), InputError);
  assert.throws(() => analyze({
    image: { width: 100, height: 100 },
    targets: [{ width: 50, height: 50 }],
    protected: [{ x: 90, y: 0, width: 20, height: 20 }],
  }), InputError);
});
