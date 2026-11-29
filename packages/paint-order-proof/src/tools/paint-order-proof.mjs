import { FixtureInputError } from '../contract.mjs';
// Tool 01: paint-order-proof
// Compares a captured browser hit-order stack (first entry is topmost), intended
// foreground/background elements, overlapping layout boxes, and axe's color-contrast
// node outcome on the same observationId without accepting an expected-answer label.
//
// Schema (schemaVersion: 1):
//   observationId?: string            Optional envelope ID; must match capture and axe.
//   capture: {                        Required unless boxcheckSnapshot is supplied.
//     observationId: string,
//     samplePoint: {x, y} | null,     Captured glyph sample point; null -> unknown.
//     intendedForeground: {selector, rect, glyphRect?},
//     intendedBackground: {selector, rect?},
//     contrastRatio: number | null,   Measured ratio at sample; null -> unknown when unobstructed.
//     requiredContrastRatio?: number, Minimum WCAG contrast threshold (default 4.5).
//     stack: Layer[] | null,          Ordered hit stack at samplePoint (index 0 is topmost).
//     overlappingElements?: Layer[]   Layout boxes overlapping intendedForeground.rect.
//   }
//   boxcheckSnapshot?: {              Direct companion input from a captured boxcheck snapshot.
//     observationId: string,
//     viewport: {width, height, label},
//     elements: object[],
//     samplePoint?: {x, y} | null,
//     hitStack?: Layer[] | null,
//     intendedForegroundSelector: string,
//     intendedBackgroundSelector: string,
//     contrastRatio?: number | null,
//     requiredContrastRatio?: number
//   }
//   axe: {
//     observationId: string,
//     ruleId: string,                 Expected 'color-contrast'.
//     targetSelector: string,
//     outcome: 'pass' | 'fail' | 'incomplete' | null,
//     reasonCode?: string,
//     relatedSelectors?: string[]
//   }

export const id = '01';
export const name = 'paint-order-proof';
export const description = 'Compare captured browser paint stack, foreground/background geometry, and axe contrast verdict on one observation.';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_RAW_KEYS = new Set([
  'rawlog', 'rawlogs', 'stdout', 'stderr', 'transcript', 'secret', 'secrets',
  'token', 'password', 'credentials', 'apikey', 'privatekey', 'cookie', 'stacktrace'
]);
const FORBIDDEN_ANSWER_KEYS = new Set([
  'expectedstatus', 'expectedverdict', 'expectedoutcome', 'expectedanswer', 'verdict', 'expected'
]);
const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/i,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/
];
const LIVE_TARGET_RE = /^(?:https?|wss?|ftp|file):\/\//i;
const ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|etc|var|opt|root|tmp|private)\b)/;
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

const POSITIONS = new Set(['static', 'relative', 'absolute', 'fixed', 'sticky']);
const FLOATS = new Set(['none', 'left', 'right', 'inline-start', 'inline-end']);
const AXE_OUTCOMES = new Set(['pass', 'fail', 'incomplete']);

const NATIVE_BOXCHECK_NEEDS = Object.freeze([
  'Capture document.elementsFromPoint(x, y) hit stack at glyph sample point; boxcheck collector currently records singular elementFromPoint only on interactive centers.',
  'Capture Range.getClientRects() text glyph bounds, computed cssFloat, and dialog :modal top-layer state.',
  'Pair same-observation axe color-contrast node output under a shared observationId on a qualified browser runner.'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function scanObjectTree(value, path, depth = 0) {
  if (depth > 12) throw new FixtureInputError(`${path} exceeds maximum nesting depth`);
  if (typeof value === 'string') {
    if (value.length > 2048 || CONTROL_RE.test(value)) {
      throw new FixtureInputError(`${path} must be a bounded printable string`);
    }
    if (SECRET_PATTERNS.some((re) => re.test(value)) || LIVE_TARGET_RE.test(value) || ABS_PATH_RE.test(value)) {
      throw new FixtureInputError(`${path} contains forbidden credential, live target, or unrestricted path`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 500) throw new FixtureInputError(`${path} exceeds maximum array length`);
    for (let i = 0; i < value.length; i += 1) {
      scanObjectTree(value[i], `${path}[${i}]`, depth + 1);
    }
    return;
  }
  if (value !== null && typeof value === 'object') {
    if (!isPlainObject(value)) throw new FixtureInputError(`${path} must be a plain object`);
    const keys = Object.getOwnPropertyNames(value);
    if (keys.length > 64) throw new FixtureInputError(`${path} has too many fields`);
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key)) throw new FixtureInputError(`${path}.${key} is not permitted`);
      const lower = key.toLowerCase();
      if (FORBIDDEN_RAW_KEYS.has(lower)) {
        throw new FixtureInputError(`${path}.${key} contains forbidden raw or credential data`);
      }
      if (FORBIDDEN_ANSWER_KEYS.has(lower)) {
        throw new FixtureInputError(`${path}.${key} is not allowed; verdict must be derived from fields`);
      }
      scanObjectTree(value[key], `${path}.${key}`, depth + 1);
    }
  }
}

