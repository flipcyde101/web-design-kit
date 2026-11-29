import { FixtureInputError } from '../contract.mjs';
export const description = 'Analyze sanitized Firefox BiDi context and navigation lifecycle streams for empty-title and ordering anomalies.';
export const usage = 'Supply schemaVersion 1 with Firefox contexts, sanitized BiDi lifecycle events, and optional captured trace points.';

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const PROFILE_MODES = new Set(['fresh', 'restored']);
const EVENT_TYPES = new Set([
  'browsingContext.contextCreated',
  'browsingContext.navigationStarted',
  'browsingContext.domContentLoaded',
  'browsingContext.load',
  'browsingContext.fragmentNavigated',
  'page.titleObserved'
]);
const NAV_REQUIRED_TYPES = new Set([
  'browsingContext.navigationStarted',
  'browsingContext.domContentLoaded',
  'browsingContext.load',
  'browsingContext.fragmentNavigated',
  'page.titleObserved'
]);
const SENSITIVE_QUERY_PARAM_RE = /(?:^|&)(?:token|access_token|id_token|refresh_token|api[-_]?key|key|secret|password|passwd|auth|code|session)=/i;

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

function assertSanitizedUrl(value, fieldPath) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) {
    throw new FixtureInputError(`${fieldPath} must be a non-empty sanitized URL up to 256 characters`);
  }
  if (value === 'about:blank') return value;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new FixtureInputError(`${fieldPath} must be a valid URL`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new FixtureInputError(`${fieldPath} must use http:, https:, or about:blank`);
  }
  if (parsed.username || parsed.password) {
    throw new FixtureInputError(`${fieldPath} must not contain credentials`);
  }
  const rawSearch = parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search;
  if (rawSearch && SENSITIVE_QUERY_PARAM_RE.test(rawSearch)) {
    throw new FixtureInputError(`${fieldPath} must not contain unredacted secret query parameters`);
  }
  return value;
}

function stripFragment(url) {
  const idx = url.indexOf('#');
  return idx === -1 ? url : url.slice(0, idx);
}

function assertSafeTitle(value, fieldPath) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new FixtureInputError(`${fieldPath} must be a sanitized string up to 200 characters or null`);
  }
  return value;
}

