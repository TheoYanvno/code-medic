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
  const panels = [];
  const decorated = [];                                   // [{ type, ranges }] from setDecorations
  const collections = {};                                 // name -> Map(uri -> diagnostics), for collections other than Code Medic's
  const opened = [];                                      // URLs opened in the browser
  const clipboard = [];
  const updates = [];                                     // configuration updates: [key, value, target]
  const statusItems = [];
  const status = { text: '', tooltip: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
  class Range { constructor(sl, sc, el, ec) { this.start = { line: sl, character: sc }; this.end = { line: el, character: ec }; } }
  class Diagnostic { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } }
  class WorkspaceEdit { constructor() { this.edits = []; } replace(uri, range, text) { this.edits.push({ uri, range, text }); } }
  class CodeAction { constructor(title, kind) { Object.assign(this, { title, kind }); } }
  class Hover { constructor(contents) { this.contents = contents; } }
  class MarkdownString { constructor(value) { this.value = value; } }
  class Position { constructor(line, character) { Object.assign(this, { line, character }); } }
  class CompletionItem { constructor(label, kind) { Object.assign(this, { label, kind }); } }
  class CodeLens { constructor(range, command) { Object.assign(this, { range, command }); } }
  const Uri = { parse: (s) => ({ toString: () => s, fsPath: s }), file: (f) => ({ toString: () => `file:///${f}`, fsPath: f }) };
  const api = {
    Range, Diagnostic, WorkspaceEdit, CodeAction, Hover, MarkdownString, Position, CompletionItem, CodeLens, Uri,
    TextEdit: { replace: (range, newText) => ({ range, newText }) },
    CompletionItemKind: { Module: 8, Folder: 18, File: 16 },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
    CodeActionKind: { QuickFix: 'quickfix' },
    StatusBarAlignment: { Left: 1, Right: 2 },
    ViewColumn: { Beside: -2 },
    languages: {
      createDiagnosticCollection: (name) => {
        const map = name === 'code-medic' ? diagnostics : (collections[name] = new Map());
        return { set: (uri, list) => map.set(uri.toString(), list), delete: (uri) => map.delete(uri.toString()), dispose() {} };
      },
      getDiagnostics: (uri) => [diagnostics, ...Object.values(collections)].flatMap((m) => m.get(uri.toString()) || []),
      onDidChangeDiagnostics: on('diagnostics'),
      registerCodeActionsProvider: (_sel, provider) => { if (handlers.codeActions) handlers.spellActions = provider; else handlers.codeActions = provider; return { dispose() {} }; },
      registerCompletionItemProvider: (_sel, provider) => { handlers.completion = provider; return { dispose() {} }; },
      registerDocumentFormattingEditProvider: (sel, provider) => { handlers.formatter = provider; handlers.formatterSelector = sel; return { dispose() {} }; },
      registerCodeLensProvider: (_sel, provider) => { handlers.codeLens = provider; return { dispose() {} }; },
      registerHoverProvider: (_sel, provider) => { handlers.hover = provider; return { dispose() {} }; },
    },
    window: {
      activeTextEditor: undefined,
      createStatusBarItem: () => {
        if (!statusItems.length) { statusItems.push(status); return status; }
        const item = { text: '', visible: false, show() { this.visible = true; }, hide() { this.visible = false; }, dispose() {} };
        statusItems.push(item);
        return item;
      },
      registerCustomEditorProvider: (viewType, provider) => { handlers.customEditor = provider; handlers.customEditorType = viewType; return { dispose() {} }; },
      showWarningMessage: (m) => messages.push(m),
      showErrorMessage: (m) => messages.push(m),
      setStatusBarMessage: () => ({ dispose() {} }),
      visibleTextEditors: [],
      createTextEditorDecorationType: (options) => ({ options, disposed: false, dispose() { this.disposed = true; } }),
      onDidChangeVisibleTextEditors: on('visible'),
      createWebviewPanel: (id, title) => {
        const panel = {
          id, title, revealed: 0, disposed: false,
          webview: { html: '', onDidReceiveMessage: (fn) => { panel.receive = fn; } },
          onDidDispose: (fn) => { panel.onClose = fn; },
          reveal() { panel.revealed++; },
          dispose() { panel.disposed = true; panel.onClose?.(); },
        };
        panels.push(panel);
        return panel;
      },
      showInformationMessage: (m) => messages.push(m),
      onDidChangeActiveTextEditor: on('activeEditor'),
    },
    workspace: {
      textDocuments: [],
      getConfiguration: (section) => ({
        get: (key, fallback) => (section === 'codeMedic' || !section ? config[key] : undefined) ?? fallback,
        update: async (key, value, target) => { updates.push([section ? `${section}.${key}` : key, value, target]); if (section === 'codeMedic') config[key] = value; },
        inspect: () => undefined,
      }),
      onDidOpenTextDocument: on('open'),
      onDidChangeTextDocument: on('change'),
      onDidCloseTextDocument: on('close'),
      onDidSaveTextDocument: on('save'),
      onWillSaveTextDocument: on('willSave'),
      workspaceFolders: undefined,
      getWorkspaceFolder: () => undefined,
      onDidChangeConfiguration: on('config'),
      applyEdit: async (edit) => { applied.push(edit); return true; },
    },
    commands: { registerCommand: (name, fn) => { commands[name] = fn; return { dispose() {} }; } },
    env: { openExternal: async (uri) => { opened.push(uri.toString()); return true; }, clipboard: { writeText: async (t) => { clipboard.push(t); } } },
  };
  return { api, handlers, config, diagnostics, messages, commands, applied, status, decorated, panels, collections, opened, clipboard, updates, statusItems };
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
    fake.subscriptions = [];
    fake.tools = ext.activate({ subscriptions: fake.subscriptions });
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

