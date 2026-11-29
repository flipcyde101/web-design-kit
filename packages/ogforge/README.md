# ogforge

Zero-dependency Node 24 ESM social preview card generator that outputs crisp SVG and pure-Node PNG cards (`1280x640` GitHub, `1200x630` OpenGraph/X, `1600x900` Hero) plus a live localhost preview studio.

## Features

- **Zero native addons or runtime packages**: Renders clean vector `.svg` files and standards-compliant `.png` files (`node:zlib` deflate + CRC32 + 5x7 bitmap typography + geometric layout).
- **Auto-discovers `package.json`**: Reads `name`, `description`, `version`, and `bin` automatically when flags are omitted.
- **Presets**: `github` (`1280x640`), `og` (`1200x630`), and `hero` (`1600x900`).
- **Themes**: `midnight`, `ember`, `emerald`, and `slate`.
- **Live Studio**: `ogforge preview` serves all presets and themes side-by-side in the browser.

## Usage

```bash
# Render cards from ./package.json (writes <name>-card.svg and <name>-card.png)
node ./bin/ogforge.js render .

# Customize preset, theme, text, and output directory
node ./bin/ogforge.js render . --preset og --theme emerald --cmd "npx my-cli check" --out-dir ./assets --json

# Launch the live side-by-side preview studio on http://127.0.0.1:4324
node ./bin/ogforge.js preview . --port 4324
```

## Testing

On Windows PowerShell (where `npm.ps1` may be blocked by execution policy), run `npm.cmd test` or `node --test`:

```powershell
npm.cmd test
node --test
```

## License

MIT
