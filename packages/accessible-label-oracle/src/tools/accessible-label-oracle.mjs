import { FixtureInputError } from '../contract.mjs';
export const description = 'Compare synthetic visible label associations and ARIA precedence against captured accessible names.';
export const usage = 'Supply schemaVersion 1 with synthetic control label cases, expected outcomes, and captured names.';

const SAFE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const CONTROL_ROLES = new Set(['textbox', 'button', 'checkbox', 'combobox', 'searchbox', 'switch']);
const ASSOCIATIONS = new Set(['explicit', 'implicit', 'none']);
const RULE_OUTCOMES = new Set(['pass', 'fail', 'inapplicable']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertSafeId(value, fieldPath) {
  if (typeof value !== 'string' || !SAFE_ID_RE.test(value)) {
    throw new FixtureInputError(`${fieldPath} must be an alphanumeric identifier`);
  }
  return value;
}

function assertBoundedString(value, fieldPath, maxLen = 200) {
  if (typeof value !== 'string' || value.length > maxLen || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new FixtureInputError(`${fieldPath} must be a plain string up to ${maxLen} characters`);
  }
  return value;
}

function normalizeWhitespace(text) {
  return text.trim().replace(/\s+/g, ' ');
}

function parseAriaLabelledby(rawList, fieldPath) {
  if (rawList === undefined) return [];
  if (!Array.isArray(rawList) || rawList.length > 16) {
    throw new FixtureInputError(`${fieldPath} must be an array of up to 16 entries`);
  }
  return rawList.map((item, idx) => {
    const itemPath = `${fieldPath}[${idx}]`;
    if (!isPlainObject(item)) {
      throw new FixtureInputError(`${itemPath} must be an object`);
    }
    const id = assertSafeId(item.id, `${itemPath}.id`);
    const text = assertBoundedString(item.text, `${itemPath}.text`);
    if (typeof item.visible !== 'boolean') {
      throw new FixtureInputError(`${itemPath}.visible must be a boolean`);
    }
    return { id, text: normalizeWhitespace(text), visible: item.visible };
  });
}

function parseSyntheticLabels(rawList, fieldPath) {
  if (!Array.isArray(rawList) || rawList.length > 16) {
    throw new FixtureInputError(`${fieldPath} must be an array of up to 16 label descriptors`);
  }
  const seenOrders = new Set();
  return rawList.map((item, idx) => {
    const itemPath = `${fieldPath}[${idx}]`;
    if (!isPlainObject(item)) {
      throw new FixtureInputError(`${itemPath} must be an object`);
    }
    if (!ASSOCIATIONS.has(item.association)) {
      throw new FixtureInputError(`${itemPath}.association must be explicit, implicit, or none`);
    }
    const text = assertBoundedString(item.text, `${itemPath}.text`);
    if (typeof item.visible !== 'boolean') {
      throw new FixtureInputError(`${itemPath}.visible must be a boolean`);
    }
    if (!Number.isInteger(item.order) || item.order < 0 || item.order > 1000) {
      throw new FixtureInputError(`${itemPath}.order must be an integer from 0 to 1000`);
    }
    if (seenOrders.has(item.order)) {
      throw new FixtureInputError(`${itemPath}.order must be unique within labels`);
    }
    seenOrders.add(item.order);

    let forId = null;
    if (item.association === 'explicit') {
      forId = assertSafeId(item.forId, `${itemPath}.forId`);
    } else if (item.forId !== undefined && item.forId !== null) {
      forId = assertSafeId(item.forId, `${itemPath}.forId`);
    }

    return {
      association: item.association,
      forId,
      text: normalizeWhitespace(text),
      visible: item.visible,
      order: item.order
    };
  });
}

function computeRuleVerdict(visibleAssociatedLabels, observedName) {
  if (visibleAssociatedLabels.length === 0) {
    return 'inapplicable';
  }
  const combinedVisible = visibleAssociatedLabels.map((l) => l.text).join(' ');
  if (!combinedVisible) {
    return 'inapplicable';
  }
  const normObserved = observedName.toLowerCase();
  const normCombined = combinedVisible.toLowerCase();
  return normObserved.includes(normCombined) ? 'pass' : 'fail';
}

export function evaluate(input) {
  if (!isPlainObject(input)) {
    throw new FixtureInputError('input must be a plain object');
  }
  if (input.schemaVersion !== 1) {
    throw new FixtureInputError('schemaVersion must be 1');
  }
  if (!Array.isArray(input.cases) || input.cases.length === 0 || input.cases.length > 64) {
    throw new FixtureInputError('cases must be a non-empty array of up to 64 items');
  }

  const seenIds = new Set();
  const findings = [];
  const caseReceipts = [];
  let hasFail = false;
  let hasUnknown = false;

  for (let i = 0; i < input.cases.length; i++) {
    const raw = input.cases[i];
    const basePath = `cases[${i}]`;
    if (!isPlainObject(raw)) {
      throw new FixtureInputError(`${basePath} must be an object`);
    }

    const id = assertSafeId(raw.id, `${basePath}.id`);
    if (seenIds.has(id)) {
      throw new FixtureInputError(`${basePath}.id must be unique`);
    }
    seenIds.add(id);

    const controlId = assertSafeId(raw.controlId, `${basePath}.controlId`);
    const controlRole = raw.controlRole === undefined ? 'textbox' : raw.controlRole;
    if (!CONTROL_ROLES.has(controlRole)) {
      throw new FixtureInputError(`${basePath}.controlRole must be a supported synthetic control role`);
    }

    let ariaLabel = null;
    if (raw.ariaLabel !== undefined && raw.ariaLabel !== null) {
      ariaLabel = normalizeWhitespace(assertBoundedString(raw.ariaLabel, `${basePath}.ariaLabel`));
    }
    const ariaLabelledby = parseAriaLabelledby(raw.ariaLabelledby, `${basePath}.ariaLabelledby`);
    const labels = parseSyntheticLabels(raw.labels, `${basePath}.labels`);

    if (!isPlainObject(raw.expected)) {
      throw new FixtureInputError(`${basePath}.expected must be an object`);
    }
    const expectedAccessibleName = normalizeWhitespace(
      assertBoundedString(raw.expected.accessibleName, `${basePath}.expected.accessibleName`)
    );
    if (!RULE_OUTCOMES.has(raw.expected.ruleOutcome)) {
      throw new FixtureInputError(`${basePath}.expected.ruleOutcome must be pass, fail, or inapplicable`);
    }
    const expectedRuleOutcome = raw.expected.ruleOutcome;

    let observedAccessibleName = null;
    let observedRuleOutcome = null;
    if (raw.observed !== undefined && raw.observed !== null) {
      if (!isPlainObject(raw.observed)) {
        throw new FixtureInputError(`${basePath}.observed must be an object or null`);
      }
      if (raw.observed.accessibleName !== undefined && raw.observed.accessibleName !== null) {
        observedAccessibleName = normalizeWhitespace(
          assertBoundedString(raw.observed.accessibleName, `${basePath}.observed.accessibleName`)
        );
      }
      if (raw.observed.ruleOutcome !== undefined && raw.observed.ruleOutcome !== null) {
        if (!RULE_OUTCOMES.has(raw.observed.ruleOutcome)) {
          throw new FixtureInputError(`${basePath}.observed.ruleOutcome must be pass, fail, inapplicable, or null`);
        }
        observedRuleOutcome = raw.observed.ruleOutcome;
      }
    }

    const orderedLabels = [...labels].sort((a, b) => a.order - b.order);
    const associatedLabels = orderedLabels.filter(
      (lbl) => lbl.association === 'implicit' || (lbl.association === 'explicit' && lbl.forId === controlId)
    );
    const visibleAssociatedLabels = associatedLabels.filter((lbl) => lbl.visible && lbl.text.length > 0);
    const combinedVisibleLabel = visibleAssociatedLabels.map((lbl) => lbl.text).join(' ');

    const ariaLabelledbyText = ariaLabelledby.map((ref) => ref.text).filter(Boolean).join(' ');
    const nativeLabelText = associatedLabels.map((lbl) => lbl.text).filter(Boolean).join(' ');

    let synthesizedAccessibleName = '';
    let precedenceWinner = 'none';
    if (ariaLabelledbyText.length > 0) {
      synthesizedAccessibleName = ariaLabelledbyText;
      precedenceWinner = 'aria-labelledby';
    } else if (ariaLabel !== null && ariaLabel.length > 0) {
      synthesizedAccessibleName = ariaLabel;
      precedenceWinner = 'aria-label';
    } else if (nativeLabelText.length > 0) {
      synthesizedAccessibleName = nativeLabelText;
      precedenceWinner = associatedLabels.length > 1 ? 'multiple-native-labels' : 'native-label';
    }

    let caseStatus = 'pass';
    let ruleVerdict = 'unknown';

    if (synthesizedAccessibleName !== expectedAccessibleName) {
      caseStatus = 'fail';
      hasFail = true;
      findings.push({
        code: 'AUTHORED_PRECEDENCE_MISMATCH',
        path: `${basePath}.expected.accessibleName`,
        message: `Case ${id} expected accessible name does not match synthetic precedence (${precedenceWinner}).`
      });
    }

    if (observedAccessibleName === null) {
      if (caseStatus !== 'fail') {
        caseStatus = 'unknown';
      }
      hasUnknown = true;
      findings.push({
        code: 'MISSING_OBSERVED_NAME',
        path: `${basePath}.observed.accessibleName`,
        message: `Case ${id} lacks a captured accessible name observation.`
      });
    } else {
      ruleVerdict = computeRuleVerdict(visibleAssociatedLabels, observedAccessibleName);

      if (observedAccessibleName !== expectedAccessibleName) {
        caseStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'OBSERVED_NAME_MISMATCH',
          path: `${basePath}.observed.accessibleName`,
          message: `Case ${id} captured accessible name disagrees with authored expectation.`
        });
      }

      if (ruleVerdict !== expectedRuleOutcome) {
        caseStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'EXPECTED_RULE_VERDICT_MISMATCH',
          path: `${basePath}.expected.ruleOutcome`,
          message: `Case ${id} computed rule verdict ${ruleVerdict} disagrees with expected ${expectedRuleOutcome}.`
        });
      }

      if (observedRuleOutcome !== null && observedRuleOutcome !== ruleVerdict) {
        caseStatus = 'fail';
        hasFail = true;
        findings.push({
          code: 'OBSERVED_RULE_VERDICT_MISMATCH',
          path: `${basePath}.observed.ruleOutcome`,
          message: `Case ${id} observed rule outcome ${observedRuleOutcome} disagrees with oracle verdict ${ruleVerdict}.`
        });
      }
    }

    caseReceipts.push({
      id,
      controlId,
      controlRole,
      authoredExpectation: {
        accessibleName: expectedAccessibleName,
        ruleOutcome: expectedRuleOutcome
      },
      observed: {
        accessibleName: observedAccessibleName,
        ruleOutcome: observedRuleOutcome
      },
      ruleVerdict: {
        verdict: ruleVerdict,
        synthesizedAccessibleName,
        precedenceWinner,
        associatedLabelCount: associatedLabels.length,
        visibleAssociatedLabelCount: visibleAssociatedLabels.length,
        combinedVisibleLabel
      },
      status: caseStatus
    });
  }

  const status = hasFail ? 'fail' : (hasUnknown ? 'unknown' : 'pass');

  return {
    status,
    findings,
    details: {
      scopeNote: 'Synthetic label association and ARIA precedence oracle only; does not claim general browser accessibility engine coverage.',
      caseCount: caseReceipts.length,
      cases: caseReceipts
    }
  };
}
