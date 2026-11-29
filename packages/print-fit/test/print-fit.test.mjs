import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../tools/print-fit.mjs';
import { InputError } from '../src/common.mjs';

test('footer missing on page two, overflowing table, and stranded bottom heading are separately identified', () => {
  const result = analyze({
    pageHeight: 800,
    footerRequired: true,
    blocks: [
      { id: 'h1', type: 'heading', page: 1, y: 60, height: 30 },
      { id: 'table-1', type: 'table', page: 1, y: 620, height: 210 },
      { id: 'footer-1', type: 'footer', page: 1, y: 760, height: 24 },
      { id: 'body-2', type: 'paragraph', page: 2, y: 60, height: 200 },
      { id: 'heading-bottom-2', type: 'heading', page: 2, y: 700, height: 28 },
    ],
  });

  assert.equal(result.fits, false);
  assert.deepEqual(
    result.issues.map(i => ({ kind: i.kind, page: i.page, blockId: i.blockId })),
    [
      { kind: 'overflow', page: 1, blockId: 'table-1' },
      { kind: 'missing-footer', page: 2, blockId: null },
      { kind: 'stranded-heading', page: 2, blockId: 'heading-bottom-2' },
    ],
  );
  assert.equal(result.issues[0].overflowBy, 30);
});

test('well-fitted layout with top cover heading and footers passes cleanly', () => {
  const result = analyze({
    pageHeight: 800,
    footerRequired: true,
    blocks: [
      { id: 'cover-title', type: 'heading', page: 1, y: 0, height: 48 },
      { id: 'footer-1', type: 'footer', page: 1, y: 760, height: 24 },
    ],
  });
  assert.equal(result.fits, true);
  assert.equal(result.issues.length, 0);
});

test('invalid pageHeight, non-boolean footerRequired, or negative block geometry throws InputError', () => {
  assert.throws(() => analyze({ pageHeight: 0, footerRequired: true, blocks: [] }), InputError);
  assert.throws(() => analyze({ pageHeight: 800, footerRequired: 'yes', blocks: [] }), InputError);
  assert.throws(() => analyze({
    pageHeight: 800,
    footerRequired: false,
    blocks: [{ id: 'b1', type: 'paragraph', page: 1, y: -5, height: 20 }],
  }), InputError);
});
