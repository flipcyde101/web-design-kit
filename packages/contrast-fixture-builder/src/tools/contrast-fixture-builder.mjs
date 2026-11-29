import { FixtureInputError } from '../contract.mjs';
import { createHash } from 'node:crypto';

export const description = 'Build deterministic safe HTML contrast and overlap fixtures with luminance and geometry proofs.';
export const usage = 'Supply schemaVersion 1 with typed colors, controlled layering cases, and geometry rects.';

const SAFE_ID_RE = /^[a-z][a-z0-9-]{0,63}$/;
const SAFE_TEXT_RE = /^[A-Za-z0-9 .,_-]{1,80}$/;
const FORBIDDEN_TOKEN_RE = /(?:<|>|&|"|'|`|\\|\/|:|;|\(|\)|\{|\}|\[|\]|javascript|vbscript|data|http|https|file|url|expression|onerror|onload|onclick|onfocus|script)/i;
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const KINDS = new Set(['solid-control', 'positioned-float', 'true-overlap', 'stacked-modal-dialog']);
const DOM_ORDERS = new Set(['first-then-second', 'second-then-first']);
const OPENING_ORDERS = new Set(['first-then-second', 'second-then-first', 'single-first', 'unknown']);
const FLOAT_SIDES = new Set(['left', 'right']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertSafeId(value, fieldPath) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value)) {
    throw new FixtureInputError(`${fieldPath} must be a lowercase alphanumeric slug`);
  }
  return value;
}

function assertSafeText(value, fieldPath) {
  if (typeof value !== 'string' || !SAFE_TEXT_RE.test(value) || FORBIDDEN_TOKEN_RE.test(value)) {
    throw new FixtureInputError(`${fieldPath} contains disallowed markup, attribute, URL, or executable tokens`);
  }
  return value;
}

function parseColor(value, fieldPath, { allowAlpha = true } = {}) {
  if (typeof value === 'string') {
    if (!HEX_COLOR_RE.test(value)) {
      throw new FixtureInputError(`${fieldPath} must be a #RGB or #RRGGBB hex color`);
    }
    const raw = value.slice(1).toLowerCase();
    const full = raw.length === 3
      ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
      : raw;
    return {
      r: Number.parseInt(full.slice(0, 2), 16),
      g: Number.parseInt(full.slice(2, 4), 16),
      b: Number.parseInt(full.slice(4, 6), 16),
      alpha: 1,
      alpha8: 255,
      hex: `#${full}`
    };
  }
  if (isPlainObject(value)) {
    const { r, g, b, alpha = 1 } = value;
    for (const [ch, num] of [['r', r], ['g', g], ['b', b]]) {
      if (!Number.isInteger(num) || num < 0 || num > 255) {
        throw new FixtureInputError(`${fieldPath}.${ch} must be an integer from 0 to 255`);
      }
    }
    if (typeof alpha !== 'number' || !Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
      throw new FixtureInputError(`${fieldPath}.alpha must be a finite number from 0 to 1`);
    }
    const hundredths = Math.round(alpha * 100);
    if (Math.abs(alpha * 100 - hundredths) > 1e-9) {
      throw new FixtureInputError(`${fieldPath}.alpha must be a multiple of 0.01 so the generated CSS round-trips`);
    }
    if (alpha < 1 && !allowAlpha) {
      throw new FixtureInputError(`${fieldPath} must be opaque; a translucent base color cannot be composited because the underlying color is not established`);
    }
    const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    return { r, g, b, alpha, alpha8: Math.round(alpha * 255), hex };
  }
  throw new FixtureInputError(`${fieldPath} must be a hex string or {r, g, b} object`);
}

function parseRect(value, fieldPath) {
  if (!isPlainObject(value)) {
    throw new FixtureInputError(`${fieldPath} must be a rect object`);
  }
  const { x, y, width, height } = value;
  for (const [k, v] of [['x', x], ['y', y]]) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 4096) {
      throw new FixtureInputError(`${fieldPath}.${k} must be a finite number from 0 to 4096`);
    }
  }
  for (const [k, v] of [['width', width], ['height', height]]) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 4096) {
      throw new FixtureInputError(`${fieldPath}.${k} must be a positive finite number up to 4096`);
    }
  }
  return { x, y, width, height };
}

