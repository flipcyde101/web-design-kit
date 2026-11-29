import fs from 'node:fs';
import path from 'node:path';
import { optimizeSvgTree } from './optimize.js';
import { toPascalCase, readSvgFile } from './fs-utils.js';
import { SvgInputError, parseStyleDeclarations, readSvg } from './svg-policy.js';
import { escapeAttr, escapeText, rootAttributesWithNamespaces, serializeNode } from './svg-tree.js';

const REACT_ATTR_MAP = {
  class: 'className',
  for: 'htmlFor',
  tabindex: 'tabIndex',
  'accent-height': 'accentHeight',
  'alignment-baseline': 'alignmentBaseline',
  'arabic-form': 'arabicForm',
  'baseline-shift': 'baselineShift',
  'cap-height': 'capHeight',
  'clip-path': 'clipPath',
  'clip-rule': 'clipRule',
  'color-interpolation': 'colorInterpolation',
  'color-interpolation-filters': 'colorInterpolationFilters',
  'color-profile': 'colorProfile',
  'dominant-baseline': 'dominantBaseline',
  'enable-background': 'enableBackground',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'flood-color': 'floodColor',
  'flood-opacity': 'floodOpacity',
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-size-adjust': 'fontSizeAdjust',
  'font-stretch': 'fontStretch',
  'font-style': 'fontStyle',
  'font-variant': 'fontVariant',
  'font-weight': 'fontWeight',
  'glyph-name': 'glyphName',
  'glyph-orientation-horizontal': 'glyphOrientationHorizontal',
  'glyph-orientation-vertical': 'glyphOrientationVertical',
  'horiz-adv-x': 'horizAdvX',
  'horiz-origin-x': 'horizOriginX',
  'image-rendering': 'imageRendering',
  'letter-spacing': 'letterSpacing',
  'lighting-color': 'lightingColor',
  'marker-end': 'markerEnd',
  'marker-mid': 'markerMid',
  'marker-start': 'markerStart',
  'overline-position': 'overlinePosition',
  'overline-thickness': 'overlineThickness',
  'paint-order': 'paintOrder',
  'panose-1': 'panose1',
  'pointer-events': 'pointerEvents',
  'rendering-intent': 'renderingIntent',
  'shape-rendering': 'shapeRendering',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  'strikethrough-position': 'strikethroughPosition',
  'strikethrough-thickness': 'strikethroughThickness',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'stroke-width': 'strokeWidth',
  'text-anchor': 'textAnchor',
  'text-decoration': 'textDecoration',
  'text-rendering': 'textRendering',
  'underline-position': 'underlinePosition',
  'underline-thickness': 'underlineThickness',
  'unicode-bidi': 'unicodeBidi',
  'unicode-range': 'unicodeRange',
  'units-per-em': 'unitsPerEm',
  'v-alphabetic': 'vAlphabetic',
  'v-hanging': 'vHanging',
  'v-ideographic': 'vIdeographic',
  'v-mathematical': 'vMathematical',
  'vector-effect': 'vectorEffect',
  'vert-adv-y': 'vertAdvY',
  'vert-origin-x': 'vertOriginX',
  'vert-origin-y': 'vertOriginY',
  'word-spacing': 'wordSpacing',
  'writing-mode': 'writingMode',
  'x-height': 'xHeight',
  'xlink:actuate': 'xlinkActuate',
  'xlink:arcrole': 'xlinkArcrole',
  'xlink:href': 'xlinkHref',
  'xlink:role': 'xlinkRole',
  'xlink:show': 'xlinkShow',
  'xlink:title': 'xlinkTitle',
  'xlink:type': 'xlinkType',
  'xml:base': 'xmlBase',
  'xml:lang': 'xmlLang',
  'xml:space': 'xmlSpace',
  'xmlns:xlink': 'xmlnsXlink'
};


const FRAMEWORKS = ['react', 'svelte', 'vue', 'html'];
// Frameworks that treat { } in markup as code or interpolation.
const BRACE_FRAMEWORKS = new Set(['react', 'svelte', 'vue']);

function reactKey(name) {
  if (name.startsWith('data-') || name.startsWith('aria-')) return name;
  return REACT_ATTR_MAP[name] || REACT_ATTR_MAP[name.toLowerCase()] || name;
}

