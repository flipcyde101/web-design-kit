# contrast-fixture-builder

Generate deterministic HTML contrast and overlap controls from typed fixture inputs.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs contrast-fixture-builder --help
node cli.mjs contrast-fixture-builder examples/contrast-fixture-builder.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