// Composite a possibly translucent color over an opaque base. Alpha is quantized to 8 bits
// the way browsers store it, so the result matches the computed rendering of the CSS.
function compositeColor(fg, bg) {
  if (fg.alpha === 1) {
    return { r: fg.r, g: fg.g, b: fg.b, alpha: 1, alpha8: 255, hex: fg.hex };
  }
  const a = fg.alpha8 / 255;
  const r = Math.round(a * fg.r + (1 - a) * bg.r);
  const g = Math.round(a * fg.g + (1 - a) * bg.g);
  const b = Math.round(a * fg.b + (1 - a) * bg.b);
  const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  return { r, g, b, alpha: 1, alpha8: 255, hex };
}

// Contrast of a possibly translucent foreground painted over an opaque background.
function contrastOver(fg, bg) {
  return contrastRatioBetween(compositeColor(fg, bg), bg);
}

function channelToLinear(channel255) {
  const srgb = channel255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color) {
  return (
    0.2126 * channelToLinear(color.r) +
    0.7152 * channelToLinear(color.g) +
    0.0722 * channelToLinear(color.b)
  );
}

function contrastRatioBetween(fg, bg) {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return {
    fgLuminance: Number(l1.toFixed(6)),
    bgLuminance: Number(l2.toFixed(6)),
    ratio: Number(((lighter + 0.05) / (darker + 0.05)).toFixed(4))
  };
}

function computeOverlap(targetRect, layerRect) {
  if (!layerRect) {
    return {
      overlapsTarget: false,
      intersectionRect: null,
      intersectionArea: 0,
      overlapRatio: 0
    };
  }
  const x0 = Math.max(targetRect.x, layerRect.x);
  const y0 = Math.max(targetRect.y, layerRect.y);
  const x1 = Math.min(targetRect.x + targetRect.width, layerRect.x + layerRect.width);
  const y1 = Math.min(targetRect.y + targetRect.height, layerRect.y + layerRect.height);
  const width = Math.max(0, x1 - x0);
  const height = Math.max(0, y1 - y0);
  const intersectionArea = Number((width * height).toFixed(4));
  const targetArea = targetRect.width * targetRect.height;
  const overlapRatio = Number((intersectionArea / targetArea).toFixed(4));
  return {
    overlapsTarget: intersectionArea > 0,
    intersectionRect: intersectionArea > 0 ? { x: x0, y: y0, width, height } : null,
    intersectionArea,
    overlapRatio
  };
}

function pointInsideRect(pt, rect) {
  return pt.x >= rect.x && pt.x <= rect.x + rect.width && pt.y >= rect.y && pt.y <= rect.y + rect.height;
}

