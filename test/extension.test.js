'use strict';
// Runs src/extension.js against a small stand-in for the `vscode` module, so the VS Code glue is tested
// with plain Node: diagnostics on open, the 300 ms wait while typing, Quick Fixes, hovers, Fix All,
// settings changes and the status bar.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

/** A fake document whose text can be changed, like a TextDocument. */
function makeDoc(text, languageId, name = 'file') {
  return {
    get lineCount() { return this.text.split('\n').length; },
    uri: { toString: () => `file:///${name}`, name },
    languageId,
    text,
    getText() { return this.text; },
  };
}

/** Builds the stand-in vscode API and records what the extension does with it. */
function fakeVscode() {
  const handlers = {};
  const listeners = {};
  const on = (name) => (fn) => {                          // several listeners can share an event
    (listeners[name] ||= []).push(fn);
    handlers[name] = (...args) => listeners[name].forEach((f) => f(...args));
    return { dispose() {} };
  };
  const config = { enable: true, disabledRules: [], severity: {} };
  const diagnostics = new Map();
  const messages = [];
  const commands = {};
  const applied = [];
  const decorated = [];                                   // [{ type, ranges }] from setDecorations
  const status = { text: '', tooltip: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
  class Range { constructor(sl, sc, el, ec) { this.start = { line: sl, character: sc }; this.end = { line: el, character: ec }; } }
  class Diagnostic { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } }
  class WorkspaceEdit { constructor() { this.edits = []; } replace(uri, range, text) { this.edits.push({ uri, range, text }); } }
  class CodeAction { constructor(title, kind) { Object.assign(this, { title, kind }); } }
  class Hover { constructor(contents) { this.contents = contents; } }
  class MarkdownString { constructor(value) { this.value = value; } }
  const api = {
    Range, Diagnostic, WorkspaceEdit, CodeAction, Hover, MarkdownString,
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
    CodeActionKind: { QuickFix: 'quickfix' },
    StatusBarAlignment: { Left: 1 },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri, list) => diagnostics.set(uri.toString(), list),
        delete: (uri) => diagnostics.delete(uri.toString()),
        dispose() {},
      }),
      registerCodeActionsProvider: (_sel, provider) => { handlers.codeActions = provider; return { dispose() {} }; },
      registerHoverProvider: (_sel, provider) => { handlers.hover = provider; return { dispose() {} }; },
    },
    window: {
      activeTextEditor: undefined,
      createStatusBarItem: () => status,
      visibleTextEditors: [],
      createTextEditorDecorationType: (options) => ({ options, disposed: false, dispose() { this.disposed = true; } }),
      onDidChangeVisibleTextEditors: on('visible'),
      showInformationMessage: (m) => messages.push(m),
      onDidChangeActiveTextEditor: on('activeEditor'),
    },
    workspace: {
      textDocuments: [],
      getConfiguration: () => ({ get: (key, fallback) => config[key] ?? fallback }),
      onDidOpenTextDocument: on('open'),
      onDidChangeTextDocument: on('change'),
      onDidCloseTextDocument: on('close'),
      onDidChangeConfiguration: on('config'),
      applyEdit: async (edit) => { applied.push(edit); return true; },
    },
    commands: { registerCommand: (name, fn) => { commands[name] = fn; return { dispose() {} }; } },
  };
  return { api, handlers, config, diagnostics, messages, commands, applied, status, decorated };
}

/** An editor showing a document; records the decorations set on it. */
const makeEditor = (doc, fake) => ({ document: doc, setDecorations: (type, ranges) => fake.decorated.push({ type, ranges, doc }) });

/** Loads a fresh copy of the extension wired to a fresh fake vscode, and activates it. */
function start(openDocs = [], { visible = false, config = {} } = {}) {
  const fake = fakeVscode();
  Object.assign(fake.config, config);
  fake.api.workspace.textDocuments = openDocs;
  if (visible) fake.api.window.visibleTextEditors = openDocs.map((d) => makeEditor(d, fake));
  const load = Module._load;
  Module._load = function (request, ...rest) { return request === 'vscode' ? fake.api : load.call(this, request, ...rest); };
  try {
    for (const key of Object.keys(require.cache)) if (/[\\/]src[\\/]/.test(key)) delete require.cache[key];
    const ext = require('../src/extension');
    ext.activate({ subscriptions: [] });
  } finally {
    Module._load = load;
  }
  return fake;
}

