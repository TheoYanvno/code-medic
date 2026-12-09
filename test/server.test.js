'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { startServer, injectReload, resolveRequest } = require('../src/server');

const get = (url) => new Promise((resolve, reject) => {
  http.get(url, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: b })); }).on('error', reject);
});

test('pages get the reload script; other files are served as they are', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<html><body><h1>Hi</h1></body></html>');
  fs.writeFileSync(path.join(dir, 'app.js'), 'console.log(1)');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'note.txt'), 'n');
  const s = await startServer(dir, 0);
  try {
    const page = await get(s.url);
    assert.match(page.body, /<h1>Hi<\/h1><script>.*EventSource.*<\/script><\/body>/);
    const js = await get(`${s.url}app.js`);
    assert.strictEqual(js.body, 'console.log(1)');
    assert.match(js.type, /javascript/);
    const listing = await get(`${s.url}sub/`);
    assert.match(listing.body, /note\.txt/);
    assert.strictEqual((await get(`${s.url}missing.css`)).status, 404);
    assert.strictEqual((await get(`${s.url}..%2f..%2fetc/passwd`)).status, 404);   // stays inside the folder
  } finally { await s.close(); }
});

test('saving tells open pages to reload', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-'));
  const s = await startServer(dir, 0);
  try {
    const got = await new Promise((resolve) => {
      http.get(`${s.url}__code_medic_reload`, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (chunk.includes('data:')) { resolve(chunk); res.destroy(); } });
        setTimeout(() => s.reload('css'), 50);
      });
    });
    assert.match(got, /data: css/);
  } finally { await s.close(); }
});

test('a taken port moves to the next one, and requests can\'t leave the folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-'));
  const a = await startServer(dir, 0);
  const b = await startServer(dir, a.port);
  try { assert.ok(b.port > a.port); } finally { await a.close(); await b.close(); }
  assert.strictEqual(resolveRequest('/site', '/../secret'), path.resolve('/site/secret'));
  assert.strictEqual(resolveRequest('/site', '/%2e%2e/secret'), path.resolve('/site/secret'));
  assert.strictEqual(injectReload('<p>no body</p>').startsWith('<p>no body</p><script>'), true);
});
