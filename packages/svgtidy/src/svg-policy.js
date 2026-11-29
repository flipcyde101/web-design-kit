// Conservative allowlist policy for SVG icon style input.
//
// svgtidy is a quality tool for trusted or reviewed icons. This policy makes it
// fail closed on input it does not understand: anything outside the allowlist is
// rejected with a SvgInputError instead of being rewritten and passed along.
// It is NOT a general sanitizer for hostile SVG. Serve untrusted uploads from a
// separate origin or sanitize them with a dedicated, maintained library plus a
// restrictive Content-Security-Policy.

import {
  SVG_NS,
  XLINK_NS,
  XML_NS,
  SvgInputError,
  parseXml
} from './xml-reader.js';

export { SvgInputError };

const EDITOR_NAMESPACES = new Set([
  'http://www.inkscape.org/namespaces/inkscape',
  'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  'http://creativecommons.org/ns#',
  'http://purl.org/dc/elements/1.1/'
]);

const ALLOWED_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath',
  'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask'
]);

const UNSAFE_ELEMENTS = new Set([
  'script', 'foreignObject', 'style', 'iframe', 'embed', 'object', 'image',
  'animate', 'animateMotion', 'animateTransform', 'animateColor', 'set',
  'a', 'handler', 'listener', 'audio', 'video', 'canvas', 'link', 'meta',
  'feImage', 'html', 'body'
]);

export const TEXT_ELEMENTS = new Set(['title', 'desc', 'text', 'tspan', 'textPath']);
const HREF_ELEMENTS = new Set(['use', 'linearGradient', 'radialGradient', 'textPath']);

const PRESENTATION_PROPS = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-opacity', 'opacity', 'color', 'clip-path', 'clip-rule', 'mask', 'display',
  'visibility', 'stop-color', 'stop-opacity', 'font-family', 'font-size', 'font-weight',
  'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'text-decoration',
  'vector-effect', 'paint-order', 'shape-rendering', 'transform-origin'
]);

const ALLOWED_ATTRS = new Set([
  ...PRESENTATION_PROPS,
  'id', 'class', 'role', 'focusable', 'version', 'style', 'href',
  'x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2',
  'd', 'points', 'viewBox', 'preserveAspectRatio', 'transform', 'pathLength', 'offset',
  'fx', 'fy', 'fr', 'gradientUnits', 'gradientTransform', 'spreadMethod',
  'clipPathUnits', 'maskUnits', 'maskContentUnits', 'dx', 'dy', 'rotate', 'startOffset'
]);

const FREE_TEXT_ATTRS = new Set(['class', 'role', 'focusable', 'version']);

// Characters that could break out of generated JSX, Svelte, Vue or JS strings.
const FORBIDDEN_VALUE_CHARS = /[{}<>\\`$]/;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const SCHEME_RE = /\b(?:javascript|vbscript|data|https?|file|ftp)\s*:/i;
const ID_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
const FRAGMENT_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?';
const LENGTH_RE = new RegExp(`^\\s*${NUMBER}(?:px|em|rem|ex|pt|pc|cm|mm|in|%)?\\s*$`);
const VIEWBOX_RE = new RegExp(`^\\s*${NUMBER}(?:px)?(?:[\\s,]+${NUMBER}(?:px)?){3}\\s*$`);
const PATH_DATA_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-., ]*$/;
const POINTS_RE = /^[0-9eE+\-., ]*$/;
const TRANSFORM_RE = /^[A-Za-z0-9()+\-., ]*$/;
const CLASS_RE = /^[A-Za-z0-9_\- ]*$/;
const URL_ANY_RE = /url\s*\(/gi;
const URL_FRAGMENT_RE = /url\(\s*(?:'#[A-Za-z_][A-Za-z0-9_.:-]*'|"#[A-Za-z_][A-Za-z0-9_.:-]*"|#[A-Za-z_][A-Za-z0-9_.:-]*)\s*\)/gi;

function reject(code, message, category = 'unsafe') {
  return new SvgInputError(code, message, category);
}

function checkUrlReferences(value, where) {
  const total = (value.match(URL_ANY_RE) || []).length;
  if (total === 0) return;
  const strict = (value.match(URL_FRAGMENT_RE) || []).length;
  if (strict !== total) {
    throw reject('unsafe-reference', `${where} uses a url() reference that is not a same-document #fragment`);
  }
}

