# web-design-kit

Twelve small, local CLI tools for web design QA, behind one command. Nothing is sent to a cloud service, and every tool runs on Node 24.

```bash
git clone https://github.com/flipcyde101/web-design-kit.git
cd web-design-kit
npm install
npm run build          # builds traceguide; the other tools need no build
node bin/web-design-kit.mjs --list
```

Run any tool as `node bin/web-design-kit.mjs <tool> [args]`, or `npm link` once to get a global `web-design-kit` command. Each tool also supports `--help`.

## Tools

| Tool | What it does | Try it |
|---|---|---|
| **tokenlint** | Audits design tokens, dark-mode parity and WCAG 2.1 contrast against your theme | `web-design-kit tokenlint --help` |
| **svgtidy** | Audits SVG structure and previews safe optimizations | `web-design-kit svgtidy --help` |
| **ogforge** | Renders social preview (Open Graph) cards locally from your assets | `web-design-kit ogforge --help` |
| **traceguide** | Turns Playwright `trace.zip` files into redacted, interactive click-through guides and Markdown docs | `web-design-kit traceguide --help` |
| **print-fit** | Finds print overflow, missing page footers and headings stranded at the bottom of a page | `web-design-kit print-fit --input packages/print-fit/examples/print-fit.json --json` |
| **crop-proof** | Shows which protected image areas a cover crop would cut, with numeric extents | `web-design-kit crop-proof --input packages/crop-proof/examples/crop-proof.json --json` |
| **screenshot-share** | Flattens transparent pixels and bakes opaque masks into a shareable screenshot | `web-design-kit screenshot-share --input packages/screenshot-share/examples/screenshot-share.json --json` |
| **paint-order-proof** | Checks captured paint order, overlap and contrast evidence from one observation | `web-design-kit paint-order-proof packages/paint-order-proof/examples/<fixture>.json` |
| **contrast-fixture-builder** | Generates deterministic HTML fixtures for contrast and overlap tests | `web-design-kit contrast-fixture-builder --help` |
| **accessible-label-oracle** | Compares label association and ARIA precedence with a captured accessible name | `web-design-kit accessible-label-oracle --help` |
| **browser-clock-events** | Checks native versus fake-clock event dispatch order and listener removal | `web-design-kit browser-clock-events --help` |
| **bidi-lifecycle-check** | Inspects WebDriver BiDi navigation and first post-load title evidence | `web-design-kit bidi-lifecycle-check --help` |

The fixture-based tools (the last eight) read a JSON file and exit `0` pass, `1` fail, `2` unknown, `3` invalid input, `4` internal error, so they drop straight into CI.

## Related tools

These have their own repositories:

- [boxcheck](https://github.com/flipcyde101/boxcheck): a local DOM geometry, CSS cascade and layout-collision oracle for coding agents (CLI and MCP)
- [stagepin](https://github.com/flipcyde101/stagepin): self-hosted preview comments for any website, with console and network capture

## Layout and tests

Each tool lives in `packages/<tool>` with its own tests. `npm test` runs all of them (74 tests). CI runs the build and tests on Ubuntu and Windows.

The tools were developed in separate repositories, which keep their full history. `SOURCES.json` lists the exact commit each package was imported from.

## License

MIT
