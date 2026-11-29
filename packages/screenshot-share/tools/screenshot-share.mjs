import { createHash } from 'node:crypto';
import { InputError, requireArray, requireRecord } from '../src/common.mjs';

const MAX_DIMENSION = 2048;
const MAX_PIXELS = 262_144;
const MATTE_RGB = [255, 255, 255];
const MASK_RGBA = [0, 0, 0, 255];

export function renderBrowserSurface() {
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>Screenshot Share</title>',
    '<style>body{font-family:system-ui,sans-serif;margin:1.5rem}canvas{border:1px solid #444;max-width:100%;display:block;margin-top:1rem}</style>',
    '</head><body>',
    '<h1>Screenshot Share Local Surface</h1>',
    '<p>Load a local image, flatten transparency onto white, and bake an opaque black mask locally in the browser.</p>',
    '<label>Image <input id="file" type="file" accept="image/*"></label> ',
    '<label>Mask x,y,w,h <input id="mask" type="text" value="0,0,120,40"></label> ',
    '<button id="apply" type="button">Bake Mask</button> ',
    '<a id="download" download="redacted.png">Download PNG</a>',
    '<canvas id="canvas" width="1" height="1"></canvas>',
    '<script>',
    'const canvas = document.getElementById("canvas");',
    'const ctx = canvas.getContext("2d", { willReadFrequently: true });',
    'let loaded = null;',
    'document.getElementById("file").addEventListener("change", e => {',
    '  const f = e.target.files && e.target.files[0]; if (!f) return;',
    '  const img = new Image();',
    '  img.onload = () => { loaded = img; canvas.width = img.width; canvas.height = img.height; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, img.width, img.height); ctx.drawImage(img, 0, 0); };',
    '  img.src = URL.createObjectURL(f);',
    '});',
    'document.getElementById("apply").addEventListener("click", () => {',
    '  if (!loaded) return;',
    '  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);',
    '  ctx.drawImage(loaded, 0, 0);',
    '  const parts = document.getElementById("mask").value.split(",").map(Number);',
    '  if (parts.length === 4 && parts.every(Number.isFinite)) { ctx.fillStyle = "#000"; ctx.fillRect(parts[0], parts[1], parts[2], parts[3]); }',
    '  document.getElementById("download").href = canvas.toDataURL("image/png");',
    '});',
    '</script></body></html>',
  ].join('\n');
}

export function analyze(input) {
  requireRecord(input);
  const { width, height } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new InputError('width and height must be positive integers.');
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new InputError(`Canvas ${width}x${height} exceeds bounded raster limits (${MAX_DIMENSION}px side, ${MAX_PIXELS} pixels).`);
  }

  const expectedLength = width * height * 4;
  const rgba = requireArray(input.rgba, 'rgba', expectedLength);
  if (rgba.length !== expectedLength) {
    throw new InputError(`rgba length must equal ${expectedLength} for a ${width}x${height} raster.`);
  }
  for (let i = 0; i < rgba.length; i += 1) {
    const channel = rgba[i];
    if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
      throw new InputError(`rgba[${i}] must be an integer from 0 to 255.`);
    }
  }

  const rawMasks = requireArray(input.masks, 'masks', 1024);
  const masks = rawMasks.map((m, idx) => {
    requireRecord(m, `masks[${idx}]`);
    if (!Number.isInteger(m.x) || !Number.isInteger(m.y) || !Number.isInteger(m.width) || !Number.isInteger(m.height)) {
      throw new InputError(`masks[${idx}] coordinates and dimensions must be integers.`);
    }
    if (m.x < 0 || m.y < 0 || m.width < 1 || m.height < 1) {
      throw new InputError(`masks[${idx}] must have non-negative origin and positive size.`);
    }
    if (m.x + m.width > width || m.y + m.height > height) {
      throw new InputError(`masks[${idx}] exceeds the ${width}x${height} canvas bounds.`);
    }
    return { x: m.x, y: m.y, width: m.width, height: m.height };
  });

  const output = new Array(expectedLength);
  let flattenedTransparentPixels = 0;

  for (let p = 0; p < width * height; p += 1) {
    const offset = p * 4;
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const a = rgba[offset + 3];

    if (a === 255) {
      output[offset] = r;
      output[offset + 1] = g;
      output[offset + 2] = b;
      output[offset + 3] = 255;
    } else {
      flattenedTransparentPixels += 1;
      output[offset] = Math.round((r * a + MATTE_RGB[0] * (255 - a)) / 255);
      output[offset + 1] = Math.round((g * a + MATTE_RGB[1] * (255 - a)) / 255);
      output[offset + 2] = Math.round((b * a + MATTE_RGB[2] * (255 - a)) / 255);
      output[offset + 3] = 255;
    }
  }

  const maskedPixelIndices = new Set();
  for (const mask of masks) {
    for (let y = mask.y; y < mask.y + mask.height; y += 1) {
      for (let x = mask.x; x < mask.x + mask.width; x += 1) {
        const pixelIndex = y * width + x;
        maskedPixelIndices.add(pixelIndex);
        const offset = pixelIndex * 4;
        output[offset] = MASK_RGBA[0];
        output[offset + 1] = MASK_RGBA[1];
        output[offset + 2] = MASK_RGBA[2];
        output[offset + 3] = MASK_RGBA[3];
      }
    }
  }

  const sha256 = createHash('sha256').update(Uint8Array.from(output)).digest('hex');

  return {
    summary: `Flattened ${width}x${height} raster (${flattenedTransparentPixels} non-opaque pixel(s)) and baked ${masks.length} opaque mask(s) covering ${maskedPixelIndices.size} pixel(s).`,
    width,
    height,
    flattenedTransparentPixels,
    maskedPixels: maskedPixelIndices.size,
    maskColor: MASK_RGBA,
    matteColor: [...MATTE_RGB, 255],
    sha256,
    rgba: output,
    browserSurfaceHtml: renderBrowserSurface(),
  };
}
