import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate } from '../src/tools/bidi-lifecycle-check.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('../examples/bidi-lifecycle-check.json', import.meta.url), 'utf8'));
const has = (result, code) => result.findings.some(finding => finding.code === code);
test('a good restored navigation and an intentionally blank page both pass verification', () => {
  const output = evaluate(fixture());
  assert.equal(output.status, 'pass');
  assert.ok(!has(output, 'RESTORED_EMPTY_TITLE'));
});
test('empty title on the restored nonblank navigation is flagged', () => {
  const input = fixture();
  input.events.find(event => event.type === 'page.titleObserved').title = '';
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  const finding = output.findings.find(item => item.code === 'RESTORED_EMPTY_TITLE');
  assert.ok(finding);
  assert.match(finding.message, /nav-restored-1/);
});
test('missing completion leaves the matched context and navigation unknown', () => {
  const input = fixture();
  input.events = input.events.filter(event =>
    !(event.navigation === 'nav-restored-1' && event.type === 'browsingContext.load'));
  const output = evaluate(input);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_NAVIGATION_COMPLETION'));
});

const eventFor = (input, navigation, type) => input.events.find(e => e.navigation === navigation && e.type === type);
const receipt = (output, navigation) => output.details.navigations.find(n => n.navigation === navigation);

test('first post-load title is preserved and an initial restored empty title survives later recovery', () => {
  const input = fixture();
  const first = eventFor(input, 'nav-restored-1', 'page.titleObserved');
  first.title = '';
  const idx = input.events.indexOf(first);
  input.events.splice(idx + 1, 0, { ...first, timestampMs: 450, title: 'Team Dashboard' });
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'RESTORED_EMPTY_TITLE'));
  const nav = receipt(output, 'nav-restored-1');
  assert.equal(nav.observedPostLoadTitle, '');
  assert.deepEqual(nav.laterPostLoadTitles, ['Team Dashboard']);
  assert.match(output.findings.find(f => f.code === 'RESTORED_EMPTY_TITLE').message, /later title recovered/);
});
test('a later title does not replace the first valid post-load title', () => {
  const input = fixture();
  const first = eventFor(input, 'nav-restored-1', 'page.titleObserved');
  input.events.splice(input.events.indexOf(first) + 1, 0, { ...first, timestampMs: 450, title: 'Other' });
  const output = evaluate(input);
  assert.equal(output.status, 'pass');
  assert.equal(receipt(output, 'nav-restored-1').observedPostLoadTitle, 'Team Dashboard');
});
test('duplicate completion is surfaced and the first completion is kept', () => {
  const input = fixture();
  const load = eventFor(input, 'nav-fresh-1', 'browsingContext.load');
  input.events.splice(input.events.indexOf(load) + 1, 0, { ...load });
  let output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'DUPLICATE_NAVIGATION_COMPLETION'));
  assert.ok(!has(output, 'CONFLICTING_NAVIGATION_COMPLETION'));

  const conflict = fixture();
  const load2 = eventFor(conflict, 'nav-fresh-1', 'browsingContext.load');
  conflict.events.splice(conflict.events.indexOf(load2) + 1, 0, { ...load2, timestampMs: 260, title: 'Changed' });
  output = evaluate(conflict);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'CONFLICTING_NAVIGATION_COMPLETION'));
  const nav = receipt(output, 'nav-fresh-1');
  assert.equal(nav.completedAt, 220);
  assert.equal(nav.observedPostLoadTitle, 'Team Dashboard');
});
test('captured URLs must stay consistent for one navigation', () => {
  const input = fixture();
  eventFor(input, 'nav-fresh-1', 'browsingContext.load').url = 'https://other.example.test/elsewhere';
  assert.ok(has(evaluate(input), 'NAVIGATION_URL_INCONSISTENT'));

  const fragment = fixture();
  eventFor(fragment, 'nav-fresh-1', 'browsingContext.load').url = 'https://app.example.test/dashboard#section';
  assert.equal(evaluate(fragment).status, 'pass');
});
test('intentional blank cannot be asserted on a nonblank URL and needs a captured URL', () => {
  const input = fixture();
  eventFor(input, 'nav-restored-1', 'browsingContext.navigationStarted').intentionallyBlank = true;
  input.events.find(e => e.type === 'page.titleObserved').title = '';
  let output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'INTENTIONAL_BLANK_URL_MISMATCH'));
  assert.equal(receipt(output, 'nav-restored-1').classification, 'intentional-blank-url-mismatch');
  assert.ok(has(output, 'RESTORED_EMPTY_TITLE'));

  const noUrl = fixture();
  delete eventFor(noUrl, 'nav-blank-1', 'browsingContext.navigationStarted').url;
  output = evaluate(noUrl);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_NAVIGATION_URL'));
});
test('legitimate intentional blank stays a pass with an empty title', () => {
  const output = evaluate(fixture());
  const nav = receipt(output, 'nav-blank-1');
  assert.equal(nav.classification, 'intentional-blank');
  assert.equal(nav.status, 'pass');
  assert.equal(nav.observedPostLoadTitle, '');
});
test('trace interval ending before the navigation starts is detected', () => {
  const input = fixture();
  input.tracePoints[0].startTime = 100;
  input.tracePoints[0].endTime = 200;
  const output = evaluate(input);
  assert.equal(output.status, 'fail');
  assert.ok(has(output, 'TRACE_POINT_ENDS_BEFORE_NAVIGATION'));
});
test('trace point without navigation identity stays unknown', () => {
  const input = fixture();
  delete input.tracePoints[0].navigation;
  const output = evaluate(input);
  assert.equal(output.status, 'unknown');
  assert.ok(has(output, 'MISSING_TRACE_POINT_NAVIGATION'));
  assert.equal(output.details.tracePoints[0].matchedNavigation, null);
});
