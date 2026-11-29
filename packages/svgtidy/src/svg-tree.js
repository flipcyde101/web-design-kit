// Serialization helpers for the clean tree produced by svg-policy.js.
// All output is generated from parsed nodes with explicit escaping, never by
// splicing source text, so markup characters in values cannot reach the output.

import { SVG_NS, XLINK_NS } from './xml-reader.js';

export function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeText(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function walkElements(node, visit) {
  if (node.type !== 'element') return;
  visit(node);
  for (const child of node.children) walkElements(child, visit);
}

export function usesXlinkHref(root) {
  let found = false;
  walkElements(root, (el) => {
    if (el.attrs.some((a) => a.name === 'xlink:href')) found = true;
  });
  return found;
}

export function getAttr(element, name) {
  return element.attrs.find((a) => a.name === name)?.value;
}

export function setAttr(element, name, value) {
  const existing = element.attrs.find((a) => a.name === name);
  if (existing) existing.value = value;
  else element.attrs.push({ name, value });
}

export function rootAttributesWithNamespaces(root) {
  const attrs = [{ name: 'xmlns', value: SVG_NS }];
  if (usesXlinkHref(root)) attrs.push({ name: 'xmlns:xlink', value: XLINK_NS });
  return [...attrs, ...root.attrs];
}

const defaultRenderAttr = (name, value) => `${name}="${escapeAttr(value)}"`;

export function serializeNode(node, renderAttr = defaultRenderAttr, attrsOverride) {
  if (node.type === 'text') return escapeText(node.value);
  const attrs = attrsOverride ?? node.attrs;
  const attrStr = attrs.map((a) => ` ${renderAttr(a.name, a.value)}`).join('');
  if (node.children.length === 0) return `<${node.name}${attrStr}/>`;
  const inner = node.children.map((c) => serializeNode(c, renderAttr)).join('');
  return `<${node.name}${attrStr}>${inner}</${node.name}>`;
}

export function serializeSvg(root) {
  return serializeNode(root, defaultRenderAttr, rootAttributesWithNamespaces(root));
}
