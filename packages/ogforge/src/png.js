import zlib from 'node:zlib';
import { hexToRgb, wrapText } from './themes.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Clean 5x7 ASCII bitmap glyphs (each entry is 7 rows of 5 bits, MSB on left: 0..31)
const GLYPHS = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '"': [10, 10, 4, 0, 0, 0, 0],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '$': [4, 15, 20, 14, 5, 30, 4],
  '%': [24, 25, 2, 4, 8, 19, 3],
  '&': [12, 18, 20, 8, 21, 18, 13],
  "'": [4, 4, 2, 0, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '*': [0, 4, 21, 14, 21, 4, 0],
  '+': [0, 4, 4, 31, 4, 4, 0],
  ',': [0, 0, 0, 0, 6, 4, 8],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 6, 6],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [31, 2, 4, 6, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  ':': [0, 6, 6, 0, 6, 6, 0],
  ';': [0, 6, 6, 0, 6, 4, 8],
  '<': [2, 4, 8, 16, 8, 4, 2],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '>': [8, 4, 2, 1, 2, 4, 8],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '@': [14, 17, 23, 21, 23, 16, 14],
  'A': [14, 17, 17, 31, 17, 17, 17],
  'B': [30, 17, 17, 30, 17, 17, 30],
  'C': [14, 17, 16, 16, 16, 17, 14],
  'D': [30, 17, 17, 17, 17, 17, 30],
  'E': [31, 16, 16, 30, 16, 16, 31],
  'F': [31, 16, 16, 30, 16, 16, 16],
  'G': [14, 17, 16, 23, 17, 17, 15],
  'H': [17, 17, 17, 31, 17, 17, 17],
  'I': [14, 4, 4, 4, 4, 4, 14],
  'J': [7, 2, 2, 2, 2, 18, 12],
  'K': [17, 18, 20, 24, 20, 18, 17],
  'L': [16, 16, 16, 16, 16, 16, 31],
  'M': [17, 27, 21, 21, 17, 17, 17],
  'N': [17, 25, 21, 19, 17, 17, 17],
  'O': [14, 17, 17, 17, 17, 17, 14],
  'P': [30, 17, 17, 30, 16, 16, 16],
  'Q': [14, 17, 17, 17, 21, 18, 13],
  'R': [30, 17, 17, 30, 20, 18, 17],
  'S': [15, 16, 16, 14, 1, 1, 30],
  'T': [31, 4, 4, 4, 4, 4, 4],
  'U': [17, 17, 17, 17, 17, 17, 14],
  'V': [17, 17, 17, 17, 17, 10, 4],
  'W': [17, 17, 17, 21, 21, 27, 17],
  'X': [17, 17, 10, 4, 10, 17, 17],
  'Y': [17, 17, 10, 4, 4, 4, 4],
  'Z': [31, 1, 2, 4, 8, 16, 31],
  '[': [14, 8, 8, 8, 8, 8, 14],
  '\\': [16, 8, 8, 4, 2, 2, 1],
  ']': [14, 2, 2, 2, 2, 2, 14],
  '^': [4, 10, 17, 0, 0, 0, 0],
  '_': [0, 0, 0, 0, 0, 0, 31],
  '`': [8, 4, 2, 0, 0, 0, 0],
  'a': [0, 0, 14, 1, 15, 17, 15],
  'b': [16, 16, 30, 17, 17, 17, 30],
  'c': [0, 0, 14, 17, 16, 17, 14],
  'd': [1, 1, 15, 17, 17, 17, 15],
  'e': [0, 0, 14, 17, 31, 16, 14],
  'f': [6, 8, 30, 8, 8, 8, 8],
  'g': [0, 15, 17, 17, 15, 1, 14],
  'h': [16, 16, 30, 17, 17, 17, 17],
  'i': [4, 0, 12, 4, 4, 4, 14],
  'j': [2, 0, 6, 2, 2, 18, 12],
  'k': [16, 16, 18, 20, 24, 20, 18],
  'l': [12, 4, 4, 4, 4, 4, 14],
  'm': [0, 0, 26, 21, 21, 21, 17],
  'n': [0, 0, 30, 17, 17, 17, 17],
  'o': [0, 0, 14, 17, 17, 17, 14],
  'p': [0, 0, 30, 17, 30, 16, 16],
  'q': [0, 0, 15, 17, 15, 1, 1],
  'r': [0, 0, 22, 25, 16, 16, 16],
  's': [0, 0, 15, 16, 14, 1, 30],
  't': [8, 8, 30, 8, 8, 9, 6],
  'u': [0, 0, 17, 17, 17, 19, 13],
  'v': [0, 0, 17, 17, 17, 10, 4],
  'w': [0, 0, 17, 17, 21, 21, 10],
  'x': [0, 0, 17, 10, 4, 10, 17],
  'y': [0, 0, 17, 17, 15, 1, 14],
  'z': [0, 0, 31, 2, 4, 8, 31],
  '{': [2, 4, 4, 8, 4, 4, 2],
  '|': [4, 4, 4, 4, 4, 4, 4],
  '}': [8, 4, 4, 2, 4, 4, 8],
  '~': [0, 0, 8, 21, 2, 0, 0]
};

