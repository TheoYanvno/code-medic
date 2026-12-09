'use strict';
// Formatter for JavaScript, TypeScript, JSON, CSS and HTML: fixes indentation and spacing, trims trailing
// spaces, squeezes extra blank lines and ends the file with one newline. It keeps your line breaks (it never
// joins or splits statements), so it can't change what the code does, and it checks that: if the formatted
// code doesn't have exactly the same tokens as the original, it gives up and leaves the file alone.
//
// format(text, languageId, { tabSize, insertSpaces, quotes: 'keep'|'double'|'single' }) -> text, or null

const KEYWORDS_BEFORE_PAREN = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'typeof', 'await', 'yield',
  'function', 'case', 'in', 'of', 'instanceof', 'new', 'delete', 'void', 'throw', 'else', 'do', 'try', 'finally', 'as',
  'satisfies', 'extends', 'implements', 'keyof', 'import', 'export', 'from', 'let', 'const', 'var', 'async']);
const UNARY_AFTER_WORD = new Set(['return', 'typeof', 'case', 'throw', 'in', 'of', 'delete', 'void', 'await', 'yield', 'instanceof', 'new', 'else', 'do']);
const PUNCT = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||',
  '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>',
  '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '?', ':', '=', '.', '@', '#'];
const BINARY = new Set(['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '??', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
  '**=', '<<=', '>>=', '>>>=', '&&=', '||=', '??=', '=>', '**', '<<', '>>', '>>>', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '=']);
const TYPE_WORDS = new Set(['string', 'number', 'boolean', 'any', 'unknown', 'void', 'never', 'object', 'bigint', 'symbol', 'null', 'undefined', 'keyof', 'typeof']);
const OPENERS = { '(': ')', '[': ']', '{': '}' };

// ---- JavaScript / TypeScript tokens --------------------------------------------------------------

/** Splits code into tokens: { type: 'ws'|'nl'|'line'|'block'|'str'|'tpl'|'re'|'num'|'word'|'punct', text }. */
function tokenize(src) {
  return scan(src, 0, false).tokens;
}

