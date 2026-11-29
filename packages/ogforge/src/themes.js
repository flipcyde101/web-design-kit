import fs from 'node:fs';
import path from 'node:path';

export const PRESETS = {
  github: { id: 'github', label: 'GitHub Social', width: 1280, height: 640 },
  og: { id: 'og', label: 'OpenGraph / X', width: 1200, height: 630 },
  hero: { id: 'hero', label: 'Hero Banner', width: 1600, height: 900 }
};

export const THEMES = {
  midnight: {
    id: 'midnight',
    label: 'Midnight',
    bgStart: '#080d1a',
    bgEnd: '#111c38',
    panelBg: '#0d1529',
    panelBorder: '#1e325c',
    grid: '#182647',
    accent: '#38bdf8',
    accentSoft: '#0c2d48',
    accentSecondary: '#818cf8',
    text: '#f8fafc',
    muted: '#94a3b8',
    cmdBg: '#060a14',
    cmdBorder: '#1e3a5f',
    cmdText: '#7dd3fc'
  },
  ember: {
    id: 'ember',
    label: 'Ember',
    bgStart: '#160b08',
    bgEnd: '#2b140e',
    panelBg: '#1d0f0b',
    panelBorder: '#4d261b',
    grid: '#2e1812',
    accent: '#fb923c',
    accentSoft: '#3b1c11',
    accentSecondary: '#f43f5e',
    text: '#fff7ed',
    muted: '#cbd5e1',
    cmdBg: '#0f0705',
    cmdBorder: '#57281a',
    cmdText: '#fdba74'
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    bgStart: '#061410',
    bgEnd: '#0d2b22',
    panelBg: '#091d17',
    panelBorder: '#194738',
    grid: '#123328',
    accent: '#34d399',
    accentSoft: '#0d3327',
    accentSecondary: '#2dd4bf',
    text: '#ecfdf5',
    muted: '#94a3b8',
    cmdBg: '#040d0a',
    cmdBorder: '#1b4d3e',
    cmdText: '#6ee7b7'
  },
  slate: {
    id: 'slate',
    label: 'Slate',
    bgStart: '#0b0f19',
    bgEnd: '#1e293b',
    panelBg: '#111827',
    panelBorder: '#334155',
    grid: '#1f2937',
    accent: '#a78bfa',
    accentSoft: '#231f42',
    accentSecondary: '#38bdf8',
    text: '#f1f5f9',
    muted: '#94a3b8',
    cmdBg: '#090d16',
    cmdBorder: '#334155',
    cmdText: '#c4b5fd'
  }
};

export function hexToRgb(hex) {
  const clean = String(hex).replace(/^#/, '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function sanitizeSlug(raw) {
  const unscoped = String(raw || '').trim().replace(/^@[^/]+\//, '');
  const slug = unscoped
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'project';
}

export function readProjectMeta(projectDir) {
  const resolvedDir = path.resolve(projectDir || '.');
  const pkgPath = path.join(resolvedDir, 'package.json');
  let pkg = {};
  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      pkg = {};
    }
  }

  const rawName = typeof pkg.name === 'string' && pkg.name.trim()
    ? pkg.name.trim()
    : path.basename(resolvedDir);
  const slug = sanitizeSlug(rawName);
  const description = typeof pkg.description === 'string' && pkg.description.trim()
    ? pkg.description.trim()
    : 'Fast, zero-dependency developer tooling';
  const version = typeof pkg.version === 'string' && pkg.version.trim()
    ? `v${pkg.version.trim().replace(/^v/i, '')}`
    : 'v0.1.0';

  let defaultCmd = `npx ${rawName}`;
  if (typeof pkg.bin === 'string') {
    defaultCmd = `npx ${slug}`;
  } else if (pkg.bin && typeof pkg.bin === 'object') {
    const firstBin = Object.keys(pkg.bin)[0];
    if (firstBin) defaultCmd = `npx ${firstBin}`;
  }

  return {
    projectDir: resolvedDir,
    rawName,
    slug,
    description,
    version,
    defaultCmd
  };
}

export function resolveCardOptions(projectDir = '.', overrides = {}) {
  const meta = readProjectMeta(projectDir);
  const presetKey = overrides.preset || 'github';
  const themeKey = overrides.theme || 'midnight';

  const preset = PRESETS[presetKey];
  if (!preset) {
    throw new Error(`Unknown preset "${presetKey}". Expected one of: ${Object.keys(PRESETS).join(', ')}`);
  }

  const theme = THEMES[themeKey];
  if (!theme) {
    throw new Error(`Unknown theme "${themeKey}". Expected one of: ${Object.keys(THEMES).join(', ')}`);
  }

  const title = (overrides.title ?? meta.rawName).trim() || meta.slug;
  const subtitle = (overrides.subtitle ?? meta.description).trim();
  const badge = (overrides.badge ?? meta.version).trim();
  const cmd = (overrides.cmd ?? meta.defaultCmd).trim();
  const name = meta.rawName ? meta.slug : sanitizeSlug(title);

  return {
    name,
    projectDir: meta.projectDir,
    preset,
    theme,
    width: preset.width,
    height: preset.height,
    title,
    subtitle,
    badge,
    cmd
  };
}

export function wrapText(text, maxChars = 46, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxChars));
        current = word.slice(maxChars);
      }
      if (lines.length === maxLines) {
        const prev = lines[maxLines - 1];
        lines[maxLines - 1] = prev.length > maxChars - 3
          ? `${prev.slice(0, Math.max(1, maxChars - 3))}...`
          : `${prev}...`;
        return lines;
      }
    }
  }

  if (current) {
    if (lines.length < maxLines) {
      lines.push(current);
    } else {
      const prev = lines[maxLines - 1];
      lines[maxLines - 1] = `${prev.slice(0, Math.max(1, maxChars - 3))}...`;
    }
  }
  return lines;
}
