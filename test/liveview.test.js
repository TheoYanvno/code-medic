'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runnerFor, runFile, pageHtml, withStyles, linksTo } = require('../src/liveview');

test('each language runs with the right command, and Python is "python" on Windows', () => {
  assert.deepStrictEqual(runnerFor('javascript', 'a.js'), { command: 'node', args: ['a.js'] });
  assert.deepStrictEqual(runnerFor('typescript', 'a.ts').args, ['--experimental-strip-types', '--no-warnings', 'a.ts']);
  assert.strictEqual(runnerFor('python', 'a.py', 'win32').command, 'python');
  assert.strictEqual(runnerFor('python', 'a.py', 'linux').command, 'python3');
  assert.deepStrictEqual(runnerFor('java', 'Main.java'), { command: 'java', args: ['Main.java'] });
  assert.strictEqual(runnerFor('html', 'a.html'), null);
});

test('a run collects what is printed, errors and the exit code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-run-'));
  const f = path.join(dir, 'a.js');
  fs.writeFileSync(f, 'console.log("out"); console.error("err"); process.exitCode = 3;');
  const r = await runFile({ command: process.execPath, args: [f] });
  assert.strictEqual(r.stdout.trim(), 'out');
  assert.strictEqual(r.stderr.trim(), 'err');
  assert.strictEqual(r.code, 3);
  assert.strictEqual(r.timedOut, false);
});

test('a run that never ends is stopped, and a missing program is reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-run-'));
  const f = path.join(dir, 'loop.js');
  fs.writeFileSync(f, 'for (;;) {}');
  const r = await runFile({ command: process.execPath, args: [f] }, { timeoutMs: 300 });
  assert.strictEqual(r.timedOut, true);
  const m = await runFile({ command: 'no-such-program-code-medic', args: [] });
  assert.strictEqual(m.missing, true);
  assert.match(m.stderr, /was not found/);
});

test('the page escapes what it shows and explains each outcome', () => {
  const page = pageHtml({ title: 'a.js', languageId: 'javascript', result: { stdout: '<b>', stderr: '', code: 0, ms: 5 } });
  assert.match(page, /&lt;b&gt;/);
  assert.match(page, /Finished/);
  assert.match(pageHtml({ title: 'a.js', languageId: 'javascript', result: { stdout: '', stderr: 'x', code: 1, ms: 5 } }), /error code 1/);
  assert.match(pageHtml({ title: 'a.js', languageId: 'javascript', result: { stdout: '', stderr: '', code: null, ms: 5, timedOut: true } }), /Stopped after 10 seconds/);
  assert.match(pageHtml({ title: 'p.html', languageId: 'html', html: '<p onclick="x">"</p>' }), /srcdoc="&lt;p onclick=&quot;x&quot;&gt;&quot;&lt;\/p&gt;"/);
  assert.match(pageHtml({ title: 'a.py', languageId: 'python', issues: 2, running: true }), /2 Code Medic issues[\s\S]*Running/);
});

test('a page\'s local stylesheets are put into it, using unsaved edits when the file is open', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-css-'));
  fs.writeFileSync(path.join(dir, 'style.css'), 'h1 { color: red; }');
  const html = '<head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="https://cdn.example.com/x.css"></head>';
  const fromDisk = withStyles(html, dir);
  assert.match(fromDisk, /<style>\/\* style\.css \*\/\nh1 \{ color: red; \}/);
  assert.match(fromDisk, /cdn\.example\.com/);                      // remote stylesheets stay links
  const fromEditor = withStyles(html, dir, (f) => (f === path.join(dir, 'style.css') ? 'h1 { color: blue; }' : undefined));
  assert.match(fromEditor, /color: blue/);
  assert.strictEqual(withStyles('<link rel="stylesheet" href="missing.css">', dir), '<link rel="stylesheet" href="missing.css">');
  assert.strictEqual(linksTo(html, dir, path.join(dir, 'style.css')), true);
  assert.strictEqual(linksTo(html, dir, path.join(dir, 'other.css')), false);
});
