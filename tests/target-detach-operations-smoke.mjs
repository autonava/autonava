import assert from 'node:assert/strict';
import { AutoNavaBrowser, AutoNavaTargetClosedError } from '../dist/src/index.js';

class DetachCdp {
  listeners = new Map();
  calls = [];
  heldRuntimeEvaluation;
  holdNextRuntimeEvaluation = false;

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
    this.calls.push({ method, params, sessionId });
    if (method === 'Runtime.evaluate' && this.holdNextRuntimeEvaluation) {
      this.holdNextRuntimeEvaluation = false;
      return new Promise((resolve, reject) => {
        this.heldRuntimeEvaluation = { resolve, reject };
      });
    }
    if (method === 'Runtime.evaluate') return { result: { value: 'recovered-page' } };
    if (method === 'Target.getTargets') {
      return { targetInfos: [{ targetId: 'next-target', type: 'page' }] };
    }
    if (method === 'Target.attachToTarget') return { sessionId: 'next-session' };
    if (method === 'Page.getFrameTree') {
      return { frameTree: { frame: { id: 'next-frame', loaderId: 'next-loader' } } };
    }
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 22 };
    return {};
  }

  async close() {}
}

function createBrowser(cdp, sessionId, targetId) {
  const browser = new AutoNavaBrowser();
  Object.defineProperty(browser, 'cdp', { value: cdp });
  Object.defineProperty(browser, 'launcher', { value: { close: async () => {} } });
  browser.sessionId = sessionId;
  browser.targetId = targetId;
  browser.contextId = 11;
  browser.mainFrameId = 'main-frame';
  browser.initializeEngines();
  return browser;
}

// A target detached while evaluate() is in flight must reject with a stable
// target-closed error, and later operations must fail fast without using the stale session.
const pageCdp = new DetachCdp();
pageCdp.holdNextRuntimeEvaluation = true;
const pageBrowser = createBrowser(pageCdp, 'page-session', 'page-target');
const evaluating = pageBrowser.evaluate('1 + 1');
await new Promise(resolve => setImmediate(resolve));
pageCdp.emit('Target.detachedFromTarget', { sessionId: 'page-session' });
pageCdp.heldRuntimeEvaluation.reject(new Error('Session detached by Chromium'));
await assert.rejects(
  evaluating,
  error => error instanceof AutoNavaTargetClosedError &&
    error.code === 'AUTONAVA_TARGET_CLOSED' &&
    error.details.targetId === 'page-target'
);
const callsBeforeFailFast = pageCdp.calls.length;
await assert.rejects(
  pageBrowser.evaluate('2 + 2'),
  error => error instanceof AutoNavaTargetClosedError && error.code === 'AUTONAVA_TARGET_CLOSED'
);
assert.equal(pageCdp.calls.length, callsBeforeFailFast,
  'operations after external target detach must not issue commands on the stale session');

// The browser must be able to recover by activating another live target.
await pageBrowser.switchPage('next-target');
assert.equal(pageBrowser.activePageId(), 'next-target');
assert.equal(await pageBrowser.evaluate('location.href'), 'recovered-page');
await pageBrowser.close();

// Locator operations already in flight must surface the same target-closed contract.
const locatorCdp = new DetachCdp();
const locatorBrowser = createBrowser(locatorCdp, 'locator-session', 'locator-target');
let rejectFind;
locatorBrowser.locators.find = () => new Promise((_resolve, reject) => { rejectFind = reject; });
const finding = locatorBrowser.find({ type: 'id', value: 'submit' });
await new Promise(resolve => setImmediate(resolve));
locatorCdp.emit('Target.detachedFromTarget', { sessionId: 'locator-session' });
rejectFind(new Error('Session detached during locator query'));
await assert.rejects(
  finding,
  error => error instanceof AutoNavaTargetClosedError &&
    error.code === 'AUTONAVA_TARGET_CLOSED' &&
    error.details.targetId === 'locator-target'
);
await locatorBrowser.close();

// Input operations already in flight must also surface target closure rather
// than leaking a generic CDP error or attempting a second action.
const inputCdp = new DetachCdp();
const inputBrowser = createBrowser(inputCdp, 'input-session', 'input-target');
let rejectInput;
inputBrowser.input = {
  click: () => new Promise((_resolve, reject) => { rejectInput = reject; })
};
const clicking = inputBrowser.click({ type: 'id', value: 'submit' });
await new Promise(resolve => setImmediate(resolve));
inputCdp.emit('Target.detachedFromTarget', { sessionId: 'input-session' });
rejectInput(new Error('Session detached during pointer action'));
await assert.rejects(
  clicking,
  error => error instanceof AutoNavaTargetClosedError &&
    error.code === 'AUTONAVA_TARGET_CLOSED' &&
    error.details.targetId === 'input-target'
);
await inputBrowser.close();

console.log('AutoNava external target detach operation tests: PASS');
