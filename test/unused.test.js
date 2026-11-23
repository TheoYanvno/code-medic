'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { analyze } = require('../src/engine');
const { quickFixes, applyEdits } = require('../src/fixes');
require('../src/rules');

const only = (text, lang) => analyze(text, lang).filter((i) => i.rule === 'unused-variable');
const apply = (text, issue, n) => applyEdits(text, [...quickFixes(issue)[n].edits].sort((a, b) =>
  b.start.line - a.start.line || b.start.character - a.start.character));

test('an unused variable in a function is removed or renamed', () => {
  const text = 'function f(a) {\n  const total = a * 2;\n  return a;\n}';
  const [issue] = only(text, 'javascript');
  assert.strictEqual(issue.message, '"total" is given a value but never used');
  assert.strictEqual(text.split('\n')[1].slice(issue.start, issue.end), 'total');
  assert.strictEqual(apply(text, issue, 0), 'function f(a) {\n  return a;\n}');
  assert.strictEqual(apply(text, issue, 1).split('\n')[1], '  const _total = a * 2;');
});

test('a call keeps running when its unused result is dropped', () => {
  const text = 'async function f() {\n  const res = await save(user);\n  let x: Result = new Thing(1);\n}';
  const issues = only(text, 'typescript');
  assert.strictEqual(issues.length, 2);
  assert.strictEqual(apply(text, issues[0], 0).split('\n')[1], '  await save(user);');
  assert.strictEqual(apply(text, issues[1], 0).split('\n')[2], '  new Thing(1);');
});

test('a value over several lines is renamed or marked, never half removed', () => {
  const text = 'function f() {\n  const config = {\n    a: 1,\n  };\n}';
  const [issue] = only(text, 'javascript');
  assert.deepStrictEqual(quickFixes(issue).map((q) => q.title), ['Rename to _config (kept on purpose) (Code Medic)', 'Keep it and mark this line as intended (Code Medic)']);
});

test('used, top-level, underscored and multi-name variables are left alone', () => {
  const fine = [
    'function f() {\n  const a = 1;\n  return a;\n}',
    'function f() {\n  const a = 1;\n  return `${a}`;\n}',       // used in a template literal
    'function f() {\n  const a = 1;\n  return <b>{a}</b>;\n}',     // used in JSX
    'const top = 1;',
    'function f() {\n  const _skip = 1;\n}',
    'function f() {\n  let a = 1, b = 2;\n}',
    'function f() {\n  const { a } = obj;\n}',
    'function f() {\n  if (a === 1) go();\n}',
  ];
  for (const code of fine) assert.deepStrictEqual(only(code, 'javascript'), [], code);
});

test('Python: an unused local in a def; the call stays when the name goes', () => {
  const text = 'def f(path):\n    data = read(path)\n    count = 0\n    return path';
  const issues = only(text, 'python');
  assert.deepStrictEqual(issues.map((i) => i.message), ['"data" is given a value but never used', '"count" is given a value but never used']);
  assert.strictEqual(apply(text, issues[0], 0).split('\n')[1], '    read(path)');
  assert.strictEqual(apply(text, issues[1], 0), 'def f(path):\n    data = read(path)\n    return path');
  assert.strictEqual(apply(text, issues[1], 1).split('\n')[2], '    _count = 0');
});

test('Python: module and class variables, keyword arguments and used names are left alone', () => {
  const fine = [
    'LIMIT = 10',
    'class A:\n    size = 3',
    'def make():\n    class Handler:\n        version = "1"\n    return Handler',
    'def f():\n    go(\n        name=1,\n    )',
    'def f():\n    total = 0\n    total += 1\n    return total',
    'def f():\n    name = "x"\n    return f"{name}"',
    'def f():\n    if a == 1:\n        pass',
    'def f():\n    a, b = pair()\n    _ = 1',
  ];
  for (const code of fine) assert.deepStrictEqual(only(code, 'python'), [], code);
});
