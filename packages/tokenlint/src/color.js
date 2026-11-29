const NAMED_COLORS = {
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  lime: [0, 255, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  cyan: [0, 255, 255, 1],
  aqua: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  fuchsia: [255, 0, 255, 1],
  silver: [192, 192, 192, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  maroon: [128, 0, 0, 1],
  olive: [128, 128, 0, 1],
  green: [0, 128, 0, 1],
  purple: [128, 0, 128, 1],
  teal: [0, 128, 128, 1],
  navy: [0, 0, 128, 1],
  orange: [255, 165, 0, 1],
  rebeccapurple: [102, 51, 153, 1],
  transparent: [0, 0, 0, 0]
};

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function parseAlpha(str) {
  if (str === undefined || str === null || str === '') return 1;
  const s = String(str).trim();
  if (s.endsWith('%')) {
    const num = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(num) ? clamp(num / 100, 0, 1) : null;
  }
  const num = Number.parseFloat(s);
  return Number.isFinite(num) ? clamp(num, 0, 1) : null;
}

function parseRgbChannel(str) {
  const s = String(str).trim();
  if (s.endsWith('%')) {
    const num = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(num) ? clamp((num / 100) * 255, 0, 255) : null;
  }
  const num = Number.parseFloat(s);
  return Number.isFinite(num) ? clamp(num, 0, 255) : null;
}

function parseHueDegrees(str) {
  const s = String(str).trim().toLowerCase();
  let deg;
  if (s.endsWith('turn')) {
    deg = Number.parseFloat(s.slice(0, -4)) * 360;
  } else if (s.endsWith('rad')) {
    deg = (Number.parseFloat(s.slice(0, -3)) * 180) / Math.PI;
  } else if (s.endsWith('grad')) {
    deg = Number.parseFloat(s.slice(0, -4)) * 0.9;
  } else if (s.endsWith('deg')) {
    deg = Number.parseFloat(s.slice(0, -3));
  } else {
    deg = Number.parseFloat(s);
  }
  if (!Number.isFinite(deg)) return null;
  return ((deg % 360) + 360) % 360;
}

function hslToRgb(h, sPct, lPct) {
  const s = clamp(sPct, 0, 100) / 100;
  const l = clamp(lPct, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) {
    r1 = c; g1 = x; b1 = 0;
  } else if (h < 120) {
    r1 = x; g1 = c; b1 = 0;
  } else if (h < 180) {
    r1 = 0; g1 = c; b1 = x;
  } else if (h < 240) {
    r1 = 0; g1 = x; b1 = c;
  } else if (h < 300) {
    r1 = x; g1 = 0; b1 = c;
  } else {
    r1 = c; g1 = 0; b1 = x;
  }
  return {
    r: (r1 + m) * 255,
    g: (g1 + m) * 255,
    b: (b1 + m) * 255
  };
}

export function parseColor(input) {
  if (!input) return null;
  if (typeof input === 'object' && Number.isFinite(input.r)) {
    return {
      r: clamp(input.r, 0, 255),
      g: clamp(input.g, 0, 255),
      b: clamp(input.b, 0, 255),
      a: input.a === undefined ? 1 : clamp(input.a, 0, 1)
    };
  }
  const raw = String(input).trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  if (Object.hasOwn(NAMED_COLORS, lower)) {
    const [r, g, b, a] = NAMED_COLORS[lower];
    return { r, g, b, a };
  }

  if (lower.startsWith('#')) {
    const hex = lower.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return {
        r: Number.parseInt(hex[0] + hex[0], 16),
        g: Number.parseInt(hex[1] + hex[1], 16),
        b: Number.parseInt(hex[2] + hex[2], 16),
        a: 1
      };
    }
    if (/^[0-9a-f]{4}$/.test(hex)) {
      return {
        r: Number.parseInt(hex[0] + hex[0], 16),
        g: Number.parseInt(hex[1] + hex[1], 16),
        b: Number.parseInt(hex[2] + hex[2], 16),
        a: Number.parseInt(hex[3] + hex[3], 16) / 255
      };
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
        a: 1
      };
    }
    if (/^[0-9a-f]{8}$/.test(hex)) {
      return {
        r: Number.parseInt(hex.slice(0, 2), 16),
        g: Number.parseInt(hex.slice(2, 4), 16),
        b: Number.parseInt(hex.slice(4, 6), 16),
        a: Number.parseInt(hex.slice(6, 8), 16) / 255
      };
    }
    return null;
  }

  const rgbMatch = lower.match(/^rgba?\(\s*([^)]+)\s*\)$/);
  if (rgbMatch) {
    const body = rgbMatch[1];
    let channels;
    let alphaPart;
    if (body.includes(',')) {
      const parts = body.split(',').map((p) => p.trim());
      if (parts.length < 3 || parts.length > 4) return null;
      channels = parts.slice(0, 3);
      alphaPart = parts[3];
    } else {
      const slashParts = body.split('/');
      if (slashParts.length > 2) return null;
      channels = slashParts[0].trim().split(/\s+/);
      if (channels.length !== 3) return null;
      alphaPart = slashParts[1];
    }
    const r = parseRgbChannel(channels[0]);
    const g = parseRgbChannel(channels[1]);
    const b = parseRgbChannel(channels[2]);
    const a = parseAlpha(alphaPart);
    if (r === null || g === null || b === null || a === null) return null;
    return { r, g, b, a };
  }

  const hslMatch = lower.match(/^hsla?\(\s*([^)]+)\s*\)$/);
  if (hslMatch) {
    const body = hslMatch[1];
    let channels;
    let alphaPart;
    if (body.includes(',')) {
      const parts = body.split(',').map((p) => p.trim());
      if (parts.length < 3 || parts.length > 4) return null;
      channels = parts.slice(0, 3);
      alphaPart = parts[3];
    } else {
      const slashParts = body.split('/');
      if (slashParts.length > 2) return null;
      channels = slashParts[0].trim().split(/\s+/);
      if (channels.length !== 3) return null;
      alphaPart = slashParts[1];
    }
    const h = parseHueDegrees(channels[0]);
    if (h === null || !channels[1].endsWith('%') || !channels[2].endsWith('%')) return null;
    const s = Number.parseFloat(channels[1].slice(0, -1));
    const l = Number.parseFloat(channels[2].slice(0, -1));
    const a = parseAlpha(alphaPart);
    if (!Number.isFinite(s) || !Number.isFinite(l) || a === null) return null;
    const rgb = hslToRgb(h, s, l);
    return { ...rgb, a };
  }

  return null;
}

