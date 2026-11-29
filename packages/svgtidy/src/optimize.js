import fs from 'node:fs';
import path from 'node:path';
import { collectSvgFiles, readSvgFile, stemPrefix } from './fs-utils.js';
import {
  SvgInputError,
  TEXT_ELEMENTS,
  parseStyleDeclarations,
  readSvg,
  serializeStyleDeclarations
} from './svg-policy.js';
import { getAttr, serializeSvg, setAttr, walkElements } from './svg-tree.js';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const SAFE_ID_PREFIX_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

function normalizeHex(hex) {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 4) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  }
  if (clean.length === 5) {
    return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}${clean[4]}${clean[4]}`;
  }
  return clean;
}

function isAchromaticGray(normHex) {
  const h = normHex.slice(1, 7);
  if (h.length !== 6) return false;
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  return r === g && g === b;
}

function isPaintProp(name) {
  return name === 'fill' || name === 'stroke';
}

function collectPaintColors(root) {
  const colors = new Set();
  walkElements(root, (el) => {
    for (const attr of el.attrs) {
      if (isPaintProp(attr.name) && HEX_COLOR_RE.test(attr.value.trim())) {
        colors.add(normalizeHex(attr.value));
      }
      if (attr.name === 'style') {
        for (const d of parseStyleDeclarations(attr.value)) {
          if (isPaintProp(d.prop) && HEX_COLOR_RE.test(d.value)) {
            colors.add(normalizeHex(d.value));
          }
        }
      }
    }
  });
  return colors;
}

function convertMonochromeHexToCurrentColor(root) {
  const allColors = collectPaintColors(root);
  if (allColors.size === 0) return;

  const nonWhite = new Set([...allColors].filter((c) => c !== '#ffffff' && c !== '#ffffffff'));
  const isMonochrome =
    nonWhite.size === 1 ||
    (nonWhite.size > 1 && [...nonWhite].every(isAchromaticGray)) ||
    nonWhite.size === 0;
  if (!isMonochrome) return;

  const targets = nonWhite.size > 0 ? nonWhite : allColors;
  const shouldConvert = (value) => HEX_COLOR_RE.test(value.trim()) && targets.has(normalizeHex(value));

  walkElements(root, (el) => {
    for (const attr of el.attrs) {
      if (isPaintProp(attr.name) && shouldConvert(attr.value)) {
        attr.value = 'currentColor';
      }
      if (attr.name === 'style') {
        const decls = parseStyleDeclarations(attr.value).map((d) =>
          isPaintProp(d.prop) && shouldConvert(d.value) ? { prop: d.prop, value: 'currentColor' } : d
        );
        attr.value = serializeStyleDeclarations(decls);
      }
    }
  });
}

function prefixInternalIds(root, rawPrefix) {
  const requested = String(rawPrefix || 'svg-');
  const cleanPrefix = requested.endsWith('-') ? requested : `${requested}-`;
  if (!SAFE_ID_PREFIX_RE.test(cleanPrefix)) {
    throw new Error(
      `Invalid id prefix "${requested}": start with a letter or "_" and use only letters, digits, "_", "-", "." or ":"`
    );
  }

  const idMap = new Map();
  walkElements(root, (el) => {
    const id = getAttr(el, 'id');
    if (id !== undefined && !idMap.has(id)) {
      idMap.set(id, id.startsWith(cleanPrefix) ? id : `${cleanPrefix}${id}`);
    }
  });
  if (idMap.size === 0) return;

  const claimed = new Map();
  for (const [oldId, newId] of idMap) {
    if (claimed.has(newId)) {
      throw new SvgInputError(
        'id-prefix-collision',
        `Prefixing would make ids "${claimed.get(newId)}" and "${oldId}" collide as "${newId}"`,
        'unsupported'
      );
    }
    claimed.set(newId, oldId);
  }

  const mapUrlRefs = (value) =>
    value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g, (full, quote, refId) => {
      const mapped = idMap.get(refId);
      return mapped ? `url(${quote}#${mapped}${quote})` : full;
    });

  walkElements(root, (el) => {
    for (const attr of el.attrs) {
      if (attr.name === 'id') {
        attr.value = idMap.get(attr.value) ?? attr.value;
      } else if (attr.name === 'href' || attr.name === 'xlink:href') {
        const mapped = idMap.get(attr.value.slice(1));
        if (mapped) attr.value = `#${mapped}`;
      } else if (attr.name === 'aria-labelledby' || attr.name === 'aria-describedby') {
        attr.value = attr.value
          .trim()
          .split(/\s+/)
          .map((token) => idMap.get(token) || token)
          .join(' ');
      } else {
        attr.value = mapUrlRefs(attr.value);
      }
    }
  });
}

function normalizeRootViewBox(root) {
  const viewBox = getAttr(root, 'viewBox');
  if (viewBox !== undefined) {
    setAttr(
      root,
      'viewBox',
      viewBox.trim().replace(/px\b/gi, '').split(/[\s,]+/).filter(Boolean).join(' ')
    );
    return;
  }
  const dimension = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/;
  const w = dimension.exec(getAttr(root, 'width') ?? '');
  const h = dimension.exec(getAttr(root, 'height') ?? '');
  if (w && h) setAttr(root, 'viewBox', `0 0 ${w[1]} ${h[1]}`);
}

