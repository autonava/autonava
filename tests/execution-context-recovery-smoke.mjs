import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

class RecoveryCdp {
  listeners = new Map();
  on(eventName, callback) {
    const set = this.listeners.get(eventName) ?? new Set();
    set.add(callback);
    this.listeners.set(eventName, set);
    return () => set.delete(callback);
  }
  emit(eventName, params = {}, sessionId) {
    for (const callback of this.listeners.get(eventName) ?? []) callback(params, sessionId);
  }
  async send(method, params = {}, sessionId) {
    assert.equal(method, 'Runtime.evaluate');
    assert.equal(sessionId, 'session-one');
    assert.equal(params.contextId, 77, 'evaluation must use the recovered context');
    return { result: { value: 'recovered' } };
  }
}

const browser = new AutoNavaBrowser();
const cdp = new RecoveryCdp();
Object.defineProperty(browser, 'cdp', { value: cdp });
browser.sessionId = 'session-one';
browser.targetId = 'target-one';
browser.contextId = 12;
browser.mainFrameId = 'main-frame';
browser.executionContextInvalidated = false;

let refreshes = 0;
let engineInitializations = 0;
const initializeEngines = browser.initializeEngines.bind(browser);
browser.initializeEngines = () => {
  engineInitializations += 1;
  initializeEngines();
};
browser.refreshExecutionContext = async sessionId => {
  assert.equal(sessionId, 'session-one');
  refreshes += 1;
  browser.contextId = 77;
};
browser.initializeEngines();

cdp.emit('Runtime.executionContextsCleared', {}, 'session-one');
assert.equal(await browser.evaluate('1 + 1'), 'recovered');
assert.equal(refreshes, 1, 'the next page operation must refresh an invalidated execution context');
assert.equal(engineInitializations, 2, 'page-bound engines must be rebuilt once after the initial engine setup');

// Events from an inactive session must not invalidate the current page.
cdp.emit('Runtime.executionContextsCleared', {}, 'old-session');
assert.equal(await browser.evaluate('1 + 1'), 'recovered');
assert.equal(refreshes, 1, 'stale session events must be ignored');

console.log('AutoNava execution context recovery smoke tests: PASS');
