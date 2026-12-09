'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spellIssues, suggest, splitWords } = require('../src/spell');

const words = (text, lang, extra) => spellIssues(text, lang, extra).map((i) => i.word);

test('comments and strings are checked in code, but not the code itself', () => {
  assert.deepStrictEqual(words('// Recieve the mesage\nconst recieveAll = "Helo";\n', 'javascript'), ['Recieve', 'mesage', 'Helo']);
  assert.deepStrictEqual(words('# definately\ndef fn():\n    """A docstrng"""\n', 'python'), ['definately', 'docstrng']);
});

test('identifiers inside text are split on camelCase and snake_case', () => {
  assert.deepStrictEqual(splitWords('getUserName', 0).map((w) => w.word), ['get', 'User', 'Name']);
  assert.deepStrictEqual(splitWords('HTMLParser', 0).map((w) => w.word), ['HTML', 'Parser']);
  assert.deepStrictEqual(words('// call getUsreName first', 'javascript'), ['Usre']);
});

test('short words, acronyms, URLs, paths, emails and words with digits are skipped', () => {
  assert.deepStrictEqual(words('// teh JSONX https://exmaple.com src/aplp.js me@exmaple.com utf8x h1zz', 'javascript'), []);
});

test('Markdown skips code blocks, inline code and link targets; HTML checks text and alt text only', () => {
  assert.deepStrictEqual(words('A speling slip.\n```\nconst blargh = 1\n```\nSee `codez` and [docs](http://x/qqqq).\n', 'markdown'), ['speling']);
  assert.deepStrictEqual(words('<p class="wrold">Helo <img alt="Wrold"></p><script>var qqqq = "zzzzx"</script>', 'html'), ['Helo', 'Wrold']);
});

test('the right spot is reported, and words from the user dictionary are accepted', () => {
  const [i] = spellIssues('x = 1  # a recieve', 'python');
  assert.deepStrictEqual([i.line, i.start, i.end], [0, 11, 18]);
  assert.deepStrictEqual(words('// Zorblax rules', 'javascript', ['zorblax']), []);
  assert.deepStrictEqual(words('// npm eslint async webpack', 'javascript'), []);   // programming words are known
});

test('suggestions put the likeliest fix first and keep the case', () => {
  assert.strictEqual(suggest('recieve')[0], 'receive');
  assert.strictEqual(suggest('definately')[0], 'definitely');
  assert.strictEqual(suggest('Mesage')[0], 'Message');
  assert.strictEqual(suggest('LENGHT')[0], 'LENGTH');
  assert.ok(suggest('wrold').length <= 5);
});

test('other languages are left alone', () => {
  assert.deepStrictEqual(spellIssues('recieve', 'yaml'), []);
});
