'use strict';
// Rules about the flow of a function, for every language. Each issue explains the problem and offers two fixes.
const { register, mask } = require('../engine');

const EXITS = { js: /^(return|throw|break|continue)\b/, ts: /^(return|throw|break|continue)\b/, py: /^(return|raise|break|continue)\b/ };
// Lines that can follow an exit and still run (or aren't code to run): the end of the block, the next
// case of a switch, the next branch, a JS function declaration (hoisted), or a continued expression.
const STILL_RUNS = {
  js: /^(\}|\)|\]|case\b|default\b|function\b|else\b|catch\b|finally\b|[.?:+\-*/&|,=])/,
  py: /^(elif|else|except|finally|case)\b|^[)\]}.]/,
};
STILL_RUNS.ts = STILL_RUNS.js;

const indentOf = (raw) => raw.match(/^\s*/)[0];
/** A masked line with no code: blank, or only what's left of a comment after masking. */
const empty = (code, lang) => (lang === 'py' ? /^\s*$/ : /^[\s/*]*$/).test(code);

/** True if a masked line closes every (, [ and { it opens and doesn't end mid-expression. */
function complete(code, raw, lang) {
  let depth = 0;
  for (const c of code) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    if (depth < 0) return false;
  }
  if (depth !== 0) return false;
  // A string that stays open past the end of the line (a template literal or docstring) continues the statement.
  const state = { inBlock: false, inString: null };
  mask(raw, lang === 'ts' ? 'js' : lang, state);
  if (state.inString || state.inBlock) return false;
  const end = code.trimEnd();
  return lang === 'py' ? !/[\\,(:]$/.test(end) : !/([,(=+\-*/&|?:]|=>)$/.test(end);
}

register({
  id: 'unreachable-code',
  languages: ['js', 'ts', 'py'],
  check(ctx) {
    const { lang, lines, masked } = ctx;
    if (empty(ctx.code, lang)) return [];
    let p = ctx.line - 1;
    while (p >= 0 && empty(masked[p], lang)) p--;
    if (p < 0) return [];
    const exit = EXITS[lang].exec(masked[p].trim());
    const indent = indentOf(ctx.raw);
    if (!exit || indentOf(lines[p]) !== indent || !complete(masked[p], lines[p], lang)) return [];
    if (STILL_RUNS[lang].test(ctx.code.trim())) return [];

    // The unreachable code runs to the end of the block: the last code line before the indent drops.
    let last = ctx.line;
    for (let j = ctx.line + 1; j < lines.length; j++) {
      if (empty(masked[j], lang)) continue;
      if (indentOf(lines[j]).length < indent.length) break;
      if (indentOf(lines[j]).length === indent.length && STILL_RUNS[lang].test(masked[j].trim())) break;
      last = j;
    }
    // Delete from the start of the first line to the start of the line after the last one (or, at the
    // end of the file, from the end of the line before so no empty line is left).
    const remove = last + 1 < lines.length
      ? { line: ctx.line, start: 0, endLine: last + 1, end: 0, text: '' }
      : ctx.line > 0
        ? { line: ctx.line - 1, start: lines[ctx.line - 1].length, endLine: last, end: lines[last].length, text: '' }
        : { line: 0, start: 0, endLine: last, end: lines[last].length, text: '' };
    const mark = lang === 'py' ? '# ' : '// ';
    const comment = [];
    for (let j = ctx.line; j <= last; j++) {
      if (!empty(masked[j], lang)) comment.push({ line: j, start: indent.length, end: indent.length, text: mark });
    }
    const count = last - ctx.line + 1;
    return [{
      start: indent.length, end: ctx.raw.trimEnd().length, severity: 'warning',
      message: `Unreachable code after ${exit[1]}`,
      why: `Nothing after the ${exit[1]} on line ${p + 1} runs, because ${exit[1]} leaves ` +
        `${/break|continue/.test(exit[1]) ? 'the loop body' : 'the function'} straight away. Either this code ` +
        `is left over and can go, or it belongs before the ${exit[1]}.`,
      fixes: [
        { title: count > 1 ? `Remove the unreachable code (${count} lines)` : 'Remove the unreachable line', edits: [remove] },
        { title: 'Comment it out', edits: comment },
      ],
    }];
  },
});
