'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { inlineMessages, inlineDecoration } = require('../src/inline');

test('each line shows its most serious problem, with a count of the rest', () => {
  const shown = inlineMessages([
    { line: 2, severity: 1, message: 'Unused variable', source: 'eslint' },
    { line: 2, severity: 0, message: 'Missing bracket\nmore detail', source: 'ts' },
    { line: 0, severity: 2, message: 'Info here' },
  ]);
  assert.deepStrictEqual(shown, [
    { line: 0, level: 'info', text: 'Info here' },
    { line: 2, level: 'error', text: 'ts: Missing bracket (+1 more)' },
  ]);
});

test('the level setting hides less serious problems, and long messages are cut', () => {
  assert.deepStrictEqual(inlineMessages([{ line: 0, severity: 1, message: 'w' }], { minLevel: 'error' }), []);
  assert.deepStrictEqual(inlineMessages([{ line: 0, severity: 3, message: 'h' }]), []);
  const [long] = inlineMessages([{ line: 0, severity: 0, message: 'x'.repeat(300) }], { maxLength: 50 });
  assert.strictEqual(long.text.length, 50);
  assert.ok(long.text.endsWith('…'));
});

test('the decoration writes after the line in the level colour', () => {
  const d = inlineDecoration('error');
  assert.strictEqual(d.isWholeLine, true);
  assert.match(d.after.color, /^#/);
});