export function compositeOver(fg, bg) {
  const alpha = fg.a === undefined ? 1 : clamp(fg.a, 0, 1);
  if (alpha >= 1) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1
  };
}

export function linearizeChannel(channel255) {
  const c = clamp(channel255, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(colorInput) {
  const c = parseColor(colorInput);
  if (!c) return null;
  const r = linearizeChannel(c.r);
  const g = linearizeChannel(c.g);
  const b = linearizeChannel(c.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function rgbToHex(colorInput) {
  const c = parseColor(colorInput);
  if (!c) return null;
  const toHex = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;
}

export function contrastRatio(fgInput, bgInput) {
  const fgRaw = parseColor(fgInput);
  const bgRaw = parseColor(bgInput);
  if (!fgRaw || !bgRaw) return null;
  const bg = bgRaw.a < 1 ? compositeOver(bgRaw, { r: 255, g: 255, b: 255, a: 1 }) : bgRaw;
  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function evaluateWcag(fgInput, bgInput, size = 'normal') {
  const fgRaw = parseColor(fgInput);
  const bgRaw = parseColor(bgInput);
  if (!fgRaw || !bgRaw) return null;
  const bg = bgRaw.a < 1 ? compositeOver(bgRaw, { r: 255, g: 255, b: 255, a: 1 }) : bgRaw;
  const fg = fgRaw.a < 1 ? compositeOver(fgRaw, bg) : fgRaw;
  const fgLuminance = relativeLuminance(fg);
  const bgLuminance = relativeLuminance(bg);
  const ratio = (Math.max(fgLuminance, bgLuminance) + 0.05) / (Math.min(fgLuminance, bgLuminance) + 0.05);
  const normalizedSize = size === 'large' ? 'large' : 'normal';
  const threshold = normalizedSize === 'large' ? 3.0 : 4.5;
  const aaaThreshold = normalizedSize === 'large' ? 4.5 : 7.0;
  return {
    ratio,
    roundedRatio: Math.round(ratio * 100) / 100,
    size: normalizedSize,
    threshold,
    aaaThreshold,
    aa: ratio >= threshold,
    aaa: ratio >= aaaThreshold,
    fgHex: rgbToHex(fg),
    bgHex: rgbToHex(bg),
    fgLuminance: Math.round(fgLuminance * 10000) / 10000,
    bgLuminance: Math.round(bgLuminance * 10000) / 10000
  };
}