export function adaptCapturedTracePoint(raw, fieldPath = 'tracePoint') {
  if (!isPlainObject(raw)) {
    throw new FixtureInputError(`${fieldPath} must be an object`);
  }
  const callId = assertSafeId(raw.callId, `${fieldPath}.callId`);
  const method = raw.method === undefined && typeof raw.apiName === 'string'
    ? raw.apiName.split('.').pop()
    : raw.method;
  if (method !== 'goto') {
    throw new FixtureInputError(`${fieldPath}.method must be goto`);
  }
  const context = assertSafeId(raw.context, `${fieldPath}.context`);
  const navigation = raw.navigation === undefined || raw.navigation === null
    ? null
    : assertSafeId(raw.navigation, `${fieldPath}.navigation`);
  const rawUrl = raw.url !== undefined
    ? raw.url
    : (isPlainObject(raw.params) ? raw.params.url : undefined);
  const url = assertSanitizedUrl(rawUrl, `${fieldPath}.url`);
  if (typeof raw.startTime !== 'number' || !Number.isFinite(raw.startTime) || raw.startTime < 0) {
    throw new FixtureInputError(`${fieldPath}.startTime must be a non-negative finite number`);
  }
  let endTime = null;
  if (raw.endTime !== undefined && raw.endTime !== null) {
    if (typeof raw.endTime !== 'number' || !Number.isFinite(raw.endTime) || raw.endTime < 0) {
      throw new FixtureInputError(`${fieldPath}.endTime must be a non-negative finite number or null`);
    }
    endTime = raw.endTime;
  }
  return {
    callId,
    method: 'goto',
    context,
    navigation,
    url,
    startTime: raw.startTime,
    endTime
  };
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('input must be a plain object');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1');
  }
  if (input.browser !== 'firefox') {
    throw new FixtureInputError('browser must be firefox');
  }
  if (!Array.isArray(input.contexts) || input.contexts.length === 0 || input.contexts.length > 32) {
    throw new FixtureInputError('contexts must be a non-empty array of up to 32 contexts');
  }
  if (!Array.isArray(input.events) || input.events.length === 0 || input.events.length > 256) {
    throw new FixtureInputError('events must be a non-empty array of up to 256 records');
  }

  const contextMap = new Map();
  for (let i = 0; i < input.contexts.length; i++) {
    const ctx = input.contexts[i];
    const ctxPath = `contexts[${i}]`;
    if (!isPlainObject(ctx)) {
      throw new FixtureInputError(`${ctxPath} must be an object`);
    }
    const id = assertSafeId(ctx.id, `${ctxPath}.id`);
    if (contextMap.has(id)) {
      throw new FixtureInputError(`${ctxPath}.id must be unique`);
    }
    if (!PROFILE_MODES.has(ctx.profileMode)) {
      throw new FixtureInputError(`${ctxPath}.profileMode must be fresh or restored`);
    }
    contextMap.set(id, { id, profileMode: ctx.profileMode, lastTimestampMs: null });
  }

  const tracePoints = [];
  if (input.tracePoints !== undefined) {
    if (!Array.isArray(input.tracePoints) || input.tracePoints.length > 64) {
      throw new FixtureInputError('tracePoints must be an array of up to 64 items');
    }
    const seenCalls = new Set();
    for (let i = 0; i < input.tracePoints.length; i++) {
      const tp = adaptCapturedTracePoint(input.tracePoints[i], `tracePoints[${i}]`);
      if (seenCalls.has(tp.callId)) {
        throw new FixtureInputError(`tracePoints[${i}].callId must be unique`);
      }
      seenCalls.add(tp.callId);
      tracePoints.push(tp);
    }
  }

  const findings = [];
  const navigationOwner = new Map();
  const navigations = new Map();
  let hasFail = false;
  let hasUnknown = false;

  for (let i = 0; i < input.events.length; i++) {
    const ev = input.events[i];
    const evPath = `events[${i}]`;
    if (!isPlainObject(ev)) {
      throw new FixtureInputError(`${evPath} must be an object`);
    }
    const contextId = assertSafeId(ev.context, `${evPath}.context`);
    if (!EVENT_TYPES.has(ev.type)) {
      throw new FixtureInputError(`${evPath}.type must be a supported sanitized BiDi event type`);
    }
    if (typeof ev.timestampMs !== 'number' || !Number.isFinite(ev.timestampMs) || ev.timestampMs < 0) {
      throw new FixtureInputError(`${evPath}.timestampMs must be a non-negative finite number`);
    }

    let navigationId = null;
    if (ev.navigation !== undefined && ev.navigation !== null) {
      navigationId = assertSafeId(ev.navigation, `${evPath}.navigation`);
    } else if (NAV_REQUIRED_TYPES.has(ev.type)) {
      throw new FixtureInputError(`${evPath}.navigation is required for ${ev.type}`);
    }

    const url = ev.url === undefined ? undefined : assertSanitizedUrl(ev.url, `${evPath}.url`);
    if (ev.intentionallyBlank !== undefined && typeof ev.intentionallyBlank !== 'boolean') {
      throw new FixtureInputError(`${evPath}.intentionallyBlank must be a boolean`);
    }
    const title = ev.title === undefined ? undefined : assertSafeTitle(ev.title, `${evPath}.title`);

    const ctxMeta = contextMap.get(contextId);
    if (!ctxMeta) {
      hasFail = true;
      findings.push({
        code: 'UNDECLARED_CONTEXT',
        path: `${evPath}.context`,
        message: `Event ${i} references undeclared context ${contextId}.`
      });
      continue;
    }

    if (ctxMeta.lastTimestampMs !== null && ev.timestampMs < ctxMeta.lastTimestampMs) {
      hasFail = true;
      findings.push({
        code: 'CONTEXT_TIME_ORDER_VIOLATION',
        path: `${evPath}.timestampMs`,
        message: `Context ${contextId} event ${i} timestamp ${ev.timestampMs} precedes ${ctxMeta.lastTimestampMs}.`
      });
    }
    ctxMeta.lastTimestampMs = ctxMeta.lastTimestampMs === null
      ? ev.timestampMs
      : Math.max(ctxMeta.lastTimestampMs, ev.timestampMs);

    if (navigationId === null) continue;

    const existingOwner = navigationOwner.get(navigationId);
    if (existingOwner !== undefined && existingOwner !== contextId) {
      hasFail = true;
      findings.push({
        code: 'CROSS_CONTEXT_NAVIGATION_MIX',
        path: `${evPath}.navigation`,
        message: `Navigation ${navigationId} cannot mix contexts ${existingOwner} and ${contextId}.`
      });
      continue;
    }
    navigationOwner.set(navigationId, contextId);

    const navKey = `${contextId}::${navigationId}`;
    let nav = navigations.get(navKey);
    if (!nav) {
      nav = {
        context: contextId,
        profileMode: ctxMeta.profileMode,
        navigation: navigationId,
        firstEventIndex: i,
        url: null,
        sawNonBlankUrl: false,
        intentionallyBlank: false,
        startedAt: null,
        domContentLoadedAt: null,
        completedAt: null,
        loadTitle: undefined,
        postLoadTitles: [],
        preLoadTitles: [],
        orderViolation: false
      };
      navigations.set(navKey, nav);
    }

    if (url !== undefined) {
      if (nav.url === null) {
        nav.url = url;
      } else if (stripFragment(url) !== stripFragment(nav.url)) {
        nav.orderViolation = true;
        hasFail = true;
        findings.push({
          code: 'NAVIGATION_URL_INCONSISTENT',
          path: `${evPath}.url`,
          message: `Navigation ${navigationId} in ${contextId} captured conflicting URLs across events.`
        });
      }
      if (stripFragment(url) !== 'about:blank') nav.sawNonBlankUrl = true;
    }
    if (ev.intentionallyBlank === true) nav.intentionallyBlank = true;

    if (ev.type === 'browsingContext.navigationStarted') {
      if (nav.startedAt !== null) {
        nav.orderViolation = true;
        hasFail = true;
        findings.push({
          code: 'DUPLICATE_NAVIGATION_START',
          path: `${evPath}.type`,
          message: `Navigation ${navigationId} in ${contextId} recorded duplicate navigationStarted.`
        });
      } else {
        nav.startedAt = ev.timestampMs;
      }
    } else if (ev.type === 'browsingContext.domContentLoaded') {
      if (nav.startedAt === null || ev.timestampMs < nav.startedAt) {
        nav.orderViolation = true;
        hasFail = true;
        findings.push({
          code: 'LIFECYCLE_ORDER_VIOLATION',
          path: `${evPath}.timestampMs`,
          message: `Navigation ${navigationId} in ${contextId} recorded domContentLoaded before navigationStarted.`
        });
      }
      nav.domContentLoadedAt = ev.timestampMs;
    } else if (ev.type === 'browsingContext.load') {
      if (nav.startedAt === null || ev.timestampMs < nav.startedAt ||
          (nav.domContentLoadedAt !== null && ev.timestampMs < nav.domContentLoadedAt)) {
        nav.orderViolation = true;
        hasFail = true;
        findings.push({
          code: 'LIFECYCLE_ORDER_VIOLATION',
          path: `${evPath}.timestampMs`,
          message: `Navigation ${navigationId} in ${contextId} recorded load out of lifecycle order.`
        });
      }
      if (nav.completedAt !== null) {
        // Keep the first completion; never let a duplicate silently replace it.
        nav.orderViolation = true;
        hasFail = true;
        findings.push({
          code: 'DUPLICATE_NAVIGATION_COMPLETION',
          path: `${evPath}.type`,
          message: `Navigation ${navigationId} in ${contextId} recorded a duplicate load completion; the first completion is retained.`
        });
        if (ev.timestampMs !== nav.completedAt || title !== nav.loadTitle) {
          findings.push({
            code: 'CONFLICTING_NAVIGATION_COMPLETION',
            path: `${evPath}.timestampMs`,
            message: `Navigation ${navigationId} in ${contextId} has duplicate load captures that disagree on timestamp or title.`
          });
        }
      } else {
        nav.completedAt = ev.timestampMs;
        if (title !== undefined) nav.loadTitle = title;
      }
    } else if (ev.type === 'page.titleObserved') {
      if (nav.completedAt !== null && ev.timestampMs >= nav.completedAt) {
        // Only a real string observation counts; null or absent titles are missing evidence.
        if (typeof title === 'string') nav.postLoadTitles.push(title);
      } else {
        nav.preLoadTitles.push({ timestampMs: ev.timestampMs, title });
      }
    }
  }

  const navigationReceipts = [];
  for (const nav of navigations.values()) {
    const blankUrl = nav.url !== null && stripFragment(nav.url) === 'about:blank';
    const blankClaimMismatch = nav.intentionallyBlank && nav.sawNonBlankUrl;
    const isBlank = (nav.intentionallyBlank || blankUrl) && !blankClaimMismatch;
    let classification = 'unknown';
    let navStatus = nav.orderViolation ? 'fail' : 'pass';
    let resolvedTitle = null;

    if (blankClaimMismatch) {
      navStatus = 'fail';
      hasFail = true;
      findings.push({
        code: 'INTENTIONAL_BLANK_URL_MISMATCH',
        path: `events[${nav.firstEventIndex}].intentionallyBlank`,
        message: `Navigation ${nav.navigation} in context ${nav.context} asserts an intentional blank page but captured a nonblank URL.`
      });
    } else if (nav.url === null) {
      if (navStatus !== 'fail') navStatus = 'unknown';
      hasUnknown = true;
      findings.push({
        code: 'MISSING_NAVIGATION_URL',
        path: `events[${nav.firstEventIndex}].url`,
        message: `Navigation ${nav.navigation} in context ${nav.context} has no captured URL, so blank versus nonblank cannot be established.`
      });
    }

    if (nav.completedAt === null) {
      classification = 'incomplete-navigation';
      if (navStatus !== 'fail') navStatus = 'unknown';
      hasUnknown = true;
      findings.push({
        code: 'MISSING_NAVIGATION_COMPLETION',
        path: `events[${nav.firstEventIndex}].navigation`,
        message: `Navigation ${nav.navigation} in context ${nav.context} has no completed load event.`
      });
    } else {
      const candidateTitle = nav.postLoadTitles.length > 0 ? nav.postLoadTitles[0] : nav.loadTitle;
      if (candidateTitle === undefined || candidateTitle === null) {
        classification = 'missing-title-observation';
        if (navStatus !== 'fail') navStatus = 'unknown';
        hasUnknown = true;
        findings.push({
          code: 'MISSING_POST_LOAD_TITLE',
          path: `events[${nav.firstEventIndex}].navigation`,
          message: `Navigation ${nav.navigation} in context ${nav.context} lacks a post-load title observation.`
        });
      } else {
        resolvedTitle = candidateTitle;
        if (isBlank) {
          classification = 'intentional-blank';
        } else if (candidateTitle.trim().length === 0) {
          classification = nav.profileMode === 'restored' ? 'restored-empty-title' : 'empty-title-after-load';
          navStatus = 'fail';
          hasFail = true;
          findings.push({
            code: nav.profileMode === 'restored' ? 'RESTORED_EMPTY_TITLE' : 'EMPTY_TITLE_AFTER_LOAD',
            path: `events[${nav.firstEventIndex}].navigation`,
            message: `Navigation ${nav.navigation} in ${nav.profileMode} context ${nav.context} completed with an empty title on a non-blank page.${nav.postLoadTitles.slice(1).some((later) => later.trim().length > 0) ? ' A later title recovered but the initial empty title is retained.' : ''}`
          });
        } else {
          classification = 'completed-titled';
        }
      }
    }

    navigationReceipts.push({
      context: nav.context,
      profileMode: nav.profileMode,
      navigation: nav.navigation,
      url: nav.url,
      intentionallyBlank: isBlank,
      startedAt: nav.startedAt,
      domContentLoadedAt: nav.domContentLoadedAt,
      completedAt: nav.completedAt,
      observedPostLoadTitle: resolvedTitle,
      laterPostLoadTitles: nav.postLoadTitles.slice(1),
      classification: blankClaimMismatch ? 'intentional-blank-url-mismatch' : classification,
      status: navStatus
    });
  }

  const tracePointReceipts = [];
  for (let i = 0; i < tracePoints.length; i++) {
    const tp = tracePoints[i];
    const tpPath = `tracePoints[${i}]`;
    let tpStatus = 'pass';

    if (!contextMap.has(tp.context)) {
      tpStatus = 'fail';
      hasFail = true;
      findings.push({
        code: 'TRACE_POINT_CONTEXT_MISMATCH',
        path: `${tpPath}.context`,
        message: `Trace point ${tp.callId} references undeclared context ${tp.context}.`
      });
      tracePointReceipts.push({ callId: tp.callId, context: tp.context, matchedNavigation: null, status: tpStatus });
      continue;
    }

    if (tp.endTime !== null && tp.endTime < tp.startTime) {
      tpStatus = 'fail';
      hasFail = true;
      findings.push({
        code: 'TRACE_POINT_TIME_ORDER',
        path: `${tpPath}.endTime`,
        message: `Trace point ${tp.callId} endTime precedes startTime.`
      });
    }

    let matchedNav = null;
    if (tp.navigation !== null) {
      const owner = navigationOwner.get(tp.navigation);
      if (owner !== undefined && owner !== tp.context) {
        tpStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'TRACE_POINT_CONTEXT_MIX',
          path: `${tpPath}.navigation`,
          message: `Trace point ${tp.callId} binds navigation ${tp.navigation} from context ${owner} into ${tp.context}.`
        });
      } else {
        matchedNav = navigations.get(`${tp.context}::${tp.navigation}`) ?? null;
      }
    } else {
      // Without a navigation identity a URL match is ambiguous, so the point stays unknown.
      if (tpStatus !== 'fail') tpStatus = 'unknown';
      hasUnknown = true;
      findings.push({
        code: 'MISSING_TRACE_POINT_NAVIGATION',
        path: `${tpPath}.navigation`,
        message: `Trace point ${tp.callId} has no navigation identity and cannot be bound to a BiDi navigation.`
      });
      tracePointReceipts.push({
        callId: tp.callId,
        context: tp.context,
        matchedNavigation: null,
        startTime: tp.startTime,
        endTime: tp.endTime,
        status: tpStatus
      });
      continue;
    }

    if (!matchedNav) {
      if (tpStatus !== 'fail') tpStatus = 'unknown';
      hasUnknown = true;
      findings.push({
        code: 'TRACE_POINT_UNMATCHED',
        path: `${tpPath}.callId`,
        message: `Trace point ${tp.callId} in context ${tp.context} has no matching BiDi navigation record.`
      });
    } else {
      if (matchedNav.url !== null && matchedNav.url !== tp.url) {
        tpStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'TRACE_POINT_URL_MISMATCH',
          path: `${tpPath}.url`,
          message: `Trace point ${tp.callId} URL disagrees with navigation ${matchedNav.navigation}.`
        });
      }
      if (tp.endTime !== null && matchedNav.startedAt !== null && tp.endTime < matchedNav.startedAt) {
        tpStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'TRACE_POINT_ENDS_BEFORE_NAVIGATION',
          path: `${tpPath}.endTime`,
          message: `Trace point ${tp.callId} ends before navigation ${matchedNav.navigation} starts.`
        });
      }
      if (tp.endTime === null || matchedNav.completedAt === null) {
        if (tpStatus !== 'fail') tpStatus = 'unknown';
        hasUnknown = true;
        if (tp.endTime === null) {
          findings.push({
            code: 'MISSING_TRACE_POINT_COMPLETION',
            path: `${tpPath}.endTime`,
            message: `Trace point ${tp.callId} has no recorded endTime.`
          });
        }
      } else if (matchedNav.completedAt < tp.startTime) {
        tpStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'TRACE_POINT_WINDOW_MISMATCH',
          path: `${tpPath}.startTime`,
          message: `Trace point ${tp.callId} starts after navigation ${matchedNav.navigation} already completed.`
        });
      }
    }

    tracePointReceipts.push({
      callId: tp.callId,
      context: tp.context,
      matchedNavigation: matchedNav ? matchedNav.navigation : null,
      startTime: tp.startTime,
      endTime: tp.endTime,
      status: tpStatus
    });
  }

  if (navigationReceipts.length === 0 && !hasFail) {
    hasUnknown = true;
    findings.push({
      code: 'NO_NAVIGATION_RECORDS',
      path: 'events',
      message: 'No navigation lifecycle records were present in the event stream.'
    });
  }

  const status = hasFail ? 'fail' : (hasUnknown ? 'unknown' : 'pass');

  return {
    status,
    findings,
    details: {
      browser: 'firefox',
      adapterInfo: {
        traceguideDirectImport: false,
        note: 'traceguide/src parses Playwright UI guide archives without BiDi events; built-in goto tracePoint adapter normalizes compatible action spans.'
      },
      contextCount: contextMap.size,
      navigationCount: navigationReceipts.length,
      navigations: navigationReceipts,
      tracePoints: tracePointReceipts
    }
  };
}
