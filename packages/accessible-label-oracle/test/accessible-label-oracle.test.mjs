import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/accessible-label-oracle.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/accessible-label-oracle.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('explicit and implicit labels and ARIA precedence are independent of observed verdict', () => {
  const output = evaluate(fixture());
  assert.equal(output.status, 'pass');
  const names = output.details.cases.map(item => item.ruleVerdict.synthesizedAccessibleName);
  assert.deepEqual(names, ['Search packages', 'Billing Email Address', 'Save profile changes', 'Dismiss notification']);
  assert.equal(output.details.cases.at(-1).ruleVerdict.verdict, 'fail');
  assert.equal(output.details.cases.at(-1).observed.ruleOutcome, 'fail');
});
test('wrong captured accessible name fails even with an authored expectation', () => {
  const input = fixture();
  input.cases[1].observed.accessibleName = 'Unassociated hint';
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'OBSERVED_NAME_MISMATCH'));
});
test('absent captured name stays unknown', () => {
  const input = fixture();
  input.cases[0].observed = null;
  const output = evaluate(input);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_OBSERVED_NAME'));
});