function cssPropToCamel(prop) {
  return prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function renderAttr(framework) {
  return (name, value) => {
    if (framework === 'react') {
      if (name === 'style') {
        const body = parseStyleDeclarations(value)
          .map((d) => `${cssPropToCamel(d.prop)}: ${JSON.stringify(d.value)}`)
          .join(', ');
        return `style={{ ${body} }}`;
      }
      return `${reactKey(name)}="${escapeAttr(value)}"`;
    }
    return `${name}="${escapeAttr(value)}"`;
  };
}

function assertTemplateSafeText(nodes, framework) {
  for (const node of nodes) {
    if (node.type === 'text') {
      if (/[{}]/.test(node.value)) {
        throw new SvgInputError(
          'unsafe-template-text',
          `Text content containing { or } cannot be emitted safely for ${framework}`,
          'unsafe'
        );
      }
    } else {
      assertTemplateSafeText(node.children, framework);
    }
  }
}

function lengthOrDefault(root, name) {
  return root.attrs.find((a) => a.name === name)?.value || '24';
}

export function generateComponent(svgSource, {
  framework,
  name,
  filePath = 'Icon.svg'
} = {}) {
  const fw = String(framework || '').toLowerCase();
  if (!FRAMEWORKS.includes(fw)) {
    throw new Error(`Unsupported --framework "${framework}". Expected react, svelte, vue, or html.`);
  }

  const componentName = toPascalCase(name || path.basename(filePath, path.extname(filePath)));
  const kebabName = componentName
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();

  // Validate first: rejected input never reaches code generation.
  const root = optimizeSvgTree(readSvg(String(svgSource ?? '')));
  if (BRACE_FRAMEWORKS.has(fw)) assertTemplateSafeText(root.children, fw);

  const first = root.children[0];
  const contentNodes = first && first.type === 'element' && first.name === 'title'
    ? root.children.slice(1)
    : root.children;

  const defaultWidth = lengthOrDefault(root, 'width');
  const defaultHeight = lengthOrDefault(root, 'height');
  const attrRenderer = renderAttr(fw);
  const renderedInner = contentNodes.map((n) => serializeNode(n, attrRenderer)).join('');

  const namespaced = rootAttributesWithNamespaces(root);
  const baseAttrs = namespaced.filter((a) => a.name !== 'width' && a.name !== 'height');
  const frameworkAttrs = baseAttrs.filter((a) => a.name !== 'role' && a.name !== 'aria-hidden');
  const rootAttrStr = frameworkAttrs.map((a) => attrRenderer(a.name, a.value)).join(' ');

  if (fw === 'react') {
    return [
      '/**',
      ` * @typedef {import('react').SVGProps<SVGSVGElement> & { size?: number | string; title?: string }} ${componentName}Props`,
      ' */',
      '',
      '/**',
      ` * @param {${componentName}Props} props`,
      ' */',
      `export function ${componentName}({ size, width, height, title, ...props } = {}) {`,
      '  return (',
      `    <svg ${rootAttrStr} width={size ?? width ?? "${defaultWidth}"} height={size ?? height ?? "${defaultHeight}"} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} {...props}>`,
      '      {title ? <title>{title}</title> : null}',
      renderedInner ? `      ${renderedInner}` : '',
      '    </svg>',
      '  );',
      '}',
      '',
      `export default ${componentName};`,
      ''
    ].filter(Boolean).join('\n');
  }

  if (fw === 'svelte') {
    return [
      '<script lang="ts">',
      "  import type { SVGAttributes } from 'svelte/elements';",
      '',
      '  interface Props extends SVGAttributes<SVGSVGElement> {',
      '    size?: number | string;',
      '    title?: string;',
      '  }',
      '',
      `  let { size, width = '${defaultWidth}', height = '${defaultHeight}', title, ...props }: Props = $props();`,
      '</script>',
      '',
      `<svg ${rootAttrStr} width={size ?? width} height={size ?? height} role={title ? 'img' : undefined} aria-hidden={title ? undefined : 'true'} {...props}>`,
      '  {#if title}<title>{title}</title>{/if}',
      renderedInner ? `  ${renderedInner}` : '',
      '</svg>',
      ''
    ].filter(Boolean).join('\n');
  }

  if (fw === 'vue') {
    return [
      '<script setup lang="ts">',
      'withDefaults(defineProps<{',
      '  size?: number | string;',
      '  width?: number | string;',
      '  height?: number | string;',
      '  title?: string;',
      '}>(), {',
      '  size: undefined,',
      `  width: '${defaultWidth}',`,
      `  height: '${defaultHeight}',`,
      '  title: undefined',
      '});',
      '</script>',
      '',
      '<template>',
      `  <svg ${rootAttrStr} :width="size ?? width" :height="size ?? height" :role="title ? 'img' : undefined" :aria-hidden="title ? undefined : 'true'" v-bind="$attrs">`,
      '    <title v-if="title">{{ title }}</title>',
      renderedInner ? `    ${renderedInner}` : '',
      '  </svg>',
      '</template>',
      ''
    ].filter(Boolean).join('\n');
  }

  // html
  const existingClass = baseAttrs.find((a) => a.name === 'class')?.value;
  const mergedClass = existingClass
    ? `svgtidy-icon ${kebabName} ${existingClass}`
    : `svgtidy-icon ${kebabName}`;
  // Keep exactly one label: the author's own when present, otherwise the component name.
  const existingLabel = baseAttrs.find((a) => a.name === 'aria-label')?.value;
  const htmlAttrs = [
    ...baseAttrs.filter(
      (a) => a.name !== 'class' && a.name !== 'role' && a.name !== 'aria-hidden' && a.name !== 'aria-label'
    ),
    { name: 'width', value: defaultWidth },
    { name: 'height', value: defaultHeight },
    { name: 'class', value: mergedClass },
    { name: 'role', value: 'img' },
    { name: 'aria-label', value: existingLabel ?? componentName }
  ];
  const htmlAttrStr = htmlAttrs.map((a) => attrRenderer(a.name, a.value)).join(' ');
  const allInner = root.children.map((n) => serializeNode(n, attrRenderer)).join('');

  return `<svg ${htmlAttrStr}>${allInner}</svg>\n`;
}

export function generateComponentFromFile(svgFile, {
  framework,
  name,
  outFile
} = {}) {
  const resolved = path.resolve(svgFile);
  if (!fs.existsSync(resolved)) {
    throw new Error(`SVG file does not exist: ${svgFile}`);
  }
  const source = readSvgFile(resolved);
  const code = generateComponent(source, {
    framework,
    name,
    filePath: resolved
  });

  if (outFile) {
    const outResolved = path.resolve(outFile);
    fs.mkdirSync(path.dirname(outResolved), { recursive: true });
    fs.writeFileSync(outResolved, code, 'utf8');
    return { code, outPath: outResolved };
  }

  return { code, outPath: null };
}
