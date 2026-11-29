import fs from 'node:fs';
import path from 'node:path';
import { PRESETS, THEMES, resolveCardOptions } from './themes.js';
import { renderCardSvg } from './svg.js';
import { renderCardPng, readPngHeader } from './png.js';
import { startPreviewServer } from './preview.js';

export {
  PRESETS,
  THEMES,
  resolveCardOptions,
  renderCardSvg,
  renderCardPng,
  readPngHeader,
  startPreviewServer
};

export function renderProjectCards({
  projectDir = '.',
  outDir,
  preset = 'github',
  theme = 'midnight',
  title,
  subtitle,
  cmd,
  badge
} = {}) {
  const card = resolveCardOptions(projectDir, {
    preset,
    theme,
    title,
    subtitle,
    cmd,
    badge
  });

  const targetDir = outDir ? path.resolve(outDir) : card.projectDir;
  fs.mkdirSync(targetDir, { recursive: true });

  const svgContent = renderCardSvg(card);
  const pngBuffer = renderCardPng(card);

  const svgPath = path.join(targetDir, `${card.name}-card.svg`);
  const pngPath = path.join(targetDir, `${card.name}-card.png`);

  fs.writeFileSync(svgPath, svgContent, 'utf8');
  fs.writeFileSync(pngPath, pngBuffer);

  return {
    ok: true,
    name: card.name,
    preset: card.preset.id,
    theme: card.theme.id,
    width: card.width,
    height: card.height,
    title: card.title,
    subtitle: card.subtitle,
    badge: card.badge,
    cmd: card.cmd,
    svgPath,
    pngPath,
    svgBytes: Buffer.byteLength(svgContent, 'utf8'),
    pngBytes: pngBuffer.length
  };
}
