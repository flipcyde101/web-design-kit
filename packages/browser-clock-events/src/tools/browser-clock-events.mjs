import { FixtureInputError } from '../contract.mjs';
export const description = 'Verify performance EventTarget methods and listener lifecycles across native and fake browser clocks.';
export const usage = 'Supply schemaVersion 1 with captured native and fake clock runs on performance.';

const SAFE_ID_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const BROWSERS = new Set(['chromium', 'firefox', 'webkit']);
const CLOCK_MODES = new Set(['native', 'fake']);
const REQUIRED_METHODS = ['addEventListener', 'removeEventListener', 'dispatchEvent'];
const STEP_OPS = new Set(['register', 'remove', 'dispatch', 'advance-clock']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertSafeId(value, fieldPath) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value)) {
    throw new FixtureInputError(`${fieldPath} must be a safe identifier`);
  }
  return value;
}

function parseMethods(raw, fieldPath) {
  if (raw === null) return null;
  if (!isPlainObject(raw)) {
    throw new FixtureInputError(`${fieldPath} must be an object or null`);
  }
  const out = {};
  for (const method of REQUIRED_METHODS) {
    if (typeof raw[method] !== 'boolean') {
      throw new FixtureInputError(`${fieldPath}.${method} must be a boolean`);
    }
    out[method] = raw[method];
  }
  return out;
}

function parseObservedCalls(raw, fieldPath, allowUndefined = false) {
  if (allowUndefined && raw === undefined) return [];
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 64) {
    throw new FixtureInputError(`${fieldPath} must be an array of listener IDs or null`);
  }
  return raw.map((id, idx) => assertSafeId(id, `${fieldPath}[${idx}]`));
}

