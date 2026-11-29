# Screenshot Share

Flatten transparent pixels and bake opaque masks into a new raster. Use a simple standalone browser surface for real local images when added by this lane.

Use Node 24. Run `node cli.mjs screenshot-share --input examples/screenshot-share.json --json`.

Input contract `{width,height,rgba:[number],masks:[{x,y,width,height}]}`

Run `node --test` for the package checks.