/** Applies a WorkspaceEdit's replacements to a document's text, bottom-up as VS Code does. */
function applyTo(doc, edit) {
  const lines = doc.text.split('\n');
  const offset = (p) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  const sorted = [...edit.edits].sort((a, b) => offset(b.range.start) - offset(a.range.start));
  let text = doc.text;
  for (const e of sorted) text = text.slice(0, offset(e.range.start)) + e.text + text.slice(offset(e.range.end));
  doc.text = text;
}

test('open documents are checked on activation and diagnostics carry the rule and source', () => {
  const doc = makeDoc('var count = 1;\nif (count == 1) {}\n', 'javascript', 'a.js');
  const fake = start([doc]);
  const list = fake.diagnostics.get('file:///a.js');
  assert.deepStrictEqual(list.map((d) => d.code).sort(), ['loose-equality', 'no-var']);
  assert.ok(list.every((d) => d.source === 'Code Medic'));
});

test('languages Code Medic does not know are ignored', () => {
  const fake = start([makeDoc('var x == 1', 'markdown', 'notes.md')]);
  assert.strictEqual(fake.diagnostics.size, 0);
});

test('edits are checked 300 ms after typing stops, not on every key', async () => {
  const doc = makeDoc('const a = 1;\n', 'javascript', 'b.js');
  const fake = start([doc]);
  assert.strictEqual(fake.diagnostics.get('file:///b.js').length, 0);
  doc.text = 'const a = 1;\ndebugger;\n';
  fake.handlers.change({ document: doc });
  assert.strictEqual(fake.diagnostics.get('file:///b.js').length, 0);   // not yet
  await new Promise((r) => setTimeout(r, 350));
  assert.deepStrictEqual(fake.diagnostics.get('file:///b.js').map((d) => d.code), ['no-debugger']);
});

test('each issue offers two Quick Fixes, the safer one preferred, and applying it fixes the code', () => {
  const doc = makeDoc('if (a == b) {}\n', 'javascript', 'c.js');
  const fake = start([doc]);
  const [diag] = fake.diagnostics.get('file:///c.js');
  const actions = fake.handlers.codeActions.provideCodeActions(doc, diag.range, { diagnostics: [diag] });
  assert.strictEqual(actions.length, 2);
  assert.strictEqual(actions[0].isPreferred, true);
  assert.strictEqual(actions[1].isPreferred, false);
  assert.match(actions[0].title, /\(Code Medic\)$/);
  applyTo(doc, actions[0].edit);
  assert.strictEqual(doc.text, 'if (a === b) {}\n');
});

test('diagnostics from other tools get no Code Medic fixes', () => {
  const doc = makeDoc('if (a == b) {}\n', 'javascript', 'd.js');
  const fake = start([doc]);
  const [diag] = fake.diagnostics.get('file:///d.js');
  const other = { ...diag, source: 'eslint' };
  assert.deepStrictEqual(fake.handlers.codeActions.provideCodeActions(doc, diag.range, { diagnostics: [other] }), []);
});

test('hovering over an issue explains it; hovering elsewhere shows nothing', () => {
  const doc = makeDoc('try:\n    go()\nexcept:\n    pass\n', 'python', 'e.py');
  const fake = start([doc]);
  const [diag] = fake.diagnostics.get('file:///e.py');
  const hover = fake.handlers.hover.provideHover(doc, diag.range.start);
  assert.match(hover.contents.value, /^\*\*Code Medic:/);
  assert.match(hover.contents.value, /light bulb/);
  assert.strictEqual(fake.handlers.hover.provideHover(doc, { line: 0, character: 0 }), undefined);
});

test('Fix All applies the safe fixes in one edit and reports what is left', async () => {
  const doc = makeDoc('var x = 1;\nif (x == 1) { debugger; }\n', 'javascript', 'f.js');
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  await fake.commands['codeMedic.fixAll']();
  assert.strictEqual(fake.applied.length, 1);                   // one undo step
  applyTo(doc, fake.applied[0]);
  assert.strictEqual(doc.text, 'var x = 1;\nif (x === 1) { }\n');
  assert.match(fake.messages.at(-1), /fixed 2 issues\. 1 left that needs your choice/);
});

