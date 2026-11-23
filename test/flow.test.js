'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { analyze } = require('../src/engine');
const { quickFixes, applyEdits } = require('../src/fixes');
require('../src/rules');

const only = (text, lang) => analyze(text, lang).filter((i) => i.rule === 'unreachable-code');
/** Applies one of an issue's fixes the way VS Code does, bottom-up. */
const apply = (text, issue, n) => applyEdits(text, [...quickFixes(issue)[n].edits].sort((a, b) =>
  b.start.line - a.start.line || b.start.character - a.start.character));

test('code after return in JavaScript is flagged and removed or commented out as a block', () => {
  const text = 'function f(a) {\n  return a;\n  a++;\n\n  save(a);\n}';
  const [issue] = only(text, 'javascript');
  assert.strictEqual(issue.line, 2);
  assert.strictEqual(issue.message, 'Unreachable code after return');
  assert.strictEqual(apply(text, issue, 0), 'function f(a) {\n  return a;\n}');
  assert.strictEqual(apply(text, issue, 1), 'function f(a) {\n  return a;\n  // a++;\n\n  // save(a);\n}');
  assert.strictEqual(only(text, 'javascript').length, 1);   // one issue for the whole block
});

test('throw, break and continue count too, in TypeScript as well', () => {
  assert.strictEqual(only('if (x) {\n  throw new Error("no");\n  done = true;\n}', 'typescript').length, 1);
  assert.strictEqual(only('for (;;) {\n  break;\n  i++;\n}', 'javascript')[0].message, 'Unreachable code after break');
  assert.match(only('while (a) {\n  continue;\n  b();\n}', 'javascript')[0].why, /the loop body/);
});

test('code that still runs after an exit is left alone', () => {
  const fine = [
    'if (x) return;\ngo();',                                  // the return is inside the if
    'switch (k) {\n  case 1:\n    return a;\n  case 2:\n    return b;\n  default:\n    break;\n}',
    'function f() {\n  return helper();\n  function helper() { return 1; }\n}',   // hoisted
    'return (\n  a +\n  b\n);',                               // one statement over several lines
    'return a\n  .map(f);',
    'return a ||\nb;',
    'try {\n  return a;\n} catch (e) {\n  log(e);\n} finally {\n  done();\n}',
    'function f() {\n  return 1;\n  // a note after the return\n}',
    'const s = `\n  return 1;\n  two\n`;',                    // inside a template literal
    'function f() {\n  return `<b ${a ? `x` : "y"}>\n  ${name}\n  </b>`;\n}',   // a template that spans lines
  ];
  for (const code of fine) assert.deepStrictEqual(only(code, 'javascript'), [], code);
});

test('Python: code after return or raise, up to the end of the block, even at the end of the file', () => {
  const text = 'def f(x):\n    if x:\n        raise ValueError(x)\n        print(x)\n    return x\n    x += 1\n    log(x)';
  const issues = only(text, 'python');
  assert.deepStrictEqual(issues.map((i) => [i.line, i.message]), [[3, 'Unreachable code after raise'], [5, 'Unreachable code after return']]);
  assert.strictEqual(apply(text, issues[1], 0), 'def f(x):\n    if x:\n        raise ValueError(x)\n        print(x)\n    return x');
  assert.strictEqual(apply(text, issues[0], 0), 'def f(x):\n    if x:\n        raise ValueError(x)\n    return x\n    x += 1\n    log(x)');
  assert.strictEqual(apply(text, issues[1], 1).split('\n').slice(5).join('\n'), '    # x += 1\n    # log(x)');
});

test('Python: branches, continued lines and docstrings are left alone', () => {
  const fine = [
    'if a:\n    return 1\nelse:\n    return 2',
    'try:\n    return go()\nexcept ValueError:\n    return None',
    'return go(a,\n          b)',
    'return a + \\\n    b',
    'if a: return 1\nb = 2',
    's = """\nreturn 1\nmore\n"""',
    'def f():\n    return 1\n    # done\n',
  ];
  for (const code of fine) assert.deepStrictEqual(only(code, 'python'), [], code);
});
