// Strict, fail-closed reader for the small XML subset that SVG icon files use.
//
// This is NOT a browser or HTML parser and it does not try to recover from
// malformed input. Anything it does not understand (custom entities, internal
// DTD subsets, processing instructions, unbound prefixes, malformed markup,
// duplicate attributes, ...) is rejected with a SvgInputError. Namespaces are
// resolved by URI so later policy checks never depend on prefix spelling.

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
export const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

export const LIMITS = Object.freeze({
  maxBytes: 1024 * 1024,
  maxDepth: 64,
  maxNodes: 20000,
  maxAttributes: 64
});

export class SvgInputError extends Error {
  /**
   * @param {string} code stable machine-readable reason
   * @param {string} message human readable explanation
   * @param {'unsafe'|'unsupported'|'malformed'} category
   */
  constructor(code, message, category = 'unsupported') {
    super(message);
    this.name = 'SvgInputError';
    this.code = code;
    this.category = category;
  }
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;
const PREDEFINED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function malformed(code, message) {
  return new SvgInputError(code, message, 'malformed');
}

const REFERENCE_RE = /&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9._-]*);/g;
const BARE_AMP_RE = /&(?!(?:#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9._-]*);)/;

function decodeReferences(raw, where) {
  if (!raw.includes('&')) return raw;
  if (BARE_AMP_RE.test(raw)) {
    throw malformed('malformed-reference', `Malformed character or entity reference in ${where}`);
  }
  return raw.replace(REFERENCE_RE, (full, body) => {
    if (Object.hasOwn(PREDEFINED_ENTITIES, body)) return PREDEFINED_ENTITIES[body];
    if (body.startsWith('#')) {
      const codePoint = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      const ok =
        codePoint === 0x9 ||
        codePoint === 0xa ||
        codePoint === 0xd ||
        (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
        (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
        (codePoint >= 0x10000 && codePoint <= 0x10ffff);
      if (!ok) {
        throw malformed('invalid-character-reference', `Character reference &${body}; is not a legal XML character`);
      }
      return String.fromCodePoint(codePoint);
    }
    throw new SvgInputError(
      'undefined-entity',
      `Entity &${body}; is not one of the five predefined XML entities`,
      'unsafe'
    );
  });
}

function splitQName(qname, kind) {
  const parts = qname.split(':');
  if (parts.length > 2 || parts.some((p) => !NAME_RE.test(p))) {
    throw malformed('invalid-name', `Unsupported ${kind} name "${qname}"`);
  }
  return parts.length === 2
    ? { prefix: parts[0], local: parts[1] }
    : { prefix: '', local: parts[0] };
}

function resolveNamespaces(element, parentScope, scopes) {
  const scope = new Map(parentScope);
  const plainAttrs = [];
  for (const attr of element.rawAttrs) {
    if (attr.name === 'xmlns') {
      scope.set('', attr.value);
    } else if (attr.name.startsWith('xmlns:')) {
      const prefix = attr.name.slice(6);
      if (!NAME_RE.test(prefix) || prefix === 'xmlns' || prefix === 'xml' || attr.value === '') {
        throw malformed('invalid-namespace-declaration', `Unsupported namespace declaration "${attr.name}"`);
      }
      scope.set(prefix, attr.value);
    } else {
      plainAttrs.push(attr);
    }
  }

  const nsDecls = element.rawAttrs
    .filter((a) => a.name === 'xmlns' || a.name.startsWith('xmlns:'))
    .map((a) => ({ prefix: a.name === 'xmlns' ? '' : a.name.slice(6), uri: a.value }));

  const { prefix, local } = splitQName(element.name, 'element');
  if (prefix && !scope.has(prefix)) {
    throw malformed('unbound-prefix', `Element prefix "${prefix}" is not bound to a namespace`);
  }

  const attrs = [];
  const seen = new Set();
  for (const attr of plainAttrs) {
    const parts = splitQName(attr.name, 'attribute');
    let uri = '';
    if (parts.prefix === 'xml') {
      uri = XML_NS;
    } else if (parts.prefix) {
      if (!scope.has(parts.prefix)) {
        throw malformed('unbound-prefix', `Attribute prefix "${parts.prefix}" is not bound to a namespace`);
      }
      uri = scope.get(parts.prefix);
    }
    const expanded = `${uri}\u0000${parts.local}`;
    if (seen.has(expanded)) {
      throw malformed('duplicate-attribute', `Duplicate attribute "${attr.name}" on <${element.name}>`);
    }
    seen.add(expanded);
    attrs.push({ prefix: parts.prefix, local: parts.local, uri, value: attr.value });
  }

  const resolved = {
    type: 'element',
    qname: element.name,
    prefix,
    local,
    uri: scope.get(prefix) ?? '',
    attrs,
    nsDecls,
    children: []
  };
  scopes.set(resolved, scope);
  return resolved;
}

const ATTR_RE = /\s+([^\s=<>"'/]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
const TAIL_RE = /\s*(\/?)>/y;
const DECL_RE =
  /<\?xml\s+version\s*=\s*(["'])1\.[0-9]+\1(?:\s+encoding\s*=\s*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\4)?\s*\?>/y;
const DOCTYPE_RE =
  /<!DOCTYPE\s+svg(?:\s+PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*')|\s+SYSTEM\s+(?:"[^"]*"|'[^']*'))?\s*>/y;

/**
 * Parse an SVG document into a namespace-resolved tree.
 * Comments, the XML declaration and a plain SVG DOCTYPE are consumed; the
 * result only contains element and text nodes.
 */
export function parseXml(source, limits = LIMITS) {
  if (typeof source !== 'string') {
    throw malformed('invalid-input', 'SVG input must be a string');
  }
  let text = source.replace(/^﻿/, '');
  if (Buffer.byteLength(text, 'utf8') > limits.maxBytes) {
    throw new SvgInputError('input-too-large', `SVG input exceeds ${limits.maxBytes} bytes`);
  }
  if (!text.isWellFormed() || INVALID_XML_CHARS.test(text)) {
    throw malformed('invalid-characters', 'Input contains characters that are not legal in XML');
  }
  text = text.replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    throw malformed('empty-input', 'SVG input is empty');
  }

  let pos = 0;
  const len = text.length;

  // Optional XML declaration, only at the very start.
  if (text.startsWith('<?xml', 0) && /\s/.test(text[5] ?? '')) {
    DECL_RE.lastIndex = 0;
    const m = DECL_RE.exec(text);
    if (!m) {
      throw new SvgInputError('unsupported-xml-declaration', 'Unsupported XML declaration', 'unsupported');
    }
    if (m[3] && m[3].toLowerCase() !== 'utf-8') {
      throw new SvgInputError('unsupported-encoding', `Unsupported encoding "${m[3]}" (UTF-8 only)`);
    }
    pos = DECL_RE.lastIndex;
  }

  let sawDoctype = false;
  const scopes = new WeakMap();
  let nodeCount = 0;
  let root = null;
  const stack = [];
  let textBuf = '';

  const flushText = () => {
    if (!textBuf) return;
    const top = stack[stack.length - 1];
    if (top) {
      nodeCount += 1;
      if (nodeCount > limits.maxNodes) {
        throw new SvgInputError('too-many-nodes', `SVG has more than ${limits.maxNodes} nodes`);
      }
      const last = top.children[top.children.length - 1];
      if (last && last.type === 'text') last.value += textBuf;
      else top.children.push({ type: 'text', value: textBuf });
    }
    textBuf = '';
  };

  while (pos < len) {
    if (text[pos] !== '<') {
      const next = text.indexOf('<', pos);
      const end = next === -1 ? len : next;
      const raw = text.slice(pos, end);
      pos = end;
      if (raw.includes(']]>')) {
        throw malformed('malformed-text', 'Text content may not contain "]]>"');
      }
      if (stack.length === 0) {
        if (raw.trim()) {
          throw malformed('content-outside-root', 'Text outside the root element');
        }
        continue;
      }
      textBuf += decodeReferences(raw, 'text content');
      continue;
    }

    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      if (end === -1) throw malformed('unterminated-comment', 'Unterminated comment');
      const body = text.slice(pos + 4, end);
      if (body.includes('--') || body.endsWith('-')) {
        throw malformed('malformed-comment', 'Comment contains "--"');
      }
      pos = end + 3;
      continue;
    }

    if (text.startsWith('<![CDATA[', pos)) {
      if (stack.length === 0) throw malformed('content-outside-root', 'CDATA outside the root element');
      const end = text.indexOf(']]>', pos + 9);
      if (end === -1) throw malformed('unterminated-cdata', 'Unterminated CDATA section');
      textBuf += text.slice(pos + 9, end);
      pos = end + 3;
      continue;
    }

    if (text.startsWith('<?', pos)) {
      throw new SvgInputError(
        'processing-instruction',
        'Processing instructions (other than the leading XML declaration) are not supported',
        'unsafe'
      );
    }

    if (text.startsWith('<!', pos)) {
      if (stack.length === 0 && !root && !sawDoctype && text.startsWith('<!DOCTYPE', pos)) {
        DOCTYPE_RE.lastIndex = pos;
        if (!DOCTYPE_RE.exec(text)) {
          throw new SvgInputError(
            'unsupported-doctype',
            'Only a plain <!DOCTYPE svg ...> without an internal subset is supported',
            'unsafe'
          );
        }
        pos = DOCTYPE_RE.lastIndex;
        sawDoctype = true;
        continue;
      }
      throw new SvgInputError('unsupported-markup-declaration', 'Unsupported markup declaration', 'unsafe');
    }

    if (text.startsWith('</', pos)) {
      const m = /^<\/([^\s<>/]+)\s*>/.exec(text.slice(pos, pos + 256));
      if (!m) throw malformed('malformed-end-tag', 'Malformed end tag');
      flushText();
      const open = stack.pop();
      if (!open || open.qname !== m[1]) {
        throw malformed('mismatched-end-tag', `Unexpected end tag </${m[1]}>`);
      }
      pos += m[0].length;
      continue;
    }

    // Start tag.
    if (root && stack.length === 0) {
      throw malformed('multiple-roots', 'Content after the root element');
    }
    const nameMatch = /^<([^\s<>/=!?"']+)/.exec(text.slice(pos, pos + 256));
    if (!nameMatch) throw malformed('malformed-start-tag', 'Malformed start tag');
    flushText();
    const qname = nameMatch[1];
    pos += nameMatch[0].length;

    const rawAttrs = [];
    const rawNames = new Set();
    for (;;) {
      ATTR_RE.lastIndex = pos;
      const am = ATTR_RE.exec(text);
      if (!am) break;
      pos = ATTR_RE.lastIndex;
      if (rawNames.has(am[1])) {
        throw malformed('duplicate-attribute', `Duplicate attribute "${am[1]}" on <${qname}>`);
      }
      rawNames.add(am[1]);
      if (rawAttrs.length >= limits.maxAttributes) {
        throw new SvgInputError('too-many-attributes', `<${qname}> has too many attributes`);
      }
      const rawValue = (am[2] ?? am[3]).replace(/[\t\n]/g, ' ');
      rawAttrs.push({ name: am[1], value: decodeReferences(rawValue, `attribute "${am[1]}"`) });
    }
    TAIL_RE.lastIndex = pos;
    const tail = TAIL_RE.exec(text);
    if (!tail) throw malformed('malformed-start-tag', `Malformed attributes on <${qname}>`);
    pos = TAIL_RE.lastIndex;

    nodeCount += 1;
    if (nodeCount > limits.maxNodes) {
      throw new SvgInputError('too-many-nodes', `SVG has more than ${limits.maxNodes} nodes`);
    }
    const parent = stack[stack.length - 1];
    const element = resolveNamespaces(
      { name: qname, rawAttrs },
      parent ? scopes.get(parent) : new Map([['', '']]),
      scopes
    );
    if (parent) parent.children.push(element);
    else root = element;

    if (!tail[1]) {
      if (stack.length + 1 > limits.maxDepth) {
        throw new SvgInputError('too-deep', `SVG nesting exceeds ${limits.maxDepth} levels`);
      }
      stack.push(element);
    }
  }

  if (stack.length > 0) throw malformed('unclosed-element', `Element <${stack[stack.length - 1].qname}> is not closed`);
  if (!root) throw malformed('no-root', 'No root element found');
  return root;
}
