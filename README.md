# 🩺 Code Medic

A VS Code extension that finds common mistakes in JavaScript, TypeScript, Python, HTML and CSS as you type, explains each one in plain words, and offers **two** ways to fix it from the Quick Fix menu (the light bulb, or Ctrl+.). It also does the everyday jobs of several other extensions in one: problems written at the end of the line, a spell checker, a formatter, import completion, Go Live, a SQLite viewer and a request runner for `.http` files. Plus language colours, starter templates and a live view of what your code makes.

**Status:** version 1.1.0. 19 rules across JavaScript, TypeScript, Python, HTML and CSS, two Quick Fixes per issue, hover explanations, settings, Fix All, a status bar count, language colours, 42 templates, a live view, and seven everyday tools. See the [changelog](CHANGELOG.md).

## Install

Once it's on the Marketplace: open the Extensions view in VS Code (Ctrl+Shift+X), search for **Balm of Gilead** or **Code Medic**, and click Install. Until then, install the `.vsix` file as shown under [Package it](#package-it). Needs VS Code 1.85 or later; works on Windows, macOS and Linux.

## How it works

- `src/engine.js` is the checker. It knows nothing about VS Code, so it's tested with plain Node.
- Before any rule runs, each line is **masked**: the inside of strings and comments is replaced with spaces, keeping every column in place. A rule can then search for `==` or `print(` without ever matching text in a string or a comment.
- `src/extension.js` runs the engine when a file opens and again 300 ms after you stop typing, and shows the results as diagnostics (squiggles and the Problems panel).
- Each issue offers **two Quick Fixes** in the light-bulb menu (Ctrl+.), the safer one first, and hovering over it explains what's wrong and why it matters.
- **Fix all safe issues** (Command Palette or right-click) applies the first fix for every issue where it can't change what working code does: `==`, `None` comparisons, `is` with a literal, bare `except`, `debugger`, `!` and `0px`. Issues that need your choice (`const` or `let`?) are left for the light bulb. One Ctrl+Z undoes it.
- The status bar shows how many issues the current file has; click it to open the Problems panel.
- A `console.log` or `debugger` that shares a line with other code is removed on its own, so `if (x) { debugger; }` keeps its `if`.
- Strings and comments that span lines (template literals, block comments, Python docstrings) are masked too.
- Code after a `return`, `throw`, `raise`, `break` or `continue` at the same level is flagged once for the whole block, and removing or commenting it out takes the whole block. A `return` that continues onto the next lines, the next `case` or `else`, and hoisted JavaScript functions are left alone.
- A variable inside a function that's given a value and never read anywhere in the file is flagged. If its value is a call (`const res = await save(user)`), the fix keeps the call and drops the name, so nothing stops running. Top-level names (another file may import them), class attributes, Python keyword arguments and names starting with `_` are left alone.
- Add `code-medic-ignore` in a comment at the end of a line to skip it.

## Everyday tools

These cover the main job of some popular extensions, so you can keep fewer installed. Each one can be turned off in settings.