export function parseStyleDeclarations(styleValue) {
  const decls = [];
  for (const part of styleValue.split(';')) {
    if (!part.trim()) continue;
    const m = /^\s*([a-z][a-z-]*)\s*:\s*(.+?)\s*$/.exec(part);
    if (!m) {
      throw reject('unsupported-style', `Unsupported style declaration "${part.trim().slice(0, 40)}"`, 'unsupported');
    }
    decls.push({ prop: m[1], value: m[2] });
  }
  return decls;
}

export function serializeStyleDeclarations(decls) {
  return decls.map((d) => `${d.prop}:${d.value}`).join(';');
}

function cleanStyle(value, where) {
  const decls = parseStyleDeclarations(value);
  for (const { prop, value: v } of decls) {
    if (!PRESENTATION_PROPS.has(prop)) {
      throw reject('unsupported-style', `${where}: style property "${prop}" is not supported`, 'unsupported');
    }
    if (v.includes('/*') || /@|expression\s*\(|!\s*important/i.test(v) || SCHEME_RE.test(v)) {
      throw reject('unsafe-style', `${where}: style value for "${prop}" is not allowed`);
    }
    checkUrlReferences(v, `${where} (${prop})`);
  }
  return serializeStyleDeclarations(decls);
}

function cleanAttrValue(elementName, name, value) {
  const where = `<${elementName}> ${name}`;
  if (CONTROL_CHARS.test(value)) {
    throw reject('unsafe-attribute-value', `${where} contains control characters`);
  }
  if (FORBIDDEN_VALUE_CHARS.test(value)) {
    throw reject('unsafe-attribute-value', `${where} contains a character that is not allowed ({ } < > \\ \` $)`);
  }
  const freeText = FREE_TEXT_ATTRS.has(name) || name.startsWith('aria-') || name.startsWith('data-');
  if (!freeText && SCHEME_RE.test(value)) {
    throw reject('unsafe-reference', `${where} contains a URL scheme`);
  }
  checkUrlReferences(value, where);

  switch (name) {
    case 'id':
      if (!ID_RE.test(value)) throw reject('invalid-id', `${where} is not a simple identifier`, 'unsupported');
      return value;
    case 'href':
    case 'xlink:href':
      if (!FRAGMENT_RE.test(value)) {
        throw reject('unsafe-reference', `${where} must be a same-document #fragment`);
      }
      return value;
    case 'width':
    case 'height':
      if (!LENGTH_RE.test(value)) throw reject('invalid-length', `${where} is not a plain length`, 'unsupported');
      return value.trim();
    case 'viewBox':
      if (!VIEWBOX_RE.test(value)) throw reject('invalid-viewbox', `${where} is not four numbers`, 'unsupported');
      return value;
    case 'd':
      if (!PATH_DATA_RE.test(value)) throw reject('invalid-path-data', `${where} has unsupported characters`, 'unsupported');
      return value;
    case 'points':
      if (!POINTS_RE.test(value)) throw reject('invalid-points', `${where} has unsupported characters`, 'unsupported');
      return value;
    case 'transform':
    case 'gradientTransform':
      if (!TRANSFORM_RE.test(value)) throw reject('invalid-transform', `${where} has unsupported characters`, 'unsupported');
      return value;
    case 'class':
      if (!CLASS_RE.test(value)) throw reject('invalid-class', `${where} has unsupported characters`, 'unsupported');
      return value;
    case 'style':
      return cleanStyle(value, where);
    default:
      return value;
  }
}

function cleanAttributes(element) {
  const out = [];
  for (const decl of element.nsDecls) {
    const known = decl.uri === SVG_NS || decl.uri === XLINK_NS || EDITOR_NAMESPACES.has(decl.uri);
    if (!known) {
      throw reject('unsupported-namespace', `Namespace "${decl.uri}" is not supported`);
    }
  }
  for (const attr of element.attrs) {
    if (attr.uri === XML_NS) {
      if (attr.local === 'space') {
        // Whitespace semantics are kept, not silently dropped; the optimizer
        // removes the declaration only when no text depends on it.
        if (attr.value !== 'preserve' && attr.value !== 'default') {
          throw reject('invalid-xml-space', 'xml:space must be "preserve" or "default"', 'unsupported');
        }
        out.push({ name: 'xml:space', value: attr.value });
        continue;
      }
      throw reject('unsupported-attribute', `xml:${attr.local} is not supported`, 'unsupported');
    }
    if (attr.uri && EDITOR_NAMESPACES.has(attr.uri)) continue;

    let name;
    if (attr.uri === XLINK_NS) {
      if (attr.local !== 'href') {
        throw reject('unsupported-attribute', `xlink:${attr.local} is not supported`, 'unsupported');
      }
      name = 'xlink:href';
    } else if (attr.uri) {
      throw reject('unsupported-namespace', `Attribute namespace "${attr.uri}" is not supported`);
    } else {
      name = attr.local;
    }

    if (/^on/i.test(name)) {
      throw reject('unsafe-attribute', `Event handler attribute "${name}" is not allowed`);
    }
    const isLink = name === 'href' || name === 'xlink:href';
    const allowed = isLink
      ? HREF_ELEMENTS.has(element.local)
      : ALLOWED_ATTRS.has(name) || /^(?:aria|data)-[a-z0-9._-]+$/.test(name);
    if (!allowed) {
      throw reject('unsupported-attribute', `Attribute "${name}" is not supported on <${element.local}>`, 'unsupported');
    }
    out.push({ name, value: cleanAttrValue(element.local, name, attr.value) });
  }
  return out;
}

function cleanElement(element, isRoot) {
  const attrs = cleanAttributes(element);
  const node = { type: 'element', name: element.local, attrs, children: [] };
  const textAllowed = TEXT_ELEMENTS.has(element.local);

  for (const child of element.children) {
    if (child.type === 'text') {
      if (textAllowed) {
        node.children.push({ type: 'text', value: child.value });
      } else if (child.value.trim()) {
        throw reject('unexpected-text', `Text content is not allowed inside <${element.local}>`, 'unsupported');
      }
      continue;
    }

    if (child.uri && EDITOR_NAMESPACES.has(child.uri)) continue;
    if (child.uri !== SVG_NS) {
      throw reject('unsupported-namespace', `Element <${child.qname}> is not in the SVG namespace`);
    }
    if (child.prefix) {
      throw reject('prefixed-svg-element', `Prefixed SVG element <${child.qname}> is not supported`, 'unsupported');
    }
    if (child.local === 'metadata') continue;
    if (UNSAFE_ELEMENTS.has(child.local)) {
      throw reject('unsafe-element', `<${child.local}> is not allowed`);
    }
    if (!ALLOWED_ELEMENTS.has(child.local)) {
      throw reject('unsupported-element', `<${child.local}> is not supported`, 'unsupported');
    }
    node.children.push(cleanElement(child, false));
  }
  if (isRoot) node.isRoot = true;
  return node;
}

/**
 * Parse and validate SVG source. Returns a clean, namespace-free tree of
 * `{type:'element', name, attrs:[{name,value}], children}` and
 * `{type:'text', value}` nodes, or throws SvgInputError.
 */
export function readSvg(source) {
  const root = parseXml(source);
  if (root.local !== 'svg' || root.prefix || (root.uri && root.uri !== SVG_NS)) {
    throw reject('not-svg-root', `Root element <${root.qname}> is not an <svg>`, 'unsupported');
  }
  if (root.uri !== SVG_NS) {
    throw reject(
      'missing-svg-namespace',
      'Root <svg> must declare xmlns="http://www.w3.org/2000/svg"',
      'unsupported'
    );
  }
  return cleanElement(root, true);
}

export function validateSvgSource(source) {
  readSvg(source);
}
