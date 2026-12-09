'use strict';
// Live view: a panel beside the editor that shows what your code makes. An HTML file is drawn as a web page and
// redrawn as you type, with its stylesheets; a CSS file is shown on the page that uses it (or on a sample page); a JavaScript, TypeScript, Python or Java file is run, and its output shown, each time you
// save (or as you type, if you turn that on). Runs are stopped after 10 seconds so a loop that never ends can't
// hang anything. Kept free of VS Code so it can be tested.
const { spawn } = require('node:child_process');

const NAMES = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', java: 'Java', html: 'HTML', css: 'CSS' };
const fs = require('node:fs');
const path = require('node:path');

/** A page to try a stylesheet on when no open HTML file uses it. */
const SAMPLE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sample</title></head><body>
<nav><a href="#">Home</a> <a href="#">About</a> <a href="#">Contact</a></nav>
<main><h1>Heading 1</h1><h2>Heading 2</h2><p>A paragraph with <a href="#">a link</a>, <strong>bold</strong> and <em>italic</em> text.</p>
<ul><li>First item</li><li>Second item</li></ul>
<form><label for="n">Name</label> <input id="n" placeholder="Type here"> <button type="button" class="button">Button</button></form>
<table><thead><tr><th>Name</th><th>Value</th></tr></thead><tbody><tr><td>First</td><td>1</td></tr></tbody></table></main>
</body></html>`;

/**
 * Puts a page's local stylesheets into the page itself, so the live view shows them (and shows your unsaved
 * edits to them). openText(path) returns the text of an open editor for that file, or undefined.
 */
function withStyles(html, baseDir, openText = () => undefined) {
  return html.replace(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi, (tag) => {
    const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!href || /^(https?:)?\/\//i.test(href) || !baseDir) return tag;
    const file = path.resolve(baseDir, href.split(/[?#]/)[0]);
    let css = openText(file);
    if (css === undefined) { try { css = fs.readFileSync(file, 'utf8'); } catch { return tag; } }
    return `<style>/* ${href} */\n${css}\n</style>`;
  });
}

/** True if a page links to a stylesheet file. */
const linksTo = (html, baseDir, cssFile) => [...html.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi)]
  .some((m) => baseDir && path.resolve(baseDir, m[1].split(/[?#]/)[0]) === path.resolve(cssFile));

/** How to run a file in a language, or null if it can't be run. TypeScript needs Node 22.6 or later; Java 11 or later. */
function runnerFor(languageId, file, platform = process.platform) {
  switch (languageId) {
    case 'javascript': return { command: 'node', args: [file] };
    case 'typescript': return { command: 'node', args: ['--experimental-strip-types', '--no-warnings', file] };
    case 'python': return { command: platform === 'win32' ? 'python' : 'python3', args: [file] };
    case 'java': return { command: 'java', args: [file] };
    default: return null;
  }
}

/** The file extension a language's temporary copy needs (an unsaved or edited file is run from a copy). */
const EXTENSIONS = { javascript: '.js', typescript: '.ts', python: '.py', java: '.java' };

/**
 * Runs a file and collects what it prints.
 * Resolves to { stdout, stderr, code, timedOut, ms, missing } and never rejects.
 */
function runFile({ command, args }, { cwd, timeoutMs = 10000, maxBytes = 100000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(command, args, { cwd, windowsHide: true });
    } catch (error) {
      resolve({ stdout, stderr: error.message, code: null, timedOut, ms: 0, missing: true });
      return;
    }
    const add = (which) => (chunk) => {
      const text = chunk.toString();
      if (which === 'out') stdout = (stdout + text).slice(0, maxBytes);
      else stderr = (stderr + text).slice(0, maxBytes);
    };
    child.stdout.on('data', add('out'));
    child.stderr.on('data', add('err'));
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: error.code === 'ENOENT' ? `${command} was not found. Is it installed and on your PATH?` : error.message,
        code: null, timedOut, ms: Date.now() - started, missing: error.code === 'ENOENT' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut, ms: Date.now() - started, missing: false });
    });
  });
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The panel's page.
 *   { title, languageId, color, issues, nonce } plus one of:
 *   html: the page's source, to draw it        result: a run's result        running: true        message: a note
 */
function pageHtml({ title, languageId, color = '#888', issues = 0, nonce = 'x', html, result, running, message }) {
  let body;
  if (html !== undefined) {
    body = `<iframe sandbox="allow-scripts allow-forms allow-modals" srcdoc="${esc(html)}"></iframe>`;
  } else if (running) {
    body = '<p class="note">Running…</p>';
  } else if (result) {
    const status = result.timedOut ? 'Stopped after 10 seconds (does it loop forever?)'
      : result.missing ? 'Could not run'
      : result.code === 0 ? 'Finished' : `Ended with error code ${result.code}`;
    body = `<p class="meta"><span class="${result.code === 0 && !result.timedOut ? 'ok' : 'bad'}">${esc(status)}</span> · ${result.ms} ms</p>
      ${result.stdout ? `<pre class="out">${esc(result.stdout)}</pre>` : '<p class="note">Nothing was printed.</p>'}
      ${result.stderr ? `<pre class="err">${esc(result.stderr)}</pre>` : ''}`;
  } else {
    body = `<p class="note">${esc(message || 'Save the file to run it.')}</p>`;
  }
  const runButton = html === undefined ? '<button id="run">Run again</button>' : '';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src data: about:; img-src data: https:; font-src data: https:;">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); margin: 0; padding: 0 12px 12px; }
  header { display: flex; align-items: center; gap: 8px; padding: 10px 0; border-bottom: 3px solid ${color}; margin-bottom: 10px; }
  header b { flex: 1; } .lang { color: ${color}; font-weight: 600; }
  .issues { font-size: 12px; opacity: .8; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: 0; padding: 4px 10px; cursor: pointer; }
  pre { font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); white-space: pre-wrap; padding: 8px; margin: 6px 0; background: var(--vscode-textCodeBlock-background); }
  .err { color: var(--vscode-errorForeground); } .ok { color: var(--vscode-testing-iconPassed, #3fb950); } .bad { color: var(--vscode-errorForeground); }
  .meta, .note { font-size: 13px; opacity: .85; }
  iframe { width: 100%; height: calc(100vh - 70px); border: 1px solid var(--vscode-panel-border); background: #fff; }
</style></head><body>
<header><span class="lang">${esc(NAMES[languageId] || languageId)}</span><b>${esc(title)}</b>
<span class="issues">${issues ? `${issues} Code Medic ${issues === 1 ? 'issue' : 'issues'}` : ''}</span>${runButton}</header>
${body}
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  document.getElementById('run')?.addEventListener('click', () => vscode.postMessage({ type: 'run' }));
</script></body></html>`;
}

module.exports = { runnerFor, runFile, pageHtml, withStyles, linksTo, SAMPLE_PAGE, EXTENSIONS, NAMES };
