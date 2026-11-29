import fs from 'node:fs';
import path from 'node:path';
import { parseColor, evaluateWcag, rgbToHex } from './color.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'coverage',
  '.cache',
  '.turbo',
  '.wrangler'
]);

const COMPONENT_EXTS = new Set(['.html', '.jsx', '.tsx', '.svelte', '.vue']);
const TAILWIND_CONFIG_NAMES = new Set([
  'tailwind.config.js',
  'tailwind.config.mjs',
  'tailwind.config.cjs',
  'tailwind.config.ts'
]);
const TOKENS_JSON_NAMES = new Set(['tokens.json', 'design-tokens.json']);

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLoc(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const lineIdx = Math.max(0, hi);
  return {
    line: lineIdx + 1,
    column: offset - lineStarts[lineIdx] + 1
  };
}

function preserveNewlinesBlank(str) {
  return str.replace(/[^\n]/g, ' ');
}

function toPosixRel(rootDir, fullPath) {
  const rel = path.relative(rootDir, fullPath);
  return rel ? rel.split(path.sep).join('/') : path.basename(fullPath);
}

function walkProjectFiles(rootDir) {
  const files = [];
  const stat = fs.statSync(rootDir);
  if (stat.isFile()) {
    return [rootDir];
  }

  function visit(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          visit(path.join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (
        ext === '.css' ||
        COMPONENT_EXTS.has(ext) ||
        TAILWIND_CONFIG_NAMES.has(entry.name) ||
        TOKENS_JSON_NAMES.has(entry.name)
      ) {
        files.push(path.join(dir, entry.name));
      }
    }
  }

  visit(rootDir);
  return files;
}

