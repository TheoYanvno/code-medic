'use strict';
// The everyday tools that let Code Medic stand in for several other extensions:
//   inline messages (like Error Lens), a spell checker (like Code Spell Checker), import completion
//   (like npm IntelliSense), Go Live (like Live Server), a formatter (like Prettier), a SQLite viewer
//   (like SQLite Viewer) and a request runner for .http files (like Thunder Client).
// Each can be turned off in settings.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { inlineMessages, inlineDecoration, LEVELS } = require('./inline');
const { spellIssues, suggest, LANGUAGES: SPELL_LANGUAGES } = require('./spell');
const { importCompletions } = require('./imports');
const { startServer } = require('./server');
const { format, FORMAT_LANGUAGES } = require('./format');
const { SqliteFile, show, toCsv } = require('./sqlite');
const { parseRequests, prepare, send, prettyBody, toCurl, NEW_REQUEST_FILE } = require('./http');
const { sqlitePage, responsePage, sendingPage } = require('./views');

const EXTENSION_ID = 'theoyanvno.balm-of-gilead';
const SPELL_SOURCE = 'Spelling';
const IMPORT_LANGUAGES = ['javascript', 'javascriptreact', 'typescript', 'typescriptreact'];
const nonce = () => crypto.randomBytes(12).toString('hex');

