import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { AutoNavaBrowser } from '../dist/src/index.js';
import { CdpClient } from '../dist/src/cdp/CdpClient.js';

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
browser.targetId = 'active-target';
browser.mainFrameId = 'main-frame';
browser.contextId = 12;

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

// Same-document URLs can be normalized by Chromium (for example, an
// origin without an explicit trailing slash). Compare canonical URLs rather
// than requiring byte-for-byte equality with the original input.
class SameDocumentFakeCdp extends FakeCdp {
  async send(method) {
    assert.equal(method, 'Page.navigate');
    this.emit('Page.navigatedWithinDocument', {
      frameId: 'main-frame', url: 'https://example.test/#route'
    }, 'same-document-session');
    return { frameId: 'main-frame' };
  }
}
const sameDocumentBrowser = new AutoNavaBrowser();
const sameDocumentCdp = new SameDocumentFakeCdp();
Object.defineProperty(sameDocumentBrowser, 'cdp', { value: sameDocumentCdp });
sameDocumentBrowser.sessionId = 'same-document-session';
sameDocumentBrowser.targetId = 'same-document-target';
sameDocumentBrowser.mainFrameId = 'main-frame';
sameDocumentBrowser.contextId = 13;
let sameDocumentRefreshes = 0;
sameDocumentBrowser.refreshExecutionContext = async () => { sameDocumentRefreshes += 1; };
sameDocumentBrowser.initializeEngines = () => {};
await sameDocumentBrowser.open('https://example.test#route');
assert.equal(sameDocumentRefreshes, 1, 'normalized same-document navigation must complete open()');


// waitForNavigation must retain the loader observed from the final frame tree,
// not overwrite it with a loader captured before execution-context refresh.
const loaderBrowser = new AutoNavaBrowser();
const loaderListeners = new Map();
let frameTreeReads = 0;
const loaderCdp = {
  on(eventName, callback) {
    const listeners = loaderListeners.get(eventName) ?? new Set();
    listeners.add(callback);
    loaderListeners.set(eventName, listeners);
    return () => listeners.delete(callback);
  },
  async send(method) {
    if (method === 'Page.getFrameTree') {
      frameTreeReads += 1;
      const loaderId = frameTreeReads === 1 ? 'detected-loader' : 'latest-loader';
      return { frameTree: { frame: { id: 'main-frame', loaderId } } };
    }
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 77 };
    if (method === 'Runtime.evaluate') return { result: { value: 'complete' } };
    throw new Error(`Unexpected CDP command: ${method}`);
  }
};
Object.defineProperty(loaderBrowser, 'cdp', { value: loaderCdp });
loaderBrowser.sessionId = 'loader-session';
loaderBrowser.targetId = 'loader-target';
loaderBrowser.mainFrameId = 'main-frame';
loaderBrowser.contextId = 14;
loaderBrowser.mainFrameLoaderId = 'old-loader';
loaderBrowser.initializeEngines = () => {};
await loaderBrowser.waitForNavigation({ waitUntil: 'load', timeoutMs: 1000 });
assert.equal(loaderBrowser.mainFrameLoaderId, 'latest-loader',
  'navigation completion must not roll back the current main-frame loader');


// Switching away from the page while open() is waiting must reject
// promptly instead of waiting for the navigation timeout.
async function expectOpenInterruption(eventName, params, expectedError) {
  const interruptedBrowser = new AutoNavaBrowser();
  const interruptedCdp = new FakeCdp();
  Object.defineProperty(interruptedBrowser, 'cdp', { value: interruptedCdp });
  interruptedBrowser.sessionId = 'interrupted-session';
  interruptedBrowser.targetId = 'interrupted-target';
  interruptedBrowser.mainFrameId = 'main-frame';
  interruptedBrowser.contextId = 15;
  interruptedBrowser.refreshExecutionContext = async () => {};
  interruptedBrowser.initializeEngines = () => {};

  const pending = interruptedBrowser.open('https://example.test/interrupted');
  await new Promise(resolve => setImmediate(resolve));
  interruptedCdp.emit(eventName, params);
  await assert.rejects(pending, expectedError);
  assert.equal(interruptedCdp.listeners.get('Page.lifecycleEvent')?.size ?? 0, 0);
  assert.equal(interruptedCdp.listeners.get('Page.navigatedWithinDocument')?.size ?? 0, 0);
  assert.equal(interruptedCdp.listeners.get('Target.detachedFromTarget')?.size ?? 0, 0);
  assert.equal(interruptedCdp.listeners.get('CDP.disconnected')?.size ?? 0, 0);
}

await expectOpenInterruption(
  'Target.detachedFromTarget',
  { sessionId: 'interrupted-session' },
  /was detached while navigating/
);
await expectOpenInterruption('CDP.disconnected', {}, /connection closed while navigating/);

