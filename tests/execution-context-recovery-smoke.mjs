import assert from 'node:assert/strict';
import { AutoNavaBrowser, AutoNavaNavigationError } from '../dist/src/index.js';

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

// Individual context destruction must trigger the same recovery path.
cdp.emit('Runtime.executionContextDestroyed', { executionContextId: 77 }, 'session-one');
const beforeConcurrentRecovery = refreshes;
const concurrentResults = await Promise.all([
  browser.evaluate('1 + 1'),
  browser.evaluate('2 + 2')
]);
assert.deepEqual(concurrentResults, ['recovered', 'recovered']);
assert.equal(refreshes, beforeConcurrentRecovery + 1,
  'concurrent page operations must share one execution-context recovery');

// Stale context IDs and events from inactive sessions must not invalidate the current page.
cdp.emit('Runtime.executionContextDestroyed', { executionContextId: 12 }, 'session-one');
cdp.emit('Runtime.executionContextsCleared', {}, 'old-session');
await browser.evaluate('1 + 1');
assert.equal(refreshes, beforeConcurrentRecovery + 1, 'stale context/session events must be ignored');

// Closing the browser must detach all page-context event listeners.
cdp.close = async () => {};
Object.defineProperty(browser, 'launcher', { value: { close: async () => {} } });
await browser.close();
assert.equal([...cdp.listeners.values()].reduce((total, listeners) => total + listeners.size, 0), 0,
  'browser shutdown must remove page-context listeners');

// Repeated invalidation must terminate with a typed navigation error rather
// than leaving the caller in an unbounded recovery loop.
const unstableBrowser = new AutoNavaBrowser();
const unstableCdp = new RecoveryCdp();
Object.defineProperty(unstableBrowser, 'cdp', { value: unstableCdp });
Object.defineProperty(unstableBrowser, 'launcher', { value: { close: async () => {} } });
unstableBrowser.sessionId = 'session-one';
unstableBrowser.targetId = 'unstable-target';
unstableBrowser.contextId = 12;
unstableBrowser.mainFrameId = 'main-frame';
unstableBrowser.initializeEngines();
let unstableRefreshes = 0;
unstableBrowser.refreshExecutionContext = async () => {
  unstableRefreshes += 1;
  unstableBrowser.executionContextInvalidated = true;
  unstableBrowser.executionContextInvalidationVersion += 1;
};
unstableBrowser.executionContextInvalidated = true;
await assert.rejects(
  unstableBrowser.evaluate('1 + 1'),
  error => error instanceof AutoNavaNavigationError &&
    error.code === 'AUTONAVA_NAVIGATION' &&
    error.details.recoveryAttempts === 5
);
assert.equal(unstableRefreshes, 5, 'context recovery must stop at its configured retry bound');
unstableCdp.close = async () => {};
await unstableBrowser.close();

console.log('AutoNava execution context recovery smoke tests: PASS');
