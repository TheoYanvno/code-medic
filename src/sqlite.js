'use strict';
// SQLite viewer: reads .db / .sqlite files directly (no sqlite3 install needed) and lists their tables,
// columns and rows. Read-only: it never writes to the file. It follows the published SQLite file format:
// https://www.sqlite.org/fileformat2.html

const fs = require('node:fs');

class SqliteFile {
  /** Opens a database file for reading. Throws if it isn't a SQLite 3 database. */
  constructor(file) {
    this.file = file;
    this.fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(100);
    fs.readSync(this.fd, head, 0, 100, 0);
    if (head.toString('latin1', 0, 16) !== 'SQLite format 3\u0000') { this.close(); throw new Error('This is not a SQLite 3 database.'); }
    const size = head.readUInt16BE(16);
    this.pageSize = size === 1 ? 65536 : size;
    this.usable = this.pageSize - head[20];
    const enc = head.readUInt32BE(56);
    this.encoding = enc === 2 ? 'utf16le' : enc === 3 ? 'utf16be' : 'utf8';
    this.cache = new Map();
    this.walPending = (() => { try { return fs.statSync(`${file}-wal`).size > 32; } catch { return false; } })();
  }

  close() { if (this.fd != null) fs.closeSync(this.fd); this.fd = null; }

  page(n) {
    let p = this.cache.get(n);
    if (!p) {
      p = Buffer.alloc(this.pageSize);
      fs.readSync(this.fd, p, 0, this.pageSize, (n - 1) * this.pageSize);
      if (this.cache.size > 256) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(n, p);
    }
    return p;
  }

  /** The tables, views, indexes and triggers listed in sqlite_schema. */
  schema() {
    if (!this._schema) {
      this._schema = [];
      for (const { values } of this.walk(1, false)) {
        const [type, name, tblName, rootpage, sql] = values;
        this._schema.push({ type, name, table: tblName, rootpage, sql: sql || '' });
      }
    }
    return this._schema;
  }

  /** Tables (and views) with their columns. */
  tables() {
    return this.schema().filter((s) => s.type === 'table' || s.type === 'view').map((s) => {
      const info = parseCreate(s.sql);
      return { name: s.name, type: s.type, rootpage: s.rootpage, sql: s.sql, columns: info.columns, withoutRowid: info.withoutRowid, internal: s.name.startsWith('sqlite_') };
    });
  }

  table(name) {
    const t = this.tables().find((x) => x.name === name);
    if (!t) throw new Error(`No table named ${name}.`);
    return t;
  }

  /** How many rows a table has (counts cells without reading them). */
  count(name) {
    const t = this.table(name);
    if (t.type !== 'table' || !t.rootpage) return 0;
    let n = 0;
    const stack = [t.rootpage];
    while (stack.length) {
      const pg = stack.pop();
      const buf = this.page(pg);
      const at = pg === 1 ? 100 : 0;
      const type = buf[at];
      const cells = buf.readUInt16BE(at + 3);
      if (type === 13) n += cells;
      else if (type === 10) n += cells;
      else if (type === 5 || type === 2) {
        stack.push(buf.readUInt32BE(at + 8));
        for (let i = 0; i < cells; i++) stack.push(buf.readUInt32BE(buf.readUInt16BE(at + 12 + i * 2)));
        if (type === 2) n += cells;                                    // index interior cells hold rows too
      }
    }
    return n;
  }