function requireString(value, path) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 256) {
    throw new FixtureInputError(`${path} must be a non-empty string`);
  }
  return value;
}

function requireFiniteNumber(value, path) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new FixtureInputError(`${path} must be a finite number`);
  }
  return value;
}

function parseRect(value, path) {
  if (!isPlainObject(value)) throw new FixtureInputError(`${path} must be a rect object`);
  const x = requireFiniteNumber(value.x, `${path}.x`);
  const y = requireFiniteNumber(value.y, `${path}.y`);
  const w = requireFiniteNumber(value.w, `${path}.w`);
  const h = requireFiniteNumber(value.h, `${path}.h`);
  if (w < 0 || h < 0) throw new FixtureInputError(`${path} width and height must be nonnegative`);
  return { x, y, w, h };
}

function parsePoint(value, path) {
  if (value === null) return null;
  if (!isPlainObject(value)) throw new FixtureInputError(`${path} must be a point object or null`);
  return {
    x: requireFiniteNumber(value.x, `${path}.x`),
    y: requireFiniteNumber(value.y, `${path}.y`)
  };
}

function parseLayer(value, path) {
  if (!isPlainObject(value)) throw new FixtureInputError(`${path} must be a layer object`);
  const selector = requireString(value.selector, `${path}.selector`);
  const position = value.position === undefined ? 'static' : requireString(value.position, `${path}.position`);
  if (!POSITIONS.has(position)) throw new FixtureInputError(`${path}.position is invalid`);
  const floatVal = value.float === undefined ? 'none' : requireString(value.float, `${path}.float`);
  if (!FLOATS.has(floatVal)) throw new FixtureInputError(`${path}.float is invalid`);
  const topLayer = value.topLayer === undefined ? false : value.topLayer;
  if (typeof topLayer !== 'boolean') throw new FixtureInputError(`${path}.topLayer must be a boolean`);
  let topLayerOrder = null;
  if (value.topLayerOrder !== undefined && value.topLayerOrder !== null) {
    const order = requireFiniteNumber(value.topLayerOrder, `${path}.topLayerOrder`);
    if (!Number.isInteger(order) || order < 1) {
      throw new FixtureInputError(`${path}.topLayerOrder must be a positive integer`);
    }
    topLayerOrder = order;
  }
  const opacity = value.opacity === undefined ? 1 : requireFiniteNumber(value.opacity, `${path}.opacity`);
  if (opacity < 0 || opacity > 1) throw new FixtureInputError(`${path}.opacity must be between 0 and 1`);
  const transparentBackground = value.transparentBackground === undefined ? false : value.transparentBackground;
  if (typeof transparentBackground !== 'boolean') {
    throw new FixtureInputError(`${path}.transparentBackground must be a boolean`);
  }
  const rect = value.rect === undefined ? null : parseRect(value.rect, `${path}.rect`);
  return {
    selector,
    position,
    float: floatVal,
    topLayer,
    topLayerOrder,
    opacity,
    transparentBackground,
    rect
  };
}

function rectsOverlap(a, b) {
  if (!a || !b) return true;
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ix > 0 && iy > 0;
}

function pointInRect(pt, rect) {
  if (!pt || !rect) return true;
  return pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h;
}

const BOXCHECK_MAX_ELEMENTS = 1400; // Matches the collector's slice(0, 1400) on body descendants.
const BOXCHECK_MAX_HIT_STACK = 500;

function scanProjectedString(value, path) {
  if (typeof value !== 'string') return;
  scanObjectTree(value, path);
}

function parseOptionalBoolean(value, path) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new FixtureInputError(`${path} must be a boolean`);
  return value;
}