/** Tokenizes from `start`; with `untilBrace`, stops at the "}" that closes a template's ${ ... } and returns its index. */
function scan(src, start, untilBrace) {
  const out = [];
  let i = start;
  let braces = 0;
  const lastSig = () => { for (let k = out.length - 1; k >= 0; k--) if (!['ws', 'nl', 'line', 'block'].includes(out[k].type)) return out[k]; return null; };
  const regexAllowed = () => {
    const p = lastSig();
    if (!p) return true;
    if (p.type === 'punct') return ![')', ']', '}', '++', '--'].includes(p.text);
    if (p.type === 'word') return UNARY_AFTER_WORD.has(p.text);
    return false;
  };
  while (i < src.length) {
    const c = src[i];
    const rest = src.slice(i, i + 4);
    let m;
    if (c === '\n') { out.push({ type: 'nl', text: '\n' }); i++; continue; }
    if ((m = /^[ \t\r\f\v\u00a0\ufeff]+/.exec(src.slice(i, i + 200)))) { out.push({ type: 'ws', text: m[0] }); i += m[0].length; continue; }
    if (rest.startsWith('//')) { const e = src.indexOf('\n', i); const end = e === -1 ? src.length : e; out.push({ type: 'line', text: src.slice(i, end).replace(/\r$/, '') }); i += out.at(-1).text.length; continue; }
    if (rest.startsWith('/*')) { const e = src.indexOf('*/', i + 2); const end = e === -1 ? src.length : e + 2; out.push({ type: 'block', text: src.slice(i, end) }); i = end; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out.push({ type: 'str', text: src.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src.startsWith('${', j)) { j = scan(src, j + 2, true).end + 1; continue; }
        j++;
      }
      out.push({ type: 'tpl', text: src.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (c === '/' && regexAllowed()) {
      let j = i + 1;
      let cls = false;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true;
        else if (src[j] === ']') cls = false;
        else if (src[j] === '/' && !cls) break;
        j++;
      }
      if (src[j] === '/') {
        j++;
        while (/[a-z]/i.test(src[j] || '')) j++;
        out.push({ type: 're', text: src.slice(i, j) }); i = j; continue;
      }
    }
    if ((m = /^(?:0[xXbBoO][\da-fA-F_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?)/.exec(src.slice(i, i + 100))) && /[\d.]/.test(c) && (c !== '.' || /\d/.test(src[i + 1]))) {
      out.push({ type: 'num', text: m[0] }); i += m[0].length; continue;
    }
    if ((m = /^[#]?[A-Za-z_$\u00c0-\uffff][\w$\u00c0-\uffff]*/.exec(src.slice(i, i + 200))) && (c !== '#' || m[0].length > 1)) {
      out.push({ type: 'word', text: m[0] }); i += m[0].length; continue;
    }
    const p = PUNCT.find((x) => src.startsWith(x, i)) || c;
    if (untilBrace) {
      if (p === '{') braces++;
      else if (p === '}' && braces-- === 0) return { tokens: out, end: i };
    }
    out.push({ type: 'punct', text: p }); i += p.length;
  }
  return { tokens: out, end: src.length };
}

/** Splits ">>" and ">>=" that close nested generics (Map<string, Array<number>>= ...) into separate tokens. */
function splitGenerics(toks) {
  const out = [];
  let open = 0;
  const sigBefore = () => { for (let k = out.length - 1; k >= 0; k--) if (!['ws', 'nl', 'line', 'block'].includes(out[k].type)) return out[k]; return null; };
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.type === 'nl' || (t.type === 'punct' && [';', '{', '}'].includes(t.text))) open = 0;
    if (t.type === 'punct' && t.text === '<') {
      const p = sigBefore();
      const n = toks.slice(k + 1).find((x) => x.type !== 'ws');
      if (p && p.type === 'word' && n && ((n.type === 'word' && (/^[A-Z]/.test(n.text) || TYPE_WORDS.has(n.text))) || ['{', '[', '('].includes(n.text))) open++;
    } else if (t.type === 'punct' && open && t.text.startsWith('>') && t.text.length > 1) {
      let rest = t.text;
      while (open && rest.startsWith('>')) { out.push({ type: 'punct', text: '>' }); rest = rest.slice(1); open--; }
      if (rest) out.push({ type: 'punct', text: rest });
      continue;
    } else if (t.type === 'punct' && t.text === '>' && open) open--;
    out.push(t);
  }
  return out;
}

const isWordy = (t) => t && ['word', 'num', 'str', 'tpl', 're'].includes(t.type);
const OPCHARS = '+-*/&|<>=!?%^~.:';

function convertQuotes(text, quotes) {
  const want = quotes === 'double' ? '"' : quotes === 'single' ? "'" : null;
  const have = text[0];
  if (!want || have === want || text.length < 2 || text.at(-1) !== have) return text;
  const body = text.slice(1, -1);
  if (body.includes(want)) return text;                              // would need escapes: leave it
  return want + body.replace(new RegExp(`\\\\${have}`, 'g'), have) + want;
}

/** Spacing between two tokens on one line. `ctx` carries what the line has seen so far. */
function between(a, b, ctx, hadSpace) {
  const A = a.text;
  const B = b.text;
  if (b.type === 'line' || b.type === 'block') return ' ';
  if (a.type === 'block') return hadSpace ? ' ' : '';
  // TypeScript generics: Array<string>, Map<string, number[]>.
  if (b.generic) return '';
  if (a.generic === 'open') return '';
  if (a.generic === 'close') return ['(', '[', ',', ')', '>', ';', '.', '>>'].includes(B) || b.generic ? '' : ' ';
  if (['(', '['].includes(A) || [')', ']', ',', ';'].includes(B)) return '';
  if (A === '.' || A === '?.' || B === '.' || B === '?.') return '';
  if (A === '...' || A === '@' || A === '#') return '';
  if (A === '{') return B === '}' ? '' : ' ';
  if (B === '}') return ' ';
  if (A === ',') return ' ';
  if (A === ';') return ' ';
  if (B === '(' || B === '[') {
    if (a.type === 'word' && (KEYWORDS_BEFORE_PAREN.has(A))) return A === 'function' && !hadSpace && B === '(' ? ' ' : ' ';
    if (isWordy(a) || A === ')' || A === ']' || A === '?.' || A === '!' && a.postfix) return '';
    if (a.type === 'punct' && (a.unary || A === '!' || A === '~')) return '';
    return ' ';
  }
  if (B === '{') return ' ';
  if (a.type === 'punct' && a.unary) return '';
  if (b.type === 'punct' && b.postfix) return '';
  if (A === '!' || A === '~') return '';
  if (B === ':') return b.ternary ? ' ' : '';
  if (A === ':') return ' ';
  if (B === '?') return b.optional ? '' : ' ';
  if (A === '?') return a.optional ? '' : ' ';
  if (b.type === 'punct' && BINARY.has(B)) return ' ';
  if (a.type === 'punct' && BINARY.has(A)) return ' ';
  if (A === ')' || A === ']' || A === '}') return isWordy(b) || b.type === 'punct' ? ' ' : '';
  if (isWordy(a) && isWordy(b)) return ' ';
  return hadSpace ? ' ' : '';
}
/** True when writing A and B with nothing between them would read as different tokens (a - -b, x / /re/). */
function needsGap(A, B) {
  if (!A || !B) return false;
  const t = tokenize(A + B).filter((x) => x.type !== 'ws');
  return t.length !== 2 || t[0].text !== A || t[1].text !== B;
}

/** Marks unary/postfix operators and ternary or optional "?" and ":" on the tokens of one line. */
function classify(sig, stack) {
  const tern = [];
  const gen = [];
  for (let k = 0; k < sig.length; k++) {
    const t = sig[k];
    const p = sig[k - 1];
    const n = sig[k + 1];
    if (t.type !== 'punct') continue;
    if (t.text === '<' && p && p.type === 'word' && n && ((n.type === 'word' && (/^[A-Z]/.test(n.text) || TYPE_WORDS.has(n.text))) || n.text === '{' || n.text === '[' || n.text === '(')) {
      t.generic = 'open'; gen.push(k); continue;
    }
    if ((t.text === '>' || t.text === '>>') && gen.length >= t.text.length) {
      t.generic = 'close'; gen.splice(-t.text.length); continue;
    }
    if (t.text === '+' || t.text === '-') {
      t.unary = !p || (p.type === 'punct' && ![')', ']', '}'].includes(p.text) && !p.postfix) || (p.type === 'word' && UNARY_AFTER_WORD.has(p.text));
    } else if (t.text === '++' || t.text === '--') {
      if (p && (isWordy(p) || [')', ']'].includes(p.text))) t.postfix = true; else t.unary = true;
    } else if (t.text === '!') {
      if (p && (isWordy(p) || [')', ']'].includes(p.text)) && (!n || ['.', ')', ';', ',', ']', '[', '?.', '=', ':'].includes(n.text))) t.postfix = true;
      else t.unary = true;
    } else if (t.text === '?') {
      if (n && [':', ')', ',', '=', ';'].includes(n.text)) t.optional = true; else tern.push(stack.length);
    } else if (t.text === ':') {
      if (tern.length && tern.at(-1) === stack.length) { t.ternary = true; tern.pop(); }
    }
    if (OPENERS[t.text]) stack.push(t.text);
    else if ([')', ']', '}'].includes(t.text)) stack.pop();
  }
}

function formatScript(text, opts) {
  const unit = opts.insertSpaces === false ? '\t' : ' '.repeat(opts.tabSize || 2);
  const jsx = opts.jsx;
  const toks = splitGenerics(tokenize(text));
  // Group the tokens into lines; a template literal or block comment can carry a line on to the next.
  const lines = [[]];
  for (const t of toks) {
    if (t.type === 'nl') lines.push([]);
    else lines.at(-1).push(t);
  }
  const out = [];
  // Each open bracket remembers the indent of the line it was opened on; the lines inside it go one
  // deeper, however many brackets that line opened, and the line that closes it goes back.
  const stack = [];                                                   // { ch, base, isSwitch }
  let prevEnd = null;                                                 // last significant token of the previous code line
  for (const line of lines) {
    const sig = line.filter((t) => t.type !== 'ws');
    if (!sig.length) { out.push(''); continue; }
    if (opts.quotes && opts.quotes !== 'keep') for (const t of sig) if (t.type === 'str') t.text = convertQuotes(t.text, opts.quotes);
    const first = sig[0];
    const top = stack.at(-1);
    const closesFirst = first.type === 'punct' && [')', ']', '}'].includes(first.text);
    let level;
    if (closesFirst) level = top ? top.base : 0;
    else {
      level = top ? top.base + 1 : 0;
      if (top?.isSwitch && !(first.type === 'word' && (first.text === 'case' || first.text === 'default'))) level++;
      // A line that carries on the statement above (a method chain, or after an operator) is indented once more.
      const startsChain = first.type === 'punct' && ['.', '?.', '&&', '||', '??', '+', '-', '*', '?', ':', '|', '&'].includes(first.text) && !first.unary;
      const afterOp = prevEnd && prevEnd.type === 'punct' && (BINARY.has(prevEnd.text) || prevEnd.text === '?') && !prevEnd.generic;
      if (startsChain || afterOp) level++;
    }
    classify(sig, stack.map((x) => x.ch));
    let s = '';
    for (let k = 0; k < line.length; k++) {
      const t = line[k];
      if (t.type === 'ws') continue;
      const si = sig.indexOf(t);
      if (si === 0) { s += t.text; continue; }
      const hadSpace = line[k - 1]?.type === 'ws';
      let gap = jsx ? (hadSpace ? line[k - 1].text : '') : between(sig[si - 1], t, null, hadSpace);
      if (!gap && needsGap(sig[si - 1].text, t.text) && !(sig[si - 1].generic && t.generic)) gap = ' ';
      s += gap + t.text;
    }
    const indent = unit.repeat(Math.max(level, 0));
    // Block comment lines after the first: re-indent " * " lines, leave anything else as written.
    let textOut = indent + s;
    if (sig.some((t) => t.type === 'block' && t.text.includes('\n'))) {
      textOut = textOut.split('\n').map((l, idx) => (idx && /^\s*\*/.test(l) ? `${indent} ${l.trim()}` : l)).join('\n');
    }
    out.push(sig.some((t) => t.type === 'tpl' && t.text.includes('\n')) ? textOut : textOut.replace(/[ \t]+$/gm, ''));
    // Brackets for the next line.
    for (const t of sig) {
      if (t.type !== 'punct') continue;
      if (OPENERS[t.text]) stack.push({ ch: t.text, base: level, isSwitch: t.text === '{' && first.type === 'word' && first.text === 'switch' });
      else if ([')', ']', '}'].includes(t.text)) stack.pop();
    }
    const last = [...sig].reverse().find((t) => t.type !== 'line' && t.type !== 'block');
    prevEnd = last || prevEnd;
  }
  return tidyLines(out);
}

/** Squeezes runs of blank lines to one, drops blank lines just inside braces and at the ends of the file. */
function tidyLines(lines) {
  const out = [];
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    if (l === '') {
      if (!out.length || out.at(-1) === '') continue;
      if (/[{[(]$/.test(out.at(-1))) continue;
      const next = lines.slice(k + 1).find((x) => x !== '');
      if (next === undefined || /^\s*[}\])]/.test(next)) continue;
    }
    out.push(l);
  }
  return `${out.join('\n')}\n`;
}

/** Same tokens, ignoring spacing, so the format can't have changed the code. */
function sameScript(a, b, opts) {
  const norm = (src) => splitGenerics(tokenize(src)).filter((t) => !['ws', 'nl'].includes(t.type)).map((t) => {
    if (t.type === 'str') return convertQuotes(t.text, opts.quotes || 'keep');
    if (t.type === 'block') return t.text.replace(/\s+/g, ' ');
    return t.text;
  }).join('\u0000');
  return norm(a) === norm(b);
}

// ---- JSON ------------------------------------------------------------------------------------------

function formatJson(text, opts) {
  const unit = opts.insertSpaces === false ? '\t' : ' '.repeat(opts.tabSize || 2);
  const toks = tokenize(text);
  const sig = [];
  let blankBefore = false;
  let nlBefore = false;
  let newlines = 0;
  for (const t of toks) {
    if (t.type === 'nl') { newlines++; continue; }
    if (t.type === 'ws') continue;
    sig.push({ ...t, blank: newlines > 1, nl: newlines > 0 });
    newlines = 0;
  }
  void blankBefore; void nlBefore;
  let out = '';
  let depth = 0;
  const nl = () => `\n${unit.repeat(depth)}`;
  // A short array of plain values stays on one line when it fits in 80 columns.
  const inlineArray = (k) => {
    let d = 0;
    let s = '';
    for (let j = k; j < sig.length; j++) {
      const t = sig[j];
      if (t.type === 'line' || t.type === 'block' || t.text === '{') return null;
      if (t.text === '[') d++;
      if (t.text === ']') d--;
      s += t.text === ',' ? ', ' : t.text;
      if (d === 0) return { text: s, end: j };
      if (d > 1) return null;
    }
    return null;
  };
  for (let k = 0; k < sig.length; k++) {
    const t = sig[k];
    const next = sig[k + 1];
    if (t.type === 'line' || t.type === 'block') {
      if (t.nl || !out) { if (out && !/\n[ \t]*$/.test(out)) out += nl(); } else out += ' ';
      out += t.text;
      if (t.type === 'line' && next && next.text !== '}' && next.text !== ']') out += nl();
      continue;
    }
    if (t.text === '[') {
      const flat = inlineArray(k);
      const col = out.length - out.lastIndexOf('\n');
      if (flat && col + flat.text.length <= 80) { out += flat.text; k = flat.end; continue; }
    }
    if (t.text === '{' || t.text === '[') {
      out += t.text;
      if (next && next.text === (t.text === '{' ? '}' : ']')) { out += next.text; k++; continue; }
      depth++;
      out += nl();
      continue;
    }
    if (t.text === '}' || t.text === ']') {
      depth--;
      out = out.replace(/[ \t]*$/, '');
      if (!out.endsWith('\n') || out.trim()) out = out.replace(/\n[ \t]*$/, '') + nl();
      out += t.text;
      continue;
    }
    if (t.text === ',') {
      out += ',';
      if (next && (next.type === 'line') && !next.nl) continue;
      out += next && next.blank ? `\n${nl()}` : nl();
      continue;
    }
    if (t.text === ':') { out += ': '; continue; }
    out += t.text;
  }
  return `${out.replace(/[ \t]+$/gm, '')}\n`;
}

function sameJson(a, b) {
  const norm = (src) => tokenize(src).filter((t) => !['ws', 'nl'].includes(t.type)).map((t) => t.text).join('\u0000');
  return norm(a) === norm(b);
}

// ---- CSS -------------------------------------------------------------------------------------------

function cssTokens(src) {
  const out = [];
  let i = 0;
  let buf = '';
  let nls = 0;
  const flush = () => { if (buf.trim()) out.push({ type: 'text', text: buf, nls }); buf = ''; };
  while (i < src.length) {
    const c = src[i];
    if (src.startsWith('/*', i)) {
      flush();
      const e = src.indexOf('*/', i + 2);
      const end = e === -1 ? src.length : e + 2;
      out.push({ type: 'comment', text: src.slice(i, end), nls }); nls = 0; i = end; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      buf += src.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '(') {                                                  // keep url(...) and other brackets whole
      let d = 0;
      let j = i;
      for (; j < src.length; j++) {
        if (src[j] === '(') d++;
        else if (src[j] === ')' && --d === 0) break;
        else if (src[j] === '"' || src[j] === "'") { const q = src[j]; j++; while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1; }
      }
      buf += src.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '{' || c === '}' || c === ';') {
      flush();
      out.push({ type: c, text: c, nls }); nls = 0; i++; continue;
    }
    if (c === '\n') { if (!buf.trim()) nls++; else buf += ' '; i++; continue; }
    buf += c; i++;
    if (buf.trim().length === 1 && c.trim()) { /* first real character of a chunk */ }
  }
  flush();
  return out;
}

const squash = (s) => {
  // Collapse spaces outside strings and brackets.
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") { let j = i + 1; while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1; out += s.slice(i, j + 1); i = j + 1; continue; }
    if (/\s/.test(c)) { if (!out.endsWith(' ')) out += ' '; i++; continue; }
    out += c; i++;
  }
  return out.trim();
};

function formatCss(text, opts) {
  const unit = opts.insertSpaces === false ? '\t' : ' '.repeat(opts.tabSize || 2);
  const toks = cssTokens(text);
  const lines = [];
  let depth = 0;
  const ind = () => unit.repeat(depth);
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    const next = toks[k + 1];
    if (t.nls > 1 && lines.length && lines.at(-1) !== '') lines.push('');
    if (t.type === 'comment') {
      const own = !lines.length || t.nls > 0 || /[{};]$/.test(lines.at(-1)) === false;
      if (own || !lines.length) lines.push(ind() + t.text.split('\n').map((l, i) => (i ? l.replace(/^\s*(?=\*)/, `${ind()} `) : l)).join('\n'));
      else lines[lines.length - 1] += ` ${t.text}`;
      continue;
    }
    if (t.type === 'text') {
      const chunk = squash(t.text);
      if (next && next.type === '{') {                                 // a selector or @media ... {
        const sel = chunk.startsWith('@') ? chunk.replace(/\(\s*([\w-]+)\s*:\s*/g, '($1: ')
          : chunk.split(/\s*,\s*/).map((part) => part.replace(/\s*([>+~])\s*(?![^(]*\))/g, ' $1 ').replace(/\s+/g, ' ').trim()).join(`,\n${ind()}`);
        lines.push(`${ind()}${sel} {`);
        depth++;
        k++;
        continue;
      }
      // A declaration (prop: value) or a statement (@import ...;).
      let decl = chunk;
      const colon = decl.indexOf(':');
      if (!decl.startsWith('@') && colon > 0) {
        const prop = decl.slice(0, colon).trim();
        const value = decl.slice(colon + 1).trim().replace(/\s*,\s*(?![^(]*\))/g, ', ').replace(/\s*!\s*important/i, ' !important');
        decl = `${prop}: ${value}`;
      }
      const ends = next && next.type === ';';
      lines.push(`${ind()}${decl}${ends || (next && next.type === '}') ? ';' : ''}`);
      if (ends) k++;
      continue;
    }
    if (t.type === '}') {
      depth = Math.max(depth - 1, 0);
      while (lines.at(-1) === '') lines.pop();
      if (lines.at(-1)?.endsWith('{')) lines[lines.length - 1] += '}';
      else lines.push(`${ind()}}`);
      continue;
    }
    if (t.type === '{') { lines.push(`${ind()}{`); depth++; continue; }
    if (t.type === ';') continue;                                       // stray semicolons
  }
  return tidyLines(lines.map((l) => l.replace(/[ \t]+$/gm, '')));
}

function sameCss(a, b) {
  const norm = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/\s+/g, '')).replace(/;(\s*})/g, '$1').replace(/;+/g, ';').replace(/\s+/g, '');
  return norm(a) === norm(b);
}

