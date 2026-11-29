# paint-order-proof

Compare captured Boxcheck paint order, overlap, and axe contrast evidence at one observation.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs paint-order-proof --help
node cli.mjs paint-order-proof examples/paint-order-proof.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
