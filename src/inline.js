'use strict';
// Inline messages: the most serious problem on each line, written at the end of that line in its
// colour, so you see what's wrong without hovering. Covers every extension's problems, not only Code Medic's.

const LEVELS = ['error', 'warning', 'info', 'hint'];   // same order as vscode.DiagnosticSeverity (0..3)
const INLINE_COLORS = {
  error: { text: '#f14c4c', back: 'rgba(241,76,76,0.10)' },
  warning: { text: '#cca700', back: 'rgba(204,167,0,0.10)' },
  info: { text: '#3794ff', back: 'rgba(55,148,255,0.08)' },
  hint: { text: '#8a8a8a', back: 'rgba(138,138,138,0.06)' },
};

/**
 * Picks what to show on each line. `diagnostics` are { line, severity (0-3), message, source? }.
 * Only problems at `minLevel` or more serious are shown; a line with several shows the most serious
 * one, with "(+N more)". Long messages are cut to `maxLength` characters.
 */
function inlineMessages(diagnostics, { minLevel = 'info', maxLength = 120 } = {}) {
  const limit = LEVELS.indexOf(minLevel);
  const byLine = new Map();
  for (const d of diagnostics) {
    if (d.severity > limit) continue;
    (byLine.get(d.line) || byLine.set(d.line, []).get(d.line)).push(d);
  }
  const out = [];
  for (const [line, list] of byLine) {
    list.sort((a, b) => a.severity - b.severity);
    const top = list[0];
    let text = top.message.split(/\r?\n/)[0].trim();
    if (top.source) text = `${top.source}: ${text}`;
    if (list.length > 1) text += ` (+${list.length - 1} more)`;
    if (text.length > maxLength) text = `${text.slice(0, maxLength - 1)}…`;
    out.push({ line, level: LEVELS[top.severity], text });
  }
  return out.sort((a, b) => a.line - b.line);
}

/** The decoration look for a level: the message after the line, plus a faint line background. */
function inlineDecoration(level) {
  const c = INLINE_COLORS[level];
  return {
    isWholeLine: true,
    backgroundColor: c.back,
    after: { color: c.text, margin: '0 0 0 2em', fontStyle: 'italic' },
  };
}

module.exports = { inlineMessages, inlineDecoration, LEVELS, INLINE_COLORS };
