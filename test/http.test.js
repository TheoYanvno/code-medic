'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseRequests, substitute, prepare, send, prettyBody, toCurl } = require('../src/http');

const FILE = `@base = http://localhost:1234
@token = abc

### List users
GET {{base}}/users
  ?page=2
  &size=10
Authorization: Bearer {{token}}

### Create
POST {{base}}/users HTTP/1.1
Content-Type: application/json
# a comment line

{
  "name": "Ann"
}

###
https://example.com/plain
`;

test('requests are split on ###, with names, query lines, headers, bodies and variables', () => {
  const [a, b, c] = parseRequests(FILE);
  assert.deepStrictEqual([a.name, a.method, a.url, a.line], ['List users', 'GET', '{{base}}/users?page=2&size=10', 4]);
  assert.deepStrictEqual(a.headers, [['Authorization', 'Bearer {{token}}']]);
  assert.deepStrictEqual([b.method, b.url, b.body], ['POST', '{{base}}/users', '{\n  "name": "Ann"\n}']);
  assert.deepStrictEqual(b.headers, [['Content-Type', 'application/json']]);
  assert.deepStrictEqual([c.method, c.url], ['GET', 'https://example.com/plain']);
  const p = prepare(a);
  assert.strictEqual(p.url, 'http://localhost:1234/users?page=2&size=10');
  assert.deepStrictEqual(p.headers, { Authorization: 'Bearer abc' });
});

test('built-in values: guid, timestamps, random numbers, environment and .env files', () => {
  assert.match(substitute('{{$guid}}', {}), /^[0-9a-f-]{36}$/);
  assert.match(substitute('{{$timestamp}}', {}), /^\d{10}$/);
  const n = Number(substitute('{{$randomInt 5 6}}', {}));
  assert.strictEqual(n, 5);
  assert.strictEqual(substitute('{{$processEnv HOME_X}}', {}, { env: { HOME_X: 'h' } }), 'h');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-http-'));
  fs.writeFileSync(path.join(dir, '.env'), 'API_KEY="s3cret"\n');
  assert.strictEqual(substitute('{{$dotenv API_KEY}}', {}, { dir }), 's3cret');
  assert.strictEqual(substitute('{{unknown}}', {}), '{{unknown}}');
  assert.strictEqual(substitute('{{a}}', { a: '{{b}}', b: 'deep' }), 'deep');
});

test('a request is sent and the response read, with status, headers, time and size', async () => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, got: body, auth: req.headers.authorization }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/x`;
    const res = await send({ method: 'POST', url, headers: { Authorization: 'Bearer t' }, body: 'hello' });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(JSON.parse(res.body), { method: 'POST', got: 'hello', auth: 'Bearer t' });
    assert.ok(res.ms >= 0 && res.size > 0);
    assert.strictEqual(prettyBody(res).kind, 'json');
    assert.match(prettyBody(res).text, /\n {2}"method": "POST"/);
  } finally { server.close(); }
});

test('failures and timeouts come back as an error message, not a crash', async () => {
  const res = await send({ method: 'GET', url: 'http://127.0.0.1:1/', headers: {} }, { timeoutMs: 2000 });
  assert.ok(res.error);
  const slow = await send({ method: 'GET', url: 'http://x', headers: {} }, {
    timeoutMs: 50,
    fetchImpl: (_u, { signal }) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
  });
  assert.match(slow.error, /No answer after 0.05 seconds/);
});

test('GET bodies are dropped, and requests can be copied as curl', () => {
  const p = prepare({ method: 'GET', url: 'http://a', headers: [], body: 'x', vars: {} });
  assert.strictEqual(p.body, undefined);
  assert.strictEqual(toCurl({ method: 'POST', url: 'http://a', headers: { 'X-A': "it's" }, body: '{}' }), "curl -X POST 'http://a' -H 'X-A: it'\\''s' --data-raw '{}'");
});
