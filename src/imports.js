'use strict';
// Import completion: package names from package.json (and Node's built-in modules) inside
// require('...'), import ... from '...' and import('...'), and file paths when the text starts with "./" or "../".

const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');

/**
 * Where the cursor is in an import string, or null. Returns { typed, start } where `typed` is the text
 * between the opening quote and the cursor and `start` its column.
 */
function importContext(lineText, character) {
  const before = lineText.slice(0, character);
  const m = /(?:\brequire\s*\(\s*|\bimport\s*\(\s*|\bfrom\s+|^\s*import\s+|\bexport\s+[^'"]*\bfrom\s+)(['"])([^'"]*)$/.exec(before);
  if (!m) return null;
  return { typed: m[2], start: character - m[2].length, quote: m[1] };
}

/** The nearest package.json at or above `dir`, parsed, or null. */
function nearestPackage(dir) {
  let d = dir;
  for (;;) {
    const file = path.join(d, 'package.json');
    try { return { dir: d, json: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* keep looking */ }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/** Package names: dependencies of every kind, then Node's built-ins (both "fs" and "node:fs"). */
function packageNames(json) {
  const deps = new Set();
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const name of Object.keys((json && json[key]) || {})) deps.add(name);
  }
  const builtins = builtinModules.filter((m) => !m.startsWith('_'));
  return [
    ...[...deps].sort().map((name) => ({ name, kind: 'package', detail: json[key(json, name)][name] })),
    ...builtins.map((name) => ({ name, kind: 'builtin', detail: 'Node built-in' })),
    ...builtins.filter((m) => !m.includes('/')).map((name) => ({ name: `node:${name}`, kind: 'builtin', detail: 'Node built-in' })),
  ];
}
function key(json, name) {
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].find((k) => json[k] && name in json[k]);
}

/**
 * Files and folders for a relative import: `typed` is like "./lib/u"; `fromDir` is the importing file's folder.
 * Folders end with "/"; node_modules and dot-files are skipped.
 */
function pathEntries(typed, fromDir) {
  const slash = typed.lastIndexOf('/');
  const folder = path.resolve(fromDir, typed.slice(0, slash + 1) || '.');
  let names;
  try { names = fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; }
  return names
    .filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules')
    .map((e) => ({ name: e.isDirectory() ? `${e.name}/` : e.name, kind: e.isDirectory() ? 'folder' : 'file' }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1));
}

/** Everything to offer at this spot. Each item: { label, insert, kind, detail }, replacing from `start`. */
function importCompletions(lineText, character, fileDir) {
  const ctx = importContext(lineText, character);
  if (!ctx) return null;
  if (ctx.typed.startsWith('.')) {
    const slash = ctx.typed.lastIndexOf('/');
    const base = ctx.typed.slice(0, slash + 1);
    if (slash === -1) return { start: ctx.start, items: [{ label: './', insert: './', kind: 'folder' }, { label: '../', insert: '../', kind: 'folder' }] };
    return { start: ctx.start, items: pathEntries(ctx.typed, fileDir).map((e) => ({ label: e.name, insert: base + e.name, kind: e.kind })) };
  }
  const pkg = fileDir && nearestPackage(fileDir);
  return { start: ctx.start, items: packageNames(pkg?.json || {}).map((p) => ({ label: p.name, insert: p.name, kind: p.kind, detail: p.detail })) };
}

module.exports = { importContext, importCompletions, packageNames, pathEntries, nearestPackage };