function crc32Chunk(typeBuf, dataBuf) {
  const initial = zlib.crc32(typeBuf);
  return zlib.crc32(dataBuf, initial) >>> 0;
}

function encodeChunk(typeAscii, dataBuf) {
  const typeBuf = Buffer.from(typeAscii, 'ascii');
  const out = Buffer.allocUnsafe(12 + dataBuf.length);
  out.writeUInt32BE(dataBuf.length, 0);
  typeBuf.copy(out, 4);
  dataBuf.copy(out, 8);
  out.writeUInt32BE(crc32Chunk(typeBuf, dataBuf), 8 + dataBuf.length);
  return out;
}

class PixelSurface {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.stride = width * 3 + 1;
    this.raw = Buffer.allocUnsafe(this.stride * height);
  }

  blendPixel(x, y, rgb, alpha = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || alpha <= 0) return;
    const idx = y * this.stride + 1 + x * 3;
    if (alpha >= 1) {
      this.raw[idx] = rgb[0];
      this.raw[idx + 1] = rgb[1];
      this.raw[idx + 2] = rgb[2];
      return;
    }
    const inv = 1 - alpha;
    this.raw[idx] = Math.round(this.raw[idx] * inv + rgb[0] * alpha);
    this.raw[idx + 1] = Math.round(this.raw[idx + 1] * inv + rgb[1] * alpha);
    this.raw[idx + 2] = Math.round(this.raw[idx + 2] * inv + rgb[2] * alpha);
  }

  fillBackgroundAndGrid(bgStart, bgEnd, gridRgb) {
    const { width, height, stride, raw } = this;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * stride;
      raw[rowOffset] = 0; // PNG filter 0 (None)
      const ty = height > 1 ? y / (height - 1) : 0;
      const isGridRow = y % 40 === 0;

      for (let x = 0; x < width; x++) {
        const tx = width > 1 ? x / (width - 1) : 0;
        const t = (tx * 0.55) + (ty * 0.45);
        let r = Math.round(bgStart[0] + (bgEnd[0] - bgStart[0]) * t);
        let g = Math.round(bgStart[1] + (bgEnd[1] - bgStart[1]) * t);
        let b = Math.round(bgStart[2] + (bgEnd[2] - bgStart[2]) * t);

        if (isGridRow || x % 40 === 0) {
          r = Math.round(r * 0.45 + gridRgb[0] * 0.55);
          g = Math.round(g * 0.45 + gridRgb[1] * 0.55);
          b = Math.round(b * 0.45 + gridRgb[2] * 0.55);
        }

        const idx = rowOffset + 1 + x * 3;
        raw[idx] = r;
        raw[idx + 1] = g;
        raw[idx + 2] = b;
      }
    }
  }

  fillRect(x, y, w, h, rgb, alpha = 1) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, rgb, alpha);
      }
    }
  }

  fillRoundedRect(x, y, w, h, radius, rgb, alpha = 1) {
    const r = Math.max(0, Math.min(Math.floor(radius), Math.floor(w / 2), Math.floor(h / 2)));
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));

    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        let inside = true;
        if (r > 0) {
          let dx = 0;
          let dy = 0;
          if (px < x + r) dx = (x + r) - px - 0.5;
          else if (px >= x + w - r) dx = px - (x + w - r) + 0.5;
          if (py < y + r) dy = (y + r) - py - 0.5;
          else if (py >= y + h - r) dy = py - (y + h - r) + 0.5;
          if (dx > 0 && dy > 0 && (dx * dx + dy * dy) > r2) inside = false;
        }
        if (inside) this.blendPixel(px, py, rgb, alpha);
      }
    }
  }

  strokeRoundedRect(x, y, w, h, radius, thickness, rgb, alpha = 1) {
    const rOuter = Math.max(0, Math.min(Math.floor(radius), Math.floor(w / 2), Math.floor(h / 2)));
    const rInner = Math.max(0, rOuter - thickness);
    const ro2 = rOuter * rOuter;
    const ri2 = rInner * rInner;
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    const ix0 = x + thickness;
    const iy0 = y + thickness;
    const iw = w - thickness * 2;
    const ih = h - thickness * 2;

    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        let inOuter = true;
        if (rOuter > 0) {
          let dx = 0;
          let dy = 0;
          if (px < x + rOuter) dx = (x + rOuter) - px - 0.5;
          else if (px >= x + w - rOuter) dx = px - (x + w - rOuter) + 0.5;
          if (py < y + rOuter) dy = (y + rOuter) - py - 0.5;
          else if (py >= y + h - rOuter) dy = py - (y + h - rOuter) + 0.5;
          if (dx > 0 && dy > 0 && (dx * dx + dy * dy) > ro2) inOuter = false;
        }
        if (!inOuter) continue;

        let inInner = px >= ix0 && px < ix0 + iw && py >= iy0 && py < iy0 + ih;
        if (inInner && rInner > 0) {
          let dx = 0;
          let dy = 0;
          if (px < ix0 + rInner) dx = (ix0 + rInner) - px - 0.5;
          else if (px >= ix0 + iw - rInner) dx = px - (ix0 + iw - rInner) + 0.5;
          if (py < iy0 + rInner) dy = (iy0 + rInner) - py - 0.5;
          else if (py >= iy0 + ih - rInner) dy = py - (iy0 + ih - rInner) + 0.5;
          if (dx > 0 && dy > 0 && (dx * dx + dy * dy) > ri2) inInner = false;
        }
        if (!inInner) this.blendPixel(px, py, rgb, alpha);
      }
    }
  }

  fillCircle(cx, cy, radius, rgb, alpha = 1) {
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const x1 = Math.min(this.width, Math.ceil(cx + radius));
    const y1 = Math.min(this.height, Math.ceil(cy + radius));
    for (let py = y0; py < y1; py++) {
      const dy = py - cy;
      for (let px = x0; px < x1; px++) {
        const dx = px - cx;
        if (dx * dx + dy * dy <= r2) {
          this.blendPixel(px, py, rgb, alpha);
        }
      }
    }
  }

  strokeCircle(cx, cy, radius, thickness, rgb, alpha = 1) {
    const ro2 = radius * radius;
    const ri = Math.max(0, radius - thickness);
    const ri2 = ri * ri;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const x1 = Math.min(this.width, Math.ceil(cx + radius));
    const y1 = Math.min(this.height, Math.ceil(cy + radius));
    for (let py = y0; py < y1; py++) {
      const dy = py - cy;
      for (let px = x0; px < x1; px++) {
        const dx = px - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 <= ro2 && d2 >= ri2) {
          this.blendPixel(px, py, rgb, alpha);
        }
      }
    }
  }

  drawGlow(cx, cy, radius, rgb, peakAlpha = 0.22) {
    const x0 = Math.max(0, Math.floor(cx - radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const x1 = Math.min(this.width, Math.ceil(cx + radius));
    const y1 = Math.min(this.height, Math.ceil(cy + radius));
    const r2 = radius * radius;
    for (let py = y0; py < y1; py++) {
      const dy = py - cy;
      for (let px = x0; px < x1; px++) {
        const dx = px - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 < r2) {
          const factor = 1 - Math.sqrt(d2) / radius;
          this.blendPixel(px, py, rgb, peakAlpha * factor * factor);
        }
      }
    }
  }

  drawText(str, x, y, scale, rgb, alpha = 1) {
    const text = String(str ?? '');
    const step = 6 * scale;
    let cursorX = Math.round(x);
    const baseY = Math.round(y);

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const glyph = GLYPHS[ch] || GLYPHS[ch.toUpperCase()] || GLYPHS['?'];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        if (!bits) continue;
        for (let col = 0; col < 5; col++) {
          if ((bits >> (4 - col)) & 1) {
            this.fillRect(cursorX + col * scale, baseY + row * scale, scale, scale, rgb, alpha);
          }
        }
      }
      cursorX += step;
    }
  }

  toPngBuffer() {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8;  // 8-bit samples
    ihdr[9] = 2;  // Truecolor RGB
    ihdr[10] = 0; // Deflate compression
    ihdr[11] = 0; // Adaptive filtering
    ihdr[12] = 0; // Non-interlaced

    const idatData = zlib.deflateSync(this.raw, { level: 3 });
    return Buffer.concat([
      PNG_SIGNATURE,
      encodeChunk('IHDR', ihdr),
      encodeChunk('IDAT', idatData),
      encodeChunk('IEND', Buffer.alloc(0))
    ]);
  }
}

