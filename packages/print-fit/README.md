# Print Fit

Check captured print geometry for overflow, page footer absence and a heading stranded at the page bottom.

Use Node 24. Run `node cli.mjs print-fit --input examples/print-fit.json --json`.

Input contract `{pageHeight,blocks:[{id,type,page,y,height}],footerRequired}`

Run `node --test` for the package checks.