function parseOptionalTopLayerOrder(value, path) {
  if (value === undefined || value === null) return null;
  const order = requireFiniteNumber(value, path);
  if (!Number.isInteger(order) || order < 1) {
    throw new FixtureInputError(`${path} must be a positive integer`);
  }
  return order;
}

function projectBoxcheckElement(el, path) {
  if (!isPlainObject(el)) throw new FixtureInputError(`${path} must be an object`);
  const selector = requireString(el.selector, `${path}.selector`);
  scanProjectedString(selector, `${path}.selector`);
  const rect = el.rect === undefined || el.rect === null ? null : parseRect(el.rect, `${path}.rect`);
  const glyphRect = el.glyphRect === undefined || el.glyphRect === null
    ? null
    : parseRect(el.glyphRect, `${path}.glyphRect`);
  const position = el.position === undefined ? 'static' : requireString(el.position, `${path}.position`);
  if (!POSITIONS.has(position)) throw new FixtureInputError(`${path}.position is invalid`);
  const floatVal = el.float === undefined ? 'none' : requireString(el.float, `${path}.float`);
  if (!FLOATS.has(floatVal)) throw new FixtureInputError(`${path}.float is invalid`);
  const opacity = el.opacity === undefined ? 1 : requireFiniteNumber(el.opacity, `${path}.opacity`);
  if (opacity < 0 || opacity > 1) throw new FixtureInputError(`${path}.opacity must be between 0 and 1`);
  return {
    selector,
    rect,
    glyphRect,
    position,
    float: floatVal,
    topLayer: parseOptionalBoolean(el.topLayer, `${path}.topLayer`),
    topLayerOrder: parseOptionalTopLayerOrder(el.topLayerOrder, `${path}.topLayerOrder`),
    opacity,
    transparentBackground: parseOptionalBoolean(el.transparentBackground, `${path}.transparentBackground`)
  };
}

/**
 * Convert a captured boxcheck snapshot structure into a paint-order capture object.
 * Only selected evidence fields are read. The raw snapshot url, element text, and any
 * other collector fields are never scanned, echoed, fetched, or returned.
 */
