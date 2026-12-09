'use strict';
// Request runner: write HTTP requests in a .http (or .rest) file and send them with one click, like
// Thunder Client or REST Client. Format:
//
//   @base = https://api.example.com          <- a variable, used as {{base}}
//   ### Get a user                           <- "###" starts a new request (the rest is its name)
//   GET {{base}}/users/1
//   Accept: application/json                 <- headers, until a blank line
//
//   {"body": "goes here"}                    <- the body, for POST, PUT and PATCH
//
// Built-in values: {{$guid}}, {{$timestamp}}, {{$isoTimestamp}}, {{$randomInt 1 100}},
// {{$processEnv NAME}} and {{$dotenv NAME}} (from a .env file next to the .http file or in the folder above).

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT'];
const REQUEST_LINE = new RegExp(`^(${METHODS.join('|')})\\s+(\\S.*?)(?:\\s+HTTP\\/[\\d.]+)?\\s*$`, 'i');

/** Splits a .http file into requests: { name, line, method, url, headers: [[k, v]], body } (line is 0-based). */
function parseRequests(text) {
  const lines = text.split(/\r?\n/);
  const vars = {};
  const blocks = [];
  let cur = { name: '', start: 0, lines: [] };
  lines.forEach((l, i) => {
    if (/^###/.test(l)) {
      blocks.push(cur);
      cur = { name: l.replace(/^#+\s*/, '').trim(), start: i + 1, lines: [] };
      return;
    }
    cur.lines.push([i, l]);
  });
  blocks.push(cur);
  const requests = [];
  for (const b of blocks) {
    let k = 0;
    const L = b.lines;
    // Skip comments, blank lines and variables before the request line.
    for (; k < L.length; k++) {
      const t = L[k][1].trim();
      const v = /^@([\w.-]+)\s*=\s*(.*)$/.exec(t);
      if (v) { vars[v[1]] = v[2].trim(); continue; }
      if (!t || t.startsWith('#') || t.startsWith('//')) continue;
      break;
    }
    if (k >= L.length) continue;
    const [line, first] = L[k];
    const m = REQUEST_LINE.exec(first.trim());
    let method = 'GET';
    let url = first.trim();
    if (m) { method = m[1].toUpperCase(); url = m[2]; } else if (!/^(https?:\/\/|\{\{)/i.test(url)) continue;
    k++;
    for (; k < L.length && /^\s*[?&]/.test(L[k][1]); k++) url += L[k][1].trim();   // query lines
    const headers = [];
    for (; k < L.length; k++) {
      const t = L[k][1];
      if (!t.trim()) { k++; break; }
      if (/^\s*(#|\/\/)/.test(t)) continue;
      const h = /^\s*([^:\s]+)\s*:\s*(.*)$/.exec(t);
      if (h) headers.push([h[1], h[2].trim()]);
    }
    const bodyLines = L.slice(k).map(([, t]) => t);
    while (bodyLines.length && !bodyLines.at(-1).trim()) bodyLines.pop();
    requests.push({ name: b.name, line, method, url, headers, body: bodyLines.join('\n'), vars: { ...vars } });
  }
  return requests;
}

function readDotenv(dir) {
  const out = {};
  for (const d of [dir, path.dirname(dir)]) {
    try {
      for (const l of fs.readFileSync(path.join(d, '.env'), 'utf8').split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/.exec(l);
        if (m && !(m[1] in out)) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
      }
    } catch { /* no .env here */ }
  }
  return out;
}

/** Replaces {{name}} and the built-in {{$...}} values. Unknown names are left as they are. */
function substitute(s, vars, { dir, env = process.env } = {}) {
  let dotenv = null;
  const one = (str, depth) => str.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (all, expr) => {
    const [name, ...args] = expr.split(/\s+/);
    if (name === '$guid' || name === '$uuid') return crypto.randomUUID();
    if (name === '$timestamp') return String(Math.floor(Date.now() / 1000));
    if (name === '$isoTimestamp') return new Date().toISOString();
    if (name === '$randomInt') {
      const lo = Number(args[0] ?? 0); const hi = Number(args[1] ?? 1000);
      return String(Math.floor(lo + Math.random() * (hi - lo)));
    }
    if (name === '$processEnv') return env[args[0]] ?? '';
    if (name === '$dotenv') { dotenv ||= dir ? readDotenv(dir) : {}; return dotenv[args[0]] ?? ''; }
    if (name in vars) return depth < 5 ? one(String(vars[name]), depth + 1) : String(vars[name]);
    return all;
  });
  return one(s, 0);
}

/** The request with variables filled in, ready for fetch: { method, url, headers: {}, body }. */
function prepare(req, opts = {}) {
  const sub = (s) => substitute(s, req.vars || {}, opts);
  const headers = {};
  for (const [k, v] of req.headers) headers[sub(k)] = sub(v);
  let body = req.body ? sub(req.body) : undefined;
  if (body && /^<\s+\S/.test(body.trim()) && opts.dir) {                // "< ./file.json" sends a file
    body = fs.readFileSync(path.resolve(opts.dir, body.trim().slice(1).trim()), 'utf8');
  }
  if (['GET', 'HEAD'].includes(req.method)) body = undefined;
  return { method: req.method, url: sub(req.url), headers, body };
}

/** Sends a request. Resolves { status, statusText, ms, headers: [[k, v]], body, size, error? }. */
async function send(prepared, { timeoutMs = 30000, fetchImpl = globalThis.fetch } = {}) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(prepared.url, { method: prepared.method, headers: prepared.headers, body: prepared.body, signal: ctrl.signal, redirect: 'follow' });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      status: res.status, statusText: res.statusText, ms: Date.now() - started,
      headers: [...res.headers.entries()], body: buf.toString('utf8'), size: buf.length,
    };
  } catch (err) {
    const msg = err.name === 'AbortError' ? `No answer after ${timeoutMs / 1000} seconds.` : (err.cause?.message || err.message);
    return { error: msg, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

/** The response body made readable: pretty JSON when it's JSON. */
function prettyBody(res) {
  const type = (res.headers || []).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
  if (/json/i.test(type) || /^\s*[{[]/.test(res.body || '')) {
    try { return { text: JSON.stringify(JSON.parse(res.body), null, 2), kind: 'json' }; } catch { /* not JSON after all */ }
  }
  return { text: res.body || '', kind: /html/i.test(type) ? 'html' : 'text' };
}

/** The request as a curl command, for sharing. */
function toCurl(p) {
  const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const parts = ['curl', '-X', p.method, q(p.url)];
  for (const [k, v] of Object.entries(p.headers)) parts.push('-H', q(`${k}: ${v}`));
  if (p.body) parts.push('--data-raw', q(p.body));
  return parts.join(' ');
}

const NEW_REQUEST_FILE = `@base = https://jsonplaceholder.typicode.com

### Get a post
GET {{base}}/posts/1
Accept: application/json

### Create a post
POST {{base}}/posts
Content-Type: application/json

{
  "title": "Hello",
  "body": "Sent from Code Medic",
  "userId": 1
}
`;

module.exports = { parseRequests, substitute, prepare, send, prettyBody, toCurl, NEW_REQUEST_FILE, METHODS };
