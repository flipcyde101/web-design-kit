import { wrapText } from './themes.js';

export function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderCardSvg(card) {
  const { width, height, theme, preset, title, subtitle, badge, cmd } = card;
  const padX = Math.round(width * 0.065);
  const padY = Math.round(height * 0.09);
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const contentX = padX + Math.round(width * 0.05);

  const badgeText = badge || 'v0.1.0';
  const badgeY = padY + Math.round(innerH * 0.12);
  const badgeW = Math.max(108, badgeText.length * 13 + 38);
  const badgeH = 38;

  const titleSize = width >= 1500 ? 78 : width >= 1250 ? 68 : 64;
  const titleMaxChars = width >= 1500 ? 26 : 24;
  const titleLines = wrapText(title, titleMaxChars, 2);
  const titleStartY = badgeY + badgeH + Math.round(titleSize * 1.15);

  const subSize = width >= 1500 ? 30 : 26;
  const subLines = wrapText(subtitle, width >= 1500 ? 58 : 50, 2);
  const subStartY = titleStartY + (titleLines.length - 1) * Math.round(titleSize * 1.12) + Math.round(subSize * 1.9);

  const cmdBoxY = padY + innerH - 104;
  const cmdBoxH = 62;
  const cmdDisplay = cmd.length > 52 ? `${cmd.slice(0, 49)}...` : cmd;
  const cmdBoxW = Math.min(innerW - Math.round(width * 0.1), Math.max(360, cmdDisplay.length * 14 + 130));

  const decoCx = width - padX - Math.round(innerW * 0.16);
  const decoCy = padY + Math.round(innerH * 0.42);
  const decoR = Math.round(Math.min(width, height) * 0.19);

  const titleNodes = titleLines
    .map((line, idx) => {
      const y = titleStartY + idx * Math.round(titleSize * 1.12);
      return `  <text x="${contentX}" y="${y}" fill="${theme.text}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="${titleSize}" font-weight="800" letter-spacing="-1.5">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const subNodes = subLines
    .map((line, idx) => {
      const y = subStartY + idx * Math.round(subSize * 1.42);
      return `  <text x="${contentX}" y="${y}" fill="${theme.muted}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-size="${subSize}" font-weight="400">${escapeXml(line)}</text>`;
    })
    .join('\n');

  const metaTag = `${preset.id.toUpperCase()} ${width}x${height}`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    '  <defs>',
    '    <linearGradient id="ogforge-bg" x1="0%" y1="0%" x2="100%" y2="100%">',
    `      <stop offset="0%" stop-color="${theme.bgStart}"/>`,
    `      <stop offset="100%" stop-color="${theme.bgEnd}"/>`,
    '    </linearGradient>',
    '    <linearGradient id="ogforge-accent" x1="0%" y1="0%" x2="100%" y2="0%">',
    `      <stop offset="0%" stop-color="${theme.accent}"/>`,
    `      <stop offset="100%" stop-color="${theme.accentSecondary}"/>`,
    '    </linearGradient>',
    '    <radialGradient id="ogforge-glow" cx="50%" cy="50%" r="50%">',
    `      <stop offset="0%" stop-color="${theme.accent}" stop-opacity="0.22"/>`,
    `      <stop offset="100%" stop-color="${theme.accent}" stop-opacity="0"/>`,
    '    </radialGradient>',
    '    <pattern id="ogforge-grid" width="40" height="40" patternUnits="userSpaceOnUse">',
    `      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="${theme.grid}" stroke-width="1"/>`,
    '    </pattern>',
    '  </defs>',
    `  <rect width="${width}" height="${height}" fill="url(#ogforge-bg)"/>`,
    `  <rect width="${width}" height="${height}" fill="url(#ogforge-grid)" opacity="0.65"/>`,
    `  <circle cx="${decoCx}" cy="${decoCy}" r="${Math.round(decoR * 1.65)}" fill="url(#ogforge-glow)"/>`,
    `  <rect x="${padX}" y="${padY}" width="${innerW}" height="${innerH}" rx="24" fill="${theme.panelBg}" fill-opacity="0.86" stroke="${theme.panelBorder}" stroke-width="2"/>`,
    `  <rect x="${padX + 24}" y="${padY}" width="${innerW - 48}" height="4" rx="2" fill="url(#ogforge-accent)"/>`,
    `  <g opacity="0.32" stroke="${theme.accent}" fill="none">`,
    `    <circle cx="${decoCx}" cy="${decoCy}" r="${decoR}" stroke-width="2" stroke-dasharray="10 8"/>`,
    `    <circle cx="${decoCx}" cy="${decoCy}" r="${Math.round(decoR * 0.66)}" stroke="${theme.accentSecondary}" stroke-width="2"/>`,
    `    <rect x="${decoCx - 28}" y="${decoCy - 28}" width="56" height="56" rx="12" stroke-width="2"/>`,
    '  </g>',
    `  <rect x="${contentX}" y="${badgeY}" width="${badgeW}" height="${badgeH}" rx="19" fill="${theme.accentSoft}" stroke="${theme.accent}" stroke-width="1.5"/>`,
    `  <circle cx="${contentX + 20}" cy="${badgeY + 19}" r="5" fill="${theme.accent}"/>`,
    `  <text x="${contentX + 34}" y="${badgeY + 25}" fill="${theme.accent}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="17" font-weight="700">${escapeXml(badgeText)}</text>`,
    titleNodes,
    subNodes,
    cmd ? [
      `  <rect x="${contentX}" y="${cmdBoxY}" width="${cmdBoxW}" height="${cmdBoxH}" rx="14" fill="${theme.cmdBg}" stroke="${theme.cmdBorder}" stroke-width="1.5"/>`,
      `  <circle cx="${contentX + 24}" cy="${cmdBoxY + 31}" r="5.5" fill="#ef4444"/>`,
      `  <circle cx="${contentX + 42}" cy="${cmdBoxY + 31}" r="5.5" fill="#f59e0b"/>`,
      `  <circle cx="${contentX + 60}" cy="${cmdBoxY + 31}" r="5.5" fill="#10b981"/>`,
      `  <text x="${contentX + 84}" y="${cmdBoxY + 38}" fill="${theme.muted}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="21" font-weight="600">$</text>`,
      `  <text x="${contentX + 106}" y="${cmdBoxY + 38}" fill="${theme.cmdText}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="21" font-weight="600">${escapeXml(cmdDisplay)}</text>`
    ].join('\n') : '',
    `  <text x="${padX + innerW - 32}" y="${padY + innerH - 32}" text-anchor="end" fill="${theme.muted}" opacity="0.65" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="15">${escapeXml(metaTag)}</text>`,
    '</svg>',
    ''
  ].filter(Boolean).join('\n');
}