function removeEmptyDefs(element) {
  element.children = element.children.filter((child) => {
    if (child.type !== 'element') return true;
    removeEmptyDefs(child);
    return !(child.name === 'defs' && child.children.length === 0);
  });
}

function compactGeometry(root) {
  walkElements(root, (el) => {
    for (const attr of el.attrs) {
      if (attr.name === 'd' || attr.name === 'points') {
        attr.value = attr.value.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',');
      }
    }
  });
}

const RENDERED_TEXT_ELEMENTS = new Set(['text', 'tspan', 'textPath']);

function hasRenderedText(element) {
  if (RENDERED_TEXT_ELEMENTS.has(element.name) && element.children.some((c) => c.type === 'text' && c.value !== '')) {
    return true;
  }
  return element.children.some((c) => c.type === 'element' && hasRenderedText(c));
}

// xml:space only matters for rendered text. Keep every declaration (including a
// nested "default") when such text exists; otherwise it is editor bloat.
function pruneXmlSpace(root) {
  if (hasRenderedText(root)) return;
  walkElements(root, (el) => {
    el.attrs = el.attrs.filter((a) => a.name !== 'xml:space');
  });
}

function dropInterTagWhitespace(element) {
  if (TEXT_ELEMENTS.has(element.name)) return;
  element.children = element.children.filter((child) => child.type === 'element');
  element.children.forEach(dropInterTagWhitespace);
}

/**
 * Apply the optimizations to an already validated clean tree (mutates it).
 */
export function optimizeSvgTree(root, {
  currentColor = false,
  prefixIds = false,
  idPrefix = 'svg-'
} = {}) {
  removeEmptyDefs(root);
  normalizeRootViewBox(root);
  if (currentColor) convertMonochromeHexToCurrentColor(root);
  if (prefixIds) prefixInternalIds(root, idPrefix);
  compactGeometry(root);
  dropInterTagWhitespace(root);
  pruneXmlSpace(root);
  return root;
}

/**
 * Parse, validate, optimize and re-serialize SVG source.
 *
 * Throws SvgInputError when the input is malformed or outside the supported,
 * conservative SVG subset (scripts, event handlers, external references,
 * custom entities and similar are rejected, not stripped). Output is generated
 * from the parsed tree with explicit escaping.
 */
export function optimizeSvgContent(svg, options = {}) {
  const tree = readSvg(String(svg ?? ''));
  return serializeSvg(optimizeSvgTree(tree, options));
}

export function optimizePath(fileOrDir, {
  currentColor = false,
  prefixIds = false,
  idPrefix,
  inPlace = false,
  outDir
} = {}) {
  if (inPlace && outDir) {
    throw new Error('Cannot combine --in-place and --out-dir');
  }

  const rootResolved = path.resolve(fileOrDir);
  const rootIsDir = fs.statSync(rootResolved).isDirectory();
  const svgFiles = collectSvgFiles(rootResolved);

  const results = [];
  const rejected = [];
  let totalOriginalBytes = 0;
  let totalOptimizedBytes = 0;

  for (const fp of svgFiles) {
    let original;
    let optimized;
    try {
      original = readSvgFile(fp);
      optimized = optimizeSvgContent(original, {
        currentColor,
        prefixIds,
        idPrefix: idPrefix || stemPrefix(fp)
      });
    } catch (err) {
      if (!(err instanceof SvgInputError)) throw err;
      // Rejected input never produces output: nothing is written for this file.
      rejected.push({ file: fp, code: err.code, category: err.category, message: err.message });
      continue;
    }

    const originalBytes = Buffer.byteLength(original, 'utf8');
    const optimizedBytes = Buffer.byteLength(optimized, 'utf8');
    const savedBytes = originalBytes - optimizedBytes;
    const savedPercent = originalBytes > 0
      ? Number(((savedBytes / originalBytes) * 100).toFixed(2))
      : 0;

    totalOriginalBytes += originalBytes;
    totalOptimizedBytes += optimizedBytes;

    let outputPath = null;
    if (inPlace) {
      outputPath = fp;
      fs.writeFileSync(fp, `${optimized}\n`, 'utf8');
    } else if (outDir) {
      const targetRoot = path.resolve(outDir);
      const rel = rootIsDir ? path.relative(rootResolved, fp) : path.basename(fp);
      outputPath = path.join(targetRoot, rel);
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
      fs.writeFileSync(outputPath, `${optimized}\n`, 'utf8');
    }

    results.push({
      file: fp,
      outputPath,
      originalBytes,
      optimizedBytes,
      savedBytes,
      savedPercent,
      svg: optimized
    });
  }

  const totalSavedBytes = totalOriginalBytes - totalOptimizedBytes;
  const totalSavedPercent = totalOriginalBytes > 0
    ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(2))
    : 0;

  return {
    ok: rejected.length === 0,
    totalFiles: results.length,
    rejectedFiles: rejected.length,
    rejected,
    totalOriginalBytes,
    totalOptimizedBytes,
    totalSavedBytes,
    totalSavedPercent,
    files: results
  };
}