| Tool | Does the job of | How to use it |
|---|---|---|
| **Inline messages** | Error Lens | The most serious problem on each line is written at the end of that line, for every extension's problems (ESLint, Pylance, TypeScript...). Choose how serious with `codeMedic.inlineMessages.level`. |
| **Spell checker** | Code Spell Checker | Misspelled words in comments, strings, Markdown, plain text and page text get a blue underline. The light bulb offers the likeliest corrections and "Add to my dictionary". camelCase and snake_case names are split into words; programming words like `npm` and `async` are already known. |
| **Formatter** | Prettier | Format Document (Shift+Alt+F) tidies JavaScript, TypeScript, JSON, CSS and HTML: indentation, spacing, one declaration per line in CSS, blank lines and the final newline. It keeps your line breaks and checks that the code means exactly the same afterwards, or leaves the file alone. Run **Code Medic: Make Code Medic my formatter**, then turn on `codeMedic.format.onSave` to format as you save. |
| **Import completion** | npm IntelliSense | Inside `import ... from '` or `require('`, suggests the packages in your package.json and Node's built-ins; after `./` or `../`, the files and folders there. |
| **Go Live** | Live Server | The **Go Live** button in the status bar (or on any HTML file) serves your folder at `http://127.0.0.1:5500` and opens it in your browser. Pages reload when you save; stylesheets swap in without a reload. Only your computer can reach it. |
| **SQLite viewer** | SQLite Viewer, SQLite | Opening a `.db`, `.sqlite` or `.sqlite3` file shows its tables, row counts and rows, 200 at a time, with search and Export CSV. Read-only, and no sqlite3 install needed. |
| **Request runner** | Thunder Client, REST Client | Write requests in a `.http` file and click **Send request** above one; the response opens beside it, with status, time, headers and pretty JSON. Supports variables (`@base = ...`, `{{base}}`), `{{$guid}}`, `{{$timestamp}}`, `{{$randomInt 1 10}}`, `{{$processEnv NAME}}` and `{{$dotenv NAME}}`. **Code Medic: New request file** starts one. |

What these don't do: the formatter doesn't rewrap long lines like Prettier and doesn't format Markdown, YAML or SCSS; the SQLite viewer doesn't run SQL queries or edit rows; the request runner has no saved collections. If you need those, keep the other extension too.

## Language colours

Every language has its own colour, so you can tell at a glance what you're editing: **red** TypeScript, **yellow** JavaScript, **blue** Python, **brown** Java, **orange** HTML and **purple** CSS. By default the code itself takes the colour; set `codeMedic.languageColors` to `tint` for a faint background that keeps your theme's syntax colours, or `off`.

## Templates

42 starter templates, 7 each for JavaScript, TypeScript, Python, Java, HTML and CSS: a script with a main function, functions and classes, fetching JSON, reading a file, try/catch, a web page, a form, a navigation bar, a starter stylesheet, a flexbox centre, a grid, dark mode and more.

- Type `cm-` in a file to see the templates for its language as snippets (`cm-script`, `cm-class`, `cm-page`, `cm-grid`...).
- **Code Medic: New file from a template** starts a new file from a whole-file template (a Node script, a TypeScript module, a Python script or command-line tool, a Java main class, a web page or a stylesheet).
- **Code Medic: Insert a template** (Command Palette or right-click) lists the templates for the file you're in.

Every template passes Code Medic's own rules, and the whole-file ones are checked to compile.

## Live view

**Code Medic: Open live view** (or the preview button at the top right of the editor) opens a panel beside your code:

- **HTML:** the page, redrawn as you type, with its local stylesheets.
- **CSS:** the open page that uses the stylesheet, or a sample page, restyled as you type.
- **JavaScript, TypeScript, Python, Java:** the file is run and what it prints is shown, each time you save (or as you pause typing, with `codeMedic.liveView.runWhileTyping`). **Run again** reruns it. A run that takes over 10 seconds is stopped. Running needs Node (TypeScript needs Node 22.6 or later), Python or Java 11+ installed.

The live view follows whichever supported file you switch to.

## Rules so far

