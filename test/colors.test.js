'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { languageDecoration, rgba } = require('../src/colors');

test('text mode colours the code; tint mode keeps syntax colours with a faint background', () => {
  assert.strictEqual(languageDecoration('typescript', 'text').color, '#e5534b');
  assert.strictEqual(languageDecoration('typescriptreact', 'text').color, '#e5534b');
  assert.strictEqual(languageDecoration('javascript', 'text').color, '#e3b341');
  assert.strictEqual(languageDecoration('java', 'text').color, '#e3b341');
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