export function adaptBoxcheckSnapshot(boxcheckSnapshot, basePath = 'boxcheckSnapshot') {
  if (!isPlainObject(boxcheckSnapshot)) {
    throw new FixtureInputError(`${basePath} must be an object`);
  }
  for (const key of Object.getOwnPropertyNames(boxcheckSnapshot)) {
    const lower = key.toLowerCase();
    if (DANGEROUS_KEYS.has(key)) throw new FixtureInputError(`${basePath}.${key} is not permitted`);
    if (FORBIDDEN_RAW_KEYS.has(lower)) {
      throw new FixtureInputError(`${basePath}.${key} contains forbidden raw or credential data`);
    }
    if (FORBIDDEN_ANSWER_KEYS.has(lower)) {
      throw new FixtureInputError(`${basePath}.${key} is not allowed; verdict must be derived from fields`);
    }
  }
  const observationId = requireString(boxcheckSnapshot.observationId, `${basePath}.observationId`);
  scanProjectedString(observationId, `${basePath}.observationId`);
  if (!isPlainObject(boxcheckSnapshot.viewport)) {
    throw new FixtureInputError(`${basePath}.viewport must be an object`);
  }
  const vpWidth = requireFiniteNumber(boxcheckSnapshot.viewport.width, `${basePath}.viewport.width`);
  const vpHeight = requireFiniteNumber(boxcheckSnapshot.viewport.height, `${basePath}.viewport.height`);
  if (vpWidth <= 0 || vpHeight <= 0) {
    throw new FixtureInputError(`${basePath}.viewport width and height must be greater than zero`);
  }
  const vpLabel = requireString(boxcheckSnapshot.viewport.label, `${basePath}.viewport.label`);
  scanProjectedString(vpLabel, `${basePath}.viewport.label`);

  if (!Array.isArray(boxcheckSnapshot.elements) || boxcheckSnapshot.elements.length === 0) {
    throw new FixtureInputError(`${basePath}.elements must be a non-empty array`);
  }
  if (boxcheckSnapshot.elements.length > BOXCHECK_MAX_ELEMENTS) {
    throw new FixtureInputError(`${basePath}.elements exceeds the collector maximum of ${BOXCHECK_MAX_ELEMENTS}`);
  }
  const fgSel = requireString(boxcheckSnapshot.intendedForegroundSelector, `${basePath}.intendedForegroundSelector`);
  const bgSel = requireString(boxcheckSnapshot.intendedBackgroundSelector, `${basePath}.intendedBackgroundSelector`);
  scanProjectedString(fgSel, `${basePath}.intendedForegroundSelector`);
  scanProjectedString(bgSel, `${basePath}.intendedBackgroundSelector`);

  const parsedElements = boxcheckSnapshot.elements.map((el, idx) =>
    projectBoxcheckElement(el, `${basePath}.elements[${idx}]`)
  );

  const fgEl = parsedElements.find((el) => el.selector === fgSel);
  const bgEl = parsedElements.find((el) => el.selector === bgSel);
  if (!fgEl) throw new FixtureInputError(`${basePath}.intendedForegroundSelector was not found in elements`);
  if (!bgEl) throw new FixtureInputError(`${basePath}.intendedBackgroundSelector was not found in elements`);
  if (fgEl.rect === null) {
    throw new FixtureInputError(`${basePath}.elements intended foreground must have a rect`);
  }

  // Elements without a rect cannot be excluded geometrically, so they stay as candidates
  // and the evaluator reports their geometry as unknown when it matters.
  const overlappingElements = parsedElements
    .filter((el) => el.selector !== fgSel && el.selector !== bgSel &&
      (el.rect === null || rectsOverlap(fgEl.rect, el.rect)))
    .map((el) => ({
      selector: el.selector,
      position: el.position,
      float: el.float,
      topLayer: el.topLayer,
      topLayerOrder: el.topLayerOrder,
      opacity: el.opacity,
      transparentBackground: el.transparentBackground,
      rect: el.rect
    }));

  const defaultSample = fgEl.glyphRect
    ? { x: fgEl.glyphRect.x + fgEl.glyphRect.w / 2, y: fgEl.glyphRect.y + fgEl.glyphRect.h / 2 }
    : { x: fgEl.rect.x + fgEl.rect.w / 2, y: fgEl.rect.y + fgEl.rect.h / 2 };

  const samplePoint = boxcheckSnapshot.samplePoint === undefined
    ? defaultSample
    : parsePoint(boxcheckSnapshot.samplePoint, `${basePath}.samplePoint`);

  let stack = null;
  if (boxcheckSnapshot.hitStack !== undefined && boxcheckSnapshot.hitStack !== null) {
    if (!Array.isArray(boxcheckSnapshot.hitStack) || boxcheckSnapshot.hitStack.length === 0) {
      throw new FixtureInputError(`${basePath}.hitStack must be a non-empty array or null`);
    }
    if (boxcheckSnapshot.hitStack.length > BOXCHECK_MAX_HIT_STACK) {
      throw new FixtureInputError(`${basePath}.hitStack exceeds maximum array length`);
    }
    stack = boxcheckSnapshot.hitStack.map((item, idx) => {
      const layer = parseLayer(item, `${basePath}.hitStack[${idx}]`);
      scanProjectedString(layer.selector, `${basePath}.hitStack[${idx}].selector`);
      return layer;
    });
  }

  let contrastRatio = null;
  if (boxcheckSnapshot.contrastRatio !== undefined && boxcheckSnapshot.contrastRatio !== null) {
    contrastRatio = requireFiniteNumber(boxcheckSnapshot.contrastRatio, `${basePath}.contrastRatio`);
    if (contrastRatio < 1 || contrastRatio > 21) {
      throw new FixtureInputError(`${basePath}.contrastRatio must be between 1 and 21`);
    }
  }

  let requiredContrastRatio = 4.5;
  if (boxcheckSnapshot.requiredContrastRatio !== undefined) {
    requiredContrastRatio = requireFiniteNumber(
      boxcheckSnapshot.requiredContrastRatio,
      `${basePath}.requiredContrastRatio`
    );
    if (requiredContrastRatio <= 0) {
      throw new FixtureInputError(`${basePath}.requiredContrastRatio must be positive`);
    }
  }

  return {
    capture: {
      observationId,
      samplePoint,
      intendedForeground: {
        selector: fgEl.selector,
        rect: fgEl.rect,
        glyphRect: fgEl.glyphRect
      },
      intendedBackground: {
        selector: bgEl.selector,
        rect: bgEl.rect
      },
      contrastRatio,
      requiredContrastRatio,
      stack,
      overlappingElements
    },
    usedBoxcheckCompanion: true,
    missingNativeHitStack: stack === null
  };
}