  /**
   * Rows of a table, in storage order: { rowid, values } with values in column order.
   * `offset` and `limit` page through them; `filter(row)` keeps only matching rows (and offset/limit count those).
   */
  rows(name, { offset = 0, limit = 100, filter } = {}) {
    const t = this.table(name);
    if (t.type !== 'table') return [];
    const out = [];
    let skipped = 0;
    const pkAlias = t.columns.findIndex((c) => c.rowidAlias);
    const order = t.withoutRowid ? storedOrder(t) : null;
    for (const cell of this.walk(t.rootpage, t.withoutRowid)) {
      let values = cell.values;
      if (order) values = order.map((stored) => values[stored]);
      else {
        while (values.length < t.columns.length) values.push(null);   // columns added later with ALTER TABLE
        if (pkAlias >= 0 && values[pkAlias] == null) values[pkAlias] = cell.rowid;
      }
      const row = { rowid: cell.rowid, values };
      if (filter && !filter(row)) continue;
      if (skipped < offset) { skipped++; continue; }
      out.push(row);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Walks a b-tree in key order, yielding { rowid, values } for each record. */
  * walk(root, index) {
    const buf = this.page(root);
    const at = root === 1 ? 100 : 0;
    const type = buf[at];
    const cells = buf.readUInt16BE(at + 3);
    const interior = type === 2 || type === 5;
    const ptrs = at + (interior ? 12 : 8);
    for (let i = 0; i < cells; i++) {
      let p = buf.readUInt16BE(ptrs + i * 2);
      if (type === 13) {                                              // table leaf: size, rowid, record
        const [size, a] = varint(buf, p); p += a;
        const [rowid, b] = varint(buf, p); p += b;
        yield { rowid: toNumber(rowid), values: this.record(this.payload(buf, p, Number(size), false)) };
      } else if (type === 5) {                                        // table interior: child, key
        yield* this.walk(buf.readUInt32BE(p), index);
      } else if (type === 10) {                                       // index leaf: size, record
        const [size, a] = varint(buf, p); p += a;
        yield { rowid: null, values: this.record(this.payload(buf, p, Number(size), true)) };
      } else if (type === 2) {                                        // index interior: child, size, record
        yield* this.walk(buf.readUInt32BE(p), index);
        p += 4;
        const [size, a] = varint(buf, p); p += a;
        yield { rowid: null, values: this.record(this.payload(buf, p, Number(size), true)) };
      }
    }
    if (interior) yield* this.walk(buf.readUInt32BE(at + 8), index);
  }

  /** A cell's payload, following overflow pages when it doesn't fit on its page. */
  payload(buf, p, size, index) {
    const U = this.usable;
    const X = index ? Math.floor(((U - 12) * 64) / 255) - 23 : U - 35;
    if (size <= X) return buf.subarray(p, p + size);
    const M = Math.floor(((U - 12) * 32) / 255) - 23;
    const K = M + ((size - M) % (U - 4));
    const local = K <= X ? K : M;
    const parts = [buf.subarray(p, p + local)];
    let got = local;
    let next = buf.readUInt32BE(p + local);
    while (next && got < size) {
      const pg = this.page(next);
      const take = Math.min(U - 4, size - got);
      parts.push(pg.subarray(4, 4 + take));
      got += take;
      next = pg.readUInt32BE(0);
    }
    return Buffer.concat(parts);
  }

  /** Decodes a record: a header of serial types, then the values. */
  record(buf) {
    const [headerSize, a] = varint(buf, 0);
    let h = a;
    let d = Number(headerSize);
    const out = [];
    while (h < Number(headerSize)) {
      const [st, n] = varint(buf, h); h += n;
      const t = Number(st);
      if (t === 0) out.push(null);
      else if (t >= 1 && t <= 6) {
        const len = [0, 1, 2, 3, 4, 6, 8][t];
        out.push(toNumber(readInt(buf, d, len))); d += len;
      } else if (t === 7) { out.push(buf.readDoubleBE(d)); d += 8; }
      else if (t === 8) out.push(0);
      else if (t === 9) out.push(1);
      else if (t >= 12 && t % 2 === 0) { const len = (t - 12) / 2; out.push({ blob: buf.subarray(d, d + len) }); d += len; }
      else if (t >= 13) { const len = (t - 13) / 2; out.push(this.text(buf.subarray(d, d + len))); d += len; }
      else out.push(null);
    }
    return out;
  }

  text(b) {
    if (this.encoding === 'utf16be') { const c = Buffer.from(b); c.swap16(); return c.toString('utf16le'); }
    return b.toString(this.encoding);
  }
}

function varint(buf, p) {
  let v = 0n;
  for (let i = 0; i < 8; i++) {
    const byte = buf[p + i];
    v = (v << 7n) | BigInt(byte & 0x7f);
    if (!(byte & 0x80)) return [v, i + 1];
  }
  return [(v << 8n) | BigInt(buf[p + 8]), 9];
}

function readInt(buf, p, len) {
  let v = 0n;
  for (let i = 0; i < len; i++) v = (v << 8n) | BigInt(buf[p + i]);
  const bits = BigInt(len * 8);
  if (v >> (bits - 1n)) v -= 1n << bits;                             // two's complement
  return v;
}

function toNumber(big) {
  return big >= BigInt(Number.MIN_SAFE_INTEGER) && big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString();
}

/** Column names and types from a CREATE TABLE statement. */
function parseCreate(sql) {
  const open = sql.indexOf('(');
  const close = sql.lastIndexOf(')');
  if (open === -1 || close < open) return { columns: [], withoutRowid: false, primaryKey: [] };
  const body = sql.slice(open + 1, close);
  const parts = [];
  let depth = 0;
  let cur = '';
  let quote = null;
  for (const ch of body) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; cur += ch; continue; }
    if (ch === '[') { quote = ']'; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  const columns = [];
  let primaryKey = [];
  const unquote = (s) => s.replace(/^["`[]|["`\]]$/g, '');
  for (const raw of parts) {
    const part = raw.trim().replace(/--[^\n]*/g, '').trim();
    const pk = /^(?:constraint\s+\S+\s+)?primary\s+key\s*\(([^)]*)\)/i.exec(part);
    if (pk) { primaryKey = pk[1].split(',').map((x) => unquote(x.trim().split(/\s+/)[0])); continue; }
    if (/^(constraint|unique|check|foreign\s+key)\b/i.test(part)) continue;
    const m = /^("[^"]*"|`[^`]*`|\[[^\]]*\]|\S+)\s*([\s\S]*)$/.exec(part);
    if (!m) continue;
    const name = unquote(m[1]);
    const rest = m[2];
    const type = (/^[A-Za-z][\w ]*?(?:\([^)]*\))?(?=\s+(?:primary|not|null|unique|default|check|references|collate|generated|constraint|as)\b|$)/i.exec(rest) || [''])[0].trim();
    if (/\bprimary\s+key\b/i.test(rest)) primaryKey = [name];
    columns.push({ name, type, rowidAlias: /^integer$/i.test(type) && /\bprimary\s+key\b/i.test(rest) && !/\bdesc\b/i.test(rest) });
  }
  return { columns, withoutRowid: /\)\s*without\s+rowid\s*;?\s*$/i.test(sql.trim()), primaryKey };
}

/** WITHOUT ROWID tables store the primary key columns first; this maps back to declaration order. */
function storedOrder(t) {
  const { primaryKey } = parseCreate(t.sql);
  const names = t.columns.map((c) => c.name);
  const stored = [...primaryKey, ...names.filter((n) => !primaryKey.includes(n))];
  return names.map((n) => stored.indexOf(n));
}

/** A value as text for display or CSV. */
function show(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object' && v.blob) return `BLOB (${v.blob.length} bytes)`;
  return String(v);
}

function toCsv(columns, rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' && v.blob ? v.blob.toString('base64') : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map(cell).join(','), ...rows.map((r) => r.values.map(cell).join(','))].join('\r\n') + '\r\n';
}

module.exports = { SqliteFile, parseCreate, show, toCsv };