test('each visible file is coloured by its language, each its own colour', () => {
  const docs = [makeDoc('let a: number = 1;\n', 'typescript', 'a.ts'), makeDoc('let b = 1;\n', 'javascript', 'b.js'),
    makeDoc('class A {}\n', 'java', 'A.java'), makeDoc('x = 1\n', 'python', 'c.py'), makeDoc('# notes\n', 'markdown', 'd.md')];
  const fake = start(docs, { visible: true });
  const colorOf = (name) => fake.decorated.find((d) => d.doc.uri.name === name)?.type.options.color;
  assert.strictEqual(colorOf('a.ts'), '#e5534b');
  assert.strictEqual(colorOf('b.js'), '#e3b341');
  assert.strictEqual(colorOf('A.java'), '#b07219');
  assert.strictEqual(colorOf('c.py'), '#4a90e2');
  assert.strictEqual(colorOf('d.md'), undefined);
  const ts = fake.decorated.find((d) => d.doc.uri.name === 'a.ts');
  assert.strictEqual(ts.ranges[0].end.line, 1);          // reaches the last line
});

test('the colour follows the file as it grows, and "tint" or "off" can be chosen in settings', () => {
  const doc = makeDoc('x = 1\n', 'python', 'e.py');
  const fake = start([doc], { visible: true });
  const colours = () => fake.decorated.filter((d) => !d.type.options.after);   // leave out the inline messages
  doc.text = 'x = 1\ny = 2\nz = 3\n';
  fake.decorated.length = 0;
  fake.handlers.change({ document: doc });
  assert.strictEqual(colours().at(-1).ranges[0].end.line, 3);
  const before = colours().at(-1).type;
  fake.config.languageColors = 'tint';
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(before.disposed, true);              // the old colour is removed
  assert.match(colours().at(-1).type.options.backgroundColor, /^rgba\(74, 144, 226, 0\.07\)$/);
  fake.decorated.length = 0;
  fake.config.languageColors = 'off';
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(colours().length, 0);
});

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
/** Waits until a condition is true (the live view runs files in the background). */
const until = async (ok, ms = 8000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 25)); };

