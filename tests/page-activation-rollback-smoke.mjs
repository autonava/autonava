import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

class ActivationCdp {
  listeners = new Map();
  detached = [];
  constructor(failAt) { this.failAt = failAt; }
  on(eventName, callback) {
    const set = this.listeners.get(eventName) ?? new Set();
    set.add(callback);
    this.listeners.set(eventName, set);
    return () => set.delete(callback);
  }
  async send(method, params = {}, sessionId) {
    if (method === this.failAt) throw new Error('injected activation failure at ' + method);
    if (method === 'Target.getTargets') {
      return { targetInfos: [
        { targetId: 'old-target', type: 'page' },
        { targetId: 'new-target', type: 'page' }
      ] };
    }
    if (method === 'Target.attachToTarget') return { sessionId: 'new-session' };
    if (method === 'Page.getFrameTree') {
      assert.equal(sessionId, 'new-session');
      return { frameTree: { frame: { id: 'new-frame', loaderId: 'new-loader' } } };
    }
    if (method === 'Page.createIsolatedWorld') {
      assert.equal(sessionId, 'new-session');
      assert.equal(params.frameId, 'new-frame');
      return { executionContextId: 77 };
    }
    if (method === 'Target.detachFromTarget') {
      this.detached.push(params.sessionId);
      return {};
    }
    return {};
  }
}

for (const failAt of [
  'Page.enable',
  'Page.setLifecycleEventsEnabled',
  'Runtime.enable',
  'Page.getFrameTree',
  'Page.createIsolatedWorld'
]) {
  const browser = new AutoNavaBrowser();
  const cdp = new ActivationCdp(failAt);
  Object.defineProperty(browser, 'cdp', { value: cdp });
  browser.sessionId = 'old-session';
  browser.targetId = 'old-target';
  browser.contextId = 11;
  browser.mainFrameId = 'old-frame';
  browser.mainFrameLoaderId = 'old-loader';

  await assert.rejects(browser.switchPage('new-target'), new RegExp('injected activation failure'));
  assert.equal(browser.activePageId(), 'old-target',
    'failed activation must preserve the previously active target (' + failAt + ')');
  assert.equal(browser.sessionId, 'old-session',
    'failed activation must preserve the previous CDP session (' + failAt + ')');
  assert.equal(browser.contextId, 11,
    'failed activation must not publish a partial execution context (' + failAt + ')');
  assert.deepEqual(cdp.detached, ['new-session'],
    'failed activation must detach only the partially initialized destination session (' + failAt + ')');
}

// A successful activation publishes the destination only after it is ready,
// then detaches the old session.
const browser = new AutoNavaBrowser();
const cdp = new ActivationCdp();
Object.defineProperty(browser, 'cdp', { value: cdp });
browser.sessionId = 'old-session';
browser.targetId = 'old-target';
browser.contextId = 11;
browser.mainFrameId = 'old-frame';
browser.mainFrameLoaderId = 'old-loader';
await browser.switchPage('new-target');
assert.equal(browser.activePageId(), 'new-target');
assert.equal(browser.sessionId, 'new-session');
assert.equal(browser.contextId, 77);
assert.deepEqual(cdp.detached, ['old-session']);

console.log('AutoNava atomic page activation smoke tests: PASS');
