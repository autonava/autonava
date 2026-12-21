import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { AutoNavaBrowser } from '../dist/src/index.js';

class FakeCdp {
  listeners = new Map();

  on(eventName, callback) {
    const callbacks = this.listeners.get(eventName) ?? new Set();
    callbacks.add(callback);
    this.listeners.set(eventName, callbacks);
    return () => callbacks.delete(callback);
  }

  emit(eventName, params, sessionId) {
    for (const callback of this.listeners.get(eventName) ?? []) callback(params, sessionId);
  }

  async send(method) {
    assert.equal(method, 'Page.navigate');
    return { frameId: 'main-frame', loaderId: 'requested-loader' };
  }
}

const browser = new AutoNavaBrowser();
const cdp = new FakeCdp();
Object.defineProperty(browser, 'cdp', { value: cdp });
browser.sessionId = 'active-session';
browser.mainFrameId = 'main-frame';

let refreshed = 0;
browser.refreshExecutionContext = async () => { refreshed += 1; };
browser.initializeEngines = () => {};

const opening = browser.open('https://example.test/requested');
let settled = false;
opening.then(() => { settled = true; }, () => { settled = true; });
await new Promise(resolve => setImmediate(resolve));

// The legacy loadEventFired signal carries no loader identity and must not
// complete this navigation.
cdp.emit('Page.loadEventFired', {}, 'active-session');
cdp.emit('Page.lifecycleEvent', {
  frameId: 'main-frame', loaderId: 'stale-loader', name: 'load'
}, 'active-session');
cdp.emit('Page.lifecycleEvent', {
  frameId: 'main-frame', loaderId: 'requested-loader', name: 'load'
}, 'different-session');

assert.equal(await Promise.race([
  opening.then(() => 'resolved', () => 'rejected'),
  delay(25).then(() => 'pending')
]), 'pending', 'Stale load events and other sessions must not complete open()');

cdp.emit('Page.lifecycleEvent', {
  frameId: 'main-frame', loaderId: 'requested-loader', name: 'load'
}, 'active-session');

await opening;
assert.equal(settled, true);
assert.equal(refreshed, 1, 'Execution context should refresh after the matching navigation load');
assert.equal(cdp.listeners.get('Page.lifecycleEvent')?.size ?? 0, 0,
  'Navigation listeners should be removed after completion');
assert.equal(cdp.listeners.get('Page.navigatedWithinDocument')?.size ?? 0, 0,
  'Same-document listeners should be removed after completion');

console.log('AutoNava open navigation correlation smoke tests: PASS');
