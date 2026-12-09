'use strict';
// VS Code glue: runs the engine on open and edited documents, shows the issues as diagnostics,
// offers two Quick Fixes for each one, and explains it on hover.
const vscode = require('vscode');
const { analyze, LANGUAGES } = require('./engine');
const { quickFixes, explain, findIssue, planFixAll, statusText } = require('./fixes');
require('./rules');                       // loads every rule set
const { languageDecoration } = require('./colors');
const { templatesFor, fileTemplates } = require('./templates');
const { COLORS } = require('./colors');
const { runnerFor, runFile, pageHtml, withStyles, linksTo, SAMPLE_PAGE, EXTENSIONS } = require('./liveview');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { activateTools } = require('./tools');

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};
const SELECTOR = Object.keys(LANGUAGES).map((language) => ({ language }));

function toDiagnostic(issue) {
  const range = new vscode.Range(issue.line, issue.start, issue.line, issue.end);
  // DiagnosticSeverity.Error is 0, so `??`, not `||`, or an "error" setting would show as a warning.
  const d = new vscode.Diagnostic(range, issue.message, SEVERITY[issue.severity] ?? SEVERITY.warning);
  d.source = 'Code Medic';
  d.code = issue.rule;
  return d;
}

/** Reads the user's Code Medic settings. */
function settings() {
  const cfg = vscode.workspace.getConfiguration('codeMedic');
  return {
    enabled: cfg.get('enable', true),
    disabled: cfg.get('disabledRules', []),
    severity: cfg.get('severity', {}),
    colors: cfg.get('languageColors', 'text'),
    runWhileTyping: cfg.get('liveView.runWhileTyping', false),
  };
}

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection('code-medic');
  const issuesByDoc = new Map();          // uri -> latest issues, so fixes and hovers can find them
  const timers = new Map();

  // Status bar: the issue count for the file in front of you; click it to open the Problems panel.
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'workbench.actions.view.problems';
  const showStatus = () => {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || !LANGUAGES[doc.languageId] || !options.enabled) { status.hide(); return; }
    const issues = issuesByDoc.get(doc.uri.toString()) || [];
    status.text = statusText(issues);
    status.tooltip = issues.length ? 'Code Medic: click to see the issues in this file' : 'Code Medic: no issues in this file';
    status.show();
  };

  let options = settings();
  const check = (doc) => {
    if (!LANGUAGES[doc.languageId]) return;
    if (!options.enabled) { collection.delete(doc.uri); issuesByDoc.delete(doc.uri.toString()); return; }
    const issues = analyze(doc.getText(), doc.languageId, options);
    issuesByDoc.set(doc.uri.toString(), issues);
    collection.set(doc.uri, issues.map(toDiagnostic));
    showStatus();
  };
  // Wait until typing pauses for 300 ms before checking, so big files stay responsive.
  const checkSoon = (doc) => {
    clearTimeout(timers.get(doc.uri.toString()));
    timers.set(doc.uri.toString(), setTimeout(() => check(doc), 300));
  };

  // Language colours: one decoration type per language, made when first needed and remade when the setting changes.
  const decorations = new Map();          // languageId -> TextEditorDecorationType (or null for none)
  const colorEditor = (editor) => {
    const id = editor.document.languageId;
    if (!decorations.has(id)) {
      const look = languageDecoration(id, options.colors);
      decorations.set(id, look && vscode.window.createTextEditorDecorationType(look));
    }
    const type = decorations.get(id);
    if (!type) return;
    const last = Math.max(editor.document.lineCount - 1, 0);
    editor.setDecorations(type, [new vscode.Range(0, 0, last, 0)]);
  };
  const colorAll = () => vscode.window.visibleTextEditors.forEach(colorEditor);
  const resetColors = () => {
    for (const type of decorations.values()) type?.dispose();
    decorations.clear();
    colorAll();
  };

  // Live view: a panel beside the editor showing what the file in front of you makes.
  const live = { panel: null, doc: null, generation: 0, timer: null };
  const isPage = (doc) => doc.languageId === 'html' || doc.languageId === 'css';
  const canShow = (doc) => doc && (isPage(doc) || runnerFor(doc.languageId, 'x'));
  const dirOf = (doc) => (doc.fileName && !doc.isUntitled ? path.dirname(doc.fileName) : undefined);
  const openText = (file) => vscode.workspace.textDocuments.find((d) => d.fileName && path.resolve(d.fileName) === file)?.getText();
  /** The page to draw: an HTML file with its stylesheets, or a CSS file on the open page that uses it (or a sample page). */
  const pageFor = (doc) => {
    if (doc.languageId === 'html') return withStyles(doc.getText(), dirOf(doc), openText);
    const page = doc.fileName && vscode.workspace.textDocuments.find((d) => d.languageId === 'html' && linksTo(d.getText(), dirOf(d), doc.fileName));
    if (page) return withStyles(page.getText(), dirOf(page), openText);
    return SAMPLE_PAGE.replace('</head>', `<style>${doc.getText()}</style></head>`);
  };
  const draw = (fields) => {
    if (!live.panel || !live.doc) return;
    const doc = live.doc;
    live.panel.title = `Live view: ${path.basename(doc.fileName || doc.uri.name || 'Untitled')}`;
    live.panel.webview.html = pageHtml({
      title: path.basename(doc.fileName || 'Untitled'), languageId: doc.languageId,
      color: COLORS[doc.languageId] || '#888888', issues: (issuesByDoc.get(doc.uri.toString()) || []).length,
      nonce: crypto.randomBytes(12).toString('hex'), ...fields,
    });
  };
  /** Runs the live view's file: the saved file itself, or a copy of the text when it's unsaved or edited. */
  const runLive = async () => {
    const doc = live.doc;
    if (!doc) return;
    if (isPage(doc)) { draw({ html: pageFor(doc) }); return; }
    const generation = ++live.generation;
    let file = doc.fileName;
    let cwd = file ? path.dirname(file) : os.tmpdir();
    if (doc.isUntitled || doc.isDirty || !file) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'code-medic-live-'));
      file = path.join(dir, doc.languageId === 'java' ? 'Main.java' : `main${EXTENSIONS[doc.languageId]}`);
      fs.writeFileSync(file, doc.getText());
      if (doc.isUntitled || !doc.fileName) cwd = dir;
    }
    draw({ running: true });
    const result = await runFile(runnerFor(doc.languageId, file), { cwd });
    if (generation === live.generation && live.doc === doc) draw({ result });
  };
  const showLive = (doc) => {
    live.doc = doc;
    if (isPage(doc)) draw({ html: pageFor(doc) });
    else if (doc.isUntitled || doc.isDirty) draw({ message: 'Save the file (Ctrl+S) to run it, or click Run again.' });
    else runLive();
  };
  const liveSoon = (ms) => { clearTimeout(live.timer); live.timer = setTimeout(runLive, ms); };

  const fixProvider = {
    provideCodeActions(doc, _range, ctx) {
      const issues = issuesByDoc.get(doc.uri.toString()) || [];
      const actions = [];
      for (const diag of ctx.diagnostics) {
        if (diag.source !== 'Code Medic') continue;
        const issue = findIssue(issues, diag.code, diag.range.start.line, diag.range.start.character);
        if (!issue) continue;
        for (const fix of quickFixes(issue)) {
          const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
          action.edit = new vscode.WorkspaceEdit();
          for (const e of fix.edits) {
            const range = new vscode.Range(e.start.line, e.start.character, e.end.line, e.end.character);
            action.edit.replace(doc.uri, range, e.text);
          }
          action.diagnostics = [diag];
          action.isPreferred = fix.preferred;
          actions.push(action);
        }
      }
      return actions;
    },
  };

  const hoverProvider = {
    provideHover(doc, pos) {
      const issues = issuesByDoc.get(doc.uri.toString()) || [];
      const hit = issues.find((i) => i.line === pos.line && pos.character >= i.start && pos.character <= i.end);
      return hit ? new vscode.Hover(new vscode.MarkdownString(explain(hit))) : undefined;
    },
  };

  context.subscriptions.push(
    collection,
    vscode.languages.registerCodeActionsProvider(SELECTOR, fixProvider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.languages.registerHoverProvider(SELECTOR, hoverProvider),
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidChangeTextDocument((e) => checkSoon(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      collection.delete(doc.uri);
      issuesByDoc.delete(doc.uri.toString());
      showStatus();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('codeMedic')) return;
      const colorsChanged = settings().colors !== options.colors;
      options = settings();
      vscode.workspace.textDocuments.forEach(check);   // apply new settings right away
      showStatus();
      if (colorsChanged) resetColors();
    }),
    vscode.commands.registerCommand('codeMedic.checkFile', () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) check(editor.document);
    }),
    vscode.commands.registerCommand('codeMedic.fixAll', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !LANGUAGES[editor.document.languageId]) return;
      const doc = editor.document;
      check(doc);                                       // make sure the issues match the text
      const plan = planFixAll(issuesByDoc.get(doc.uri.toString()) || []);
      if (!plan.fixed) {
        vscode.window.showInformationMessage('Code Medic: nothing to fix automatically in this file.');
        return;
      }
      const edit = new vscode.WorkspaceEdit();
      for (const e of plan.edits) {
        edit.replace(doc.uri, new vscode.Range(e.start.line, e.start.character, e.end.line, e.end.character), e.text);
      }
      await vscode.workspace.applyEdit(edit);           // one undo step puts it all back
      check(doc);
      const left = plan.left ? ` ${plan.left} left that ${plan.left === 1 ? 'needs' : 'need'} your choice (use the light bulb).` : '';
      vscode.window.showInformationMessage(`Code Medic fixed ${plan.fixed} ${plan.fixed === 1 ? 'issue' : 'issues'}.${left}`);
    }),
    // Templates: start a new file from one, or insert one where the cursor is.
    vscode.commands.registerCommand('codeMedic.newFromTemplate', async () => {
      const pick = await vscode.window.showQuickPick(
        fileTemplates().map((t) => ({ label: `${t.languageName}: ${t.name}`, description: t.prefix, detail: t.description, t })),
        { placeHolder: 'Start a new file from a template' });
      if (!pick) return;
      const doc = await vscode.workspace.openTextDocument({ language: pick.t.language });
      const editor = await vscode.window.showTextDocument(doc);
      await editor.insertSnippet(new vscode.SnippetString(pick.t.body));
    }),
    vscode.commands.registerCommand('codeMedic.insertTemplate', async () => {
      const editor = vscode.window.activeTextEditor;
      const list = editor ? templatesFor(editor.document.languageId) : [];
      if (!list.length) {
        vscode.window.showInformationMessage('Code Medic has templates for JavaScript, TypeScript, Python, Java, HTML and CSS files.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        list.map((t) => ({ label: t.name, description: t.prefix, detail: t.description, t })),
        { placeHolder: 'Insert a template (or type its prefix, like cm-function, in the editor)' });
      if (pick) await editor.insertSnippet(new vscode.SnippetString(pick.t.body));
    }),
    vscode.commands.registerCommand('codeMedic.openLiveView', () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (!canShow(doc)) {
        vscode.window.showInformationMessage('The live view shows HTML pages and CSS, and runs JavaScript, TypeScript, Python and Java files.');
        return;
      }
      if (!live.panel) {
        live.panel = vscode.window.createWebviewPanel('codeMedicLive', 'Live view', vscode.ViewColumn.Beside,
          { enableScripts: true, retainContextWhenHidden: true });
        live.panel.webview.onDidReceiveMessage((m) => { if (m?.type === 'run') runLive(); });
        live.panel.onDidDispose(() => { live.panel = null; live.doc = null; clearTimeout(live.timer); });
      } else {
        live.panel.reveal(vscode.ViewColumn.Beside, true);
      }
      showLive(doc);
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {   // the live view follows the file you switch to
      if (live.panel && canShow(editor?.document) && editor.document !== live.doc) showLive(editor.document);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!live.panel || !live.doc) return;
      if (isPage(live.doc) && isPage(e.document)) { liveSoon(300); return; }   // pages and their styles redraw as you type
      if (e.document === live.doc && options.runWhileTyping) liveSoon(1000);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => { if (live.panel && doc === live.doc) runLive(); }),
    { dispose: () => { live.panel?.dispose(); } },
    status,
    vscode.window.onDidChangeActiveTextEditor(showStatus),
    vscode.window.onDidChangeVisibleTextEditors(colorAll),
    vscode.workspace.onDidChangeTextDocument((e) => {   // keep the colour reaching the last line as the file grows
      vscode.window.visibleTextEditors.filter((ed) => ed.document === e.document).forEach(colorEditor);
    }),
    { dispose: () => decorations.forEach((type) => type?.dispose()) },
  );
  vscode.workspace.textDocuments.forEach(check);
  colorAll();
  return activateTools(context, vscode);   // inline messages, spelling, imports, Go Live, formatter, SQLite, requests
}

function deactivate() {}

module.exports = { activate, deactivate };
