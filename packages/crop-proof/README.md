# Crop Proof

Compare centered cover-crop rectangles and report protected areas that would be cut, with numeric extents.

Use Node 24. Run `node cli.mjs crop-proof --input examples/crop-proof.json --json`.

Input contract `{image:{width,height},targets:[{width,height}],protected:[{x,y,width,height}]}`

Run `node --test` for the package checks.
