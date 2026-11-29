import http from 'node:http';
import { auditDirectory } from './scanner.js';
import { evaluateWcag } from './color.js';

function renderInspectorHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>tokenlint - Swatch Matrix & Contrast Inspector</title>
  <style>
    :root {
      --bg: #0b1120;
      --surface: #111827;
      --surface-alt: #1f2937;
      --border: #334155;
      --fg: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --pass: #22c55e;
      --warn: #f59e0b;
      --fail: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
    }
    header {
      padding: 1.25rem 2rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 1rem;
      background: var(--surface);
    }
    header h1 { margin: 0; font-size: 1.2rem; letter-spacing: -0.01em; }
    header .meta { color: var(--muted); font-size: 0.85rem; }
    main { max-width: 1280px; margin: 0 auto; padding: 1.5rem 2rem 3rem; display: grid; gap: 1.75rem; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 1rem 1.15rem;
    }
    .card .label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; }
    .card .val { font-size: 1.65rem; font-weight: 700; margin-top: 0.2rem; }
    section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 1.25rem;
    }
    section h2 { margin: 0 0 1rem; font-size: 1.02rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    th, td { text-align: left; padding: 0.55rem 0.7rem; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 0.82rem;
    }
    .swatch {
      width: 1.15rem;
      height: 1.15rem;
      border-radius: 0.25rem;
      border: 1px solid rgba(255, 255, 255, 0.25);
      display: inline-block;
    }
    .preview-pill {
      display: inline-block;
      padding: 0.2rem 0.65rem;
      border-radius: 0.35rem;
      font-weight: 600;
      border: 1px solid rgba(255, 255, 255, 0.15);
    }
    .badge {
      display: inline-block;
      padding: 0.12rem 0.48rem;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 600;
    }
    .badge-pass { background: rgba(34, 197, 94, 0.16); color: #4ade80; }
    .badge-warn { background: rgba(245, 158, 11, 0.16); color: #fbbf24; }
    .badge-fail { background: rgba(239, 68, 68, 0.18); color: #f87171; }
    .inspector-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 1rem;
      align-items: stretch;
    }
    .control-group { display: flex; flex-direction: column; gap: 0.45rem; }
    .control-row { display: flex; gap: 0.5rem; align-items: center; }
    input[type="text"] {
      background: var(--bg);
      color: var(--fg);
      border: 1px solid var(--border);
      border-radius: 0.4rem;
      padding: 0.45rem 0.65rem;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      width: 100%;
    }
    input[type="color"] {
      width: 2.4rem;
      height: 2.2rem;
      border: 1px solid var(--border);
      border-radius: 0.4rem;
      background: transparent;
      padding: 0;
      cursor: pointer;
    }
    .live-sample {
      border-radius: 0.55rem;
      padding: 1rem;
      border: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 0.3rem;
    }
    button {
      background: var(--accent);
      color: #082f49;
      border: none;
      border-radius: 0.4rem;
      padding: 0.45rem 0.85rem;
      font-weight: 600;
      cursor: pointer;
    }
    code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>tokenlint Studio</h1>
      <div class="meta" id="dir-meta">Loading project report...</div>
    </div>
    <button id="refresh-btn" type="button">Rescan Disk</button>
  </header>
  <main>
    <div class="cards" id="summary-cards"></div>

    <section>
      <h2>Live WCAG 2.1 Contrast Inspector</h2>
      <div class="inspector-grid">
        <div class="control-group">
          <label for="fg-input">Foreground Color</label>
          <div class="control-row">
            <input type="color" id="fg-picker" value="#0f172a" />
            <input type="text" id="fg-input" value="#0f172a" />
          </div>
          <label for="bg-input">Background Color</label>
          <div class="control-row">
            <input type="color" id="bg-picker" value="#ffffff" />
            <input type="text" id="bg-input" value="#ffffff" />
          </div>
        </div>
        <div class="live-sample" id="live-sample">
          <div style="font-size: 0.95rem;">Normal body copy sample (16px regular - AA 4.5:1)</div>
          <div style="font-size: 1.3rem; font-weight: 700;">Large heading sample (21px bold - AA 3.0:1)</div>
        </div>
        <div class="card" id="live-metrics"></div>
      </div>
    </section>

    <section>
      <h2>Foreground / Background Pair Matrix</h2>
      <table>
        <thead>
          <tr>
            <th>Mode</th>
            <th>Foreground</th>
            <th>Background</th>
            <th>Sample</th>
            <th>Ratio</th>
            <th>WCAG AA</th>
            <th>WCAG AAA</th>
          </tr>
        </thead>
        <tbody id="pairs-body"></tbody>
      </table>
    </section>

    <section>
      <h2>Token Swatch & Dark-Mode Parity Matrix</h2>
      <table>
        <thead>
          <tr>
            <th>Token</th>
            <th>Light (:root / theme)</th>
            <th>Dark (.dark / data-theme)</th>
            <th>Dark Parity</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody id="swatches-body"></tbody>
      </table>
    </section>

    <section>
      <h2>Audit Findings</h2>
      <table>
        <thead>
          <tr>
            <th>Severity</th>
            <th>Rule</th>
            <th>Location</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody id="issues-body"></tbody>
      </table>
    </section>
  </main>
  <script>
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

    async function updateLiveContrast() {
      const fg = document.getElementById('fg-input').value.trim();
      const bg = document.getElementById('bg-input').value.trim();
      const res = await fetch('/api/contrast?fg=' + encodeURIComponent(fg) + '&bg=' + encodeURIComponent(bg));
      const data = await res.json();
      const sample = document.getElementById('live-sample');
      const metrics = document.getElementById('live-metrics');
      if (!res.ok || !data.normal) {
        metrics.innerHTML = '<div class="label">Contrast Ratio</div><div class="val">Invalid color</div>';
        return;
      }
      sample.style.color = data.normal.fgHex;
      sample.style.backgroundColor = data.normal.bgHex;
      if (/^#[0-9a-f]{6}$/i.test(data.normal.fgHex)) document.getElementById('fg-picker').value = data.normal.fgHex;
      if (/^#[0-9a-f]{6}$/i.test(data.normal.bgHex)) document.getElementById('bg-picker').value = data.normal.bgHex;
      metrics.innerHTML =
        '<div class="label">Exact Contrast Ratio</div>' +
        '<div class="val">' + data.normal.roundedRatio.toFixed(2) + ':1</div>' +
        '<div style="margin-top:0.5rem; display:flex; gap:0.4rem; flex-wrap:wrap;">' +
        '<span class="badge ' + (data.normal.aa ? 'badge-pass' : 'badge-fail') + '">Normal AA ' + (data.normal.aa ? 'PASS' : 'FAIL') + '</span>' +
        '<span class="badge ' + (data.large.aa ? 'badge-pass' : 'badge-fail') + '">Large AA ' + (data.large.aa ? 'PASS' : 'FAIL') + '</span>' +
        '<span class="badge ' + (data.normal.aaa ? 'badge-pass' : 'badge-warn') + '">AAA ' + (data.normal.aaa ? 'PASS' : 'NO') + '</span>' +
        '</div>';
    }

    async function loadReport() {
      const res = await fetch('/api/report');
      const r = await res.json();
      document.getElementById('dir-meta').textContent = r.directory + ' (' + r.filesScanned + ' files scanned)';
      const s = r.summary;
      document.getElementById('summary-cards').innerHTML = [
        ['Color Tokens', s.colorTokens + ' / ' + s.declaredTokens],
        ['Dark Parity', s.darkParityCount + ' / ' + s.rootColorTokens],
        ['Contrast Pairs', (s.pairsChecked - s.pairsFailed) + ' / ' + s.pairsChecked + ' pass'],
        ['Errors / Warnings', s.errors + ' / ' + s.warnings]
      ].map(([l, v]) => '<div class="card"><div class="label">' + esc(l) + '</div><div class="val">' + esc(v) + '</div></div>').join('');

      document.getElementById('pairs-body').innerHTML = r.pairs.map((p) =>
        '<tr>' +
        '<td><code>' + esc(p.mode) + '</code> (' + esc(p.size) + ')</td>' +
        '<td><span class="chip"><span class="swatch" style="background:' + esc(p.fgHex) + '"></span>' + esc(p.fg) + '</span></td>' +
        '<td><span class="chip"><span class="swatch" style="background:' + esc(p.bgHex) + '"></span>' + esc(p.bg) + '</span></td>' +
        '<td><span class="preview-pill" style="color:' + esc(p.fgHex) + ';background:' + esc(p.bgHex) + '">Aa ' + esc(p.fgHex) + '</span></td>' +
        '<td><strong>' + Number(p.ratio).toFixed(2) + ':1</strong></td>' +
        '<td><span class="badge ' + (p.aa ? 'badge-pass' : 'badge-fail') + '">' + (p.aa ? 'PASS' : 'FAIL') + '</span></td>' +
        '<td><span class="badge ' + (p.aaa ? 'badge-pass' : 'badge-warn') + '">' + (p.aaa ? 'AAA' : 'AA-only') + '</span></td>' +
        '</tr>'
      ).join('') || '<tr><td colspan="7">No foreground/background pairs detected.</td></tr>';

      document.getElementById('swatches-body').innerHTML = r.swatches.filter((sw) => sw.isColor).map((sw) =>
        '<tr>' +
        '<td><code>' + esc(sw.name) + '</code></td>' +
        '<td>' + (sw.lightHex ? '<span class="chip"><span class="swatch" style="background:' + esc(sw.lightHex) + '"></span>' + esc(sw.lightHex) + '</span>' : '-') + '</td>' +
        '<td>' + (sw.darkHex ? '<span class="chip"><span class="swatch" style="background:' + esc(sw.darkHex) + '"></span>' + esc(sw.darkHex) + '</span>' : '-') + '</td>' +
        '<td><span class="badge ' + (sw.hasDarkOverride ? 'badge-pass' : 'badge-warn') + '">' + (sw.hasDarkOverride ? 'Paired' : 'Light only') + '</span></td>' +
        '<td><code>' + esc(sw.file || '') + ':' + esc(sw.line) + '</code></td>' +
        '</tr>'
      ).join('') || '<tr><td colspan="5">No color custom properties found.</td></tr>';

      document.getElementById('issues-body').innerHTML = r.issues.map((it) =>
        '<tr>' +
        '<td><span class="badge ' + (it.severity === 'error' ? 'badge-fail' : 'badge-warn') + '">' + esc(it.severity) + '</span></td>' +
        '<td><code>' + esc(it.rule) + '</code></td>' +
        '<td><code>' + esc(it.file) + ':' + esc(it.line) + '</code></td>' +
        '<td>' + esc(it.message) + '</td>' +
        '</tr>'
      ).join('') || '<tr><td colspan="4">Zero issues detected.</td></tr>';
    }

    document.getElementById('fg-picker').addEventListener('input', (e) => {
      document.getElementById('fg-input').value = e.target.value;
      updateLiveContrast();
    });
    document.getElementById('bg-picker').addEventListener('input', (e) => {
      document.getElementById('bg-input').value = e.target.value;
      updateLiveContrast();
    });
    document.getElementById('fg-input').addEventListener('input', updateLiveContrast);
    document.getElementById('bg-input').addEventListener('input', updateLiveContrast);
    document.getElementById('refresh-btn').addEventListener('click', loadReport);

    loadReport();
    updateLiveContrast();
  </script>
</body>
</html>`;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(body);
}

export function startUiServer(targetDir, options = {}) {
  const host = options.host || '127.0.0.1';
  const requestedPort = options.port === undefined ? 4325 : Number(options.port);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid port: ${options.port}`);
  }

  auditDirectory(targetDir);

  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${host}`);
      if (req.method === 'GET' && url.pathname === '/') {
        const html = renderInspectorHtml();
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store'
        });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/report') {
        const report = auditDirectory(targetDir);
        sendJson(res, 200, report);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/contrast') {
        const fg = url.searchParams.get('fg') || '#000000';
        const bg = url.searchParams.get('bg') || '#ffffff';
        const normal = evaluateWcag(fg, bg, 'normal');
        const large = evaluateWcag(fg, bg, 'large');
        if (!normal || !large) {
          sendJson(res, 400, { error: 'Unable to parse foreground or background color' });
          return;
        }
        sendJson(res, 200, { fg, bg, normal, large });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
      resolve({
        server,
        host,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          })
      });
    });
  });
}