test('the live view draws an HTML page and redraws it as you type', async () => {
  const doc = makeDoc('<h1>Hello</h1>', 'html', 'page.html');
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  fake.commands['codeMedic.openLiveView']();
  const [panel] = fake.panels;
  assert.match(panel.webview.html, /srcdoc="&lt;h1&gt;Hello&lt;\/h1&gt;"/);
  doc.text = '<h1>Hello again</h1>';
  fake.handlers.change({ document: doc });
  await until(() => panel.webview.html.includes('Hello again'));
  assert.match(panel.webview.html, /Hello again/);
  fake.commands['codeMedic.openLiveView']();               // a second call reuses the panel
  assert.strictEqual(fake.panels.length, 1);
  assert.strictEqual(panel.revealed, 1);
});

test('the live view runs a saved file, shows what it prints, and runs it again on save', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-'));
  const file = path.join(dir, 'hello.js');
  fs.writeFileSync(file, 'process.stdout.write("hi from node");');
  const doc = { ...makeDoc(fs.readFileSync(file, 'utf8'), 'javascript', 'hello.js'), fileName: file, isDirty: false, isUntitled: false };
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  fake.commands['codeMedic.openLiveView']();
  const [panel] = fake.panels;
  await until(() => panel.webview.html.includes('hi from node'));
  assert.match(panel.webview.html, /Finished/);
  assert.strictEqual(panel.title, 'Live view: hello.js');
  fs.writeFileSync(file, 'process.stdout.write("saved again");');
  fake.handlers.save(doc);
  await until(() => panel.webview.html.includes('saved again'));
  assert.match(panel.webview.html, /saved again/);
});

test('an unsaved file waits for a save, and Run again runs a copy of the text', async () => {
  const doc = { ...makeDoc('process.stdout.write("from a copy")', 'javascript', 'Untitled-1'), isUntitled: true, isDirty: true };
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  fake.commands['codeMedic.openLiveView']();
  const [panel] = fake.panels;
  assert.match(panel.webview.html, /Save the file/);
  panel.receive({ type: 'run' });
  await until(() => panel.webview.html.includes('from a copy'));
  assert.match(panel.webview.html, /from a copy/);
});

test('the live view says what it can show for other files, and closing it stops following', () => {
  const doc = makeDoc('# notes', 'markdown', 'notes.md');
  const fake = start([doc]);
  fake.api.window.activeTextEditor = { document: doc };
  fake.commands['codeMedic.openLiveView']();
  assert.strictEqual(fake.panels.length, 0);
  assert.match(fake.messages.at(-1), /HTML pages and CSS, and runs JavaScript, TypeScript, Python and Java/);
  const page = makeDoc('<p>x</p>', 'html', 'p.html');
  fake.api.window.activeTextEditor = { document: page };
  fake.commands['codeMedic.openLiveView']();
  fake.panels[0].dispose();
  fake.handlers.activeEditor({ document: makeDoc('<p>y</p>', 'html', 'q.html') });   // no error once closed
});

test('a CSS file shows on the open page that uses it, and on a sample page otherwise', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-live-css-'));
  const css = { ...makeDoc('h1 { color: purple; }', 'css', 'style.css'), fileName: path.join(dir, 'style.css'), isUntitled: false };
  const lonely = start([css]);
  lonely.api.window.activeTextEditor = { document: css };
  lonely.commands['codeMedic.openLiveView']();
  assert.match(lonely.panels[0].webview.html, /Heading 1/);           // the sample page
  assert.match(lonely.panels[0].webview.html, /color: purple/);
  const page = { ...makeDoc('<link rel="stylesheet" href="style.css"><h1>My site</h1>', 'html', 'index.html'), fileName: path.join(dir, 'index.html'), isUntitled: false };
  const fake = start([css, page]);
  fake.api.window.activeTextEditor = { document: css };
  fake.commands['codeMedic.openLiveView']();
  const [panel] = fake.panels;
  assert.match(panel.webview.html, /My site/);
  assert.match(panel.webview.html, /color: purple/);
  css.text = 'h1 { color: green; }';
  fake.handlers.change({ document: css });
  await until(() => panel.webview.html.includes('color: green'));
  assert.match(panel.webview.html, /color: green/);
});