// CdpClient must publish transport closure to operations waiting on protocol
// events, not only reject commands already in flight.
const originalWebSocketDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
class ClosedWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = ClosedWebSocket.CONNECTING;
  constructor() {
    super();
    queueMicrotask(() => {
      this.readyState = ClosedWebSocket.OPEN;
      this.dispatchEvent(new Event('open'));
    });
  }
  send() {}
  close() {
    this.readyState = ClosedWebSocket.CLOSED;
    this.dispatchEvent(new Event('close'));
  }
}
Object.defineProperty(globalThis, 'WebSocket', {
  configurable: true, writable: true, value: ClosedWebSocket
});
try {
  const disconnectedClient = new CdpClient();
  let disconnectEvents = 0;
  await disconnectedClient.connect('ws://autonava.test/devtools');
  disconnectedClient.on('CDP.disconnected', () => { disconnectEvents += 1; });
  await disconnectedClient.close();
  assert.equal(disconnectEvents, 1, 'CdpClient must publish exactly one disconnect event');
} finally {
  if (originalWebSocketDescriptor) {
    Object.defineProperty(globalThis, 'WebSocket', originalWebSocketDescriptor);
  } else {
    delete globalThis.WebSocket;
  }
}

// open() must hold a page-operation lease until its navigation waiter and
// execution-context refresh have completed. A page transition cannot detach
// the originating session in the middle of navigation.
class HeldNavigateCdp extends FakeCdp {
  releaseNavigate;
  async send(method) {
    assert.equal(method, 'Page.navigate');
    return new Promise(resolve => {
      this.releaseNavigate = () => resolve({ frameId: 'main-frame', loaderId: 'held-loader' });
    });
  }
}
const serializedBrowser = new AutoNavaBrowser();
const heldCdp = new HeldNavigateCdp();
Object.defineProperty(serializedBrowser, 'cdp', { value: heldCdp });
serializedBrowser.sessionId = 'serialized-session';
serializedBrowser.targetId = 'serialized-target';
serializedBrowser.mainFrameId = 'main-frame';
serializedBrowser.contextId = 21;
serializedBrowser.refreshExecutionContext = async () => {};
serializedBrowser.initializeEngines = () => {};
const heldOpen = serializedBrowser.open('https://example.test/serialized');
await new Promise(resolve => setImmediate(resolve));
assert.equal(typeof heldCdp.releaseNavigate, 'function');
let transitionStarted = false;
const waitingTransition = serializedBrowser.runPageTransition(async () => { transitionStarted = true; });
await delay(20);
assert.equal(transitionStarted, false, 'page transition must wait for open() to finish');
heldCdp.releaseNavigate();
await new Promise(resolve => setImmediate(resolve));
heldCdp.emit('Page.lifecycleEvent', {
  frameId: 'main-frame', loaderId: 'held-loader', name: 'load'
}, 'serialized-session');
await heldOpen;
await waitingTransition;
assert.equal(transitionStarted, true, 'page transition should proceed after open() releases its page operation');

// Recording start and stop must also hold page-operation leases while they
// install or remove recorder listeners on the active session.
const recordingBrowser = new AutoNavaBrowser();
const recordingCdp = new FakeCdp();
Object.defineProperty(recordingBrowser, 'cdp', { value: recordingCdp });
recordingBrowser.sessionId = 'recording-session';
recordingBrowser.targetId = 'recording-target';
recordingBrowser.contextId = 22;
let recording = false;
let releaseStart;
let releaseStop;
recordingBrowser.recorder = {
  isRecording: () => recording,
  start: () => new Promise(resolve => { releaseStart = () => { recording = true; resolve(); }; }),
  stop: () => new Promise(resolve => { releaseStop = () => { recording = false; resolve([]); }; })
};
const startingRecording = recordingBrowser.startRecording();
await new Promise(resolve => setImmediate(resolve));
let transitionDuringStart = false;
const startTransition = recordingBrowser.runPageTransition(async () => { transitionDuringStart = true; });
await delay(20);
assert.equal(transitionDuringStart, false, 'page transition must wait for startRecording()');
releaseStart();
await startingRecording;
await startTransition;
assert.equal(transitionDuringStart, true);

const stoppingRecording = recordingBrowser.stopRecording();
await new Promise(resolve => setImmediate(resolve));
let transitionDuringStop = false;
const stopTransition = recordingBrowser.runPageTransition(async () => { transitionDuringStop = true; });
await delay(20);
assert.equal(transitionDuringStop, false, 'page transition must wait for stopRecording()');
releaseStop();
await stoppingRecording;
await stopTransition;
assert.equal(transitionDuringStop, true);

console.log('AutoNava open navigation correlation smoke tests: PASS');
