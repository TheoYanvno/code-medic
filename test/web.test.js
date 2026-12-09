'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { analyze } = require('../src/engine');
const { quickFixes, applyEdits, planFixAll } = require('../src/fixes');
require('../src/rules');

const rules = (text, lang) => analyze(text, lang).map((i) => i.rule);
const apply = (text, issue, n) => applyEdits(text, quickFixes(issue)[n].edits);

test('an image without alt text gets a description or alt="" for a decorative one', () => {
  const text = '<p><img src="cat.png"></p>';
  const [issue] = analyze(text, 'html');
  assert.strictEqual(issue.rule, 'img-alt');
  assert.strictEqual(apply(text, issue, 0), '<p><img src="cat.png" alt="Describe the image"></p>');
  assert.strictEqual(apply(text, issue, 1), '<p><img src="cat.png" alt=""></p>');
  const selfClosing = '<img src="a.png" />';
  assert.strictEqual(apply(selfClosing, analyze(selfClosing, 'html')[0], 1), '<img src="a.png" alt="" />');
});

test('images with alt, commented-out images and text with apostrophes are handled', () => {
  assert.deepStrictEqual(rules('<img src="a.png" alt="A cat">', 'html'), []);
  assert.deepStrictEqual(rules('<!-- <img src="x.png"> -->', 'html'), []);
  assert.deepStrictEqual(rules('<!--\n<img src="x.png">\n-->', 'html'), []);
  assert.deepStrictEqual(rules('<p>Don\'t miss it: <img src="x.png"></p>', 'html'), ['img-alt']);
  assert.deepStrictEqual(rules('<img src="x.png" title="alt=">', 'html'), ['img-alt']);   // alt= inside a value doesn't count
});

test('a page without a language gets lang="en"', () => {
  const text = '<html>';
  const [issue] = analyze(text, 'html');
  assert.strictEqual(issue.rule, 'html-lang');
  assert.strictEqual(apply(text, issue, 0), '<html lang="en">');
  assert.match(apply(text, issue, 1), /<!-- code-medic-ignore -->$/);
  assert.deepStrictEqual(rules('<html lang="es">', 'html'), []);
});

test('!important can be removed or kept on purpose', () => {
  const text = 'a { color: red !important; }';
  const [issue] = analyze(text, 'css');
  assert.strictEqual(apply(text, issue, 0), 'a { color: red; }');
  assert.match(apply(text, issue, 1), /\/\* code-medic-ignore \*\/$/);
});

test('0px becomes 0, but 10px, 0.5em, 0%, 0s, urls and comments are left alone', () => {
  const text = 'a { margin: 0px; padding: 10px 0em; }';
  assert.deepStrictEqual(rules(text, 'css'), ['zero-unit', 'zero-unit']);
  assert.deepStrictEqual(rules('@keyframes f { 0% { top: 0; } }\n.b { width: 0.5em; transition: all 0s; }', 'css'), []);
  assert.deepStrictEqual(rules('a { background: url(http://x.com/0px.png); }\n/* margin: 0px */', 'css'), []);
  assert.deepStrictEqual(rules('a { background: url("img/0px.png"); }', 'css'), []);
  const plan = planFixAll(analyze(text, 'css'));
  assert.strictEqual(applyEdits(text, plan.edits), 'a { margin: 0; padding: 10px 0; }');   // safe for Fix All
});

test('// is not a comment in CSS, so a rule after a url still counts', () => {
  assert.deepStrictEqual(rules('a { background: url(http://x.com/a.png); margin: 0px; }', 'css'), ['zero-unit']);
});
