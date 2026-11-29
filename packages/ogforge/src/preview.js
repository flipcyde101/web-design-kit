import http from 'node:http';
import { PRESETS, THEMES, resolveCardOptions } from './themes.js';
import { renderCardSvg, escapeXml } from './svg.js';
import { renderCardPng } from './png.js';

function renderStudioHtml(baseCard) {
  const presetKeys = Object.keys(PRESETS);
  const themeKeys = Object.keys(THEMES);

  const cardsHtml = [];
  for (const presetKey of presetKeys) {
    const p = PRESETS[presetKey];
    const themeGrid = themeKeys
      .map((themeKey) => {
        const t = THEMES[themeKey];
        const query = new URLSearchParams({
          preset: presetKey,
          theme: themeKey
        }).toString();
        return `
          <article class="card-tile">
            <header class="tile-header">
              <span class="tile-title">${escapeXml(t.label)}</span>
              <span class="tile-links">
                <a href="/card.svg?${query}" target="_blank" rel="noreferrer">SVG</a>
                <a href="/card.png?${query}" target="_blank" rel="noreferrer">PNG</a>
              </span>
            </header>
            <img class="preview-img" src="/card.svg?${query}" alt="${escapeXml(p.label)} - ${escapeXml(t.label)}" loading="lazy" />
          </article>`;
      })
      .join('\n');

    cardsHtml.push(`
      <section class="preset-section">
        <div class="section-head">
          <h2>${escapeXml(p.label)}</h2>
          <span class="dim-pill">${p.width} x ${p.height} (--preset ${escapeXml(p.id)})</span>
        </div>
        <div class="theme-grid">
          ${themeGrid}
        </div>
      </section>`);
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ogforge Studio - ${escapeXml(baseCard.title)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px;
      background: #070b14;
      color: #f1f5f9;
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
    }
    header.top {
      max-width: 1440px;
      margin: 0 auto 28px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      border-bottom: 1px solid #1e293b;
      padding-bottom: 20px;
    }
    h1 { margin: 0; font-size: 24px; letter-spacing: -0.5px; }
    .sub { color: #94a3b8; font-size: 14px; margin-top: 4px; }
    .controls {
      max-width: 1440px;
      margin: 0 auto 32px;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
      background: #0f172a;
      border: 1px solid #1e293b;
      padding: 16px;
      border-radius: 12px;
    }
    label { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: #94a3b8; }
    input {
      background: #070b14;
      border: 1px solid #334155;
      color: #f8fafc;
      padding: 8px 10px;
      border-radius: 8px;
      font-size: 14px;
    }
    .preset-section { max-width: 1440px; margin: 0 auto 40px; }
    .section-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
    .section-head h2 { margin: 0; font-size: 18px; }
    .dim-pill {
      background: #1e293b;
      color: #38bdf8;
      padding: 4px 10px;
      border-radius: 999px;
      font-family: ui-monospace, monospace;
      font-size: 12px;
    }
    .theme-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 18px;
    }
    .card-tile {
      background: #0f172a;
      border: 1px solid #1e293b;
      border-radius: 12px;
      padding: 12px;
    }
    .tile-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
      font-size: 13px;
      font-weight: 600;
    }
    .tile-links a {
      color: #38bdf8;
      text-decoration: none;
      margin-left: 10px;
      font-family: ui-monospace, monospace;
      font-size: 12px;
    }
    .preview-img {
      width: 100%;
      height: auto;
      display: block;
      border-radius: 8px;
      border: 1px solid #1e293b;
    }
  </style>
</head>
<body>
  <header class="top">
    <div>
      <h1>ogforge Live Studio</h1>
      <div class="sub">Side-by-side presets (github, og, hero) across all themes (midnight, ember, emerald, slate)</div>
    </div>
  </header>
  <form class="controls" id="studio-form">
    <label>Title <input name="title" value="${escapeXml(baseCard.title)}" /></label>
    <label>Subtitle <input name="subtitle" value="${escapeXml(baseCard.subtitle)}" /></label>
    <label>CLI Command <input name="cmd" value="${escapeXml(baseCard.cmd)}" /></label>
    <label>Badge <input name="badge" value="${escapeXml(baseCard.badge)}" /></label>
  </form>
  ${cardsHtml.join('\n')}
  <script>
    const form = document.getElementById('studio-form');
    form.addEventListener('input', () => {
      const fd = new FormData(form);
      document.querySelectorAll('.card-tile').forEach((tile) => {
        const img = tile.querySelector('img');
        const links = tile.querySelectorAll('a');
        const currentUrl = new URL(img.getAttribute('src'), window.location.origin);
        for (const [k, v] of fd.entries()) {
          currentUrl.searchParams.set(k, v);
        }
        const qs = currentUrl.searchParams.toString();
        img.src = '/card.svg?' + qs;
        links[0].href = '/card.svg?' + qs;
        links[1].href = '/card.png?' + qs;
      });
    });
  </script>
</body>
</html>`;
}

export async function startPreviewServer({
  projectDir = '.',
  port = 4324,
  host = '127.0.0.1',
  overrides = {}
} = {}) {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${host}`);
      const pathname = url.pathname;

      if (pathname === '/api/meta') {
        const base = resolveCardOptions(projectDir, overrides);
        const body = JSON.stringify({
          name: base.name,
          title: base.title,
          subtitle: base.subtitle,
          badge: base.badge,
          cmd: base.cmd,
          presets: PRESETS,
          themes: Object.keys(THEMES)
        });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(body);
        return;
      }

      if (pathname === '/card.svg' || pathname === '/card.png') {
        const queryOverrides = { ...overrides };
        for (const key of ['preset', 'theme', 'title', 'subtitle', 'cmd', 'badge']) {
          if (url.searchParams.has(key)) {
            queryOverrides[key] = url.searchParams.get(key);
          }
        }
        const card = resolveCardOptions(projectDir, queryOverrides);
        if (pathname === '/card.svg') {
          const svg = renderCardSvg(card);
          res.writeHead(200, {
            'content-type': 'image/svg+xml; charset=utf-8',
            'cache-control': 'no-store'
          });
          res.end(svg);
          return;
        }
        const png = renderCardPng(card);
        res.writeHead(200, {
          'content-type': 'image/png',
          'content-length': png.length,
          'cache-control': 'no-store'
        });
        res.end(png);
        return;
      }

      if (pathname === '/') {
        const base = resolveCardOptions(projectDir, overrides);
        const html = renderStudioHtml(base);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const listenUrl = `http://${host}:${actualPort}`;

  return {
    server,
    host,
    port: actualPort,
    url: listenUrl,
    close: () => new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    })
  };
}