function formatCssColor(color) {
  if (color.alpha === 1) return color.hex;
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${Number(color.alpha.toFixed(2))})`;
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('input must be a plain object');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1');
  }

  let viewport = { width: 800, height: 600 };
  if (input.viewport !== undefined) {
    if (!isPlainObject(input.viewport)) {
      throw new FixtureInputError('viewport must be an object');
    }
    const { width, height } = input.viewport;
    if (!Number.isInteger(width) || width < 64 || width > 4096) {
      throw new FixtureInputError('viewport.width must be an integer from 64 to 4096');
    }
    if (!Number.isInteger(height) || height < 64 || height > 4096) {
      throw new FixtureInputError('viewport.height must be an integer from 64 to 4096');
    }
    viewport = { width, height };
  }

  const title = input.title === undefined
    ? 'Contrast Fixture Matrix'
    : assertSafeText(input.title, 'title');

  if (!Array.isArray(input.cases) || input.cases.length === 0 || input.cases.length > 32) {
    throw new FixtureInputError('cases must be a non-empty array of up to 32 items');
  }

  const seenIds = new Set();
  const styleBlocks = [
    '* { box-sizing: border-box; margin: 0; padding: 0; }',
    `body { width: ${viewport.width}px; min-height: ${viewport.height}px; font-family: sans-serif; font-size: 16px; line-height: 1.4; }`,
    '.fixture-stage { position: relative; width: 100%; min-height: 240px; overflow: hidden; }',
    '.target-text, .layer-box-overlap, dialog.fixture-dialog { position: absolute; }',
    '.layer-box-float { position: relative; }'
  ];
  const bodySections = [];
  const findings = [];
  const caseReceipts = [];
  let hasFail = false;
  let hasUnknown = false;

  for (let i = 0; i < input.cases.length; i++) {
    const raw = input.cases[i];
    const basePath = `cases[${i}]`;
    if (!isPlainObject(raw)) {
      throw new FixtureInputError(`${basePath} must be an object`);
    }
    const id = assertSafeId(raw.id, `${basePath}.id`);
    if (seenIds.has(id)) {
      throw new FixtureInputError(`${basePath}.id must be unique`);
    }
    seenIds.add(id);

    if (!KINDS.has(raw.kind)) {
      throw new FixtureInputError(`${basePath}.kind must be a supported fixture case kind`);
    }
    const sampleText = assertSafeText(raw.sampleText, `${basePath}.sampleText`);
    const foreground = parseColor(raw.foreground, `${basePath}.foreground`);
    const background = parseColor(raw.background, `${basePath}.background`, { allowAlpha: false });
    const targetRect = parseRect(raw.targetRect, `${basePath}.targetRect`);

    let threshold = 4.5;
    if (raw.threshold !== undefined) {
      if (typeof raw.threshold !== 'number' || !Number.isFinite(raw.threshold) || raw.threshold < 1 || raw.threshold > 21) {
        throw new FixtureInputError(`${basePath}.threshold must be a finite number from 1 to 21`);
      }
      threshold = raw.threshold;
    }

    let samplePoint = null;
    if (raw.samplePoint !== undefined && raw.samplePoint !== null) {
      if (!isPlainObject(raw.samplePoint) ||
          typeof raw.samplePoint.x !== 'number' || !Number.isFinite(raw.samplePoint.x) ||
          typeof raw.samplePoint.y !== 'number' || !Number.isFinite(raw.samplePoint.y)) {
        throw new FixtureInputError(`${basePath}.samplePoint must have finite x and y numbers`);
      }
      samplePoint = { x: raw.samplePoint.x, y: raw.samplePoint.y };
    }

    let expected = null;
    if (raw.expected !== undefined) {
      if (!isPlainObject(raw.expected)) {
        throw new FixtureInputError(`${basePath}.expected must be an object`);
      }
      if (raw.expected.meetsThreshold !== undefined && typeof raw.expected.meetsThreshold !== 'boolean') {
        throw new FixtureInputError(`${basePath}.expected.meetsThreshold must be a boolean`);
      }
      if (raw.expected.overlapsTarget !== undefined && typeof raw.expected.overlapsTarget !== 'boolean') {
        throw new FixtureInputError(`${basePath}.expected.overlapsTarget must be a boolean`);
      }
      if (raw.expected.topmostDialog !== undefined &&
          raw.expected.topmostDialog !== null &&
          raw.expected.topmostDialog !== 'first' &&
          raw.expected.topmostDialog !== 'second') {
        throw new FixtureInputError(`${basePath}.expected.topmostDialog must be first, second, or null`);
      }
      expected = raw.expected;
    }

    let layer = null;
    if (raw.kind === 'positioned-float' || raw.kind === 'true-overlap') {
      if (!isPlainObject(raw.layer)) {
        throw new FixtureInputError(`${basePath}.layer is required for ${raw.kind}`);
      }
      const layerColor = parseColor(raw.layer.color, `${basePath}.layer.color`);
      const layerRect = parseRect(raw.layer.rect, `${basePath}.layer.rect`);
      const floatSide = raw.layer.floatSide === undefined ? 'left' : raw.layer.floatSide;
      if (!FLOAT_SIDES.has(floatSide)) {
        throw new FixtureInputError(`${basePath}.layer.floatSide must be left or right`);
      }
      layer = { color: layerColor, rect: layerRect, floatSide };
    } else if (raw.layer !== undefined) {
      throw new FixtureInputError(`${basePath}.layer is not allowed for ${raw.kind}`);
    }

    let dialog = null;
    if (raw.kind === 'stacked-modal-dialog') {
      if (!isPlainObject(raw.dialog)) {
        throw new FixtureInputError(`${basePath}.dialog is required for stacked-modal-dialog`);
      }
      if (!DOM_ORDERS.has(raw.dialog.domOrder)) {
        throw new FixtureInputError(`${basePath}.dialog.domOrder must be first-then-second or second-then-first`);
      }
      if (!OPENING_ORDERS.has(raw.dialog.openingOrder)) {
        throw new FixtureInputError(`${basePath}.dialog.openingOrder must be a supported opening order`);
      }
      const secondForeground = parseColor(raw.dialog.secondForeground, `${basePath}.dialog.secondForeground`);
      const secondBackground = parseColor(raw.dialog.secondBackground, `${basePath}.dialog.secondBackground`, { allowAlpha: false });
      const secondSampleText = raw.dialog.secondSampleText === undefined
        ? sampleText
        : assertSafeText(raw.dialog.secondSampleText, `${basePath}.dialog.secondSampleText`);
      dialog = {
        domOrder: raw.dialog.domOrder,
        openingOrder: raw.dialog.openingOrder,
        secondForeground,
        secondBackground,
        secondSampleText
      };
    } else if (raw.dialog !== undefined) {
      throw new FixtureInputError(`${basePath}.dialog is only allowed for stacked-modal-dialog`);
    }

    let caseStatus = 'pass';
    let effectiveFg = foreground;
    let effectiveBg = background;
    let geometry = computeOverlap(targetRect, layer ? layer.rect : null);
    let dialogOrder = null;
    let contrastInfo = null;

    if (raw.kind === 'solid-control') {
      contrastInfo = contrastOver(effectiveFg, effectiveBg);
      styleBlocks.push(
        `#case-${id} { background-color: ${formatCssColor(background)}; }`,
        `#case-${id} .target-text { color: ${formatCssColor(foreground)}; left: ${targetRect.x}px; top: ${targetRect.y}px; width: ${targetRect.width}px; height: ${targetRect.height}px; }`
      );
      bodySections.push(
        `  <section id="case-${id}" class="fixture-stage" data-kind="${raw.kind}">`,
        `    <p class="target-text">${sampleText}</p>`,
        '  </section>'
      );
    } else if (raw.kind === 'positioned-float' || raw.kind === 'true-overlap') {
      const compositedLayerBg = compositeColor(layer.color, background);
      const surfaceContrast = contrastOver(foreground, background);
      const layerContrast = contrastOver(foreground, compositedLayerBg);

      if (!geometry.overlapsTarget) {
        effectiveBg = background;
        contrastInfo = surfaceContrast;
      } else if (geometry.overlapRatio === 1) {
        effectiveBg = compositedLayerBg;
        contrastInfo = layerContrast;
      } else if (samplePoint && pointInsideRect(samplePoint, targetRect)) {
        const hitLayer = pointInsideRect(samplePoint, layer.rect);
        effectiveBg = hitLayer ? compositedLayerBg : background;
        contrastInfo = hitLayer ? layerContrast : surfaceContrast;
      } else {
        const surfaceMeets = surfaceContrast.ratio >= threshold;
        const layerMeets = layerContrast.ratio >= threshold;
        if (surfaceMeets !== layerMeets) {
          caseStatus = 'unknown';
          hasUnknown = true;
          findings.push({
            code: 'PARTIAL_OVERLAP_UNRESOLVED',
            path: `${basePath}.layer.rect`,
            message: `Case ${id} has partial geometry overlap without a resolving samplePoint.`
          });
        }
        effectiveBg = layerContrast.ratio <= surfaceContrast.ratio ? compositedLayerBg : background;
        contrastInfo = layerContrast.ratio <= surfaceContrast.ratio ? layerContrast : surfaceContrast;
      }

      const zLayer = raw.kind === 'true-overlap' ? 2 : 1;
      const zText = raw.kind === 'true-overlap' ? 3 : 2;
      // A genuine positioned float is position: relative with float: left or right. Its natural
      // float position is the stage top-left (or top-right), so the relative offsets move it to
      // layer.rect. True overlap layers stay absolutely positioned and are never floated.
      let layerClass = 'layer-box-overlap';
      let layerPlacement = `left: ${layer.rect.x}px; top: ${layer.rect.y}px;`;
      let floatCss = '';
      if (raw.kind === 'positioned-float') {
        layerClass = 'layer-box-float';
        const naturalLeft = layer.floatSide === 'right' ? viewport.width - layer.rect.width : 0;
        layerPlacement = `left: ${layer.rect.x - naturalLeft}px; top: ${layer.rect.y}px;`;
        floatCss = ` float: ${layer.floatSide};`;
      }
      styleBlocks.push(
        `#case-${id} { background-color: ${formatCssColor(background)}; }`,
        `#case-${id} .${layerClass} { background-color: ${formatCssColor(layer.color)}; ${layerPlacement} width: ${layer.rect.width}px; height: ${layer.rect.height}px; z-index: ${zLayer};${floatCss} }`,
        `#case-${id} .target-text { color: ${formatCssColor(foreground)}; left: ${targetRect.x}px; top: ${targetRect.y}px; width: ${targetRect.width}px; height: ${targetRect.height}px; z-index: ${zText}; }`
      );
      bodySections.push(
        `  <section id="case-${id}" class="fixture-stage" data-kind="${raw.kind}" data-overlaps="${geometry.overlapsTarget}">`,
        `    <div class="${layerClass}" aria-hidden="true"></div>`,
        `    <p class="target-text">${sampleText}</p>`,
        '  </section>'
      );
    } else if (raw.kind === 'stacked-modal-dialog') {
      geometry = {
        overlapsTarget: dialog.openingOrder === 'first-then-second' || dialog.openingOrder === 'second-then-first',
        intersectionRect: dialog.openingOrder === 'single-first' || dialog.openingOrder === 'unknown' ? null : { ...targetRect },
        intersectionArea: dialog.openingOrder === 'single-first' || dialog.openingOrder === 'unknown'
          ? 0
          : Number((targetRect.width * targetRect.height).toFixed(4)),
        overlapRatio: dialog.openingOrder === 'single-first' || dialog.openingOrder === 'unknown' ? 0 : 1
      };

      let topmostDialog = null;
      if (dialog.openingOrder === 'unknown') {
        caseStatus = 'unknown';
        hasUnknown = true;
        findings.push({
          code: 'DIALOG_OPENING_ORDER_UNKNOWN',
          path: `${basePath}.dialog.openingOrder`,
          message: `Case ${id} omits modal dialog opening order needed to resolve the topmost layer.`
        });
        contrastInfo = contrastOver(foreground, background);
      } else if (dialog.openingOrder === 'first-then-second') {
        topmostDialog = 'second';
        effectiveFg = dialog.secondForeground;
        effectiveBg = dialog.secondBackground;
        contrastInfo = contrastOver(effectiveFg, effectiveBg);
      } else {
        topmostDialog = 'first';
        effectiveFg = foreground;
        effectiveBg = background;
        contrastInfo = contrastOver(effectiveFg, effectiveBg);
      }

      dialogOrder = {
        domOrder: dialog.domOrder,
        openingOrder: dialog.openingOrder,
        topmostDialog
      };

      const zFirst = topmostDialog === 'first' ? 20 : 10;
      const zSecond = topmostDialog === 'second' ? 20 : 10;
      styleBlocks.push(
        `#case-${id} { background-color: #ffffff; }`,
        `#case-${id} dialog.dialog-first { color: ${formatCssColor(foreground)}; background-color: ${formatCssColor(background)}; left: ${targetRect.x}px; top: ${targetRect.y}px; width: ${targetRect.width}px; height: ${targetRect.height}px; z-index: ${zFirst}; }`,
        `#case-${id} dialog.dialog-second { color: ${formatCssColor(dialog.secondForeground)}; background-color: ${formatCssColor(dialog.secondBackground)}; left: ${targetRect.x}px; top: ${targetRect.y}px; width: ${targetRect.width}px; height: ${targetRect.height}px; z-index: ${zSecond}; }`
      );

      const firstOpenAttr = dialog.openingOrder === 'unknown' ? '' : ' open';
      const secondOpenAttr = (dialog.openingOrder === 'first-then-second' || dialog.openingOrder === 'second-then-first') ? ' open' : '';
      const firstMarkup = `    <dialog class="fixture-dialog dialog-first" data-dialog="first"${firstOpenAttr}>${sampleText}</dialog>`;
      const secondMarkup = `    <dialog class="fixture-dialog dialog-second" data-dialog="second"${secondOpenAttr}>${dialog.secondSampleText}</dialog>`;
      const orderedDialogs = dialog.domOrder === 'first-then-second'
        ? [firstMarkup, secondMarkup]
        : [secondMarkup, firstMarkup];

      bodySections.push(
        `  <section id="case-${id}" class="fixture-stage" data-kind="${raw.kind}" data-dom-order="${dialog.domOrder}" data-opening-order="${dialog.openingOrder}" data-topmost="${topmostDialog ?? 'unknown'}">`,
        ...orderedDialogs,
        '  </section>'
      );
    }

    const meetsThreshold = contrastInfo.ratio >= threshold;

    if (caseStatus !== 'unknown') {
      if (expected) {
        if (expected.meetsThreshold !== undefined && expected.meetsThreshold !== meetsThreshold) {
          caseStatus = 'fail';
          hasFail = true;
          findings.push({
            code: 'CONTRAST_EXPECTATION_MISMATCH',
            path: `${basePath}.expected.meetsThreshold`,
            message: `Case ${id} contrast ratio ${contrastInfo.ratio} did not match expected meetsThreshold=${expected.meetsThreshold}.`
          });
        }
        if (expected.overlapsTarget !== undefined && expected.overlapsTarget !== geometry.overlapsTarget) {
          caseStatus = 'fail';
          hasFail = true;
          findings.push({
            code: 'OVERLAP_EXPECTATION_MISMATCH',
            path: `${basePath}.expected.overlapsTarget`,
            message: `Case ${id} overlap=${geometry.overlapsTarget} did not match expected overlapsTarget=${expected.overlapsTarget}.`
          });
        }
        if (expected.topmostDialog !== undefined && dialogOrder && expected.topmostDialog !== dialogOrder.topmostDialog) {
          caseStatus = 'fail';
          hasFail = true;
          findings.push({
            code: 'TOPMOST_DIALOG_MISMATCH',
            path: `${basePath}.expected.topmostDialog`,
            message: `Case ${id} topmost dialog ${dialogOrder.topmostDialog} did not match expected ${expected.topmostDialog}.`
          });
        }
      } else if (!meetsThreshold) {
        caseStatus = 'fail';
        hasFail = true;
        findings.push({
          code: geometry.overlapsTarget ? 'OVERLAP_LOW_CONTRAST' : 'LOW_CONTRAST',
          path: `${basePath}.foreground`,
          message: `Case ${id} contrast ratio ${contrastInfo.ratio} is below threshold ${threshold}.`
        });
      }
    }

    caseReceipts.push({
      id,
      kind: raw.kind,
      foregroundHex: compositeColor(effectiveFg, effectiveBg).hex,
      foregroundAlpha: effectiveFg.alpha,
      effectiveBackgroundHex: effectiveBg.hex,
      foregroundLuminance: contrastInfo.fgLuminance,
      effectiveBackgroundLuminance: contrastInfo.bgLuminance,
      contrastRatio: contrastInfo.ratio,
      threshold,
      meetsThreshold,
      geometry,
      dialogOrder,
      status: caseStatus
    });
  }

  const htmlLines = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    `  <title>${title}</title>`,
    '  <style>',
    ...styleBlocks.map((rule) => `    ${rule}`),
    '  </style>',
    '</head>',
    '<body>',
    ...bodySections,
    '</body>',
    '</html>',
    ''
  ];
  const html = htmlLines.join('\n');
  const htmlBytes = Buffer.from(html, 'utf8');
  const htmlSha256 = createHash('sha256').update(htmlBytes).digest('hex');

  const status = hasFail ? 'fail' : (hasUnknown ? 'unknown' : 'pass');

  return {
    status,
    findings,
    details: {
      title,
      viewport,
      caseCount: caseReceipts.length,
      htmlByteLength: htmlBytes.byteLength,
      htmlSha256,
      html,
      cases: caseReceipts
    }
  };
}