// ---- the everyday tools: spelling, inline messages, imports, formatter, Go Live, SQLite, requests ----

/** A saved document on disk, with the fields the tools read. */
function fileDoc(text, languageId, file) {
  const doc = makeDoc(text, languageId, path.basename(file));
  doc.fileName = file;
  doc.isUntitled = false;
  doc.uri.fsPath = file;
  doc.uri.scheme = 'file';
  doc.lineAt = (n) => ({ text: doc.text.split('\n')[n], range: { end: { line: n, character: doc.text.split('\n')[n].length } } });
  return doc;
}

test('spelling: mistakes in comments become hints with suggestions and "add to dictionary"', async () => {
  const doc = makeDoc('// Recieve the data\nconst x = 1;\n', 'javascript', 's.js');
  doc.getText = (range) => (range ? doc.text.split('\n')[range.start.line].slice(range.start.character, range.end.character) : doc.text);
  const fake = start([doc]);
  const [d] = fake.collections['code-medic-spelling'].get('file:///s.js');
  assert.strictEqual(d.message, '"Recieve" may be misspelled.');
  assert.strictEqual(d.source, 'Spelling');
  assert.strictEqual(fake.diagnostics.get('file:///s.js').length, 0);      // not mixed into Code Medic's own list
  const actions = fake.handlers.spellActions.provideCodeActions(doc, d.range, { diagnostics: [d] });
  assert.strictEqual(actions[0].title, 'Change to "Receive"');
  assert.strictEqual(actions[0].isPreferred, true);
  const add = actions.find((a) => a.title.startsWith('Add'));
  await fake.commands[add.command.command](...add.command.arguments);
  assert.deepStrictEqual(fake.updates.at(-1), ['codeMedic.spelling.words', ['Recieve'], 1]);
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(fake.collections['code-medic-spelling'].get('file:///s.js').length, 0);
});

test('inline messages: the most serious problem is written after its line, and can be turned off', () => {
  const doc = makeDoc('var a = 1;\nif (a == 1) {}\n', 'javascript', 'i.js');
  const fake = start([doc], { visible: true });
  const inline = () => fake.decorated.filter((x) => x.type.options.after && x.ranges.length);
  fake.handlers.diagnostics();
  const texts = inline().flatMap((x) => x.ranges.map((r) => [r.range.start.line, r.renderOptions.after.contentText]));
  assert.ok(texts.some(([line, t]) => line === 1 && /^Code Medic: /.test(t)));
  fake.decorated.length = 0;
  fake.config['inlineMessages.enable'] = false;
  fake.handlers.config({ affectsConfiguration: (s) => s === 'codeMedic' });
  assert.strictEqual(inline().length, 0);
});

test('import completion offers files next to the document', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ext-imp-'));
  fs.writeFileSync(path.join(dir, 'helper.js'), '');
  const doc = fileDoc("const h = require('./", 'javascript', path.join(dir, 'main.js'));
  const fake = start([doc]);
  const items = fake.handlers.completion.provideCompletionItems(doc, { line: 0, character: 21 });
  assert.deepStrictEqual(items.map((i) => i.insertText), ['./helper.js']);
  assert.strictEqual(items[0].range.start.character, 19);
  assert.strictEqual(fake.handlers.completion.provideCompletionItems(doc, { line: 0, character: 5 }), undefined);
});