| Rule | Language | Fix 1 | Fix 2 |
| --- | --- | --- | --- |
| `loose-equality` | JS/TS | Change `==` to `===` | Mark as intended |
| `no-var` | JS/TS | Change to `const` | Change to `let` |
| `no-console-log` | JS/TS | Remove it | Comment it out |
| `no-debugger` | JS/TS | Remove it | Comment it out |
| `parse-int-radix` | JS/TS | Add the radix `10` | Use `Number()` |
| `no-explicit-any` | TS | Change to `unknown` | Mark as intended |
| `non-null-assertion` | TS | Use `?.` instead of `!` | Mark as intended |
| `bare-except` | Python | `except Exception:` | `except Exception as error:` |
| `mutable-default` | Python | Default to `None`, create inside | Use `()` (lists) or mark as intended |
| `none-comparison` | Python | `is None` / `is not None` | Mark as intended |
| `leftover-print` | Python | Remove the line | Change to `logging.debug()` (adds the import) |
| `unreachable-code` | JS/TS/Python | Remove the unreachable code | Comment it out |
| `unused-variable` | JS/TS/Python | Remove the line, or keep the call and drop the name | Rename to `_name` (or mark as intended) |
| `bool-comparison` | Python | `is True` / `is False` | Mark as intended |
| `is-literal` | Python | `is "x"` becomes `==`, `is not 0` becomes `!=` | Mark as intended |
| `img-alt` | HTML | Add `alt="..."` | Add `alt=""` (decorative) |
| `html-lang` | HTML | Add `lang="en"` | Mark as intended |
| `important` | CSS | Remove `!important` | Mark as intended |
| `zero-unit` | CSS | `0px` becomes `0` | Mark as intended |

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `codeMedic.enable` | `true` | Check files as you type |
| `codeMedic.disabledRules` | `[]` | Rules to turn off, e.g. `["no-var"]` |
| `codeMedic.severity` | `{}` | Change a rule's level: `error`, `warning`, `info` or `off`, e.g. `{ "loose-equality": "error" }` |
| `codeMedic.languageColors` | `text` | `text` colours the code by language, `tint` adds a faint background instead, `off` turns colours off |
| `codeMedic.liveView.runWhileTyping` | `false` | Run files in the live view as you pause typing, not only on save |
| `codeMedic.inlineMessages.enable` | `true` | Write each line's most serious problem at the end of the line |
| `codeMedic.inlineMessages.level` | `info` | The least serious kind to show: `error`, `warning`, `info` or `hint` |
| `codeMedic.inlineMessages.showSpelling` | `false` | Also write spelling mistakes at the end of the line |
| `codeMedic.spelling.enable` | `true` | Check spelling |
| `codeMedic.spelling.words` | `[]` | Words the spell checker accepts |
| `codeMedic.format.enable` | `true` | Format with Format Document |
| `codeMedic.format.onSave` | `false` | Format each time you save |
| `codeMedic.format.quotes` | `keep` | `keep`, `double` or `single` quotes in JavaScript and TypeScript |
| `codeMedic.importCompletion.enable` | `true` | Suggest packages and paths in imports |
| `codeMedic.goLive.port` | `5500` | The port Go Live tries first |
| `codeMedic.goLive.statusBar` | `true` | Show the Go Live button |
| `codeMedic.requests.timeoutSeconds` | `30` | How long to wait for a response |

Changes apply right away to every open file.

## Run it

```bash
npm test                     # 145 tests, no VS Code needed
```

The tests cover the engine, every rule and fix, and the VS Code side, which runs against a small stand-in for the `vscode` module. GitHub Actions runs them on Windows and Linux with Node 18, 20 and 22 on every push.

To try the extension, open this folder in VS Code and press F5 (Run Extension). In the window that opens, open the files in `examples/`: each one has a mistake on almost every line.

## Package it

```bash
npm run package              # uses @vscode/vsce to build balm-of-gilead-1.0.0.vsix
code --install-extension balm-of-gilead-1.0.0.vsix
```

`.vscodeignore` keeps the tests and examples out of the package, so only `src/`, the README, the changelog and the license ship.

## Publish it

1. Create a publisher at [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) with the ID `theoyanvno` (the `publisher` in `package.json`; change it there if you pick another).
2. Either upload the `.vsix` from `npm run package` on that page (**New extension → Visual Studio Code**), or create a Personal Access Token in Azure DevOps with the **Marketplace (Manage)** scope, then run `npx @vscode/vsce login theoyanvno` and `npm run publish`.
3. On the Marketplace it's called **Balm of Gilead: Code Medic** (ID `balm-of-gilead`, page `theoyanvno.balm-of-gilead`), since "Code Medic" was taken. The name comes from Jeremiah 8:22: "Is there no balm in Gilead? Is there no physician there?"
4. Later versions: raise `version` in `package.json`, add a changelog entry, and publish again.

## Credits

Built with help from AI coding tools; every feature is reviewed and tested before it ships.

## License

MIT. See [LICENSE](LICENSE).
