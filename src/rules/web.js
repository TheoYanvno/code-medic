'use strict';
// HTML and CSS rules: images without a text alternative, a page without a language, !important, and units on 0.
const { register } = require('../engine');
const { replace, ignore, matches } = require('./helpers');

register({
  id: 'img-alt',
  languages: ['html'],
  check(ctx) {
    const out = [];
    for (const m of matches(ctx.code, /<img\b[^>]*>/i)) {
      if (/\salt\s*=/i.test(m[0])) continue;
      const selfClosing = m[0].endsWith('/>');
      const at = m.index + m[0].length - (selfClosing ? 2 : 1);   // just before > or />
      const spaced = ctx.code[at - 1] === ' ';
      const wrap = (attr) => (spaced ? `${attr}${selfClosing ? ' ' : ''}` : ` ${attr}`);
      out.push({
        start: m.index, end: m.index + 4, severity: 'warning',
        message: 'Image without alt text',
        why: 'Screen readers read the alt text aloud for people who can\'t see the image, and browsers show it ' +
          'if the image fails to load. A purely decorative image should have an empty alt="" so it\'s skipped.',
        fixes: [
          { title: 'Add a description: alt="..."', edits: [replace(ctx.line, at, at, wrap('alt="Describe the image"'))] },
          { title: 'Mark it as decorative: alt=""', edits: [replace(ctx.line, at, at, wrap('alt=""'))] },
        ],
      });
    }
    return out;
  },
});

register({
  id: 'html-lang',
  languages: ['html'],
  check(ctx) {
    const m = /<html\b[^>]*>/i.exec(ctx.code);
    if (!m || /\slang\s*=/i.test(m[0])) return [];
    const at = m.index + 5;
    return [{
      start: m.index, end: at, severity: 'info',
      message: 'Page without a language',
      why: 'lang tells screen readers how to pronounce the page and lets browsers offer translation and ' +
        'hyphenate correctly. For an English page it is lang="en".',
      fixes: [
        { title: 'Add lang="en"', edits: [replace(ctx.line, at, at, ' lang="en"')] },
        { title: 'Leave it and mark this line as intended', edits: [ignore(ctx)] },
      ],
    }];
  },
});

register({
  id: 'important',
  languages: ['css'],
  check(ctx) {
    const out = [];
    for (const m of matches(ctx.code, /\s*!\s*important\b/i)) {
      out.push({
        start: m.index + m[0].indexOf('!'), end: m.index + m[0].length, severity: 'info',
        message: '!important makes styles hard to change',
        why: '!important beats every normal rule, so the next time you want to change this style you need another ' +
          '!important to win. Usually a more specific selector does the job.',
        fixes: [
          { title: 'Remove !important', edits: [replace(ctx.line, m.index, m.index + m[0].length, '')] },
          { title: 'Keep it and mark this line as intended', edits: [ignore(ctx)] },
        ],
      });
    }
    return out;
  },
});

register({
  id: 'zero-unit',
  languages: ['css'],
  check(ctx) {
    const out = [];
    // 0px, 0em, 0rem... but not 10px, 0.5em, or 0% (which @keyframes needs), and not times like 0s
    for (const m of matches(ctx.code, /(?<![\w.#\/-])0(px|em|rem|pt|cm|mm|in|vh|vw|vmin|vmax|ch|ex)\b/)) {
      if (/url\([^)]*$/i.test(ctx.code.slice(0, m.index))) continue;     // part of an unquoted url(...)
      out.push({
        start: m.index, end: m.index + m[0].length, severity: 'info',
        message: `0${m[1]} is just 0`,
        why: 'Zero is zero in every unit, so the unit adds nothing. Writing 0 is shorter and the usual style.',
        fixes: [
          { title: 'Change to 0', edits: [replace(ctx.line, m.index, m.index + m[0].length, '0')] },
          { title: 'Keep the unit and mark this line as intended', edits: [ignore(ctx)] },
        ],
      });
    }
    return out;
  },
});
