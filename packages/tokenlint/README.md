# tokenlint

Zero-dependency Node 24 ESM CLI and localhost studio for auditing CSS custom properties, Tailwind v3/v4 theme tokens, dark-mode parity, and WCAG 2.1 AA/AAA color contrast.

## Requirements

- Node.js 24 or newer (zero external dependencies)
- On Windows PowerShell where script execution policy blocks `npm.ps1`, run `npm.cmd test` or `node --test`.

## Usage

```bash
# Audit current project directory
node ./bin/tokenlint.js check .

# Enforce zero warnings (exit code 2 on hardcoded color literals or missing dark tokens)
node ./bin/tokenlint.js check ./src --strict

# Emit machine-readable JSON report
node ./bin/tokenlint.js check ./src --json

# Launch localhost swatch matrix and live WCAG contrast inspector on 127.0.0.1:4325
node ./bin/tokenlint.js ui . --port 4325
```

## What It Checks

1. **Hardcoded color literals (`hardcoded-color`)**: Detects `#hex`, `rgb()`, `rgba()`, `hsl()`, and `hsla()` literals in component CSS rules and `.html`, `.jsx`, `.tsx`, `.svelte`, and `.vue` files that bypass `--*` custom properties.
2. **Dark-mode token parity (`missing-dark-token`)**: Verifies every `:root` color token has a matching override in `[data-theme="dark"]`, `.dark`, `@media (prefers-color-scheme: dark)`, or `tokens.json`.
3. **Undefined custom property references (`undefined-token`)**: Flags `var(--foo)` references that have no matching `--foo` declaration and no valid fallback, while inspecting nested `var(...)` fallback references when the primary custom property is undefined.
4. **WCAG 2.1 contrast (`contrast-fail`)**: Computes exact sRGB relative luminance ratios across `--fg*`/`--text*` vs `--bg*`/`--surface*` pairs, `@pair` CSS comment annotations (`/* @pair --fg-hero on --bg-hero large */`), and `tokens.json` pairs against WCAG AA (`4.5:1` normal, `3.0:1` large).

## Development & Tests

```powershell
npm.cmd test
# or directly:
node --test
```

## License

MIT
