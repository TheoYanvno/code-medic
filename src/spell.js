'use strict';
// Spell checker: finds misspelled words in comments, strings, page text and Markdown, and suggests fixes.
// It knows nothing about VS Code, so it can be tested with plain Node.
//
// spellIssues(text, languageId, extraWords) -> [{ line, start, end, word }]
// suggest(word, extraWords) -> up to 5 corrections, in the word's own case.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { mask } = require('./engine');

const DICT_DIR = path.join(__dirname, '..', 'dict');
let dictionary = null;

/** The English word list plus programming words, loaded the first time it's needed. */
function words() {
  if (!dictionary) {
    const english = zlib.gunzipSync(fs.readFileSync(path.join(DICT_DIR, 'en_US.txt.gz'))).toString('utf8');
    const code = fs.readFileSync(path.join(DICT_DIR, 'code.txt'), 'utf8');
    dictionary = new Set();
    for (const w of english.split('\n')) if (w) dictionary.add(w);
    for (const w of code.split(/\s+/)) if (w) dictionary.add(w.toLowerCase());
  }
  return dictionary;
}

/** Code languages, and which comment and string syntax to read them with. */
const CODE = {
  javascript: 'js', javascriptreact: 'js', typescript: 'ts', typescriptreact: 'ts', java: 'js',
  python: 'py', css: 'css', scss: 'css', less: 'css', csharp: 'js', c: 'js', cpp: 'js', go: 'js', rust: 'js',
};
/** Prose languages, checked as a whole (apart from code blocks and links). */
const PROSE = new Set(['markdown', 'plaintext', 'html']);
const LANGUAGES = [...Object.keys(CODE), ...PROSE];

function known(word, extra) {
  const dict = words();
  if (dict.has(word) || extra.has(word)) return true;
  const lower = word.toLowerCase();
  if (dict.has(lower) || extra.has(lower)) return true;
  const cap = lower[0].toUpperCase() + lower.slice(1);   // "monday" when the list has "Monday"
  return dict.has(cap);
}

