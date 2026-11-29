# browser-clock-events

Check native and fake-clock EventTarget methods, dispatch order, and listener removal.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs browser-clock-events --help
node cli.mjs browser-clock-events examples/browser-clock-events.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
