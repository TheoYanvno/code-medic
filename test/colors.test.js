'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { languageDecoration, rgba } = require('../src/colors');

test('text mode colours the code; tint mode keeps syntax colours with a faint background', () => {
  assert.strictEqual(languageDecoration('typescript', 'text').color, '#e5534b');
  assert.strictEqual(languageDecoration('typescriptreact', 'text').color, '#e5534b');
  assert.strictEqual(languageDecoration('javascript', 'text').color, '#e3b341');
  assert.strictEqual(languageDecoration('java', 'text').color, '#b07219');
  assert.strictEqual(languageDecoration('html', 'text').color, '#f0883e');
  assert.strictEqual(languageDecoration('css', 'text').color, '#a371f7');
  assert.strictEqual(languageDecoration('python', 'text').color, '#4a90e2');
  const tint = languageDecoration('python', 'tint');
  assert.strictEqual(tint.color, undefined);
  assert.strictEqual(tint.backgroundColor, 'rgba(74, 144, 226, 0.07)');
  assert.strictEqual(tint.borderColor, '#4a90e2');
});

test('no colour for other languages, for "off", or for an unknown setting', () => {
  assert.strictEqual(languageDecoration('markdown', 'text'), null);
  assert.strictEqual(languageDecoration('python', 'off'), null);
  assert.strictEqual(languageDecoration('python', 'rainbow'), null);
  assert.strictEqual(rgba('#000000', 1), 'rgba(0, 0, 0, 1)');
});

test('every language has its own colour', () => {
  const { COLORS } = require('../src/colors');
  const one = ['typescript', 'javascript', 'python', 'java', 'html', 'css'].map((l) => COLORS[l]);
  assert.strictEqual(new Set(one).size, one.length);
  assert.strictEqual(COLORS.typescriptreact, COLORS.typescript);   // JSX and TSX share their language's colour
  assert.strictEqual(COLORS.javascriptreact, COLORS.javascript);
});