function activateTools(context, vscode) {
  const cfg = () => vscode.workspace.getConfiguration('codeMedic');
  const subs = context.subscriptions;

  // ---- inline messages ----------------------------------------------------------------------------
  const inlineTypes = Object.fromEntries(LEVELS.map((l) => [l, vscode.window.createTextEditorDecorationType(inlineDecoration(l))]));
  const drawInline = (editor) => {
    const on = cfg().get('inlineMessages.enable', true);
    const diags = on ? vscode.languages.getDiagnostics(editor.document.uri)
      .filter((d) => cfg().get('inlineMessages.showSpelling', false) || d.source !== SPELL_SOURCE)
      .map((d) => ({ line: d.range.start.line, severity: d.severity, message: d.message, source: d.source })) : [];
    const shown = inlineMessages(diags, { minLevel: cfg().get('inlineMessages.level', 'info') });
    for (const level of LEVELS) {
      editor.setDecorations(inlineTypes[level], shown.filter((s) => s.level === level).map((s) => {
        const end = editor.document.lineAt ? editor.document.lineAt(s.line).range.end : new vscode.Position(s.line, 0);
        return { range: new vscode.Range(s.line, end.character, s.line, end.character), renderOptions: { after: { contentText: s.text } } };
      }));
    }
  };
  const drawAllInline = () => vscode.window.visibleTextEditors.forEach(drawInline);
  subs.push(
    ...Object.values(inlineTypes),
    vscode.languages.onDidChangeDiagnostics(drawAllInline),
    vscode.window.onDidChangeVisibleTextEditors(drawAllInline),
  );

  // ---- spelling -----------------------------------------------------------------------------------
  const spelling = vscode.languages.createDiagnosticCollection('code-medic-spelling');
  const spellTimers = new Map();
  const userWords = () => [...cfg().get('spelling.words', []), ...(cfg().inspect?.('spelling.words')?.workspaceValue || [])];
  const spellCheck = (doc) => {
    if (!cfg().get('spelling.enable', true) || !SPELL_LANGUAGES.includes(doc.languageId) || doc.uri.scheme === 'output') {
      spelling.delete(doc.uri); return;
    }
    const issues = spellIssues(doc.getText(), doc.languageId, userWords()).slice(0, 500);
    spelling.set(doc.uri, issues.map((i) => {
      const d = new vscode.Diagnostic(new vscode.Range(i.line, i.start, i.line, i.end), `"${i.word}" may be misspelled.`, vscode.DiagnosticSeverity.Information);
      d.source = SPELL_SOURCE;
      d.code = 'spelling';
      return d;
    }));
  };
  const spellSoon = (doc) => {
    const key = doc.uri.toString();
    clearTimeout(spellTimers.get(key));
    spellTimers.set(key, setTimeout(() => spellCheck(doc), 500));
  };
  const addWord = async (word, workspace) => {
    const c = cfg();
    const target = workspace ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const current = (workspace ? c.inspect?.('spelling.words')?.workspaceValue : c.inspect?.('spelling.words')?.globalValue) || c.get('spelling.words', []);
    if (!current.includes(word)) await c.update('spelling.words', [...current, word].sort((a, b) => a.localeCompare(b)), target);
  };
  subs.push(
    spelling,
    vscode.workspace.onDidOpenTextDocument(spellCheck),
    vscode.workspace.onDidChangeTextDocument((e) => spellSoon(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => spelling.delete(doc.uri)),
    vscode.languages.registerCodeActionsProvider(SPELL_LANGUAGES.map((language) => ({ language })), {
      provideCodeActions(doc, _range, ctx) {
        const actions = [];
        for (const diag of ctx.diagnostics.filter((d) => d.source === SPELL_SOURCE)) {
          const word = doc.getText(diag.range);
          for (const s of suggest(word, userWords()).slice(0, 4)) {
            const a = new vscode.CodeAction(`Change to "${s}"`, vscode.CodeActionKind.QuickFix);
            a.edit = new vscode.WorkspaceEdit();
            a.edit.replace(doc.uri, diag.range, s);
            a.diagnostics = [diag];
            actions.push(a);
          }
          if (actions.length) actions[actions.length - Math.min(actions.length, 4)].isPreferred = true;
          const add = new vscode.CodeAction(`Add "${word}" to my dictionary`, vscode.CodeActionKind.QuickFix);
          add.command = { command: 'codeMedic.addWord', title: 'Add to dictionary', arguments: [word, false] };
          add.diagnostics = [diag];
          actions.push(add);
          if (vscode.workspace.workspaceFolders?.length) {
            const addWs = new vscode.CodeAction(`Add "${word}" to this workspace's dictionary`, vscode.CodeActionKind.QuickFix);
            addWs.command = { command: 'codeMedic.addWord', title: 'Add to workspace dictionary', arguments: [word, true] };
            addWs.diagnostics = [diag];
            actions.push(addWs);
          }
        }
        return actions;
      },
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.commands.registerCommand('codeMedic.addWord', async (word, workspace) => {
      if (!word) {
        word = await vscode.window.showInputBox({ prompt: 'Word to add to your dictionary' });
        if (!word) return;
      }
      await addWord(word.trim(), workspace);
    }),
  );

  // ---- import completion --------------------------------------------------------------------------
  subs.push(vscode.languages.registerCompletionItemProvider(IMPORT_LANGUAGES.map((language) => ({ language })), {
    provideCompletionItems(doc, pos) {
      if (!cfg().get('importCompletion.enable', true)) return undefined;
      const line = doc.lineAt ? doc.lineAt(pos.line).text : doc.getText().split(/\r?\n/)[pos.line];
      const dir = doc.isUntitled || !doc.fileName ? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath : path.dirname(doc.fileName);
      const found = importCompletions(line, pos.character, dir);
      if (!found) return undefined;
      const range = new vscode.Range(pos.line, found.start, pos.line, pos.character);
      const kinds = { package: vscode.CompletionItemKind.Module, builtin: vscode.CompletionItemKind.Module, folder: vscode.CompletionItemKind.Folder, file: vscode.CompletionItemKind.File };
      return found.items.map((it, i) => {
        const item = new vscode.CompletionItem(it.label, kinds[it.kind]);
        item.insertText = it.insert;
        item.filterText = it.insert;
        item.range = range;
        item.detail = it.detail || (it.kind === 'folder' ? 'Folder' : it.kind === 'file' ? 'File' : undefined);
        item.sortText = String(i).padStart(4, '0');
        if (it.kind === 'folder') item.command = { command: 'editor.action.triggerSuggest', title: 'More' };
        return item;
      });
    },
  }, '"', "'", '/', '.'));

  // ---- Go Live ------------------------------------------------------------------------------------
  let server = null;
  const liveItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const showLiveItem = () => {
    if (!cfg().get('goLive.statusBar', true)) { liveItem.hide(); return; }
    liveItem.text = server ? `$(circle-slash) Port ${server.port}` : '$(broadcast) Go Live';
    liveItem.tooltip = server ? `Code Medic is serving ${server.root} at ${server.url}. Click to stop.` : 'Open this folder in your browser, reloading when you save';
    liveItem.command = server ? 'codeMedic.stopLive' : 'codeMedic.goLive';
    liveItem.show();
  };
  const rootFor = (doc) => {
    const folder = doc && vscode.workspace.getWorkspaceFolder?.(doc.uri);
    if (folder) return folder.uri.fsPath;
    if (doc?.fileName && !doc.isUntitled) return path.dirname(doc.fileName);
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  };
  subs.push(
    liveItem,
    vscode.commands.registerCommand('codeMedic.goLive', async () => {
      const doc = vscode.window.activeTextEditor?.document;
      const root = server?.root || rootFor(doc);
      if (!root) { vscode.window.showInformationMessage('Open a folder or save an HTML file first, so Go Live knows what to serve.'); return; }
      if (!server) {
        try { server = await startServer(root, cfg().get('goLive.port', 5500)); } catch (err) {
          vscode.window.showErrorMessage(`Go Live couldn't start: ${err.message}`); return;
        }
      }
      let page = '';
      if (doc?.languageId === 'html' && doc.fileName && !doc.isUntitled) {
        const rel = path.relative(root, doc.fileName);
        if (!rel.startsWith('..')) page = rel.split(path.sep).map(encodeURIComponent).join('/');
      }
      showLiveItem();
      await vscode.env.openExternal(vscode.Uri.parse(server.url + page));
    }),
    vscode.commands.registerCommand('codeMedic.stopLive', async () => {
      if (server) await server.close();
      server = null;
      showLiveItem();
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (!server || !doc.fileName) return;
      const rel = path.relative(server.root, doc.fileName);
      if (rel.startsWith('..') || path.isAbsolute(rel)) return;
      server.reload(doc.languageId === 'css' ? 'css' : 'page');
    }),
    { dispose: () => { server?.close(); } },
  );
  showLiveItem();

  // ---- formatter ----------------------------------------------------------------------------------
  const formatEdits = (doc, options, quiet) => {
    if (!cfg().get('format.enable', true)) return [];
    const text = doc.getText();
    const result = format(text, doc.languageId, { tabSize: options?.tabSize ?? 2, insertSpaces: options?.insertSpaces ?? true, quotes: cfg().get('format.quotes', 'keep') });
    if (result === null) {
      if (!quiet) vscode.window.showWarningMessage("Code Medic left this file as it is: it couldn't be sure formatting it wouldn't change the code (check for a syntax error).");
      return [];
    }
    if (result === text) return [];
    const last = doc.lineCount - 1;
    const end = doc.lineAt ? doc.lineAt(last).range.end : new vscode.Position(last, text.split(/\r?\n/)[last].length);
    return [vscode.TextEdit.replace(new vscode.Range(0, 0, end.line, end.character), result)];
  };
  subs.push(
    vscode.languages.registerDocumentFormattingEditProvider(FORMAT_LANGUAGES.map((language) => ({ language })), {
      provideDocumentFormattingEdits: (doc, options) => formatEdits(doc, options, false),
    }),
    vscode.workspace.onWillSaveTextDocument((e) => {
      if (!cfg().get('format.onSave', false) || !FORMAT_LANGUAGES.includes(e.document.languageId)) return;
      const editor = vscode.window.visibleTextEditors.find((ed) => ed.document === e.document);
      e.waitUntil(Promise.resolve(formatEdits(e.document, editor?.options, true)));
    }),
    vscode.commands.registerCommand('codeMedic.useAsFormatter', async () => {
      const editorCfg = (languageId) => vscode.workspace.getConfiguration('editor', { languageId });
      for (const languageId of FORMAT_LANGUAGES) {
        await editorCfg(languageId).update('defaultFormatter', EXTENSION_ID, vscode.ConfigurationTarget.Global, true);
      }
      vscode.window.showInformationMessage('Code Medic is now your formatter for JavaScript, TypeScript, JSON, CSS and HTML. Turn on "Code Medic: Format on save" to format as you save.');
    }),
  );

  // ---- SQLite viewer ------------------------------------------------------------------------------
  subs.push(vscode.window.registerCustomEditorProvider('codeMedic.sqliteViewer', {
    openCustomDocument(uri) {
      return { uri, db: null, dispose() { this.db?.close(); } };
    },
    resolveCustomEditor(document, panel) {
      panel.webview.options = { enableScripts: true };
      let db;
      try { db = new SqliteFile(document.uri.fsPath); document.db = db; } catch (err) {
        panel.webview.html = `<!doctype html><body style="font-family:sans-serif;padding:1em">Couldn't open this file: ${String(err.message).replace(/</g, '&lt;')}</body>`;
        return;
      }
      const tables = db.tables().filter((t) => !t.internal).map((t) => ({ name: t.name, type: t.type, count: t.type === 'table' ? db.count(t.name) : 0 }));
      panel.webview.html = sqlitePage({ nonce: nonce(), fileName: path.basename(document.uri.fsPath), tables, walPending: db.walPending });
      const matcher = (q) => (q ? (row) => row.values.some((v) => show(v).toLowerCase().includes(q.toLowerCase())) : undefined);
      panel.webview.onDidReceiveMessage(async (m) => {
        try {
          const t = db.table(m.name);
          if (m.type === 'rows') {
            if (t.type === 'view') { panel.webview.postMessage({ type: 'rows', name: m.name, view: true, sql: t.sql, columns: [], rows: [] }); return; }
            const rows = db.rows(m.name, { offset: m.offset, limit: m.limit + 1, filter: matcher(m.q) });
            const more = rows.length > m.limit;
            panel.webview.postMessage({
              type: 'rows', name: m.name, sql: t.sql, q: m.q, more,
              columns: t.columns.length ? t.columns : (rows[0]?.values || []).map((_, i) => ({ name: `column ${i + 1}` })),
              rows: rows.slice(0, m.limit).map((r) => r.values.map((v) => (v === null ? null : typeof v === 'object' ? show(v) : v))),
              total: m.q ? undefined : db.count(m.name), matches: m.q ? m.offset + Math.min(rows.length, m.limit) : undefined,
            });
          } else if (m.type === 'csv') {
            const dest = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(path.dirname(document.uri.fsPath), `${m.name}.csv`)), filters: { CSV: ['csv'] } });
            if (!dest) return;
            const rows = db.rows(m.name, { limit: Infinity, filter: matcher(m.q) });
            fs.writeFileSync(dest.fsPath, toCsv(t.columns.map((c) => c.name), rows));
            vscode.window.showInformationMessage(`Saved ${rows.length} rows to ${path.basename(dest.fsPath)}.`);
          }
        } catch (err) {
          vscode.window.showErrorMessage(`SQLite viewer: ${err.message}`);
        }
      });
    },
  }, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));

  // ---- request runner (.http files) ---------------------------------------------------------------
  let responsePanel = null;
  let lastRequest = null;
  const sendRequest = async (doc, line) => {
    const requests = parseRequests(doc.getText());
    const req = [...requests].reverse().find((r) => r.line <= line) || requests[0];
    if (!req) { vscode.window.showInformationMessage('No request here. Write one like: GET https://example.com'); return; }
    const dir = doc.isUntitled || !doc.fileName ? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath : path.dirname(doc.fileName);
    let prepared;
    try { prepared = prepare(req, { dir }); } catch (err) { vscode.window.showErrorMessage(`Couldn't build the request: ${err.message}`); return; }
    lastRequest = { doc, line: req.line };
    if (!responsePanel) {
      responsePanel = vscode.window.createWebviewPanel('codeMedicResponse', 'Response', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true });
      responsePanel.onDidDispose(() => { responsePanel = null; });
      responsePanel.webview.onDidReceiveMessage(async (m) => {
        if (m.type === 'copy') { await vscode.env.clipboard.writeText(m.text); vscode.window.setStatusBarMessage?.('Copied', 2000); }
        if (m.type === 'again' && lastRequest) sendRequest(lastRequest.doc, lastRequest.line);
      });
    } else responsePanel.reveal(vscode.ViewColumn.Beside, true);
    responsePanel.title = `Response: ${req.name || `${prepared.method} ${prepared.url}`.slice(0, 40)}`;
    responsePanel.webview.html = sendingPage({ nonce: nonce(), request: prepared });
    const response = await send(prepared, { timeoutMs: cfg().get('requests.timeoutSeconds', 30) * 1000 });
    if (!responsePanel) return;
    responsePanel.webview.html = responsePage({ nonce: nonce(), request: prepared, response, body: response.error ? null : prettyBody(response), curl: toCurl(prepared) });
  };
  subs.push(
    vscode.languages.registerCodeLensProvider([{ language: 'http' }], {
      provideCodeLenses(doc) {
        return parseRequests(doc.getText()).map((r) => new vscode.CodeLens(new vscode.Range(r.line, 0, r.line, 0),
          { title: '▶ Send request', command: 'codeMedic.sendRequest', arguments: [doc.uri, r.line] }));
      },
    }),
    vscode.commands.registerCommand('codeMedic.sendRequest', async (uri, line) => {
      const editor = vscode.window.activeTextEditor;
      const doc = uri ? vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString()) || await vscode.workspace.openTextDocument(uri) : editor?.document;
      if (!doc) return;
      await sendRequest(doc, line ?? editor?.selection?.active?.line ?? 0);
    }),
    vscode.commands.registerCommand('codeMedic.newRequestFile', async () => {
      const doc = await vscode.workspace.openTextDocument({ language: 'http', content: NEW_REQUEST_FILE });
      await vscode.window.showTextDocument(doc);
    }),
    { dispose: () => responsePanel?.dispose() },
  );

  // ---- settings changes and documents already open ------------------------------------------------
  subs.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (!e.affectsConfiguration('codeMedic')) return;
    vscode.workspace.textDocuments.forEach(spellCheck);
    drawAllInline();
    showLiveItem();
  }));
  vscode.workspace.textDocuments.forEach(spellCheck);
  drawAllInline();

  return { stopServer: async () => { if (server) await server.close(); server = null; } };
}

module.exports = { activateTools, SPELL_SOURCE, EXTENSION_ID };
