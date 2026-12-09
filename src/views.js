'use strict';
// The pages shown in Code Medic's panels: the SQLite viewer and the response to a request.
// Plain HTML strings with a strict Content-Security-Policy; each script carries a fresh nonce.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const BASE_CSS = `
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground);
    background: var(--vscode-editor-background); margin: 0; }
  button, input, select { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent); border-radius: 2px; padding: 3px 8px; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; cursor: pointer; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button:disabled { opacity: .5; cursor: default; }
  .muted { color: var(--vscode-descriptionForeground); }
  code, pre, .mono { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
`;

function csp(nonce) {
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">`;
}

/** The SQLite viewer: tables on the left; rows, paging, search, schema and CSV export on the right. */
function sqlitePage({ nonce, fileName, tables, walPending }) {
  const list = tables.map((t) => `<li><button class="tbl secondary" data-name="${esc(t.name)}" title="${esc(t.type)}">${esc(t.name)}<span class="muted">${t.type === 'view' ? 'view' : t.count}</span></button></li>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}<style>${BASE_CSS}
  .wrap { display: grid; grid-template-columns: minmax(160px, 220px) 1fr; height: 100vh; }
  nav { border-right: 1px solid var(--vscode-panel-border); overflow: auto; padding: 10px; }
  nav h1 { font-size: 13px; margin: 0 0 8px; word-break: break-all; }
  nav ul { list-style: none; padding: 0; margin: 0; }
  nav li { margin: 2px 0; }
  .tbl { width: 100%; display: flex; justify-content: space-between; gap: 8px; text-align: left; }
  .tbl.on { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
  main { overflow: auto; padding: 10px 14px; }
  .bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; position: sticky; top: 0; background: var(--vscode-editor-background); padding: 4px 0; }
  .bar input { flex: 1; min-width: 160px; }
  table { border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid var(--vscode-panel-border); padding: 3px 8px; text-align: left; vertical-align: top; max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  th { background: var(--vscode-editorWidget-background); position: sticky; top: 38px; }
  td.null { color: var(--vscode-descriptionForeground); font-style: italic; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td:hover { white-space: normal; word-break: break-word; }
  pre.sql { white-space: pre-wrap; background: var(--vscode-textCodeBlock-background); padding: 8px; }
  .warn { color: var(--vscode-editorWarning-foreground); }
  </style></head><body><div class="wrap">
  <nav><h1>${esc(fileName)}</h1>${walPending ? '<p class="warn">Recent changes are still in the -wal file and may not show yet.</p>' : ''}<ul>${list || '<li class="muted">No tables</li>'}</ul></nav>
  <main><div class="bar"><input id="q" placeholder="Search this table" disabled>
    <button id="prev" class="secondary" disabled>Previous</button><span id="pos" class="muted"></span>
    <button id="next" class="secondary" disabled>Next</button><button id="csv" disabled>Export CSV</button></div>
    <div id="out" class="muted">Pick a table on the left.</div></main></div>
  <script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const PAGE = 200;
  let state = { name: null, offset: 0, q: '' };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  function load() { vscode.postMessage({ type: 'rows', name: state.name, offset: state.offset, limit: PAGE, q: state.q }); }
  document.querySelectorAll('.tbl').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tbl').forEach((x) => x.classList.toggle('on', x === b));
    state = { name: b.dataset.name, offset: 0, q: '' }; $('q').value = ''; load();
  }));
  let timer;
  $('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.q = $('q').value; state.offset = 0; load(); }, 250); });
  $('prev').addEventListener('click', () => { state.offset = Math.max(0, state.offset - PAGE); load(); });
  $('next').addEventListener('click', () => { state.offset += PAGE; load(); });
  $('csv').addEventListener('click', () => vscode.postMessage({ type: 'csv', name: state.name, q: state.q }));
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type !== 'rows' || m.name !== state.name) return;
    const head = m.columns.map((c) => '<th title="' + esc(c.type || '') + '">' + esc(c.name) + '</th>').join('');
    const body = m.rows.map((r) => '<tr>' + r.map((v) => v === null ? '<td class="null">NULL</td>'
      : '<td class="' + (typeof v === 'number' ? 'num' : '') + '">' + esc(v) + '</td>').join('') + '</tr>').join('');
    const total = m.q ? m.matches + (m.more ? '+' : '') + ' matching' : m.total;
    $('out').className = '';
    $('out').innerHTML = m.view ? '<p>A view can\\'t be shown without running SQL. Its definition:</p><pre class="sql">' + esc(m.sql) + '</pre>'
      : (m.rows.length ? '<table><tr>' + head + '</tr>' + body + '</table>' : '<p class="muted">No rows.</p>')
        + '<details><summary class="muted">Schema</summary><pre class="sql">' + esc(m.sql) + '</pre></details>';
    $('pos').textContent = m.view ? '' : (m.rows.length ? (state.offset + 1) + '–' + (state.offset + m.rows.length) : 0) + ' of ' + total;
    $('prev').disabled = state.offset === 0;
    $('next').disabled = !m.more;
    $('q').disabled = !!m.view; $('csv').disabled = !!m.view;
  });
  </script></body></html>`;
}

/** The response to a request: status, time, size, headers and the body. */
function responsePage({ nonce, request, response, body, curl }) {
  const ok = response.status >= 200 && response.status < 300;
  const color = response.error ? 'var(--vscode-errorForeground)' : ok ? 'var(--vscode-testing-iconPassed, #3fb950)' : response.status < 400 ? 'var(--vscode-editorInfo-foreground)' : 'var(--vscode-errorForeground)';
  const size = response.size == null ? '' : response.size < 1024 ? `${response.size} B` : `${(response.size / 1024).toFixed(1)} KB`;
  const headers = (response.headers || []).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}<style>${BASE_CSS}
  body { padding: 12px 16px; }
  .status { font-size: 15px; font-weight: 600; color: ${color}; }
  .line { display: flex; gap: 14px; align-items: baseline; flex-wrap: wrap; margin-bottom: 10px; }
  .req { word-break: break-all; }
  table { border-collapse: collapse; font-size: 12px; margin: 6px 0 12px; }
  th, td { text-align: left; padding: 2px 10px 2px 0; vertical-align: top; } th { color: var(--vscode-descriptionForeground); font-weight: normal; }
  pre { white-space: pre-wrap; word-break: break-word; background: var(--vscode-textCodeBlock-background); padding: 10px; margin: 0; }
  details { margin: 8px 0; }
  </style></head><body>
  <div class="line"><span class="status">${response.error ? 'Failed' : `${response.status} ${esc(response.statusText || '')}`}</span>
    <span class="muted">${response.ms} ms</span><span class="muted">${size}</span>
    <button id="copy" class="secondary">Copy body</button><button id="curl" class="secondary">Copy as curl</button><button id="again">Send again</button></div>
  <div class="muted req mono">${esc(request.method)} ${esc(request.url)}</div>
  ${response.error ? `<pre>${esc(response.error)}</pre>` : `<details><summary>Headers (${(response.headers || []).length})</summary><table>${headers}</table></details>
  <pre id="body">${esc(body.text)}</pre>`}
  <script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.getElementById('copy').addEventListener('click', () => vscode.postMessage({ type: 'copy', text: ${JSON.stringify(body?.text || '').replace(/</g, '\\u003c')} }));
  document.getElementById('curl').addEventListener('click', () => vscode.postMessage({ type: 'copy', text: ${JSON.stringify(curl).replace(/</g, '\\u003c')} }));
  document.getElementById('again').addEventListener('click', () => vscode.postMessage({ type: 'again' }));
  </script></body></html>`;
}

function sendingPage({ nonce, request }) {
  return `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}<style>${BASE_CSS} body{padding:12px 16px}</style></head>
  <body><p>Sending <span class="mono">${esc(request.method)} ${esc(request.url)}</span>…</p></body></html>`;
}

module.exports = { sqlitePage, responsePage, sendingPage, esc };
