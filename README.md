# 🩺 Code Medic

A VS Code extension that finds common mistakes in JavaScript, TypeScript and Python as you type, explains each one in plain words, and offers **two** ways to fix it from the Quick Fix menu (the light bulb, or Ctrl+.).

**Status:** working. 15 rules across JavaScript, TypeScript and Python, two Quick Fixes per issue, hover explanations, settings, Fix All and a status bar count. See the [changelog](CHANGELOG.md).

## How it works

- `src/engine.js` is the checker. It knows nothing about VS Code, so it's tested with plain Node.
- Before any rule runs, each line is **masked**: the inside of strings and comments is replaced with spaces, keeping every column in place. A rule can then search for `==` or `print(` without ever matching text in a string or a comment.
- `src/extension.js` runs the engine when a file opens and again 300 ms after you stop typing, and shows the results as diagnostics (squiggles and the Problems panel).
- Each issue offers **two Quick Fixes** in the light-bulb menu (Ctrl+.), the safer one first, and hovering over it explains what's wrong and why it matters.
- **Fix all safe issues** (Command Palette or right-click) applies the first fix for every issue where it can't change what working code does: `==`, `None` comparisons, `is` with a literal, bare `except`, `debugger` and `!`. Issues that need your choice (`const` or `let`?) are left for the light bulb. One Ctrl+Z undoes it.
- The status bar shows how many issues the current file has; click it to open the Problems panel.
- A `console.log` or `debugger` that shares a line with other code is removed on its own, so `if (x) { debugger; }` keeps its `if`.
- Strings and comments that span lines (template literals, block comments, Python docstrings) are masked too.
- Code after a `return`, `throw`, `raise`, `break` or `continue` at the same level is flagged once for the whole block, and removing or commenting it out takes the whole block. A `return` that continues onto the next lines, the next `case` or `else`, and hoisted JavaScript functions are left alone.
- A variable inside a function that's given a value and never read anywhere in the file is flagged. If its value is a call (`const res = await save(user)`), the fix keeps the call and drops the name, so nothing stops running. Top-level names (another file may import them), class attributes, Python keyword arguments and names starting with `_` are left alone.
- Add `code-medic-ignore` in a comment at the end of a line to skip it.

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

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `codeMedic.enable` | `true` | Check files as you type |
| `codeMedic.disabledRules` | `[]` | Rules to turn off, e.g. `["no-var"]` |
| `codeMedic.severity` | `{}` | Change a rule's level: `error`, `warning`, `info` or `off`, e.g. `{ "loose-equality": "error" }` |

Changes apply right away to every open file.

## Run it

```bash
npm test                     # engine tests, no VS Code needed
```

To try the extension, open this folder in VS Code and press F5 (Run Extension). In the window that opens, open the files in `examples/`: each one has a mistake on almost every line.

## Package it

```bash
npm run package              # uses @vscode/vsce to build code-medic-0.3.0.vsix
code --install-extension code-medic-0.3.0.vsix
```

`.vscodeignore` keeps the tests and examples out of the package, so only `src/`, the README, the changelog and the license ship.

## Planned

- A release on the VS Code Marketplace (the package and icon are ready; publishing needs the publisher account)

## Credits

Built with help from AI coding tools; every feature is reviewed and tested before it ships.

## License

MIT. See [LICENSE](LICENSE).
