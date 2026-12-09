'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SqliteFile, parseCreate, show, toCsv } = require('../src/sqlite');

const FIXTURE = path.join(__dirname, 'fixtures', 'sample.db');

test('tables, views and their columns are listed; the rowid alias is spotted', () => {
  const db = new SqliteFile(FIXTURE);
  try {
    const t = db.tables().map((x) => [x.name, x.type, x.columns.map((c) => c.name).join(',')]);
    assert.deepStrictEqual(t, [['people', 'table', 'id,name,age,score,photo,note'], ['order items', 'table', 'sku,qty'], ['adults', 'view', ''], ['empty_one', 'table', 'a']]);
    assert.strictEqual(db.table('people').columns[0].rowidAlias, true);
  } finally { db.close(); }
});

test('rows are read across many pages, with paging, and counts match', () => {
  const db = new SqliteFile(FIXTURE);
  try {
    assert.strictEqual(db.count('people'), 5000);
    assert.strictEqual(db.count('empty_one'), 0);
    const page = db.rows('people', { offset: 4995, limit: 10 });
    assert.deepStrictEqual(page.map((r) => r.values[0]), [4996, 4997, 4998, 4999, 5000]);
    assert.deepStrictEqual(db.rows('people', { offset: 2, limit: 1 })[0].values.slice(0, 4), [3, 'Person 3', 3, 0.75]);
  } finally { db.close(); }
});

test('every kind of value: text in any script, negatives, big integers, floats, blobs, NULL and overflow pages', () => {
  const db = new SqliteFile(FIXTURE);
  try {
    const [r7, r8, r9] = db.rows('people', { offset: 6, limit: 3 }).map((r) => r.values);
    assert.strictEqual(r7[1], 'Zoë 🌿');
    assert.strictEqual(show(r7[4]), 'BLOB (3 bytes)');
    assert.strictEqual(r8[2], -123456);
    assert.strictEqual(r9[2], '9007199254740993');                  // too big for a JS number: kept exact as text
    assert.strictEqual(r9[5], null);
    assert.strictEqual(db.rows('people', { offset: 41, limit: 1 })[0].values[5], 'x'.repeat(20000));
  } finally { db.close(); }
});

test('WITHOUT ROWID tables come back in declared column order; search filters rows', () => {
  const db = new SqliteFile(FIXTURE);
  try {
    assert.deepStrictEqual(db.rows('order items').map((r) => r.values), [['A-1', 1], ['B-2', 3], ['C-3', 5]]);
    const hits = db.rows('people', { filter: (r) => String(r.values[1]).endsWith('99'), limit: 100 });
    assert.strictEqual(hits.length, 50);
  } finally { db.close(); }
});

test('CREATE TABLE parsing copes with quotes, constraints and table-level keys', () => {
  const p = parseCreate('CREATE TABLE "a b" ("first name" TEXT NOT NULL, [x] INT, `y` REAL DEFAULT 0, id integer primary key, CONSTRAINT u UNIQUE (x), FOREIGN KEY (x) REFERENCES z(id))');
  assert.deepStrictEqual(p.columns.map((c) => [c.name, c.type, c.rowidAlias]), [['first name', 'TEXT', false], ['x', 'INT', false], ['y', 'REAL', false], ['id', 'integer', true]]);
});

test('files that are not SQLite are refused, and CSV export quotes what it must', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cm-sql-')), 'x.db');
  fs.writeFileSync(f, 'not a database at all, just some text that is long enough to read a header from it');
  assert.throws(() => new SqliteFile(f), /not a SQLite 3 database/);
  assert.strictEqual(toCsv(['a', 'b'], [{ values: ['x,y', 'say "hi"'] }, { values: [null, 2] }]), 'a,b\r\n"x,y","say ""hi"""\r\n,2\r\n');
});