// ---- HTML ------------------------------------------------------------------------------------------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'param', 'keygen']);
const RAW = new Set(['script', 'style', 'pre', 'textarea']);

function formatHtml(text, opts) {
  const unit = opts.insertSpaces === false ? '\t' : ' '.repeat(opts.tabSize || 2);
  const src = text.replace(/\r\n/g, '\n');
  const out = [];
  let depth = 0;
  let i = 0;
  const lines = src.split('\n');
  let raw = null;                                                      // { tag, start, body: [] } while inside script/style/pre
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (raw) {
      const close = new RegExp(`</${raw.tag}\\s*>`, 'i').exec(line);
      if (!close) { raw.body.push(line); continue; }
      raw.body.push(line.slice(0, close.index));
      out.push(...rawBlock(raw, unit, depth, opts));
      const after = line.slice(close.index + close[0].length).trim();
      depth = raw.depth;
      raw = null;
      if (after) { lines[li] = after; li--; }
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) { out.push(''); continue; }
    // Count the tags on this line.
    const tags = [...trimmed.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g)];
    let lead = 0;
    for (const m of tags) {
      if (m.index !== 0 && trimmed.slice(0, m.index).trim()) break;
      if (m[1] === '/') lead++; else break;
    }
    // A raw element opened on this line and not closed on it: everything up to its closing tag is kept apart.
    let opensRaw = null;
    for (const m of tags) {
      if (!m[2] || m[1] === '/' || !RAW.has(m[2].toLowerCase()) || m[4]) continue;
      const tag = m[2].toLowerCase();
      const restOfLine = trimmed.slice(m.index + m[0].length);
      if (!new RegExp(`</${tag}\\s*>`, 'i').test(restOfLine)) opensRaw = { tag, at: m.index + m[0].length };
    }
    const level = Math.max(depth - lead, 0);
    if (opensRaw) {
      const head = trimmed.slice(0, opensRaw.at);
      out.push(unit.repeat(level) + head);
      for (const m of tags) if (m.index < opensRaw.at) depth += tagDelta(m);
      raw = { tag: opensRaw.tag, body: [trimmed.slice(opensRaw.at)].filter((x) => x.trim()), depth: Math.max(depth - 1, 0) };
      raw.innerDepth = depth;
      depth = raw.innerDepth;
      continue;
    }
    out.push(unit.repeat(level) + trimmed);
    for (const m of tags) depth += tagDelta(m);
    depth = Math.max(depth, 0);
  }
  if (raw) out.push(...raw.body);                                      // never closed: leave it as written
  void i;
  return tidyLines(out);
}
function tagDelta(m) {
  if (!m[2]) return 0;
  const tag = m[2].toLowerCase();
  if (m[4] || VOID.has(tag)) return 0;
  return m[1] === '/' ? -1 : 1;
}
function rawBlock(raw, unit, depth, opts) {
  const body = raw.body.join('\n');
  const close = `${unit.repeat(raw.depth)}</${raw.tag}>`;
  if (raw.tag === 'pre' || raw.tag === 'textarea') return [...raw.body.slice(0, -1), (raw.body.at(-1) || '') + `</${raw.tag}>`];
  const lang = raw.tag === 'style' ? 'css' : 'javascript';
  if (!body.trim()) return [close];
  const formatted = format(dedent(body), lang, { ...opts, jsx: false });
  const inner = (formatted ?? `${dedent(body)}\n`).replace(/\n$/, '').split('\n').map((l) => (l ? unit.repeat(depth) + l : ''));
  return [...inner, close];
}
function dedent(s) {
  const lines = s.replace(/^\n+/, '').replace(/\s+$/, '').split('\n');
  const min = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(min) ? min : 0)).join('\n');
}
function sameHtml(a, b) {
  const pre = (s) => s.replace(/<(pre|textarea)\b[\s\S]*?<\/\1>/gi, (m) => m);
  const norm = (s) => pre(s).replace(/<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>/gi, '<$1$2></$1>').replace(/\s+/g, '');
  return norm(a) === norm(b);
}