function isDarkSelectorStack(selectors) {
  for (const raw of selectors) {
    const sel = raw.trim();
    if (/prefers-color-scheme\s*:\s*dark/i.test(sel)) return true;
    if (/\[data-(?:theme|mode|color-mode)\s*=\s*["']?dark["']?\]/i.test(sel)) return true;
    if (/(?:^|[\s,:>+~])\.dark(?:$|[\s,:>+~.[])/i.test(sel)) return true;
  }
  return false;
}

function classifyLightSelectorStack(selectors) {
  if (selectors.length === 0) return { isLight: false, isRoot: false };
  for (const raw of selectors) {
    const sel = raw.trim();
    if (sel.startsWith('@media') && !/prefers-color-scheme\s*:\s*light/i.test(sel)) {
      return { isLight: false, isRoot: false };
    }
  }
  const leaf = selectors[selectors.length - 1].trim();
  if (/^@theme\b/i.test(leaf)) {
    return { isLight: true, isRoot: false };
  }
  const parts = leaf.split(',').map((s) => s.trim());
  const matchesRoot = parts.some(
    (p) =>
      p === ':root' ||
      p === ':host' ||
      p === 'html' ||
      /^\[data-(?:theme|mode|color-mode)\s*=\s*["']?light["']?\]$/i.test(p) ||
      p === '.light'
  );
  return { isLight: matchesRoot, isRoot: matchesRoot };
}

function parseVarCalls(text, baseOffset, lineStarts, relPath) {
  const refs = [];
  const varStartRe = /(?<![A-Za-z0-9_-])var\(/gi;
  let i = 0;

  while (i < text.length) {
    varStartRe.lastIndex = i;
    const match = varStartRe.exec(text);
    if (!match) break;

    const callStart = match.index;
    const openParenIdx = callStart + match[0].length - 1;
    let depth = 1;
    let inQuote = null;
    let firstCommaIdx = -1;
    let closeParenIdx = -1;

    for (let j = openParenIdx + 1; j < text.length; j += 1) {
      const ch = text[j];
      const prev = text[j - 1];
      if (inQuote) {
        if (ch === inQuote && prev !== '\\') {
          inQuote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        continue;
      }
      if (ch === '(') {
        depth += 1;
        continue;
      }
      if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          closeParenIdx = j;
          break;
        }
        continue;
      }
      if (ch === ',' && depth === 1 && firstCommaIdx === -1) {
        firstCommaIdx = j;
      }
    }

    if (closeParenIdx === -1) {
      i = openParenIdx + 1;
      continue;
    }

    const nameSlice = firstCommaIdx === -1
      ? text.slice(openParenIdx + 1, closeParenIdx)
      : text.slice(openParenIdx + 1, firstCommaIdx);
    const name = nameSlice.trim();

    if (/^--[A-Za-z0-9_-]+$/.test(name)) {
      const hasFallback = firstCommaIdx !== -1;
      const rawFallback = hasFallback ? text.slice(firstCommaIdx + 1, closeParenIdx) : null;
      const fallback = hasFallback ? rawFallback.trim() : null;
      const fallbackRefs = hasFallback && rawFallback
        ? parseVarCalls(rawFallback, baseOffset + firstCommaIdx + 1, lineStarts, relPath)
        : [];
      const loc = lineStarts ? offsetToLoc(lineStarts, baseOffset + callStart) : { line: 1, column: 1 };
      refs.push({
        name,
        hasFallback,
        fallback,
        fallbackRefs,
        file: relPath,
        line: loc.line,
        column: loc.column,
        start: callStart,
        end: closeParenIdx + 1
      });
      i = closeParenIdx + 1;
    } else {
      i = openParenIdx + 1;
    }
  }

  return refs;
}

function extractVarRefsFromText(text, baseOffset, lineStarts, relPath, outRefs) {
  const parsed = parseVarCalls(text, baseOffset, lineStarts, relPath);
  for (const ref of parsed) {
    outRefs.push(ref);
  }
}

function collectUnresolvedVarRefs(refs, declaredTokens, outIssues) {
  for (const ref of refs) {
    if (declaredTokens.has(ref.name)) {
      continue;
    }
    if (!ref.hasFallback || !ref.fallback) {
      outIssues.push({
        rule: 'undefined-token',
        severity: 'error',
        token: ref.name,
        file: ref.file,
        line: ref.line,
        column: ref.column,
        message: `Undefined CSS custom property reference var(${ref.name}) has no matching declaration`
      });
      continue;
    }
    if (ref.fallbackRefs.length > 0) {
      collectUnresolvedVarRefs(ref.fallbackRefs, declaredTokens, outIssues);
    }
  }
}

function findHardcodedColorsInCssValue(value, valueOffset, lineStarts, relPath, propName, outHardcoded) {
  const cleaned = value.replace(/url\([^)]*\)/gi, (m) => preserveNewlinesBlank(m));

  const funcRe = /\b(?:rgba?|hsla?)\(\s*[^)]+\)/gi;
  const occupiedRanges = [];
  let match;
  while ((match = funcRe.exec(cleaned)) !== null) {
    const literal = match[0];
    occupiedRanges.push([match.index, match.index + literal.length]);
    if (/var\s*\(/i.test(literal)) continue;
    if (parseColor(literal)) {
      const loc = offsetToLoc(lineStarts, valueOffset + match.index);
      outHardcoded.push({
        literal,
        property: propName,
        file: relPath,
        line: loc.line,
        column: loc.column
      });
    }
  }

  const hexRe = /(?<![&A-Za-z0-9_-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F_a-zA-Z-])/g;
  while ((match = hexRe.exec(cleaned)) !== null) {
    const idx = match.index;
    const insideFunc = occupiedRanges.some(([s, e]) => idx >= s && idx < e);
    if (insideFunc) continue;
    const literal = match[0];
    if (parseColor(literal)) {
      const loc = offsetToLoc(lineStarts, valueOffset + idx);
      outHardcoded.push({
        literal,
        property: propName,
        file: relPath,
        line: loc.line,
        column: loc.column
      });
    }
  }
}

function parseCssSegment(content, baseOffset, fullLineStarts, relPath, state) {
  const commentRe = /\/\*[\s\S]*?\*\//g;
  let cm;
  while ((cm = commentRe.exec(content)) !== null) {
    const commentText = cm[0];
    const commentOffset = baseOffset + cm.index;
    const pairRe = /@pair\s*:?\s*(--[A-Za-z0-9_-]+)\s*(?:on|vs|\/|,|\s+)\s*(--[A-Za-z0-9_-]+)(?:\s+\(?(large|normal)\)?)?/gi;
    let pm;
    while ((pm = pairRe.exec(commentText)) !== null) {
      const loc = offsetToLoc(fullLineStarts, commentOffset + pm.index);
      state.explicitPairs.push({
        fg: pm[1],
        bg: pm[2],
        size: pm[3] ? pm[3].toLowerCase() : 'normal',
        source: `${relPath}:${loc.line}`
      });
    }
  }

  const stripped = content.replace(commentRe, (m) => preserveNewlinesBlank(m));
  const selectorStack = [];
  let tokenStart = 0;
  let inQuote = null;
  let parenDepth = 0;

  function processDeclaration(startIdx, endIdx) {
    if (selectorStack.length === 0) return;
    const rawStmt = stripped.slice(startIdx, endIdx);
    const trimmed = rawStmt.trim();
    if (!trimmed || trimmed.startsWith('@')) return;
    const colonIdx = rawStmt.indexOf(':');
    if (colonIdx === -1) return;

    const rawProp = rawStmt.slice(0, colonIdx);
    const prop = rawProp.trim();
    if (!prop || /[\s{}()]/.test(prop)) return;

    const rawVal = rawStmt.slice(colonIdx + 1);
    const valLeadingSpaces = rawVal.length - rawVal.trimStart().length;
    const valueOffset = baseOffset + startIdx + colonIdx + 1 + valLeadingSpaces;
    const propLeadingSpaces = rawProp.length - rawProp.trimStart().length;
    const propOffset = baseOffset + startIdx + propLeadingSpaces;
    const value = rawVal.trim().replace(/\s*!important\s*$/i, '').trim();

    extractVarRefsFromText(rawVal, baseOffset + startIdx + colonIdx + 1, fullLineStarts, relPath, state.varReferences);

    const activeSelectors = selectorStack.map((s) => s.selector);
    if (prop.startsWith('--')) {
      const loc = offsetToLoc(fullLineStarts, propOffset);
      state.declaredTokens.add(prop);
      if (isDarkSelectorStack(activeSelectors)) {
        state.darkTokens.set(prop, {
          name: prop,
          rawValue: value,
          file: relPath,
          line: loc.line,
          column: loc.column
        });
      } else {
        const { isLight, isRoot } = classifyLightSelectorStack(activeSelectors);
        if (isLight) {
          const prev = state.lightTokens.get(prop);
          state.lightTokens.set(prop, {
            name: prop,
            rawValue: value,
            file: relPath,
            line: loc.line,
            column: loc.column,
            fromRoot: Boolean(isRoot || (prev && prev.fromRoot))
          });
        }
      }
    } else {
      const topLeaf = activeSelectors[activeSelectors.length - 1] || '';
      if (!/^@theme\b/i.test(topLeaf.trim())) {
        findHardcodedColorsInCssValue(value, valueOffset, fullLineStarts, relPath, prop, state.hardcodedColors);
      }
    }
  }

  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    const prev = i > 0 ? stripped[i - 1] : '';
    if (inQuote) {
      if (ch === inQuote && prev !== '\\') {
        inQuote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      continue;
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
      continue;
    }
    if (parenDepth > 0) continue;

    if (ch === '{') {
      const selector = stripped.slice(tokenStart, i).trim();
      selectorStack.push({ selector });
      tokenStart = i + 1;
    } else if (ch === ';') {
      processDeclaration(tokenStart, i);
      tokenStart = i + 1;
    } else if (ch === '}') {
      processDeclaration(tokenStart, i);
      selectorStack.pop();
      tokenStart = i + 1;
    }
  }
}

function stripJsAndHtmlComments(source) {
  let out = source.replace(/<!--[\s\S]*?-->/g, (m) => preserveNewlinesBlank(m));
  let res = '';
  let i = 0;
  let inQuote = null;
  while (i < out.length) {
    const ch = out[i];
    const next = i + 1 < out.length ? out[i + 1] : '';
    const prev = i > 0 ? out[i - 1] : '';

    if (inQuote) {
      res += ch;
      if (ch === inQuote && prev !== '\\') {
        inQuote = null;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inQuote = ch;
      res += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = out.indexOf('*/', i + 2);
      if (end === -1) {
        res += preserveNewlinesBlank(out.slice(i));
        break;
      }
      res += preserveNewlinesBlank(out.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    if (ch === '/' && next === '/' && prev !== ':') {
      const nl = out.indexOf('\n', i + 2);
      if (nl === -1) {
        res += ' '.repeat(out.length - i);
        break;
      }
      res += ' '.repeat(nl - i);
      i = nl;
      continue;
    }

    res += ch;
    i += 1;
  }
  return res;
}

function parseComponentFile(content, relPath, state) {
  const lineStarts = buildLineStarts(content);
  let withoutStyles = content;

  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let sm;
  while ((sm = styleRe.exec(content)) !== null) {
    const fullMatch = sm[0];
    const inner = sm[1];
    const openTagLen = fullMatch.indexOf(inner);
    const innerOffset = sm.index + openTagLen;
    parseCssSegment(inner, innerOffset, lineStarts, relPath, state);
    withoutStyles =
      withoutStyles.slice(0, sm.index) +
      preserveNewlinesBlank(fullMatch) +
      withoutStyles.slice(sm.index + fullMatch.length);
  }

  const cleaned = stripJsAndHtmlComments(withoutStyles);

  const inlineDeclSpans = [];
  const inlinePropRe = /(--[A-Za-z0-9_-]+)\s*:\s*([^;,"'}\n]+)/g;
  let dm;
  while ((dm = inlinePropRe.exec(cleaned)) !== null) {
    state.declaredTokens.add(dm[1]);
    inlineDeclSpans.push([dm.index, dm.index + dm[0].length]);
  }

  extractVarRefsFromText(cleaned, 0, lineStarts, relPath, state.varReferences);

  const occupied = [...inlineDeclSpans];
  const urlRe = /url\([^)]*\)/gi;
  let um;
  while ((um = urlRe.exec(cleaned)) !== null) {
    occupied.push([um.index, um.index + um[0].length]);
  }

  const funcRe = /\b(?:rgba?|hsla?)\(\s*[^)]+\)/gi;
  let fm;
  while ((fm = funcRe.exec(cleaned)) !== null) {
    const idx = fm.index;
    const literal = fm[0];
    if (occupied.some(([s, e]) => idx >= s && idx < e)) continue;
    occupied.push([idx, idx + literal.length]);
    if (/var\s*\(/i.test(literal)) continue;
    if (parseColor(literal)) {
      const loc = offsetToLoc(lineStarts, idx);
      state.hardcodedColors.push({
        literal,
        property: 'component',
        file: relPath,
        line: loc.line,
        column: loc.column
      });
    }
  }

  const hexRe = /(?<![&A-Za-z0-9_-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F_a-zA-Z-])/g;
  let hm;
  while ((hm = hexRe.exec(cleaned)) !== null) {
    const idx = hm.index;
    if (occupied.some(([s, e]) => idx >= s && idx < e)) continue;
    const prefix = cleaned.slice(Math.max(0, idx - 30), idx);
    if (/\b(?:href|id|to|xlink:href)\s*=\s*["']$/i.test(prefix)) continue;
    const literal = hm[0];
    if (parseColor(literal)) {
      const loc = offsetToLoc(lineStarts, idx);
      state.hardcodedColors.push({
        literal,
        property: 'component',
        file: relPath,
        line: loc.line,
        column: loc.column
      });
    }
  }
}

function parseTailwindConfigFile(content, relPath, state) {
  const lineStarts = buildLineStarts(content);
  const cleaned = stripJsAndHtmlComments(content);
  extractVarRefsFromText(cleaned, 0, lineStarts, relPath, state.varReferences);

  const colorsBlockRe = /\bcolors\s*:\s*\{/g;
  let cm;
  while ((cm = colorsBlockRe.exec(cleaned)) !== null) {
    const openBraceIdx = cleaned.indexOf('{', cm.index);
    if (openBraceIdx === -1) continue;
    let depth = 1;
    let endIdx = openBraceIdx + 1;
    while (endIdx < cleaned.length && depth > 0) {
      if (cleaned[endIdx] === '{') depth += 1;
      else if (cleaned[endIdx] === '}') depth -= 1;
      endIdx += 1;
    }
    const block = cleaned.slice(openBraceIdx + 1, endIdx - 1);
    parseTailwindColorObject(block, [], openBraceIdx + 1, lineStarts, relPath, state);
  }
}

function parseTailwindColorObject(block, prefixParts, baseOffset, lineStarts, relPath, state) {
  let i = 0;
  while (i < block.length) {
    const rest = block.slice(i);
    const keyMatch = rest.match(/^\s*(?:["']([^"']+)["']|([A-Za-z0-9_-]+))\s*:/);
    if (!keyMatch) {
      const nextComma = rest.indexOf(',');
      if (nextComma === -1) break;
      i += nextComma + 1;
      continue;
    }
    const key = keyMatch[1] || keyMatch[2];
    const afterColonIdx = i + keyMatch[0].length;
    let j = afterColonIdx;
    while (j < block.length && /\s/.test(block[j])) j += 1;

    if (block[j] === '{') {
      let depth = 1;
      let k = j + 1;
      while (k < block.length && depth > 0) {
        if (block[k] === '{') depth += 1;
        else if (block[k] === '}') depth -= 1;
        k += 1;
      }
      parseTailwindColorObject(
        block.slice(j + 1, k - 1),
        [...prefixParts, key],
        baseOffset + j + 1,
        lineStarts,
        relPath,
        state
      );
      i = k;
      while (i < block.length && (/\s/.test(block[i]) || block[i] === ',')) i += 1;
    } else if (block[j] === '"' || block[j] === "'") {
      const q = block[j];
      let k = j + 1;
      while (k < block.length && block[k] !== q) k += 1;
      const val = block.slice(j + 1, k).trim();
      const parts = key === 'DEFAULT' ? prefixParts : [...prefixParts, key];
      if (parts.length > 0) {
        const tokenName = `--color-${parts.join('-')}`;
        const loc = offsetToLoc(lineStarts, baseOffset + j);
        state.declaredTokens.add(tokenName);
        if (!state.lightTokens.has(tokenName)) {
          state.lightTokens.set(tokenName, {
            name: tokenName,
            rawValue: val,
            file: relPath,
            line: loc.line,
            column: loc.column,
            fromRoot: false
          });
        }
      }
      i = k + 1;
      while (i < block.length && (/\s/.test(block[i]) || block[i] === ',')) i += 1;
    } else {
      const nextComma = block.indexOf(',', j);
      if (nextComma === -1) break;
      i = nextComma + 1;
    }
  }
}

function normalizeTokenName(rawKey) {
  return rawKey.startsWith('--') ? rawKey : `--${rawKey}`;
}

function parseTokensJsonFile(content, relPath, state) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;

  if (Array.isArray(parsed.pairs)) {
    for (const p of parsed.pairs) {
      if (Array.isArray(p) && p.length >= 2) {
        state.explicitPairs.push({
          fg: normalizeTokenName(String(p[0])),
          bg: normalizeTokenName(String(p[1])),
          size: p[2] === 'large' ? 'large' : 'normal',
          source: relPath
        });
      } else if (p && typeof p === 'object' && p.fg && p.bg) {
        state.explicitPairs.push({
          fg: normalizeTokenName(String(p.fg)),
          bg: normalizeTokenName(String(p.bg)),
          size: p.size === 'large' || p.large === true ? 'large' : 'normal',
          source: relPath
        });
      }
    }
  }

  if (parsed.light && typeof parsed.light === 'object') {
    for (const [k, v] of Object.entries(parsed.light)) {
      if (typeof v === 'string') {
        const name = normalizeTokenName(k);
        state.declaredTokens.add(name);
        state.lightTokens.set(name, {
          name,
          rawValue: v,
          file: relPath,
          line: 1,
          column: 1,
          fromRoot: true
        });
      }
    }
  }

  if (parsed.dark && typeof parsed.dark === 'object') {
    for (const [k, v] of Object.entries(parsed.dark)) {
      if (typeof v === 'string') {
        const name = normalizeTokenName(k);
        state.declaredTokens.add(name);
        state.darkTokens.set(name, {
          name,
          rawValue: v,
          file: relPath,
          line: 1,
          column: 1
        });
      }
    }
  }

  function walkTokenTree(node, pathParts) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    const val = node.$value ?? node.value;
    if (typeof val === 'string') {
      const rawName = pathParts.length === 1 && pathParts[0].startsWith('--')
        ? pathParts[0]
        : `--${pathParts.join('-')}`;
      state.declaredTokens.add(rawName);
      if (!state.lightTokens.has(rawName)) {
        state.lightTokens.set(rawName, {
          name: rawName,
          rawValue: val,
          file: relPath,
          line: 1,
          column: 1,
          fromRoot: true
        });
      }
      const darkVal = node.dark ?? node.$extensions?.mode?.dark;
      if (typeof darkVal === 'string' && !state.darkTokens.has(rawName)) {
        state.darkTokens.set(rawName, {
          name: rawName,
          rawValue: darkVal,
          file: relPath,
          line: 1,
          column: 1
        });
      }
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'pairs' || k === 'light' || k === 'dark' || k.startsWith('$')) continue;
      walkTokenTree(v, [...pathParts, k]);
    }
  }

  walkTokenTree(parsed, []);
}

function resolveTokenValue(name, mode, lightTokens, darkTokens, visited = new Set()) {
  if (visited.has(name) || visited.size > 12) return null;
  visited.add(name);
  const entry =
    mode === 'dark'
      ? darkTokens.get(name) ?? lightTokens.get(name)
      : lightTokens.get(name);
  if (!entry) return null;

  function resolveExpr(expr) {
    const refs = parseVarCalls(expr, 0, null, null);
    if (refs.length === 0) return expr;
    let out = '';
    let cursor = 0;
    for (const ref of refs) {
      out += expr.slice(cursor, ref.start);
      const sub = resolveTokenValue(ref.name, mode, lightTokens, darkTokens, new Set(visited));
      if (sub !== null) {
        out += sub;
      } else if (ref.hasFallback && ref.fallback) {
        out += resolveExpr(ref.fallback);
      } else {
        out += expr.slice(ref.start, ref.end);
      }
      cursor = ref.end;
    }
    out += expr.slice(cursor);
    return out;
  }

  return resolveExpr(entry.rawValue).trim();
}

function extractFgSuffix(name) {
  const m = name.match(/^--(?:color-)?(?:fg|foreground|text)(?:-on)?(?:-(.*))?$/i);
  if (!m) return null;
  return (m[1] || '').toLowerCase();
}

function extractBgSuffix(name) {
  const m = name.match(/^--(?:color-)?(?:bg|background|surface)(?:-(.*))?$/i);
  if (!m) return null;
  return (m[1] || '').toLowerCase();
}

const DEFAULT_SUFFIXES = new Set(['', 'primary', 'default', 'base', 'main', 'page', 'canvas', 'body']);

function discoverTokenPairs(colorTokenNames, explicitPairs) {
  const pairMap = new Map();

  for (const ep of explicitPairs) {
    const key = `${ep.fg}|${ep.bg}`;
    pairMap.set(key, {
      fg: ep.fg,
      bg: ep.bg,
      size: ep.size || 'normal',
      source: ep.source || 'explicit'
    });
  }

  const fgEntries = [];
  const bgEntries = [];
  for (const name of colorTokenNames) {
    const fgSuf = extractFgSuffix(name);
    if (fgSuf !== null) fgEntries.push({ name, suffix: fgSuf });
    const bgSuf = extractBgSuffix(name);
    if (bgSuf !== null) bgEntries.push({ name, suffix: bgSuf });
  }

  const matchedFg = new Set();
  const matchedBg = new Set();

  for (const fg of fgEntries) {
    for (const bg of bgEntries) {
      if (fg.suffix === bg.suffix) {
        matchedFg.add(fg.name);
        matchedBg.add(bg.name);
        const key = `${fg.name}|${bg.name}`;
        if (!pairMap.has(key)) {
          pairMap.set(key, { fg: fg.name, bg: bg.name, size: 'normal', source: 'auto' });
        }
      }
    }
  }

  const defaultBgs = bgEntries.filter((b) => DEFAULT_SUFFIXES.has(b.suffix));
  const fallbackBgs = defaultBgs.length > 0 ? defaultBgs : bgEntries.length === 1 ? bgEntries : [];

  for (const fg of fgEntries) {
    if (matchedFg.has(fg.name)) continue;
    for (const bg of fallbackBgs) {
      const key = `${fg.name}|${bg.name}`;
      if (!pairMap.has(key)) {
        pairMap.set(key, { fg: fg.name, bg: bg.name, size: 'normal', source: 'auto' });
      }
    }
  }

  const defaultFgs = fgEntries.filter((f) => DEFAULT_SUFFIXES.has(f.suffix));
  const fallbackFgs = defaultFgs.length > 0 ? defaultFgs : fgEntries.length === 1 ? fgEntries : [];

  for (const bg of bgEntries) {
    if (matchedBg.has(bg.name)) continue;
    for (const fg of fallbackFgs) {
      const key = `${fg.name}|${bg.name}`;
      if (!pairMap.has(key)) {
        pairMap.set(key, { fg: fg.name, bg: bg.name, size: 'normal', source: 'auto' });
      }
    }
  }

  return Array.from(pairMap.values());
}

export function auditDirectory(targetDir) {
  const absDir = path.resolve(targetDir);
  if (!fs.existsSync(absDir)) {
    throw new Error(`Target path does not exist: ${absDir}`);
  }

  const state = {
    declaredTokens: new Set(),
    lightTokens: new Map(),
    darkTokens: new Map(),
    varReferences: [],
    hardcodedColors: [],
    explicitPairs: []
  };

  const files = walkProjectFiles(absDir);
  for (const filePath of files) {
    const relPath = toPosixRel(absDir, filePath);
    const baseName = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const content = fs.readFileSync(filePath, 'utf8');

    if (TOKENS_JSON_NAMES.has(baseName)) {
      parseTokensJsonFile(content, relPath, state);
    } else if (TAILWIND_CONFIG_NAMES.has(baseName)) {
      parseTailwindConfigFile(content, relPath, state);
    } else if (ext === '.css') {
      const lineStarts = buildLineStarts(content);
      parseCssSegment(content, 0, lineStarts, relPath, state);
    } else if (COMPONENT_EXTS.has(ext)) {
      parseComponentFile(content, relPath, state);
    }
  }

  const issues = [];
  const swatches = [];
  const allTokenNames = new Set([...state.lightTokens.keys(), ...state.darkTokens.keys()]);
  const sortedNames = Array.from(allTokenNames).sort((a, b) => a.localeCompare(b));
  const colorTokenNames = new Set();

  for (const name of sortedNames) {
    const lightEntry = state.lightTokens.get(name) || null;
    const darkEntry = state.darkTokens.get(name) || null;
    const lightResolved = resolveTokenValue(name, 'light', state.lightTokens, state.darkTokens);
    const darkResolved = darkEntry
      ? resolveTokenValue(name, 'dark', state.lightTokens, state.darkTokens)
      : null;

    const lightColor = lightResolved ? parseColor(lightResolved) : null;
    const darkColor = darkResolved ? parseColor(darkResolved) : null;

    const isColor = Boolean((lightColor && lightColor.a > 0) || (darkColor && darkColor.a > 0));
    if (isColor) {
      colorTokenNames.add(name);
    }

    swatches.push({
      name,
      isColor,
      lightRaw: lightEntry ? lightEntry.rawValue : null,
      lightHex: lightColor && lightColor.a > 0 ? rgbToHex(lightColor) : null,
      darkRaw: darkEntry ? darkEntry.rawValue : null,
      darkHex: darkColor && darkColor.a > 0 ? rgbToHex(darkColor) : null,
      hasDarkOverride: Boolean(darkEntry),
      file: (lightEntry || darkEntry)?.file || null,
      line: (lightEntry || darkEntry)?.line || 1
    });

    if (lightEntry && lightEntry.fromRoot && lightColor && lightColor.a > 0 && !darkEntry) {
      issues.push({
        rule: 'missing-dark-token',
        severity: 'warning',
        token: name,
        file: lightEntry.file,
        line: lightEntry.line,
        column: lightEntry.column,
        message: `Color token ${name} (${rgbToHex(lightColor)}) in :root has no dark-mode counterpart`
      });
    }
  }

  for (const hc of state.hardcodedColors) {
    issues.push({
      rule: 'hardcoded-color',
      severity: 'warning',
      literal: hc.literal,
      file: hc.file,
      line: hc.line,
      column: hc.column,
      message: `Hardcoded color literal "${hc.literal}" bypasses design system --* tokens`
    });
  }

  collectUnresolvedVarRefs(state.varReferences, state.declaredTokens, issues);

  const candidatePairs = discoverTokenPairs(colorTokenNames, state.explicitPairs);
  const evaluatedPairs = [];
  const hasAnyDark = state.darkTokens.size > 0;

  for (const pair of candidatePairs) {
    const modesToCheck = hasAnyDark || state.darkTokens.has(pair.fg) || state.darkTokens.has(pair.bg)
      ? ['light', 'dark']
      : ['light'];

    for (const mode of modesToCheck) {
      const fgVal = resolveTokenValue(pair.fg, mode, state.lightTokens, state.darkTokens);
      const bgVal = resolveTokenValue(pair.bg, mode, state.lightTokens, state.darkTokens);
      if (!fgVal || !bgVal) continue;
      const wcag = evaluateWcag(fgVal, bgVal, pair.size);
      if (!wcag) continue;

      const fgSource =
        (mode === 'dark' ? state.darkTokens.get(pair.fg) : null) ||
        state.lightTokens.get(pair.fg);

      evaluatedPairs.push({
        fg: pair.fg,
        bg: pair.bg,
        mode,
        size: wcag.size,
        source: pair.source,
        fgHex: wcag.fgHex,
        bgHex: wcag.bgHex,
        ratio: wcag.roundedRatio,
        exactRatio: wcag.ratio,
        threshold: wcag.threshold,
        aa: wcag.aa,
        aaa: wcag.aaa
      });

      if (!wcag.aa) {
        issues.push({
          rule: 'contrast-fail',
          severity: 'error',
          fg: pair.fg,
          bg: pair.bg,
          mode,
          ratio: wcag.roundedRatio,
          threshold: wcag.threshold,
          file: fgSource ? fgSource.file : pair.source,
          line: fgSource ? fgSource.line : 1,
          column: fgSource ? fgSource.column : 1,
          message: `WCAG AA contrast fail (${mode}, ${wcag.size}): ${pair.fg} (${wcag.fgHex}) on ${pair.bg} (${wcag.bgHex}) is ${wcag.roundedRatio.toFixed(2)}:1 (requires ${wcag.threshold.toFixed(1)}:1)`
        });
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const rootColorSwatches = swatches.filter((s) => s.isColor && state.lightTokens.get(s.name)?.fromRoot);
  const darkCoveredCount = rootColorSwatches.filter((s) => s.hasDarkOverride).length;

  return {
    directory: absDir,
    filesScanned: files.length,
    summary: {
      declaredTokens: state.declaredTokens.size,
      colorTokens: colorTokenNames.size,
      rootColorTokens: rootColorSwatches.length,
      darkParityCount: darkCoveredCount,
      pairsChecked: evaluatedPairs.length,
      pairsFailed: evaluatedPairs.filter((p) => !p.aa).length,
      errors: errorCount,
      warnings: warningCount
    },
    swatches,
    pairs: evaluatedPairs,
    issues
  };
}