/**
 * Direct callable companion entry point for boxcheck snapshot evidence paired with axe node output.
 */
export function evaluateBoxcheckCompanion(companionInput) {
  if (!isPlainObject(companionInput)) {
    throw new FixtureInputError('companionInput must be a plain object');
  }
  return evaluate({
    schemaVersion: companionInput.schemaVersion ?? 1,
    ...(companionInput.observationId !== undefined ? { observationId: companionInput.observationId } : {}),
    boxcheckSnapshot: companionInput.boxcheckSnapshot ?? companionInput.snapshot,
    axe: companionInput.axe
  });
}

function parseCapture(rawCapture) {
  if (!isPlainObject(rawCapture)) throw new FixtureInputError('capture must be an object');
  const observationId = requireString(rawCapture.observationId, 'capture.observationId');
  const samplePoint = parsePoint(
    rawCapture.samplePoint === undefined ? null : rawCapture.samplePoint,
    'capture.samplePoint'
  );

  if (!isPlainObject(rawCapture.intendedForeground)) {
    throw new FixtureInputError('capture.intendedForeground must be an object');
  }
  const fgSelector = requireString(rawCapture.intendedForeground.selector, 'capture.intendedForeground.selector');
  const fgRect = parseRect(rawCapture.intendedForeground.rect, 'capture.intendedForeground.rect');
  const fgGlyphRect = rawCapture.intendedForeground.glyphRect === undefined || rawCapture.intendedForeground.glyphRect === null
    ? null
    : parseRect(rawCapture.intendedForeground.glyphRect, 'capture.intendedForeground.glyphRect');

  if (!isPlainObject(rawCapture.intendedBackground)) {
    throw new FixtureInputError('capture.intendedBackground must be an object');
  }
  const bgSelector = requireString(rawCapture.intendedBackground.selector, 'capture.intendedBackground.selector');
  const bgRect = rawCapture.intendedBackground.rect === undefined || rawCapture.intendedBackground.rect === null
    ? null
    : parseRect(rawCapture.intendedBackground.rect, 'capture.intendedBackground.rect');

  let contrastRatio = null;
  if (rawCapture.contrastRatio !== undefined && rawCapture.contrastRatio !== null) {
    contrastRatio = requireFiniteNumber(rawCapture.contrastRatio, 'capture.contrastRatio');
    if (contrastRatio < 1 || contrastRatio > 21) {
      throw new FixtureInputError('capture.contrastRatio must be between 1 and 21');
    }
  }

  let requiredContrastRatio = 4.5;
  if (rawCapture.requiredContrastRatio !== undefined) {
    requiredContrastRatio = requireFiniteNumber(rawCapture.requiredContrastRatio, 'capture.requiredContrastRatio');
    if (requiredContrastRatio <= 0) {
      throw new FixtureInputError('capture.requiredContrastRatio must be positive');
    }
  }

  let stack = null;
  if (rawCapture.stack !== undefined && rawCapture.stack !== null) {
    if (!Array.isArray(rawCapture.stack) || rawCapture.stack.length === 0) {
      throw new FixtureInputError('capture.stack must be a non-empty array or null');
    }
    stack = rawCapture.stack.map((layer, idx) => parseLayer(layer, `capture.stack[${idx}]`));
  }

  let overlappingElements = [];
  if (rawCapture.overlappingElements !== undefined) {
    if (!Array.isArray(rawCapture.overlappingElements)) {
      throw new FixtureInputError('capture.overlappingElements must be an array');
    }
    overlappingElements = rawCapture.overlappingElements.map((layer, idx) =>
      parseLayer(layer, `capture.overlappingElements[${idx}]`)
    );
  }

  return {
    observationId,
    samplePoint,
    intendedForeground: { selector: fgSelector, rect: fgRect, glyphRect: fgGlyphRect },
    intendedBackground: { selector: bgSelector, rect: bgRect },
    contrastRatio,
    requiredContrastRatio,
    stack,
    overlappingElements
  };
}

