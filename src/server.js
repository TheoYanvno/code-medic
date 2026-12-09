'use strict';
// Go Live: a small web server for a folder, so pages open in your real browser with their scripts,
// images and fetch() calls working, and reload by themselves when you save. Only this computer can reach it.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.xml': 'application/xml', '.pdf': 'application/pdf',
};
const RELOAD_PATH = '/__code_medic_reload';
const RELOAD_SCRIPT = `<script>(function(){try{var s=new EventSource('${RELOAD_PATH}');s.onmessage=function(e){if(e.data==='css'){document.querySelectorAll('link[rel=stylesheet]').forEach(function(l){var u=new URL(l.href);u.searchParams.set('_cm',Date.now());l.href=u.href;});}else{location.reload();}};}catch(e){}})();</script>`;

/** Adds the reload script to a page, before </body> (or at the end when there's none). */
function injectReload(html) {
  const at = html.search(/<\/body\s*>/i);
  return at === -1 ? html + RELOAD_SCRIPT : html.slice(0, at) + RELOAD_SCRIPT + html.slice(at);
}

/** The file a request asks for, or null if it would reach outside the root. Folders serve index.html. */
function resolveRequest(root, urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath.split('?')[0].split('#')[0]); } catch { return null; }
  const file = path.resolve(root, `.${path.posix.normalize(`/${p}`)}`);
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return file;
}

function listing(urlPath, dir) {
  const items = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'))
    .map((e) => `<li><a href="${encodeURI(path.posix.join(urlPath, e.name))}${e.isDirectory() ? '/' : ''}">${e.name.replace(/</g, '&lt;')}${e.isDirectory() ? '/' : ''}</a></li>`);
  return `<!doctype html><meta charset="utf-8"><title>${urlPath}</title><body style="font:15px system-ui;margin:2em"><h1 style="font-size:1.2em">${urlPath.replace(/</g, '&lt;')}</h1><ul>${items.join('')}</ul></body>`;
}

/**
 * Starts serving `root` on 127.0.0.1. Tries `port`, then the next ports up if it's taken.
 * Resolves { url, port, reload(kind), close() }; reload('css') swaps stylesheets without a full reload.
 */
function startServer(root, port = 5500, tries = 20) {
  const clients = new Set();
  const server = http.createServer((req, res) => {
    const urlPath = new URL(req.url, 'http://localhost').pathname;
    if (urlPath === RELOAD_PATH) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    let file = resolveRequest(root, urlPath);
    if (!file) { res.writeHead(403); res.end('Forbidden'); return; }
    try {
      if (fs.statSync(file).isDirectory()) {
        if (!urlPath.endsWith('/')) { res.writeHead(301, { Location: `${urlPath}/` }); res.end(); return; }
        const index = path.join(file, 'index.html');
        if (!fs.existsSync(index)) { res.writeHead(200, { 'Content-Type': TYPES['.html'] }); res.end(injectReload(listing(urlPath, file))); return; }
        file = index;
      }
      const ext = path.extname(file).toLowerCase();
      const type = TYPES[ext] || 'application/octet-stream';
      let body = fs.readFileSync(file);
      if (ext === '.html' || ext === '.htm') body = injectReload(body.toString('utf8'));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Not found: ${urlPath}`);
    }
  });
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && left > 0) attempt(p + 1, left - 1);
        else reject(err);
      });
      server.listen(p, '127.0.0.1', () => {
        const actual = server.address().port;
        resolve({
          port: actual,
          url: `http://127.0.0.1:${actual}/`,
          root,
          reload(kind = 'page') { for (const c of clients) c.write(`data: ${kind}\n\n`); },
          close() { for (const c of clients) c.end(); clients.clear(); return new Promise((r) => server.close(() => r())); },
        });
      });
    };
    attempt(port, tries);
  });
}

module.exports = { startServer, injectReload, resolveRequest, TYPES, RELOAD_PATH };