test('Fix All with nothing safe to fix says so and edits nothing', async () => {
  const doc = makeDoc('var x = 1;\n', 'javascript', 'g.js');
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  await fake.commands['codeMedic.fixAll']();
  assert.strictEqual(fake.applied.length, 0);
  assert.match(fake.messages.at(-1), /nothing to fix automatically/);
});

test('settings apply at once: a disabled rule disappears, and turning Code Medic off clears everything', () => {
  const doc = makeDoc('var x = 1;\nif (x == 1) {}\n', 'javascript', 'h.js');
  const fake = start([doc]);
  fake.config.disabledRules = ['no-var'];
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.deepStrictEqual(fake.diagnostics.get('file:///h.js').map((d) => d.code), ['loose-equality']);
  fake.config.enable = false;
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(fake.diagnostics.has('file:///h.js'), false);
});

test('a severity setting changes how an issue shows up', () => {
  const doc = makeDoc('if (a == b) {}\n', 'javascript', 'i.js');
  const fake = start([doc]);
  fake.config.severity = { 'loose-equality': 'error' };
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(fake.diagnostics.get('file:///i.js')[0].severity, fake.api.DiagnosticSeverity.Error);
});

test('the status bar counts the issues in the file in front of you and hides for other files', () => {
  const doc = makeDoc('var x = 1;\nif (x == 1) {}\n', 'javascript', 'j.js');
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  fake.handlers.activeEditor();
  assert.strictEqual(fake.status.visible, true);
  assert.match(fake.status.text, /2/);
  fake.api.window.activeTextEditor = { document: makeDoc('# hi', 'markdown', 'k.md') };
  fake.handlers.activeEditor();
  assert.strictEqual(fake.status.visible, false);
});

test('closing a document clears its diagnostics', () => {
  const doc = makeDoc('var x = 1;\n', 'javascript', 'l.js');
  const fake = start([doc]);
  fake.handlers.close(doc);
  assert.strictEqual(fake.diagnostics.has('file:///l.js'), false);
});

test('each visible file is coloured by its language: red TypeScript, yellow JavaScript and Java, blue Python', () => {
  const docs = [makeDoc('let a: number = 1;\n', 'typescript', 'a.ts'), makeDoc('let b = 1;\n', 'javascript', 'b.js'),
    makeDoc('class A {}\n', 'java', 'A.java'), makeDoc('x = 1\n', 'python', 'c.py'), makeDoc('# notes\n', 'markdown', 'd.md')];
  const fake = start(docs, { visible: true });
  const colorOf = (name) => fake.decorated.find((d) => d.doc.uri.name === name)?.type.options.color;
  assert.strictEqual(colorOf('a.ts'), '#e5534b');
  assert.strictEqual(colorOf('b.js'), '#e3b341');
  assert.strictEqual(colorOf('A.java'), '#e3b341');
  assert.strictEqual(colorOf('c.py'), '#4a90e2');
  assert.strictEqual(colorOf('d.md'), undefined);
  const ts = fake.decorated.find((d) => d.doc.uri.name === 'a.ts');
  assert.strictEqual(ts.ranges[0].end.line, 1);          // reaches the last line
});

test('the colour follows the file as it grows, and "tint" or "off" can be chosen in settings', () => {
  const doc = makeDoc('x = 1\n', 'python', 'e.py');
  const fake = start([doc], { visible: true });
  doc.text = 'x = 1\ny = 2\nz = 3\n';
  fake.decorated.length = 0;
  fake.handlers.change({ document: doc });
  assert.strictEqual(fake.decorated.at(-1).ranges[0].end.line, 3);
  const before = fake.decorated.at(-1).type;
  fake.config.languageColors = 'tint';
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(before.disposed, true);              // the old colour is removed
  assert.match(fake.decorated.at(-1).type.options.backgroundColor, /^rgba\(74, 144, 226, 0\.07\)$/);
  fake.decorated.length = 0;
  fake.config.languageColors = 'off';
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(fake.decorated.length, 0);
});
