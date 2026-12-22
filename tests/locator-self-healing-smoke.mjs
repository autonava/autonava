import assert from 'node:assert/strict';
import { LocatorSelfHealingEngine } from '../dist/src/dom/LocatorSelfHealingEngine.js';
import { AutoNavaValidationError } from '../dist/src/index.js';

const engine = new LocatorSelfHealingEngine();
await assert.rejects(
  engine.resolve(null, { async find() { return []; } }),
  error => error instanceof AutoNavaValidationError && error.code === 'AUTONAVA_VALIDATION' && error.details.reason === 'INVALID_SNAPSHOT'
);
const validShape = { version: 1, originalLocator: { type: 'id', value: 'x' }, fingerprint: { tagName: 'button', attributes: {} }, candidates: [] };
await assert.rejects(
  engine.resolve(validShape, { async find() { return []; } }, { minConfidence: 1.5 }),
  error => error instanceof AutoNavaValidationError && error.code === 'AUTONAVA_VALIDATION' && error.details.reason === 'INVALID_CONFIDENCE'
);
const capture = {
  tagName: 'button',
  id: 'save-123456',
  className: 'primary',
  text: 'Save changes',
  attributes: { 'data-testid': 'save-button', 'aria-label': 'Save changes' },
  properties: { ariaLabel: 'Save changes', disabled: false, readOnly: false, visible: true, enabled: true },
  accessible: { role: 'button', name: 'Save changes' },
  rect: { x: 0, y: 0, width: 100, height: 30 },
  children: [],
  locatorCandidates: [
    { strategy: 'id', value: 'save-123456', unique: true, count: 1, score: 100 },
    { strategy: 'testid', value: 'save-button', unique: true, count: 1, score: 98 },
    { strategy: 'xpath', value: '/html/body/button[1]', unique: true, count: 1, score: 50 }
  ],
  shadowRoot: 'none',
  sensitive: false
};

const snapshot = engine.createSnapshot({ type: 'id', value: 'save-123456' }, capture);
assert.equal(snapshot.version, 1);
assert.ok(snapshot.candidates.some(locator => locator.type === 'testid'));
assert.ok(!snapshot.candidates.some(locator => locator.type === 'id' && locator.value === 'save-123456'),
  'generated IDs must not be used as healing candidates');

const matchingButton = {
  found: true,
  count: 1,
  tagName: 'button',
  text: 'Save changes',
  attributes: { 'data-testid': 'save-button', 'aria-label': 'Save changes' }
};
const healed = await engine.resolve(snapshot, {
  async find(locator) {
    if (locator.type === 'id') return [];
    if (locator.type === 'testid' && locator.value === 'save-button') return [matchingButton];
    return [];
  }
});
assert.equal(healed.healed, true);
assert.equal(healed.originalFound, false);
assert.equal(healed.locator.type, 'testid');
assert.ok(healed.confidence >= 0.75);

const stillValid = await engine.resolve(snapshot, {
  async find(locator) { return locator.type === 'id' ? [matchingButton] : []; }
});
assert.equal(stillValid.healed, false);
assert.equal(stillValid.originalFound, true);
assert.equal(stillValid.locator.type, 'id');

const staleUniqueId = await engine.resolve(snapshot, {
  async find(locator) {
    if (locator.type === 'id') return [{ ...matchingButton, text: 'Delete account', attributes: { id: 'save-123456' } }];
    if (locator.type === 'testid') return [matchingButton];
    return [];
  }
});
assert.equal(staleUniqueId.healed, true,
  'a unique original locator pointing to a different element must not be trusted');
assert.equal(staleUniqueId.locator.type, 'testid');
assert.ok(staleUniqueId.attempts.some(attempt => attempt.status === 'identity-mismatch'));

const ambiguous = await engine.resolve(snapshot, {
  async find(locator) {
    if (locator.type === 'id') return [];
    if (locator.type === 'testid') return [matchingButton, matchingButton];
    return [];
  }
});
assert.equal(ambiguous.healed, false);
assert.equal(ambiguous.locator, undefined);
assert.ok(ambiguous.attempts.some(attempt => attempt.status === 'ambiguous'));

const wrongIdentity = await engine.resolve(snapshot, {
  async find(locator) {
    if (locator.type === 'id') return [];
    if (locator.type === 'testid') return [{ ...matchingButton, tagName: 'a', text: 'Delete' }];
    return [];
  }
});
assert.equal(wrongIdentity.healed, false);
assert.equal(wrongIdentity.locator, undefined);
assert.ok(wrongIdentity.attempts.some(attempt => attempt.status === 'identity-mismatch'));

console.log('AutoNava Locator Self-Healing Engine smoke tests: PASS');
