'use strict';
// Templates: ready-made code for JavaScript, TypeScript, Python, Java, HTML and CSS. They live in snippets/*.json, so they
// work as snippets (type a prefix like cm-script) and through the "New file from a template" and "Insert a
// template" commands. Kept free of VS Code so it can be tested.
const path = require('node:path');
const fs = require('node:fs');

const FILES = { javascript: 'javascript', javascriptreact: 'javascript', typescript: 'typescript', typescriptreact: 'typescript', python: 'python', java: 'java', html: 'html', css: 'css' };
const NAMES = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', java: 'Java', html: 'HTML', css: 'CSS' };
const cache = {};

/** The templates for a language: [{ name, prefix, description, body, file }], or [] if it has none. */
function templatesFor(languageId) {
  const file = FILES[languageId];
  if (!file) return [];
  if (!cache[file]) {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'snippets', `${file}.json`), 'utf8'));
    cache[file] = Object.entries(raw).map(([name, s]) => ({
      name, prefix: s.prefix, description: s.description, body: s.body.join('\n'), file: Boolean(s.isFileTemplate),
    }));
  }
  return cache[file];
}

/** Every template that makes a whole new file, with the language it's in. */
function fileTemplates() {
  return Object.keys(NAMES).flatMap((lang) => templatesFor(lang).filter((t) => t.file).map((t) => ({ ...t, language: lang, languageName: NAMES[lang] })));
}

/** A snippet body as the plain code it becomes when every placeholder keeps its default. */
function expand(body, fileName = 'Main') {
  let out = body.replace(/\$\{TM_FILENAME_BASE(?::([^}]*))?\}/g, () => fileName);
  // placeholders can nest (${0:return ${2:value};}), so unwrap from the inside out
  for (let i = 0; i < 5; i++) out = out.replace(/\$\{\d+:([^${}]*)\}/g, '$1');
  return out.replace(/\$\{\d+\}|\$\d+/g, '').replace(/\\\$/g, '$');
}

module.exports = { templatesFor, fileTemplates, expand, NAMES };
