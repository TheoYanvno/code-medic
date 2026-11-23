'use strict';
// Variables that are given a value and never used again. Each issue explains the problem and offers two fixes.
const { register } = require('../engine');
const { replace, removeLine, ignore, closeParen } = require('./helpers');

// Only variables inside a function or block are checked: a top-level name might be used by another
// file. JS/TS: an indented `const|let|var name =` with one name. Python: an indented `name =` inside a def.
const DECLARE = {
  js: /^(\s+)((?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*)(?!=)/,
  py: /^(\s+)(([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*)(?!=)/,
};
DECLARE.ts = DECLARE.js;

/** How deep in ( [ { each line starts, so a Python `name=value` inside a call isn't mistaken for a variable. */
const depthCache = new WeakMap();
function depths(masked) {
  if (!depthCache.has(masked)) {
    let d = 0;
    depthCache.set(masked, masked.map((code) => {
      const start = d;
      for (const c of code) { if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) d = Math.max(0, d - 1); }
      return start;
    }));
  }
  return depthCache.get(masked);
}

const indentLen = (raw) => raw.match(/^\s*/)[0].length;

/** True if a Python line belongs to a def, not a class body (looking up through the lines it's indented under). */
function inFunction(ctx) {
  let indent = indentLen(ctx.raw);
  for (let j = ctx.line - 1; j >= 0 && indent > 0; j--) {
    const code = ctx.masked[j];
    if (!code.trim() || indentLen(ctx.lines[j]) >= indent) continue;
    if (/^\s*(async\s+)?def\s/.test(code)) return true;
    if (/^\s*class\s/.test(code)) return false;
    indent = indentLen(ctx.lines[j]);
  }
  return false;
}

/** How many times a name appears as a whole word anywhere in the file (strings and comments count). */
function uses(lines, name) {
  const re = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g');
  return lines.reduce((n, l) => n + (l.match(re) || []).length, 0);
}

register({
  id: 'unused-variable',
  languages: ['js', 'ts', 'py'],
  check(ctx) {
    const m = DECLARE[ctx.lang].exec(ctx.code);
    if (!m) return [];
    const [, indent, head, name] = m;
    if (name.startsWith('_')) return [];
    if (ctx.lang === 'py' && (depths(ctx.masked)[ctx.line] > 0 || !inFunction(ctx))) return [];
    const rest = ctx.code.slice(head.length + indent.length);
    if (ctx.lang !== 'py' && /^[^(\[{]*,/.test(rest)) return [];          // let a = 1, b = 2
    if (uses(ctx.lines, name) > 1) return [];

    const nameStart = ctx.raw.indexOf(name, indent.length + (ctx.lang === 'py' ? 0 : head.indexOf(name)));
    const rename = { title: `Rename to _${name} (kept on purpose)`, edits: [replace(ctx.line, nameStart, nameStart + name.length, `_${name}`)] };
    // Does the value fit on this line? Then it can go, or, if it calls something, the call can stay.
    let depth = 0;
    for (const c of rest) { if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--; }
    const oneLine = depth === 0 && !/[\\,(=+\-*/&|?:]\s*$|=>\s*$/.test(rest.trimEnd());
    const call = /^(await\s+|new\s+)?[A-Za-z_$][\w$.]*\s*\(/.test(rest) && closeParen(rest, rest.indexOf('(')) !== -1;
    let first;
    if (oneLine && call) {
      first = { title: 'Keep the call, drop the variable', edits: [replace(ctx.line, indent.length, indent.length + head.length, '')] };
    } else if (oneLine) {
      first = { title: 'Remove this line', edits: [removeLine(ctx)] };
    } else {
      first = rename;
    }
    const second = first === rename ? { title: 'Keep it and mark this line as intended', edits: [ignore(ctx)] } : rename;
    return [{
      start: nameStart, end: nameStart + name.length, severity: 'info',
      message: `"${name}" is given a value but never used`,
      why: `Nothing in this file reads ${name} after this line, so it's either left over or a sign that ` +
        `something else was meant to use it (a typo in a later name, say). Names that start with _ are ` +
        `treated as kept on purpose.`,
      fixes: [first, second],
    }];
  },
});
