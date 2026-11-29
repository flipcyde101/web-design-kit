import { InputError, requireArray, requireRecord, requireText } from '../src/common.mjs';

function roundUnit(value) {
  return Math.round(value * 10_000) / 10_000;
}

export function analyze(input) {
  requireRecord(input);
  const { pageHeight, footerRequired } = input;
  if (typeof pageHeight !== 'number' || !Number.isFinite(pageHeight) || pageHeight <= 0) {
    throw new InputError('pageHeight must be a finite positive number.');
  }
  if (typeof footerRequired !== 'boolean') {
    throw new InputError('footerRequired must be a boolean.');
  }

  const rawBlocks = requireArray(input.blocks, 'blocks', 4096);
  const seenIds = new Set();

  const blocks = rawBlocks.map((item, idx) => {
    const rec = requireRecord(item, `blocks[${idx}]`);
    const id = requireText(rec.id, `blocks[${idx}].id`, 256).trim();
    if (!id) throw new InputError(`blocks[${idx}].id must not be empty.`);
    if (seenIds.has(id)) throw new InputError(`Duplicate block id '${id}'.`);
    seenIds.add(id);

    const type = requireText(rec.type, `blocks[${idx}].type`, 64).trim().toLowerCase();
    if (!type) throw new InputError(`blocks[${idx}].type must not be empty.`);

    if (!Number.isInteger(rec.page) || rec.page < 1 || rec.page > 10_000) {
      throw new InputError(`blocks[${idx}].page must be an integer >= 1.`);
    }
    if (typeof rec.y !== 'number' || !Number.isFinite(rec.y) || rec.y < 0) {
      throw new InputError(`blocks[${idx}].y must be a finite non-negative number.`);
    }
    if (typeof rec.height !== 'number' || !Number.isFinite(rec.height) || rec.height < 0) {
      throw new InputError(`blocks[${idx}].height must be a finite non-negative number.`);
    }

    return {
      id,
      type,
      page: rec.page,
      y: rec.y,
      height: rec.height,
      bottom: roundUnit(rec.y + rec.height),
    };
  });

  const issues = [];

  for (const block of blocks) {
    if (block.y + block.height > pageHeight + 1e-9) {
      const overflowBy = roundUnit(block.y + block.height - pageHeight);
      issues.push({
        kind: 'overflow',
        page: block.page,
        blockId: block.id,
        blockType: block.type,
        bottom: block.bottom,
        pageHeight,
        overflowBy,
        detail: `Block '${block.id}' (${block.type}) on page ${block.page} reaches ${block.bottom}, overflowing pageHeight ${pageHeight} by ${overflowBy}.`,
      });
    }
  }

  const maxPage = blocks.reduce((max, b) => Math.max(max, b.page), 0);
  const byPage = new Map();
  for (let p = 1; p <= maxPage; p += 1) byPage.set(p, []);
  for (const block of blocks) {
    byPage.get(block.page).push(block);
  }

  for (let p = 1; p <= maxPage; p += 1) {
    const pageBlocks = byPage.get(p);
    const footers = pageBlocks.filter(b => b.type === 'footer');

    if (footerRequired && footers.length === 0) {
      issues.push({
        kind: 'missing-footer',
        page: p,
        blockId: null,
        blockType: 'footer',
        detail: `Page ${p} has no footer block while footerRequired is true.`,
      });
    }

    const usableBottom = footers.length > 0
      ? Math.min(pageHeight, ...footers.map(f => f.y))
      : pageHeight;
    const contentBlocks = pageBlocks
      .filter(b => b.type !== 'footer' && b.type !== 'header')
      .sort((a, b) => a.y - b.y || a.bottom - b.bottom);

    for (let i = 0; i < contentBlocks.length; i += 1) {
      const candidate = contentBlocks[i];
      if (candidate.type !== 'heading') continue;
      const hasBodyBelow = contentBlocks
        .slice(i + 1)
        .some(later => later.type !== 'heading' && later.y >= candidate.y);
      if (!hasBodyBelow && candidate.bottom >= usableBottom * 0.75) {
        issues.push({
          kind: 'stranded-heading',
          page: p,
          blockId: candidate.id,
          blockType: 'heading',
          y: candidate.y,
          bottom: candidate.bottom,
          usableBottom: roundUnit(usableBottom),
          detail: `Heading '${candidate.id}' on page ${p} ends at ${candidate.bottom} near page bottom (${roundUnit(usableBottom)}) with no following body block on that page.`,
        });
      }
    }
  }

  return {
    summary: issues.length === 0
      ? `Checked ${blocks.length} print block(s) across ${maxPage} page(s): layout fits without overflow, missing footers, or stranded headings.`
      : `Checked ${blocks.length} print block(s) across ${maxPage} page(s): found ${issues.length} print geometry issue(s).`,
    fits: issues.length === 0,
    pageHeight,
    pageCount: maxPage,
    footerRequired,
    counts: {
      blocks: blocks.length,
      issues: issues.length,
      overflow: issues.filter(i => i.kind === 'overflow').length,
      missingFooter: issues.filter(i => i.kind === 'missing-footer').length,
      strandedHeading: issues.filter(i => i.kind === 'stranded-heading').length,
    },
    issues,
  };
}