function parseSteps(raw, fieldPath) {
  if (raw === null) return null;
  if (!Array.isArray(raw) || raw.length > 128) {
    throw new FixtureInputError(`${fieldPath} must be an array of up to 128 steps or null`);
  }
  return raw.map((step, idx) => {
    const stepPath = `${fieldPath}[${idx}]`;
    if (!isPlainObject(step) || !STEP_OPS.has(step.op)) {
      throw new FixtureInputError(`${stepPath}.op must be register, remove, dispatch, or advance-clock`);
    }
    if (step.op === 'register') {
      const eventType = assertSafeId(step.eventType, `${stepPath}.eventType`);
      const listenerId = assertSafeId(step.listenerId, `${stepPath}.listenerId`);
      if (step.once !== undefined && typeof step.once !== 'boolean') {
        throw new FixtureInputError(`${stepPath}.once must be a boolean`);
      }
      return { op: 'register', eventType, listenerId, once: Boolean(step.once) };
    }
    if (step.op === 'remove') {
      const eventType = assertSafeId(step.eventType, `${stepPath}.eventType`);
      const listenerId = assertSafeId(step.listenerId, `${stepPath}.listenerId`);
      return { op: 'remove', eventType, listenerId };
    }
    if (step.op === 'dispatch') {
      const eventType = assertSafeId(step.eventType, `${stepPath}.eventType`);
      const observedCalls = parseObservedCalls(step.observedCalls, `${stepPath}.observedCalls`, false);
      return { op: 'dispatch', eventType, observedCalls };
    }
    if (typeof step.deltaMs !== 'number' || !Number.isFinite(step.deltaMs) || step.deltaMs < 0) {
      throw new FixtureInputError(`${stepPath}.deltaMs must be a non-negative finite number`);
    }
    const observedCalls = parseObservedCalls(step.observedCalls, `${stepPath}.observedCalls`, true);
    return { op: 'advance-clock', deltaMs: step.deltaMs, observedCalls };
  });
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('input must be a plain object');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1');
  }
  if (!Array.isArray(input.runs) || input.runs.length === 0 || input.runs.length > 32) {
    throw new FixtureInputError('runs must be a non-empty array of up to 32 items');
  }

  const seenRunIds = new Set();
  const findings = [];
  const runReceipts = [];
  let firstMismatch = null;
  let hasFail = false;
  let hasUnknown = false;

  const recordMismatch = (mismatch) => {
    if (firstMismatch === null) {
      firstMismatch = mismatch;
    }
  };

  for (let i = 0; i < input.runs.length; i++) {
    const raw = input.runs[i];
    const basePath = `runs[${i}]`;
    if (!isPlainObject(raw)) {
      throw new FixtureInputError(`${basePath} must be an object`);
    }
    const id = assertSafeId(raw.id, `${basePath}.id`);
    if (seenRunIds.has(id)) {
      throw new FixtureInputError(`${basePath}.id must be unique`);
    }
    seenRunIds.add(id);

    if (!BROWSERS.has(raw.browser)) {
      throw new FixtureInputError(`${basePath}.browser must be chromium, firefox, or webkit`);
    }
    if (!CLOCK_MODES.has(raw.clockMode)) {
      throw new FixtureInputError(`${basePath}.clockMode must be native or fake`);
    }
    if (raw.target !== 'performance') {
      throw new FixtureInputError(`${basePath}.target must be performance`);
    }
    if (typeof raw.captured !== 'boolean') {
      throw new FixtureInputError(`${basePath}.captured must be a boolean`);
    }

    const methods = parseMethods(raw.methods === undefined ? null : raw.methods, `${basePath}.methods`);
    const steps = parseSteps(raw.steps === undefined ? null : raw.steps, `${basePath}.steps`);

    if (!raw.captured || methods === null || steps === null) {
      hasUnknown = true;
      findings.push({
        code: 'MISSING_CLOCK_CAPTURE',
        path: !raw.captured ? `${basePath}.captured` : (methods === null ? `${basePath}.methods` : `${basePath}.steps`),
        message: `Run ${id} (${raw.browser}/${raw.clockMode}) is missing captured EventTarget evidence.`
      });
      runReceipts.push({
        id,
        browser: raw.browser,
        clockMode: raw.clockMode,
        captured: false,
        methodsOk: null,
        dispatchCount: 0,
        legitimateNoDispatch: false,
        noDispatchReason: null,
        missingCapture: true,
        status: 'unknown'
      });
      continue;
    }

    let runStatus = 'pass';
    let methodsOk = true;
    for (const method of REQUIRED_METHODS) {
      if (!methods[method]) {
        methodsOk = false;
        runStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'MISSING_EVENT_TARGET_METHOD',
          path: `${basePath}.methods.${method}`,
          message: `Run ${id} (${raw.browser}/${raw.clockMode}) is missing performance.${method}.`
        });
        recordMismatch({
          runId: id,
          browser: raw.browser,
          clockMode: raw.clockMode,
          phase: 'methods',
          stepIndex: null,
          code: 'MISSING_EVENT_TARGET_METHOD',
          expected: `${method}:true`,
          observed: `${method}:false`
        });
      }
    }

    const activeByEvent = new Map();
    const removedByEvent = new Map();
    let dispatchCount = 0;
    let zeroListenerDispatches = 0;
    let stepMissingCapture = false;

    for (let s = 0; s < steps.length; s++) {
      const step = steps[s];
      const stepPath = `${basePath}.steps[${s}]`;

      if (step.op === 'register') {
        const list = activeByEvent.get(step.eventType) ?? [];
        if (!list.some((entry) => entry.listenerId === step.listenerId)) {
          list.push({ listenerId: step.listenerId, once: step.once });
          activeByEvent.set(step.eventType, list);
        }
        const removed = removedByEvent.get(step.eventType);
        if (removed) removed.delete(step.listenerId);
      } else if (step.op === 'remove') {
        const list = activeByEvent.get(step.eventType) ?? [];
        const idx = list.findIndex((entry) => entry.listenerId === step.listenerId);
        if (idx !== -1) {
          list.splice(idx, 1);
          activeByEvent.set(step.eventType, list);
          const removed = removedByEvent.get(step.eventType) ?? new Set();
          removed.add(step.listenerId);
          removedByEvent.set(step.eventType, removed);
        }
      } else if (step.op === 'dispatch') {
        dispatchCount++;
        const list = activeByEvent.get(step.eventType) ?? [];
        const expectedCalls = list.map((entry) => entry.listenerId);
        const remaining = [];
        const removed = removedByEvent.get(step.eventType) ?? new Set();
        for (const entry of list) {
          if (entry.once) {
            removed.add(entry.listenerId);
          } else {
            remaining.push(entry);
          }
        }
        activeByEvent.set(step.eventType, remaining);
        removedByEvent.set(step.eventType, removed);

        if (expectedCalls.length === 0) {
          zeroListenerDispatches++;
        }

        if (step.observedCalls === null) {
          stepMissingCapture = true;
          hasUnknown = true;
          if (runStatus !== 'fail') runStatus = 'unknown';
          findings.push({
            code: 'MISSING_DISPATCH_CAPTURE',
            path: `${stepPath}.observedCalls`,
            message: `Run ${id} (${raw.browser}/${raw.clockMode}) step ${s} lacks observed listener calls.`
          });
        } else {
          const priorRemoved = removedByEvent.get(step.eventType) ?? new Set();
          const calledAfterRemoval = step.observedCalls.find(
            (calledId) => !expectedCalls.includes(calledId) && priorRemoved.has(calledId)
          );
          if (calledAfterRemoval !== undefined) {
            runStatus = 'fail';
            hasFail = true;
            findings.push({
              code: 'LISTENER_CALLED_AFTER_REMOVAL',
              path: `${stepPath}.observedCalls`,
              message: `Run ${id} (${raw.browser}/${raw.clockMode}) invoked removed listener ${calledAfterRemoval} at step ${s}.`
            });
            recordMismatch({
              runId: id,
              browser: raw.browser,
              clockMode: raw.clockMode,
              phase: 'steps',
              stepIndex: s,
              code: 'LISTENER_CALLED_AFTER_REMOVAL',
              expected: expectedCalls,
              observed: step.observedCalls
            });
          } else if (!arraysEqual(step.observedCalls, expectedCalls)) {
            runStatus = 'fail';
            hasFail = true;
            findings.push({
              code: 'DISPATCH_LISTENER_MISMATCH',
              path: `${stepPath}.observedCalls`,
              message: `Run ${id} (${raw.browser}/${raw.clockMode}) step ${s} listener calls did not match active registrations.`
            });
            recordMismatch({
              runId: id,
              browser: raw.browser,
              clockMode: raw.clockMode,
              phase: 'steps',
              stepIndex: s,
              code: 'DISPATCH_LISTENER_MISMATCH',
              expected: expectedCalls,
              observed: step.observedCalls
            });
          }
        }
      } else if (step.op === 'advance-clock') {
        if (step.observedCalls === null) {
          stepMissingCapture = true;
          hasUnknown = true;
          if (runStatus !== 'fail') runStatus = 'unknown';
          findings.push({
            code: 'MISSING_CLOCK_STEP_CAPTURE',
            path: `${stepPath}.observedCalls`,
            message: `Run ${id} (${raw.browser}/${raw.clockMode}) step ${s} lacks clock advance observation.`
          });
        } else if (step.observedCalls.length > 0) {
          let anyRemoved = false;
          for (const removedSet of removedByEvent.values()) {
            if (step.observedCalls.some((cid) => removedSet.has(cid))) {
              anyRemoved = true;
              break;
            }
          }
          const code = anyRemoved ? 'LISTENER_CALLED_AFTER_REMOVAL' : 'UNEXPECTED_CLOCK_ADVANCE_CALL';
          runStatus = 'fail';
          hasFail = true;
          findings.push({
            code,
            path: `${stepPath}.observedCalls`,
            message: `Run ${id} (${raw.browser}/${raw.clockMode}) fired unexpected listener during clock advance at step ${s}.`
          });
          recordMismatch({
            runId: id,
            browser: raw.browser,
            clockMode: raw.clockMode,
            phase: 'steps',
            stepIndex: s,
            code,
            expected: [],
            observed: step.observedCalls
          });
        }
      }
    }

    let legitimateNoDispatch = false;
    let noDispatchReason = null;
    if (!stepMissingCapture && runStatus === 'pass') {
      if (dispatchCount === 0) {
        legitimateNoDispatch = true;
        noDispatchReason = 'no-dispatch-steps';
      } else if (zeroListenerDispatches === dispatchCount) {
        legitimateNoDispatch = true;
        noDispatchReason = 'no-active-listeners-at-dispatch';
      }
    }

    runReceipts.push({
      id,
      browser: raw.browser,
      clockMode: raw.clockMode,
      captured: true,
      methodsOk,
      dispatchCount,
      legitimateNoDispatch,
      noDispatchReason,
      missingCapture: stepMissingCapture,
      status: runStatus
    });
  }

  const byBrowser = new Map();
  for (const r of runReceipts) {
    const entry = byBrowser.get(r.browser) ?? { browser: r.browser, native: null, fake: null };
    entry[r.clockMode] = r.status;
    byBrowser.set(r.browser, entry);
  }
  const browserSummary = [...byBrowser.values()].map((b) => {
    let parity = 'single-mode';
    if (b.native !== null && b.fake !== null) {
      if (b.native === 'unknown' || b.fake === 'unknown') parity = 'incomplete';
      else if (b.native === b.fake && b.native === 'pass') parity = 'matched';
      else parity = 'diverged';
    }
    return { ...b, parity };
  });

  const status = hasFail ? 'fail' : (hasUnknown ? 'unknown' : 'pass');

  return {
    status,
    findings,
    details: {
      runCount: runReceipts.length,
      firstMismatch,
      browserSummary,
      runs: runReceipts
    }
  };
}
