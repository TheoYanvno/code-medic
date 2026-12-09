'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { templatesFor, fileTemplates, expand } = require('../src/templates');
const { analyze } = require('../src/engine');
require('../src/rules');

/** True if a command is installed (the syntax checks skip a language whose compiler is missing). */
const has = (cmd, args = ['--version']) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };

test('every language has templates, each with a prefix, a description and a body', () => {
  for (const lang of ['javascript', 'typescript', 'python', 'java', 'html', 'css', 'javascriptreact', 'typescriptreact']) {
    const list = templatesFor(lang);
    assert.ok(list.length >= 7, lang);
    for (const t of list) assert.ok(t.prefix.startsWith('cm-') && t.description && t.body, `${lang}: ${t.name}`);
  }
  assert.deepStrictEqual(templatesFor('markdown'), []);
  assert.deepStrictEqual(fileTemplates().map((t) => t.language).sort(), ['css', 'html', 'java', 'javascript', 'python', 'python', 'typescript']);
});

test('placeholders expand to their defaults, nested ones and the file name too', () => {
  assert.strictEqual(expand('function ${1:name}(${2:value}) {\n  ${0:return ${2:value};}\n}'), 'function name(value) {\n  return value;\n}');
  assert.strictEqual(expand('public class ${TM_FILENAME_BASE:Main} {}', 'Hello'), 'public class Hello {}');
  assert.strictEqual(expand('`\\${x}`$0'), '`${x}`');
});

test('no template trips Code Medic\'s own rules', () => {
  for (const lang of ['javascript', 'typescript', 'python', 'html', 'css']) {
    for (const t of templatesFor(lang)) {
      const issues = analyze(expand(t.body), lang).map((i) => i.rule);
      assert.deepStrictEqual(issues, [], `${lang}: ${t.name}`);
    }
  }
});

test('the whole-file templates are valid code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-templates-'));
  for (const t of fileTemplates()) {
    if (t.language === 'javascript') {
      const f = path.join(dir, 'script.js'); fs.writeFileSync(f, expand(t.body)); execFileSync(process.execPath, ['--check', f]);
    }
    if (t.language === 'python' && has(process.platform === 'win32' ? 'python' : 'python3')) {
      const f = path.join(dir, `${t.prefix}.py`); fs.writeFileSync(f, expand(t.body));
      execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'py_compile', f]);
    }
    if (t.language === 'java' && has('javac', ['-version'])) {
      const f = path.join(dir, 'Main.java'); fs.writeFileSync(f, expand(t.body, 'Main')); execFileSync('javac', ['-d', dir, f]);
    }
  }
});