// ---- entry point -----------------------------------------------------------------------------------

const FORMATTERS = {
  javascript: [formatScript, sameScript], javascriptreact: [formatScript, sameScript],
  typescript: [formatScript, sameScript], typescriptreact: [formatScript, sameScript],
  json: [formatJson, sameJson], jsonc: [formatJson, sameJson],
  css: [formatCss, sameCss], html: [formatHtml, sameHtml],
};
const FORMAT_LANGUAGES = Object.keys(FORMATTERS);

function format(text, languageId, opts = {}) {
  const pair = FORMATTERS[languageId];
  if (!pair) return null;
  const crlf = /\r\n/.test(text);
  const src = text.replace(/\r\n/g, '\n');
  // JSX text is spaced as written; only indentation changes in files that have JSX.
  const jsx = opts.jsx ?? (languageId.endsWith('react') || (languageId === 'javascript' && /<\/[A-Za-z][\w.]*>|<[A-Za-z][\w.]*[^<>=]*\/>/.test(src)));
  const o = { tabSize: 2, insertSpaces: true, quotes: 'keep', ...opts, jsx };
  let result;
  try { result = pair[0](src, o); } catch { return null; }
  if (!pair[1](src, result, o)) return null;
  return crlf ? result.replace(/\n/g, '\r\n') : result;
}

module.exports = { format, tokenize, FORMAT_LANGUAGES };