test('formatter: Format Document fixes spacing; format on save can be turned on; it can become the default formatter', async () => {
  const doc = fileDoc('if(a){b()}\n', 'javascript', path.join(os.tmpdir(), 'fmt.js'));
  const fake = start([doc]);
  const [edit] = fake.handlers.formatter.provideDocumentFormattingEdits(doc, { tabSize: 2, insertSpaces: true });
  assert.strictEqual(edit.newText, 'if (a) { b() }\n');
  assert.deepStrictEqual(fake.handlers.formatterSelector.map((s) => s.language), ['javascript', 'javascriptreact', 'typescript', 'typescriptreact', 'json', 'jsonc', 'css', 'html']);
  let waited = null;
  fake.handlers.willSave({ document: doc, waitUntil: (p) => { waited = p; } });
  assert.strictEqual(waited, null);                                   // off by default
  fake.config['format.onSave'] = true;
  fake.handlers.willSave({ document: doc, waitUntil: (p) => { waited = p; } });
  assert.strictEqual((await waited)[0].newText, 'if (a) { b() }\n');
  await fake.commands['codeMedic.useAsFormatter']();
  assert.ok(fake.updates.some(([k, v]) => k === 'editor.defaultFormatter' && v === 'theoyanvno.balm-of-gilead'));
});

test('Go Live serves the folder, opens the page in the browser and stops from the status bar', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-ext-live-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<body>x</body>');
  const doc = fileDoc('<body>x</body>', 'html', path.join(dir, 'index.html'));
  const fake = start([doc], { config: { 'goLive.port': 0 } });
  fake.api.window.activeTextEditor = { document: doc };
  const item = fake.statusItems.find((s) => /Go Live/.test(s.text));
  assert.ok(item.visible);
  await fake.commands['codeMedic.goLive']();
  assert.match(fake.opened[0], /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/);
  assert.match(item.text, /Port \d+/);
  const page = await fetch(fake.opened[0]).then((r) => r.text());
  assert.match(page, /EventSource/);
  fake.handlers.save(doc);                                            // tells the page to reload; no error
  await fake.commands['codeMedic.stopLive']();
  assert.match(item.text, /Go Live/);
});

test('SQLite files open in a viewer that lists tables and pages through rows', async () => {
  const fake = start([]);
  assert.strictEqual(fake.handlers.customEditorType, 'codeMedic.sqliteViewer');
  const uri = { fsPath: path.join(__dirname, 'fixtures', 'sample.db') };
  const document = fake.handlers.customEditor.openCustomDocument(uri);
  const posted = [];
  const panel = { webview: { html: '', options: {}, onDidReceiveMessage: (fn) => { panel.receive = fn; }, postMessage: (m) => posted.push(m) } };
  fake.handlers.customEditor.resolveCustomEditor(document, panel);
  assert.match(panel.webview.html, /people<span class="muted">5000/);
  assert.match(panel.webview.html, /order items/);
  await panel.receive({ type: 'rows', name: 'people', offset: 0, limit: 2, q: '' });
  assert.deepStrictEqual(posted[0].rows, [[1, 'Person 1', 1, 0.25, null, null], [2, 'Person 2', 2, 0.5, null, null]]);
  assert.strictEqual(posted[0].more, true);
  await panel.receive({ type: 'rows', name: 'people', offset: 0, limit: 5, q: 'zoë' });
  assert.deepStrictEqual(posted[1].rows.map((r) => r[0]), [7]);
  await panel.receive({ type: 'rows', name: 'adults', offset: 0, limit: 5, q: '' });
  assert.strictEqual(posted[2].view, true);
  document.dispose();
});

test('.http files get a "Send request" link above each request, and the response opens beside', async () => {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const text = `@base = http://127.0.0.1:${server.address().port}\n\n### Ping\nGET {{base}}/ping\n`;
    const doc = fileDoc(text, 'http', path.join(os.tmpdir(), 'api.http'));
    const fake = start([doc]);
    const [lens] = fake.handlers.codeLens.provideCodeLenses(doc);
    assert.strictEqual(lens.command.title, '▶ Send request');
    assert.strictEqual(lens.range.start.line, 3);
    await fake.commands['codeMedic.sendRequest'](doc.uri, 3);
    const [panel] = fake.panels;
    assert.match(panel.webview.html, /200/);
    assert.match(panel.webview.html, /&quot;ok&quot;: true/);
    assert.match(panel.title, /Ping/);
    await panel.receive({ type: 'copy', text: 'hello' });
    assert.deepStrictEqual(fake.clipboard, ['hello']);
  } finally { server.close(); }
});
