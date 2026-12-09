'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { importContext, importCompletions } = require('../src/imports');

test('the cursor is found inside require, import ... from, import() and export ... from', () => {
  assert.deepStrictEqual(importContext("const x = require('lod", 22), { typed: 'lod', start: 19, quote: "'" });
  assert.strictEqual(importContext('import { a } from "./li', 23).typed, './li');
  assert.strictEqual(importContext("await import('ex", 16).typed, 'ex');
  assert.strictEqual(importContext("export * from './x", 18).typed, './x');
  assert.strictEqual(importContext("import './styles", 16).typed, './styles');
  assert.strictEqual(importContext('const s = "lod', 14), null);
});

test('packages come from the nearest package.json, then Node built-ins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-imp-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { lodash: '^4' }, devDependencies: { mocha: '^10' } }));
  fs.mkdirSync(path.join(dir, 'src'));
  const { items } = importCompletions("require('", 9, path.join(dir, 'src'));
  assert.deepStrictEqual(items.slice(0, 2).map((i) => [i.label, i.detail]), [['lodash', '^4'], ['mocha', '^10']]);
  assert.ok(items.some((i) => i.label === 'fs') && items.some((i) => i.label === 'node:fs'));
});

test('relative paths list folders first, skip node_modules and dot-files, and keep what was typed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-imp-'));
  for (const d of ['lib', 'node_modules', '.git']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'app.js'), '');
  fs.writeFileSync(path.join(dir, 'lib', 'util.js'), '');
  const top = importCompletions("import x from './", 17, dir);
  assert.deepStrictEqual(top.items.map((i) => i.insert), ['./lib/', './app.js']);
  assert.strictEqual(top.start, 15);
  assert.deepStrictEqual(importCompletions("require('./lib/u", 16, dir).items.map((i) => i.insert), ['./lib/util.js']);
  assert.deepStrictEqual(importCompletions("require('.", 10, dir).items.map((i) => i.insert), ['./', '../']);
});
