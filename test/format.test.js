'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { format } = require('../src/format');

const js = (src, opts) => format(src, 'javascript', opts);

test('JavaScript: indentation, spacing around operators, commas and braces', () => {
  assert.strictEqual(js('function add(x,y){\nreturn x+y\n}\n'), 'function add(x, y) {\n  return x + y\n}\n');
  assert.strictEqual(js('if(a===b){go()}else{stop()}'), 'if (a === b) { go() } else { stop() }\n');
  assert.strictEqual(js('const o={a:1,b:[1,2]}'), 'const o = { a: 1, b: [1, 2] }\n');
  assert.strictEqual(js('for(let i=0;i<10;i++){}'), 'for (let i = 0; i < 10; i++) {}\n');
});

test('JavaScript: unary operators, ternaries, arrows, spread and regexes keep their meaning', () => {
  assert.strictEqual(js('x = -a + -b; y = !ok; z = a ?b:c'), 'x = -a + -b; y = !ok; z = a ? b : c\n');
  assert.strictEqual(js('const f=(...xs)=>xs.map(x=>x*2)'), 'const f = (...xs) => xs.map(x => x * 2)\n');
  assert.strictEqual(js('const r=/a+b/g.test(s)'), 'const r = /a+b/g.test(s)\n');
  assert.strictEqual(js('x = a - -b'), 'x = a - -b\n');
});

test('JavaScript: a body opened by several brackets on one line is indented once', () => {
  assert.strictEqual(js('list.forEach((x) => {\nuse(x)\n})'), 'list.forEach((x) => {\n  use(x)\n})\n');
  assert.strictEqual(js('call(a, {\nb: 1\n})'), 'call(a, {\n  b: 1\n})\n');
});

test('JavaScript: switch cases, method chains and lines after an operator', () => {
  assert.strictEqual(js('switch(a){\ncase 1:\ngo()\nbreak\ndefault:\nstop()\n}'),
    'switch (a) {\n  case 1:\n    go()\n    break\n  default:\n    stop()\n}\n');
  assert.strictEqual(js('items\n.filter(Boolean)\n.map(f)'), 'items\n  .filter(Boolean)\n  .map(f)\n');
  assert.strictEqual(js('const total =\nprice * qty'), 'const total =\n  price * qty\n');
});

test('JavaScript: strings, templates and comments are never changed inside', () => {
  assert.strictEqual(js('const s = "a  +  b"  // keep  this\n'), 'const s = "a  +  b" // keep  this\n');
  assert.strictEqual(js('const t = `x\n   ${ a+b }\n`'), 'const t = `x\n   ${ a+b }\n`\n');
});

test('JavaScript: blank lines are squeezed, trailing spaces trimmed, one newline at the end', () => {
  assert.strictEqual(js('\n\na()   \n\n\n\nb()\n\n'), 'a()\n\nb()\n');
  assert.strictEqual(js('function f() {\n\n  go()\n\n}\n'), 'function f() {\n  go()\n}\n');
});

test('quotes can be made double or single when no escapes are needed; CRLF files stay CRLF', () => {
  assert.strictEqual(js("a('x', 'it\\'s', \"y\")", { quotes: 'double' }), 'a("x", "it\'s", "y")\n');
  assert.strictEqual(js('a("x", \'say "hi"\')', { quotes: 'single' }), 'a(\'x\', \'say "hi"\')\n');
  assert.strictEqual(js('a()\r\nb()\r\n'), 'a()\r\nb()\r\n');
  assert.strictEqual(js('x  =  1', { tabSize: 4 }), 'x = 1\n');
  assert.strictEqual(js('if (a) {\nb()\n}', { insertSpaces: false }), 'if (a) {\n\tb()\n}\n');
});

test('TypeScript: types, generics, optional and non-null marks', () => {
  const ts = (s) => format(s, 'typescript');
  assert.strictEqual(ts('interface U{name:string;age?:number}'), 'interface U { name: string; age?: number }\n');
  assert.strictEqual(ts('const m:Map<string,Array<number>>=new Map()'), 'const m: Map<string, Array<number>> = new Map()\n');
  assert.strictEqual(ts('function first<T>(xs:T[]):T|undefined{return xs[0]}'), 'function first<T>(xs: T[]): T | undefined { return xs[0] }\n');
  assert.strictEqual(ts('const v = obj!.value; ok = i<10'), 'const v = obj!.value; ok = i < 10\n');
});

test('JSX keeps its spacing; only indentation changes', () => {
  assert.strictEqual(format('function A(){\nreturn (\n<div>  Hi  {name}</div>\n)\n}', 'javascriptreact'),
    'function A(){\n  return (\n    <div>  Hi  {name}</div>\n  )\n}\n');
});

test('code that might not survive formatting is left alone', () => {
  assert.strictEqual(format('x', 'python'), null);
});

test('JSON: one key per line, short arrays inline, comments kept in JSONC', () => {
  assert.strictEqual(format('{"a":1,"b":[1,2,3],"c":{"d":null},"e":{}}', 'json'),
    '{\n  "a": 1,\n  "b": [1, 2, 3],\n  "c": {\n    "d": null\n  },\n  "e": {}\n}\n');
  assert.strictEqual(format('{\n// note\n"a": 1, // why\n"b": 2}', 'jsonc'), '{\n  // note\n  "a": 1, // why\n  "b": 2\n}\n');
});

test('CSS: one declaration per line, one selector per line, spacing and the last semicolon', () => {
  assert.strictEqual(format('a,b>c{color:red;margin:0 auto}', 'css'), 'a,\nb > c {\n  color: red;\n  margin: 0 auto;\n}\n');
  assert.strictEqual(format('@media (max-width:600px){.x{display:none}}', 'css'), '@media (max-width: 600px) {\n  .x {\n    display: none;\n  }\n}\n');
  assert.strictEqual(format('.a{background:url(a,b.png);font:12px Arial,sans-serif!important}', 'css'),
    '.a {\n  background: url(a,b.png);\n  font: 12px Arial, sans-serif !important;\n}\n');
});

test('HTML: tags indented by nesting, with styles and scripts formatted and <pre> left alone', () => {
  const out = format('<div>\n<p>Hi</p>\n<img src="a.png">\n<style>\nb{color:red}\n</style>\n<pre>\n  keep   me\n</pre>\n<script>\nif(a){go()}\n</script>\n</div>', 'html');
  assert.strictEqual(out, '<div>\n  <p>Hi</p>\n  <img src="a.png">\n  <style>\n    b {\n      color: red;\n    }\n  </style>\n  <pre>\n  keep   me\n</pre>\n  <script>\n    if (a) { go() }\n  </script>\n</div>\n');
});

test('formatting is stable: formatting twice gives the same result', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'src')).filter((n) => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
    const once = format(src, 'javascript');
    assert.notStrictEqual(once, null, f);
    assert.strictEqual(format(once, 'javascript'), once, f);
  }
});
