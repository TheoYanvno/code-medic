# Changelog

## 1.1.0

- Inline messages: each line's most serious problem written at the end of the line, for every extension's problems
- Spell checker for comments, strings, Markdown, plain text and page text, with suggestions and a personal dictionary
- Formatter for JavaScript, TypeScript, JSON, CSS and HTML that keeps your line breaks and never changes what the code does
- Import completion: packages from package.json, Node built-ins, and relative paths
- Go Live: serve a folder to your browser with reload on save
- SQLite viewer for .db, .sqlite and .sqlite3 files, read-only, with search and CSV export
- Request runner: send requests from .http and .rest files, with variables and built-in values
- 145 tests in all

## 1.0.0

- First Marketplace release
- HTML and CSS: four new rules (`img-alt`, `html-lang`, `important`, `zero-unit`), for 19 in all
- Language colours: every language its own colour (red TypeScript, yellow JavaScript, blue Python, brown Java, orange HTML, purple CSS)
- 42 templates for JavaScript, TypeScript, Python, Java, HTML and CSS, as snippets and through two commands
- Live view: HTML and CSS drawn as you type, and JavaScript, TypeScript, Python and Java files run with their output shown
- Fixed: setting a rule's severity to `error` showed it as a warning
- Tests for the VS Code side (diagnostics, Quick Fixes, hovers, Fix All, settings and the status bar), 97 tests in all
- Windows line endings checked the same as Unix ones
- Tests run on Windows and Linux with Node 18, 20 and 22 on every push

## 0.3.0

- New rules: `is-literal` (Python `is "x"` or `is 0`), `unreachable-code` (after `return`, `throw`, `raise`, `break` or `continue`) and `unused-variable`, for 15 rules in all
- `is-literal` is part of Fix All
- Removing unreachable code takes the whole block; an unused call result keeps the call
- An icon for the Extensions view and the Marketplace

## 0.2.0

- Settings: turn Code Medic or single rules off, and change any rule's severity
- TypeScript rules: `no-explicit-any` and `non-null-assertion`
- "Fix all safe issues" command and a status bar issue count
- New rules: `parse-int-radix` and `bool-comparison`
- Inline `console.log` and `debugger` are removed without the rest of the line
- Template literals, block comments and Python docstrings that span lines are masked

## 0.1.0

- Diagnostics engine that masks strings and comments before rules run
- JavaScript, TypeScript and Python rules, each with a plain-English reason and two Quick Fixes
- Hover explanations
