'use strict';
// Language colours: each file is coloured by its language, every language its own, so you can tell at a glance
// what you're editing. Kept free of VS Code so it can be tested.

const COLORS = {
  typescript: '#e5534b', typescriptreact: '#e5534b',   // red
  javascript: '#e3b341', javascriptreact: '#e3b341',   // yellow
  python: '#4a90e2',                                    // blue
  java: '#b07219',                                      // brown
  html: '#f0883e',                                      // orange
  css: '#a371f7',                                       // purple
};

/** The colour names, for the settings and the README. */
const COLOR_NAMES = { typescript: 'red', javascript: 'yellow', python: 'blue', java: 'brown', html: 'orange', css: 'purple' };

const MODES = ['tint', 'text', 'off'];

/** '#e5534b' + 0.07 -> 'rgba(229, 83, 75, 0.07)'. */
function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * The decoration for a language, or null for none.
 *   tint: a faint background in the language's colour, with a coloured bar down the left edge
 *   text: all the code in the language's colour (replaces your theme's syntax colours in that file)
 *   off:  nothing
 */
function languageDecoration(languageId, mode = 'tint') {
  const color = COLORS[languageId];
  if (!color || !MODES.includes(mode) || mode === 'off') return null;
  const ruler = { borderColor: color, borderStyle: 'solid', borderWidth: '0 0 0 3px' };
  if (mode === 'text') return { color, isWholeLine: true, ...ruler };
  return { backgroundColor: rgba(color, 0.07), isWholeLine: true, ...ruler };
}

module.exports = { COLORS, COLOR_NAMES, MODES, rgba, languageDecoration };