export function renderCardPng(card) {
  const { width, height, theme, preset, title, subtitle, badge, cmd } = card;
  const surface = new PixelSurface(width, height);

  const bgStart = hexToRgb(theme.bgStart);
  const bgEnd = hexToRgb(theme.bgEnd);
  const gridRgb = hexToRgb(theme.grid);
  const panelBg = hexToRgb(theme.panelBg);
  const panelBorder = hexToRgb(theme.panelBorder);
  const accent = hexToRgb(theme.accent);
  const accentSoft = hexToRgb(theme.accentSoft);
  const accentSec = hexToRgb(theme.accentSecondary);
  const textRgb = hexToRgb(theme.text);
  const mutedRgb = hexToRgb(theme.muted);
  const cmdBg = hexToRgb(theme.cmdBg);
  const cmdBorder = hexToRgb(theme.cmdBorder);
  const cmdText = hexToRgb(theme.cmdText);

  surface.fillBackgroundAndGrid(bgStart, bgEnd, gridRgb);

  const padX = Math.round(width * 0.065);
  const padY = Math.round(height * 0.09);
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const contentX = padX + Math.round(width * 0.05);

  const decoCx = width - padX - Math.round(innerW * 0.16);
  const decoCy = padY + Math.round(innerH * 0.42);
  const decoR = Math.round(Math.min(width, height) * 0.18);

  surface.drawGlow(decoCx, decoCy, Math.round(decoR * 1.5), accent, 0.2);

  // Main card panel + border + top accent bar
  surface.fillRoundedRect(padX, padY, innerW, innerH, 22, panelBg, 0.88);
  surface.strokeRoundedRect(padX, padY, innerW, innerH, 22, 2, panelBorder, 1);
  surface.fillRect(padX + 22, padY, innerW - 44, 4, accent, 1);

  // Geometric emblem on right
  surface.strokeCircle(decoCx, decoCy, decoR, 2, accent, 0.28);
  surface.strokeCircle(decoCx, decoCy, Math.round(decoR * 0.65), 2, accentSec, 0.32);
  surface.strokeRoundedRect(decoCx - 28, decoCy - 28, 56, 56, 10, 2, accent, 0.35);

  // Badge pill
  const badgeText = badge || 'v0.1.0';
  const badgeScale = 2;
  const badgeY = padY + Math.round(innerH * 0.11);
  const badgeH = 38;
  const badgeW = Math.max(108, badgeText.length * (6 * badgeScale) + 46);
  surface.fillRoundedRect(contentX, badgeY, badgeW, badgeH, 18, accentSoft, 1);
  surface.strokeRoundedRect(contentX, badgeY, badgeW, badgeH, 18, 2, accent, 0.9);
  surface.fillCircle(contentX + 20, badgeY + 19, 5, accent, 1);
  surface.drawText(badgeText, contentX + 34, badgeY + 12, badgeScale, accent, 1);

  // Title
  const titleScale = width >= 1500 ? 8 : 7;
  const maxTitleChars = Math.floor((innerW * 0.68) / (6 * titleScale));
  const titleLines = wrapText(title, Math.max(14, maxTitleChars), 2);
  const titleStartY = badgeY + badgeH + 34;
  const titleLineStep = 7 * titleScale + 18;

  for (let i = 0; i < titleLines.length; i++) {
    surface.drawText(titleLines[i], contentX, titleStartY + i * titleLineStep, titleScale, textRgb, 1);
  }

  // Subtitle
  const subScale = width >= 1500 ? 4 : 3;
  const maxSubChars = Math.floor((innerW * 0.72) / (6 * subScale));
  const subLines = wrapText(subtitle, Math.max(28, maxSubChars), 2);
  const subStartY = titleStartY + titleLines.length * titleLineStep + 14;
  const subLineStep = 7 * subScale + 12;

  for (let i = 0; i < subLines.length; i++) {
    surface.drawText(subLines[i], contentX, subStartY + i * subLineStep, subScale, mutedRgb, 1);
  }

  // Terminal command box
  if (cmd) {
    const cmdScale = 3;
    const cmdBoxY = padY + innerH - 104;
    const cmdBoxH = 62;
    const maxCmdChars = Math.floor((innerW - 220) / (6 * cmdScale));
    const cmdDisplay = cmd.length > maxCmdChars ? `${cmd.slice(0, Math.max(8, maxCmdChars - 3))}...` : cmd;
    const cmdBoxW = Math.min(innerW - 96, Math.max(340, (cmdDisplay.length + 2) * (6 * cmdScale) + 108));

    surface.fillRoundedRect(contentX, cmdBoxY, cmdBoxW, cmdBoxH, 14, cmdBg, 1);
    surface.strokeRoundedRect(contentX, cmdBoxY, cmdBoxW, cmdBoxH, 14, 2, cmdBorder, 1);
    surface.fillCircle(contentX + 24, cmdBoxY + 31, 5, [239, 68, 68], 1);
    surface.fillCircle(contentX + 42, cmdBoxY + 31, 5, [245, 158, 11], 1);
    surface.fillCircle(contentX + 60, cmdBoxY + 31, 5, [16, 185, 129], 1);
    surface.drawText('$', contentX + 82, cmdBoxY + 21, cmdScale, mutedRgb, 1);
    surface.drawText(cmdDisplay, contentX + 106, cmdBoxY + 21, cmdScale, cmdText, 1);
  }

  // Footer preset tag
  const metaTag = `${preset.id.toUpperCase()} ${width}x${height}`;
  const metaScale = 2;
  const metaW = metaTag.length * (6 * metaScale);
  surface.drawText(metaTag, padX + innerW - 32 - metaW, padY + innerH - 36, metaScale, mutedRgb, 0.7);

  return surface.toPngBuffer();
}

export function readPngHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) {
    throw new Error('Invalid PNG buffer: fewer than 24 bytes');
  }
  const magicOk = buf.subarray(0, 8).equals(PNG_SIGNATURE);
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (!magicOk || chunkType !== 'IHDR') {
    throw new Error('Invalid PNG signature or missing IHDR chunk');
  }
  return {
    magicHex: buf.subarray(0, 4).toString('hex').toUpperCase(),
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25]
  };
}
