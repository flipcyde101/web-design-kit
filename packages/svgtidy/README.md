# svgtidy

Zero-dependency Node 24 ESM CLI for auditing SVG quality and security hazards, optimizing bloated editor exports, and generating clean typed React, Svelte, Vue, or HTML components.

## Features

- **`svgtidy audit`**: Flags missing `viewBox`, hardcoded `width`/`height` without `viewBox`, duplicate `id` collisions, inline `<script>` / `on*=` event-handler XSS hazards, hardcoded hex strokes/fills vs `currentColor`, and XML/Inkscape/Sodipodi metadata bloat.
- **`svgtidy optimize`**: Strips XML prologs, DOCTYPE, comments, and editor metadata (`inkscape:`, `sodipodi:`, `<metadata>`), collapses redundant whitespace, normalizes or synthesizes `viewBox`, optionally rewrites monochrome hex colors to `currentColor`, and safely prefixes internal IDs + `url(#...)` references while reporting byte savings. The default is a preview. Supply `--in-place` or `--out-dir` to save the result.
- **`svgtidy component`**: Emits typed, props-ready icon or diagram components for `react`, `svelte`, `vue`, and `html`.

## Input policy

`optimize` and `component` read SVG as strict XML (a small fail-closed reader, not an HTML or browser parser) and check it against a conservative allowlist of elements, attributes and value shapes. Input outside that allowlist is **rejected, not rewritten**: the command exits 1, names the reason code (for example `unsafe-element`, `unsafe-attribute`, `unsafe-reference`, `unsupported-doctype`, `undefined-entity`, `missing-svg-namespace`) and writes no output for that file. Output is generated from the parsed tree with explicit escaping.

- Rejected: `<script>`, `<style>`, `<foreignObject>`, `<image>`, animation elements, `<a>`, event handler attributes, any `href`/`url()` that is not a same-document `#fragment`, DOCTYPE internal subsets and custom entities, processing instructions, unknown namespaces, malformed XML, duplicate attributes, oversized or very deep documents, and characters that could break out of generated JSX, Svelte or Vue (``{ } < > \ ` $``).
- Dropped as editor bloat: comments, XML prolog, plain DOCTYPE, `<metadata>`, and Inkscape, Sodipodi and RDF namespaces (matched by URI, not prefix).
- `xml:space` (`preserve` or `default`, anything else is rejected) is kept with the text's exact whitespace whenever `<text>`, `<tspan>` or `<textPath>` content exists, and removed only when no rendered text depends on it.
- Supported subset: `svg`, `g`, `defs`, `symbol`, `use`, shapes, `text`/`tspan`/`textPath`, gradients, `clipPath`, `mask`, `title`, `desc`. The root must declare `xmlns="http://www.w3.org/2000/svg"`.
- `component` also rejects `{` or `}` in text for react, svelte and vue, and converts `style` to an object for react.
- `audit` reports a file that these commands would reject as `unsupported-svg` (error when unsafe or malformed, warning when merely unsupported).

svgtidy is for trusted or reviewed icon files. It is not a sanitizer for hostile SVG and does not make untrusted uploads safe to serve. For untrusted input, use a dedicated maintained sanitizer, serve from a separate origin and apply a restrictive Content-Security-Policy.

## Usage

```bash
# Audit a file or directory of SVGs
node ./bin/svgtidy.js audit ./icons --json

# Optimize SVGs with currentColor conversion and ID prefixing
node ./bin/svgtidy.js optimize ./icons --current-color --prefix-ids --out-dir ./dist/icons

# Generate a React, Svelte, Vue, or HTML component
node ./bin/svgtidy.js component ./icons/sparkle.svg --framework react --name SparkleIcon --out ./src/SparkleIcon.jsx
```

## Testing

On Windows PowerShell (where `npm.ps1` may be blocked by execution policy), run `npm.cmd test` or `node --test`:

```powershell
npm.cmd test
node --test
```

## License

MIT