/** Splits an identifier-like run into words: getUserName -> get User Name, HTMLParser -> HTML Parser. */
function splitWords(run, offset) {
  const out = [];
  const re = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+(?:'[a-z]+)?/g;
  let m;
  while ((m = re.exec(run))) out.push({ word: m[0], start: offset + m.index });
  return out;
}

/** Blanks the parts of a line that aren't prose: URLs, emails, paths, hex, numbers-with-letters. */
function blankNoise(s) {
  return s
    .replace(/\b(?:https?|ftp|file):\/\/\S+/g, (m) => ' '.repeat(m.length))
    .replace(/\S+@\S+\.\S+/g, (m) => ' '.repeat(m.length))
    .replace(/\S*[/\\]\S*/g, (m) => ' '.repeat(m.length))           // paths like src/app.js or C:\temp
    .replace(/\S*\.\S*[A-Za-z]\S*\.\S*/g, (m) => ' '.repeat(m.length))  // dotted names like a.b.c
    .replace(/\b[\w-]*\d[\w-]*\b/g, (m) => ' '.repeat(m.length))     // utf8, h1, 0xff, v2
    .replace(/&[a-z]+;/g, (m) => ' '.repeat(m.length));              // &nbsp;
}

/** For each line, the text to spell check with everything else blanked to spaces (columns kept). */
function regions(text, languageId) {
  const lines = text.split(/\r?\n/);
  const code = CODE[languageId];
  if (code) {
    const state = { inBlock: false, inString: null, inTag: false };
    return lines.map((raw) => {
      const masked = mask(raw, code, state);
      // Characters blanked by the mask are inside strings and comments; that's what gets checked.
      let out = '';
      for (let i = 0; i < raw.length; i++) out += masked[i] === raw[i] && raw[i] !== ' ' ? ' ' : raw[i];
      return out;
    });
  }
  let whole = text.replace(/\r\n/g, '\n');
  const keep = (m) => m.replace(/[^\n]/g, ' ');
  if (languageId === 'markdown') {
    whole = whole
      .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, keep)    // fenced code blocks
      .replace(/`[^`\n]*`/g, keep)                                 // inline code
      .replace(/\]\([^)\n]*\)/g, keep)                             // link targets
      .replace(/<[^>\n]*>/g, keep);                                // inline HTML tags
  }
  if (languageId === 'html') {
    whole = whole
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, keep)
      .replace(/<!--|-->/g, keep)
      .replace(/<[^>]*>/g, (tag) => {                             // keep only alt, title and placeholder text
        let out = keep(tag);
        const re = /\b(alt|title|placeholder|aria-label)\s*=\s*"([^"]*)"/gi;
        let m;
        while ((m = re.exec(tag))) {
          const at = m.index + m[0].length - 1 - m[2].length;
          out = out.slice(0, at) + m[2] + out.slice(at + m[2].length);
        }
        return out;
      });
  }
  return whole.split('\n');
}

/**
 * Finds misspelled words. Words under 4 letters and ALL-CAPS words (acronyms) are skipped.
 * `extra` is a list of words the user added to their dictionary.
 */
function spellIssues(text, languageId, extra = []) {
  if (!LANGUAGES.includes(languageId)) return [];
  const extraSet = new Set(extra.flatMap((w) => [w, w.toLowerCase()]));
  const issues = [];
  regions(text, languageId).forEach((lineText, line) => {
    const clean = blankNoise(lineText);
    const runRe = /[A-Za-z][A-Za-z']*/g;
    let m;
    while ((m = runRe.exec(clean))) {
      const run = m[0].replace(/'+$/, '').replace(/'s$/, '');
      for (const { word, start } of splitWords(run, m.index)) {
        if (word.length < 4 || word === word.toUpperCase()) continue;
        if (!known(word, extraSet)) issues.push({ line, start, end: start + word.length, word });
      }
    }
  });
  return issues;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const VOWELS = 'aeiouy';
/** Every word one edit away, with a cost: likely slips (swapped letters, a doubled or dropped double
 *  letter, one vowel for another) cost less than other edits, so "recieve" suggests "receive" first. */
function edits1(w) {
  const out = new Map();
  const add = (word, cost) => { if (word !== w && !(out.get(word) <= cost)) out.set(word, cost); };
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i);
    const b = w.slice(i);
    if (b) add(a + b.slice(1), b[0] === a.slice(-1) || b[0] === b[1] ? 0.5 : 1);            // delete
    if (b.length > 1) add(a + b[1] + b[0] + b.slice(2), 0.5);                                 // swap
    for (const c of LETTERS) {
      if (b) add(a + c + b.slice(1), VOWELS.includes(c) && VOWELS.includes(b[0]) ? 0.7 : 1);  // replace
      add(a + c + b, c === a.slice(-1) || c === b[0] ? 0.5 : 1);                                // insert
    }
  }
  return out;
}

function matchCase(original, word) {
  if (original === original.toUpperCase()) return word.toUpperCase();
  if (original[0] === original[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

/** Up to five corrections, closest first (one edit away before two), in the original word's case. */
function suggest(word, extra = []) {
  const extraSet = new Set(extra.map((w) => w.toLowerCase()));
  const lower = word.toLowerCase();
  const ok = (w) => w.length > 1 && known(w, extraSet);
  const found = new Map();                                       // candidate -> cost
  const near = edits1(lower);
  for (const [w, cost] of near) if (ok(w)) found.set(w, cost);
  if (found.size < 5 && lower.length <= 14) {
    for (const [e, c1] of near) {
      for (const [f, c2] of edits1(e)) {
        if (f !== lower && !found.has(f) && ok(f)) found.set(f, Math.max(c1 + c2, 1.5));
      }
    }
  }
  const score = (w) => found.get(w) + (w[0] === lower[0] ? 0 : 0.6) + (w.at(-1) === lower.at(-1) ? 0 : 0.2);
  const ranked = [...found.keys()].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  return [...new Set(ranked.map((w) => matchCase(word, w)))].slice(0, 5);
}

module.exports = { spellIssues, suggest, splitWords, LANGUAGES, words };