function parseAxe(rawAxe) {
  if (!isPlainObject(rawAxe)) throw new FixtureInputError('axe must be an object');
  const observationId = requireString(rawAxe.observationId, 'axe.observationId');
  const ruleId = requireString(rawAxe.ruleId, 'axe.ruleId');
  const targetSelector = requireString(rawAxe.targetSelector, 'axe.targetSelector');
  let outcome = null;
  if (rawAxe.outcome !== undefined && rawAxe.outcome !== null) {
    outcome = requireString(rawAxe.outcome, 'axe.outcome');
    if (!AXE_OUTCOMES.has(outcome)) {
      throw new FixtureInputError('axe.outcome must be pass, fail, incomplete, or null');
    }
  }
  const reasonCode = rawAxe.reasonCode === undefined || rawAxe.reasonCode === null
    ? null
    : requireString(rawAxe.reasonCode, 'axe.reasonCode');
  let relatedSelectors = [];
  if (rawAxe.relatedSelectors !== undefined) {
    if (!Array.isArray(rawAxe.relatedSelectors)) {
      throw new FixtureInputError('axe.relatedSelectors must be an array');
    }
    relatedSelectors = rawAxe.relatedSelectors.map((sel, idx) =>
      requireString(sel, `axe.relatedSelectors[${idx}]`)
    );
  }
  return { observationId, ruleId, targetSelector, outcome, reasonCode, relatedSelectors };
}

