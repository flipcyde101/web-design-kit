import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/browser-clock-events.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/browser-clock-events.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('native and fake clock listener registration and removal records agree', () => {
  const output = evaluate(fixture());
  assert.equal(output.status, 'pass');
  assert.deepEqual(output.details.runs.map(item => item.clockMode), ['native', 'fake']);
});
test('missing method is attributed to the affected browser and clock mode', () => {
  const input = fixture();
  input.runs[1].methods.dispatchEvent = false;
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'MISSING_EVENT_TARGET_METHOD'));
  assert.equal(output.details.runs[1].browser, 'chromium');
  assert.equal(output.details.runs[1].clockMode, 'fake');
});
test('a listener called after removal fails and an unavailable capture is unknown', () => {
  const input = fixture();
  input.runs[1].steps.at(-1).observedCalls.unshift('onBufferFullA');
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'LISTENER_CALLED_AFTER_REMOVAL'));

  const missing = fixture();
  missing.runs[1].captured = false;
  assert.equal(evaluate(missing).status, 'unknown');
});
