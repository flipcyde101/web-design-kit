# Export proof reference

This page describes the narrow check in `tests/export-proof.test.ts` and its helper `tests/helpers/export-inspection.ts`. It is a test aid for the HTML player, not a general redaction scanner.

## What is proven

The check reads one saved HTML export as text and looks at two supported layers only:

1. **Saved HTML text.** A case-insensitive search for a known synthetic text canary, on the raw file and on the decoded renderer payload (so a JSON-escaped copy is also caught).
2. **Embedded raster slots.** The renderer stores screenshots only in `guide.steps[].frameDataUri` inside the `const DATA = ...` JSON. The helper parses that JSON with `JSON.parse` (nothing is executed), decodes each supported `data:image/(png|jpeg|webp);base64,` value, and compares the SHA-256 of the decoded bytes with the SHA-256 of a known synthetic PNG.

A result of `absent-in-supported-layers` means exactly this: neither canary was found in those two layers, and nothing in the file was left unaccounted for. It does not mean the export is fully redacted.

## First-party synthetic controls

Everything the test uses is created inside the repo test:

- A text canary (`tg-canary-synthetic@example.test`) placed in a selector, so the existing redactor must replace it.
- A 1x1 PNG supplied as inert bytes, written into a synthetic trace as a screencast frame.
- A control export (no redaction) that must contain both canaries. If the helper cannot find them there, the redacted result means nothing.
- A redacted export that keeps the sanitized walkthrough (same steps, actions, titles and details, canary text replaced) and contains neither canary.
- A leaky fixture: redacted text, the original PNG bytes re-attached, and a full-frame `blur-mask` cover on top. The check rejects it, because a visual cover hides pixels in a browser and not bytes in the file.

No real trace, screenshot, field export or user data is read, and no URL is fetched.

## Unknown and unsupported cases

The helper reports `unknown`, never `absent-in-supported-layers`, when:

- the renderer payload marker is missing or its JSON does not parse;
- a `frameDataUri` value is not a supported raster data URI, or its base64 is not strict;
- a `data:` URI appears anywhere outside a supported slot.

These layers are out of scope and always listed in the result as `unsupportedLayers`:

- browser-rendered pixels (a screenshot of the page proves nothing here);
- visual covers such as blur masks;
- image content beyond exact byte equality (crops, re-encodes and edits are unknown);
- text drawn inside rasters (no OCR);
- encodings of the text canary other than literal and JSON-escaped;
- external URLs and remote assets;
- any renderer slot other than `guide.steps[].frameDataUri`.

## Bounds

The helper refuses HTML over 4,000,000 characters, more than 64 embedded slots, and any slot over 2,000,000 decoded bytes (counted as invalid, so the result is `unknown`).

## Coupling

The helper relies on the renderer's `const DATA = <json>;` payload convention in `src/render/html.ts`. If that layout changes, the helper returns `unknown` and the test fails loudly. Update the markers in the helper in the same change.