export function evaluate(input) {
  if (!isPlainObject(input)) throw new FixtureInputError('input must be a plain object');
  if (input.schemaVersion !== 1) throw new FixtureInputError('schemaVersion must be 1');
  // The raw boxcheck snapshot is projected to selected evidence by the adapter; it is
  // never scanned or echoed here, so its collector url and element text stay out.
  const { boxcheckSnapshot: _rawBoxcheck, ...scannable } = input;
  scanObjectTree(scannable, 'input');

  const hasCapture = input.capture !== undefined;
  const hasBoxcheck = input.boxcheckSnapshot !== undefined;
  if (hasCapture === hasBoxcheck) {
    throw new FixtureInputError('Supply exactly one of capture or boxcheckSnapshot');
  }

  const envelopeObsId = input.observationId === undefined
    ? null
    : requireString(input.observationId, 'observationId');

  let capture;
  let usedBoxcheckCompanion = false;
  if (hasBoxcheck) {
    const adapted = adaptBoxcheckSnapshot(input.boxcheckSnapshot, 'boxcheckSnapshot');
    capture = adapted.capture;
    usedBoxcheckCompanion = true;
  } else {
    capture = parseCapture(input.capture);
  }

  const axe = parseAxe(input.axe);
  const capturePathPrefix = usedBoxcheckCompanion ? 'boxcheckSnapshot' : 'capture';

  const findings = [];
  let hasDefiniteFailure = false;
  let hasUnknown = false;

  if (capture.observationId !== axe.observationId ||
      (envelopeObsId !== null && (envelopeObsId !== capture.observationId || envelopeObsId !== axe.observationId))) {
    hasDefiniteFailure = true;
    findings.push({
      code: 'OBSERVATION_ID_MISMATCH',
      path: 'axe.observationId',
      message: 'Capture and axe records belong to different observation IDs and cannot be conflated.'
    });
  }

  if (axe.ruleId !== 'color-contrast') {
    hasDefiniteFailure = true;
    findings.push({
      code: 'AXE_RULE_MISMATCH',
      path: 'axe.ruleId',
      message: 'Expected axe ruleId color-contrast for paint-order contrast comparison.'
    });
  }

  if (axe.targetSelector !== capture.intendedForeground.selector) {
    hasDefiniteFailure = true;
    findings.push({
      code: 'TARGET_SELECTOR_MISMATCH',
      path: 'axe.targetSelector',
      message: 'Axe targetSelector does not match intendedForeground.selector.'
    });
  }

  if (capture.samplePoint === null) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_SAMPLE_POINT',
      path: `${capturePathPrefix}.samplePoint`,
      message: 'Sample point coordinates were not captured.'
    });
  }

  if (capture.stack === null) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_PAINT_STACK',
      path: usedBoxcheckCompanion ? 'boxcheckSnapshot.hitStack' : 'capture.stack',
      message: 'Ordered elementsFromPoint stack was not captured for this observation.'
    });
  }

  if (axe.outcome === null) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_AXE_OUTCOME',
      path: 'axe.outcome',
      message: 'Axe node outcome was not recorded for this observation.'
    });
  }

  if (hasDefiniteFailure || hasUnknown) {
    return {
      status: hasDefiniteFailure ? 'fail' : 'unknown',
      findings,
      details: {
        observationId: capture.observationId === axe.observationId ? capture.observationId : null,
        companionMode: usedBoxcheckCompanion ? 'boxcheck-snapshot' : 'direct-capture',
        overlapClassification: 'undetermined',
        layerContext: 'undetermined',
        actualObstruction: null,
        falseOverlap: null,
        derivedVerdict: null,
        observedAxeOutcome: axe.outcome,
        nativeIntegrationNeeds: usedBoxcheckCompanion ? [...NATIVE_BOXCHECK_NEEDS] : []
      }
    };
  }

  const targetBounds = capture.intendedForeground.glyphRect ?? capture.intendedForeground.rect;
  if (!pointInRect(capture.samplePoint, targetBounds)) {
    hasDefiniteFailure = true;
    findings.push({
      code: 'SAMPLE_OUTSIDE_FOREGROUND',
      path: `${capturePathPrefix}.samplePoint`,
      message: 'Captured samplePoint lies outside the intended foreground bounds.'
    });
  }

  const stack = capture.stack;
  const fgSel = capture.intendedForeground.selector;
  const bgSel = capture.intendedBackground.selector;
  const fgIndex = stack.findIndex((layer) => layer.selector === fgSel);
  const bgIndex = stack.findIndex((layer) => layer.selector === bgSel);

  // Validate stacked top-layer modal ordering if explicit topLayerOrder values are present.
  let highestSeenModalOrder = Infinity;
  for (let i = 0; i < stack.length; i += 1) {
    const layer = stack[i];
    if (layer.topLayer && layer.topLayerOrder !== null) {
      if (layer.topLayerOrder > highestSeenModalOrder) {
        hasDefiniteFailure = true;
        findings.push({
          code: 'TOP_LAYER_ORDER_INVERSION',
          path: `${capturePathPrefix}.stack[${i}].topLayerOrder`,
          message: 'Captured stack places a lower top-layer modal above a more recently opened modal.'
        });
      }
      highestSeenModalOrder = layer.topLayerOrder;
    }
  }

  const paintedAboveForeground = [];
  const limitIndex = fgIndex === -1 ? stack.length : fgIndex;
  for (let i = 0; i < limitIndex; i += 1) {
    const layer = stack[i];
    if (layer.opacity > 0 && !layer.transparentBackground) {
      paintedAboveForeground.push(layer);
    }
  }

  const interveningBetweenFgAndBg = [];
  if (fgIndex !== -1 && bgIndex !== -1 && fgIndex < bgIndex) {
    for (let i = fgIndex + 1; i < bgIndex; i += 1) {
      const layer = stack[i];
      if (layer.opacity > 0 && !layer.transparentBackground) {
        interveningBetweenFgAndBg.push(layer);
      }
    }
  }

  const fgInTopLayer = (fgIndex !== -1 && stack[fgIndex].topLayer) ||
    (bgIndex !== -1 && stack[bgIndex].topLayer);
  const modalObstructors = [
    ...paintedAboveForeground.filter((layer) => layer.topLayer),
    ...interveningBetweenFgAndBg.filter((layer) => layer.topLayer)
  ];

  // A candidate that could change the classification (top-layer, or a positioned float)
  // needs a rectangle to prove it overlaps. Without one geometry stays unknown.
  const isFloatCandidate = (el) => !el.topLayer && el.float !== 'none' && el.position !== 'static';
  const geometryCandidates = capture.overlappingElements.filter((el) => el.topLayer || isFloatCandidate(el));
  const missingRectCandidates = geometryCandidates.filter((el) => el.rect === null);
  const overlapsForeground = (el) => el.rect !== null && rectsOverlap(capture.intendedForeground.rect, el.rect);
  const boxOverlappingPositionedFloats = geometryCandidates.filter((el) =>
    isFloatCandidate(el) && overlapsForeground(el)
  );
  const boxOverlappingModals = geometryCandidates.filter((el) => el.topLayer && overlapsForeground(el));
  if (missingRectCandidates.length > 0) {
    hasUnknown = true;
    findings.push({
      code: 'MISSING_OVERLAP_RECT',
      path: `${capturePathPrefix}.overlappingElements`,
      message: 'A float or top-layer overlap candidate has no rectangle, so its geometry cannot be proven.'
    });
  }

  const backgroundInvalid = bgIndex === -1 || (fgIndex !== -1 && fgIndex > bgIndex);
  const actualObstruction =
    fgIndex === -1 ||
    paintedAboveForeground.length > 0 ||
    interveningBetweenFgAndBg.length > 0 ||
    backgroundInvalid;

  let overlapClassification = 'none';
  let falseOverlap = false;

  if (actualObstruction) {
    if (modalObstructors.length > 0) {
      overlapClassification = 'top_layer_modal';
    } else if (backgroundInvalid) {
      overlapClassification = 'background_order_invalid';
    } else {
      overlapClassification = 'true_overlay';
    }
  } else if (fgInTopLayer || boxOverlappingModals.length > 0) {
    overlapClassification = 'top_layer_modal';
  } else if (boxOverlappingPositionedFloats.length > 0) {
    overlapClassification = 'positioned_float_false_overlap';
    falseOverlap = true;
  }

  if (overlapClassification === 'none' && missingRectCandidates.length > 0) {
    overlapClassification = 'undetermined';
  }

  const layerContext = (fgInTopLayer || modalObstructors.length > 0 || boxOverlappingModals.length > 0)
    ? 'top_layer_modal'
    : 'document_flow';

  let derivedVerdict = null;
  if (actualObstruction) {
    derivedVerdict = 'incomplete';
    if (axe.outcome !== 'incomplete') {
      hasDefiniteFailure = true;
      const isModalCase = overlapClassification === 'top_layer_modal';
      findings.push({
        code: isModalCase ? 'TOP_LAYER_MODAL_VERDICT_MISMATCH' : 'TRUE_OVERLAY_NOT_INCOMPLETE',
        path: 'axe.outcome',
        message: isModalCase
          ? 'Top-layer modal obstructs the target sample, so contrast cannot be reported as unobstructed.'
          : 'True painted overlay or invalid background order obstructs the sample and must retain incomplete status.'
      });
    }
  } else {
    if (capture.contrastRatio === null) {
      hasUnknown = true;
      findings.push({
        code: 'MISSING_CONTRAST_RATIO',
        path: `${capturePathPrefix}.contrastRatio`,
        message: 'Sample is unobstructed, so contrastRatio is required to derive pass or fail.'
      });
    } else {
      derivedVerdict = capture.contrastRatio >= capture.requiredContrastRatio ? 'pass' : 'fail';
      if (axe.outcome !== derivedVerdict) {
        hasDefiniteFailure = true;
        if (overlapClassification === 'positioned_float_false_overlap' && axe.outcome === 'incomplete') {
          findings.push({
            code: 'POSITIONED_FLOAT_FALSE_OVERLAP',
            path: 'axe.outcome',
            message: 'Positioned float overlaps the block rect without obstructing the glyph sample; axe incomplete is a false overlap.'
          });
        } else if (layerContext === 'top_layer_modal') {
          findings.push({
            code: 'TOP_LAYER_MODAL_VERDICT_MISMATCH',
            path: 'axe.outcome',
            message: 'Axe outcome disagrees with unobstructed top-layer modal paint stack and contrast ratio.'
          });
        } else {
          findings.push({
            code: 'AXE_CONTRAST_VERDICT_MISMATCH',
            path: 'axe.outcome',
            message: 'Axe outcome disagrees with unobstructed paint stack and measured contrast ratio.'
          });
        }
      }
    }
  }

  const status = hasDefiniteFailure ? 'fail' : hasUnknown ? 'unknown' : 'pass';

  return {
    status,
    findings,
    details: {
      observationId: capture.observationId,
      companionMode: usedBoxcheckCompanion ? 'boxcheck-snapshot' : 'direct-capture',
      topmostSelector: stack[0].selector,
      foregroundStackIndex: fgIndex,
      backgroundStackIndex: bgIndex,
      layerContext,
      overlapClassification,
      actualObstruction,
      falseOverlap,
      positionedFloatSelectors: boxOverlappingPositionedFloats.map((el) => el.selector),
      obstructingSelectors: [
        ...paintedAboveForeground.map((el) => el.selector),
        ...interveningBetweenFgAndBg.map((el) => el.selector)
      ],
      derivedVerdict,
      observedAxeOutcome: axe.outcome,
      nativeIntegrationNeeds: usedBoxcheckCompanion ? [...NATIVE_BOXCHECK_NEEDS] : []
    }
  };
}
