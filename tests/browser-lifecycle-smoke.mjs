import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoNavaBrowser } from '../dist/src/index.js';

const missingLocator = { type: 'id', value: 'lifecycle-ready' };

// A locator wait belongs to the CDP session on which it started. Switching
// tabs detaches that session, so the wait must reject instead of accidentally
// resolving against a different tab that happens to contain the same locator.
let navigationServer;
const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const firstPageId = browser.activePageId();
  await browser.setContent('<!doctype html><html><body><h1>First page</h1></body></html>');

  const pendingLocator = browser.waitForVisible(missingLocator, 5000);
  const pendingOutcome = pendingLocator.then(
    () => ({ status: 'resolved' }),
    error => ({ status: 'rejected', error })
  );
  await browser.wait(150);

  const secondPageId = await browser.newPage('about:blank');
  await browser.setContent('<!doctype html><html><body><h1 id="lifecycle-ready">Second tab only</h1></body></html>');
  const outcome = await pendingOutcome;
  assert.equal(outcome.status, 'rejected', 'a wait bound to a detached tab must not resolve against the new active tab');
  assert.equal(await browser.getText(missingLocator), 'Second tab only');

  await browser.switchPage(firstPageId);
  await browser.setContent('<!doctype html><html><body><h1 id="lifecycle-ready">First tab restored</h1></body></html>');
  await browser.waitForVisible(missingLocator, 2000);
  assert.equal(await browser.getText(missingLocator), 'First tab restored');

  // Exercise waitForNavigation independently of open(): the waiter is armed
  // before a real link click triggers a top-level document navigation.
  // Chromium blocks top-level data: URL navigations. Use a local HTTP
  // destination so this test exercises a real browser document navigation.
  navigationServer = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><html><head><title>Lifecycle Navigation</title></head><body><h1 id="after-navigation">Navigation complete</h1></body></html>');
  });
  navigationServer.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    navigationServer.once('listening', resolve);
    navigationServer.once('error', reject);
  });
  const address = navigationServer.address();
  assert.ok(address && typeof address === 'object');
  const destination = `http://127.0.0.1:${address.port}/destination`;
  await browser.setContent(`<!doctype html><html><body><a id="navigate" href="${destination}">Navigate</a></body></html>`);
  const navigationLocator = browser.waitForVisible({ type: 'id', value: 'only-after-navigation' }, 5000);
  const navigationLocatorOutcome = navigationLocator.then(
    () => ({ status: 'resolved' }),
    error => ({ status: 'rejected', error })
  );
  await browser.wait(100);

  const navigation = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'navigate' });
  await navigation;
  assert.equal((await navigationLocatorOutcome).status, 'rejected', 'navigation must settle locator work using the destroyed document context');
  assert.equal(await browser.url(), destination);
  assert.equal(await browser.getText({ type: 'id', value: 'after-navigation' }), 'Navigation complete');

  // DOMContentLoaded must resolve independently of the later load event.
  await browser.setContent(`<!doctype html><html><body><a id="navigate-domcontentloaded" href="${destination}/domcontentloaded">Navigate at DOMContentLoaded</a></body></html>`);
  const domContentLoadedNavigation = browser.waitForNavigation({ waitUntil: 'domcontentloaded', timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'navigate-domcontentloaded' });
  await domContentLoadedNavigation;
  assert.equal(await browser.url(), `${destination}/domcontentloaded`);
  assert.equal(await browser.getText({ type: 'id', value: 'after-navigation' }), 'Navigation complete');

  // Closing a non-active tab must not disturb the active page/session.
  await browser.closePage(secondPageId);
  assert.equal(browser.activePageId(), firstPageId);
  assert.equal(await browser.getText({ type: 'id', value: 'after-navigation' }), 'Navigation complete');

  // Closing the active tab while a locator operation is pending must settle
  // that operation and leave the remaining tab usable.
  const thirdPageId = await browser.newPage('about:blank');
  const activeTabWait = browser.waitForVisible({ type: 'id', value: 'never-created' }, 5000);
  const activeTabOutcome = activeTabWait.then(
    () => ({ status: 'resolved' }),
    error => ({ status: 'rejected', error })
  );
  await browser.wait(100);
  await browser.closePage(thirdPageId);
  assert.equal((await activeTabOutcome).status, 'rejected');
  assert.equal(browser.activePageId(), firstPageId);
  assert.equal(await browser.url(), `${destination}/domcontentloaded`);
} finally {
  await browser.close();
  if (typeof navigationServer !== 'undefined' && navigationServer.listening) {
    await new Promise(resolve => navigationServer.close(resolve));
  }
}

// close() must be idempotent.
const closeBrowser = await AutoNavaBrowser.launch({ headless: true });
await closeBrowser.close();
await closeBrowser.close();

// Closing the browser while a CDP-backed operation is active must settle the
// operation instead of leaving a pending promise behind.
const closingBrowser = await AutoNavaBrowser.launch({ headless: true });
const inFlightWait = closingBrowser.waitForVisible({ type: 'id', value: 'never-created' }, 5000);
const inFlightOutcome = inFlightWait.then(
  () => ({ status: 'resolved' }),
  error => ({ status: 'rejected', error })
);
const inFlightNavigation = closingBrowser.waitForNavigation({ timeoutMs: 5000 });
const navigationOutcome = inFlightNavigation.then(
  () => ({ status: 'resolved' }),
  error => ({ status: 'rejected', error })
);
await closingBrowser.wait(100);
await closingBrowser.close();
assert.equal((await inFlightOutcome).status, 'rejected');
assert.equal((await navigationOutcome).status, 'rejected',
  'browser shutdown must reject event-driven navigation waits immediately');

// Exercise browser-level cleanup after Chromium has started but CDP connection
// fails. The fake process records its profile and PID so cleanup is observable.
if (process.platform !== 'win32') {
  const fixtureDir = await mkdtemp(join(tmpdir(), 'autonava-browser-lifecycle-'));
  const fakeChromium = join(fixtureDir, 'fake-chromium');
  const profileMarker = join(fixtureDir, 'profile-path.txt');
  const pidMarker = join(fixtureDir, 'chromium.pid');

  await writeFile(
    fakeChromium,
    `#!/bin/sh
profile=''
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) profile="\${arg#*=}" ;;
  esac
done
printf '%s' "$profile" > "${profileMarker}"
printf '%s' "$$" > "${pidMarker}"
printf '1\n/devtools/browser/fake\n' > "$profile/DevToolsActivePort"
exec sleep 30
`,
    'utf8'
  );
  await chmod(fakeChromium, 0o755);

  try {
    await assert.rejects(
      () => AutoNavaBrowser.launch({ executablePath: fakeChromium, startupTimeoutMs: 1500 }),
      /ECONNREFUSED|WebSocket|connect/i
    );

    const profile = await readFile(profileMarker, 'utf8');
    const pid = Number(await readFile(pidMarker, 'utf8'));
    await assert.rejects(() => stat(profile), { code: 'ENOENT' });

    let processStillRunning = true;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        process.kill(pid, 0);
        await new Promise(resolve => setTimeout(resolve, 50));
      } catch (error) {
        if (error.code === 'ESRCH') {
          processStillRunning = false;
          break;
        }
        throw error;
      }
    }
    assert.equal(processStillRunning, false, 'failed browser initialization must terminate its Chromium process');
  } finally {
    await rm(fixtureDir, { recursive: true, force: true });
  }
}

// Repeated launch/close cycles catch leaked Chromium processes and profiles;
// the dedicated launcher suite separately asserts profile removal per launch.
for (let cycle = 0; cycle < 3; cycle += 1) {
  const cycleBrowser = await AutoNavaBrowser.launch({ headless: true });
  assert.ok((await cycleBrowser.listPages()).length >= 1);
  await cycleBrowser.close();
}

// A tab switch during execution-context creation must not overwrite the
// newly active page with frame/context IDs captured from the old session.
const contextRaceBrowser = new AutoNavaBrowser();
let releaseStaleWorld;
let notifyStaleWorldStarted;
const staleWorldStarted = new Promise(resolve => { notifyStaleWorldStarted = resolve; });
const contextRaceCdp = {
  async send(method, params, sessionId) {
    if (method === 'Page.getFrameTree') {
      assert.equal(sessionId, 'old-session');
      return { frameTree: { frame: { id: 'old-frame', loaderId: 'old-loader' } } };
    }
    if (method === 'Page.createIsolatedWorld') {
      assert.equal(sessionId, 'old-session', 'both initialization commands must stay on the captured session');
      assert.equal(params.frameId, 'old-frame');
      notifyStaleWorldStarted();
      return new Promise(resolve => { releaseStaleWorld = resolve; });
    }
    throw new Error(`Unexpected CDP command: ${method}`);
  }
};
Object.defineProperty(contextRaceBrowser, 'cdp', { value: contextRaceCdp });
contextRaceBrowser.sessionId = 'old-session';
contextRaceBrowser.mainFrameId = 'existing-frame';
contextRaceBrowser.mainFrameLoaderId = 'existing-loader';
contextRaceBrowser.contextId = 7;
const staleRefresh = contextRaceBrowser.refreshExecutionContext('old-session');
await staleWorldStarted;
contextRaceBrowser.sessionId = 'new-session';
releaseStaleWorld({ executionContextId: 99 });
await assert.rejects(staleRefresh, /active browser page changed/i);
assert.equal(contextRaceBrowser.mainFrameId, 'existing-frame');
assert.equal(contextRaceBrowser.mainFrameLoaderId, 'existing-loader');
assert.equal(contextRaceBrowser.contextId, 7);

// A navigation waiter must reject promptly when its originating tab is
// detached by an explicit tab switch, and the newly active tab must remain
// usable. This catches stale navigation listeners crossing page sessions.
const switchNavigationBrowser = await AutoNavaBrowser.launch({ headless: true });
try {
  const originPageId = switchNavigationBrowser.activePageId();
  const pendingNavigation = switchNavigationBrowser.waitForNavigation({ timeoutMs: 5000 });
  const pendingNavigationOutcome = pendingNavigation.then(
    () => ({ status: 'resolved' }),
    error => ({ status: 'rejected', error })
  );
  await switchNavigationBrowser.wait(100);

  const destinationPageId = await switchNavigationBrowser.newPage('about:blank');
  const interruptedNavigation = await pendingNavigationOutcome;
  assert.equal(interruptedNavigation.status, 'rejected',
    'switching tabs must reject navigation waits bound to the detached session');
  assert.match(interruptedNavigation.error.message, /detached|changed/i);
  assert.equal(switchNavigationBrowser.activePageId(), destinationPageId);
  await switchNavigationBrowser.setContent('<!doctype html><html><body><h1 id="new-active-page">New active page</h1></body></html>');
  assert.equal(await switchNavigationBrowser.getText({ type: 'id', value: 'new-active-page' }), 'New active page');

  // Switching back must not be affected by listeners left behind by the
  // rejected waiter; a fresh navigation wait should still complete normally.
  await switchNavigationBrowser.switchPage(originPageId);
  const sameDocumentNavigation = switchNavigationBrowser.waitForNavigation({ timeoutMs: 2000 });
  await switchNavigationBrowser.evaluate("history.pushState({}, '', '#stage-3-3-cleanup')");
  await sameDocumentNavigation;
  assert.ok((await switchNavigationBrowser.url()).endsWith('#stage-3-3-cleanup'));
} finally {
  await switchNavigationBrowser.close();
}

// Closing an actively observed popup must settle its navigation waiter and
// restore the opener as the active, usable page.
const popupCloseBrowser = await AutoNavaBrowser.launch({ headless: true });
try {
  const openerPageId = popupCloseBrowser.activePageId();
  await popupCloseBrowser.setContent('<!doctype html><html><body><button id="open-popup" onclick="window.open(\'about:blank\', \'_blank\')">Open popup</button></body></html>');
  const popupPromise = popupCloseBrowser.waitForPopup({ timeoutMs: 5000 });
  await popupCloseBrowser.click({ type: 'id', value: 'open-popup' });
  const popup = await popupPromise;
  const popupNavigation = popupCloseBrowser.waitForNavigation({ timeoutMs: 5000 });
  const popupNavigationOutcome = popupNavigation.then(
    () => ({ status: 'resolved' }),
    error => ({ status: 'rejected', error })
  );
  await popupCloseBrowser.wait(100);
  await popupCloseBrowser.closePage(popup.targetId);
  const popupInterrupted = await popupNavigationOutcome;
  assert.equal(popupInterrupted.status, 'rejected',
    'closing a popup must reject navigation waits bound to that popup session');
  assert.match(popupInterrupted.error.message, /detached|changed/i);
  assert.equal(popupCloseBrowser.activePageId(), openerPageId);
  assert.equal(await popupCloseBrowser.url(), 'about:blank');
} finally {
  await popupCloseBrowser.close();
}

// Page transitions must wait for in-flight input and prevent new input from
// starting until the new CDP session is ready.
async function waitForCondition(check, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail(message);
}

async function createInputTransitionFixture() {
  const fixture = new AutoNavaBrowser();
  const commands = [];
  let blockAttach = false;
  let releaseAttach;
  let notifyAttachStarted;
  const attachStarted = new Promise(resolve => { notifyAttachStarted = resolve; });
  const attachGate = new Promise(resolve => { releaseAttach = resolve; });
  let inputCalls = 0;
  let transportClosed = false;
  let blockEvaluate = false;
  let releaseEvaluate;
  let notifyEvaluateStarted;
  const evaluateStarted = new Promise(resolve => { notifyEvaluateStarted = resolve; });
  const evaluateGate = new Promise(resolve => { releaseEvaluate = resolve; });
  const fakeCdp = {
    async send(method, params = {}, sessionId) {
      commands.push({ method, params, sessionId });
      if (method === 'Target.getTargets') {
        return { targetInfos: [
          { targetId: 'transition-page-a', type: 'page' },
          { targetId: 'transition-page-b', type: 'page' }
        ] };
      }
      if (method === 'Target.attachToTarget') {
        if (blockAttach) {
          blockAttach = false;
          notifyAttachStarted();
          await attachGate;
        }
        return { sessionId: 'transition-session-b' };
      }
      if (method === 'Runtime.evaluate') {
        if (blockEvaluate) {
          blockEvaluate = false;
          notifyEvaluateStarted();
          await evaluateGate;
        }
        return { result: { value: 1 } };
      }
      if (method === 'Target.closeTarget') return { success: true };
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: 'transition-frame-b', loaderId: 'transition-loader-b' } } };
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 22 };
      return {};
    },
    on() { return () => {}; },
    async close() { transportClosed = true; }
  };
  Object.defineProperty(fixture, 'cdp', { value: fakeCdp });
  fixture.sessionId = 'transition-session-a';
  fixture.targetId = 'transition-page-a';
  fixture.mainFrameId = 'transition-frame-a';
  fixture.mainFrameLoaderId = 'transition-loader-a';
  fixture.contextId = 11;
  fixture.initializeEngines = () => {};

  let releaseInput;
  let notifyInputStarted;
  const inputStarted = new Promise(resolve => { notifyInputStarted = resolve; });
  Object.defineProperty(fixture, 'input', { value: {
    click: async () => {
      inputCalls += 1;
      notifyInputStarted();
      await new Promise(resolve => { releaseInput = resolve; });
    }
  }, writable: true, configurable: true });
  return {
    fixture, commands, inputStarted, releaseInput: () => releaseInput(),
    inputCalls: () => inputCalls,
    transportClosed: () => transportClosed,
    blockNextAttach: () => { blockAttach = true; },
    attachStarted,
    releaseAttach: () => releaseAttach(),
    blockNextEvaluate: () => { blockEvaluate = true; },
    evaluateStarted,
    releaseEvaluate: () => releaseEvaluate()
  };
}

{
  const race = await createInputTransitionFixture();
  const click = race.fixture.click({ type: 'id', value: 'input-target' });
  await race.inputStarted;
  const switching = race.fixture.switchPage('transition-page-b');
  await waitForCondition(() => race.fixture.pageTransitionActive, 'switchPage did not acquire the transition lock');
  assert.equal(race.commands.some(command => command.method === 'Target.detachFromTarget'), false,
    'switchPage must not detach the current session while an input action is in flight');
  race.releaseInput();
  await click;
  await switching;
  assert.equal(race.commands.some(command => command.method === 'Target.detachFromTarget'), true,
    'switchPage should detach the old session after the input action settles');
  assert.equal(race.fixture.activePageId(), 'transition-page-b');
  await race.fixture.close();
}

{
  const race = await createInputTransitionFixture();
  const click = race.fixture.click({ type: 'id', value: 'input-target' });
  await race.inputStarted;
  const closing = race.fixture.closePage('transition-page-a');
  await waitForCondition(() => race.fixture.pageTransitionActive, 'closePage did not acquire the transition lock');
  assert.equal(race.commands.some(command => command.method === 'Target.closeTarget'), false,
    'closePage must not close the active target while an input action is in flight');
  race.releaseInput();
  await click;
  await closing;
  assert.ok(race.commands.some(command => command.method === 'Target.closeTarget'),
    'closePage should close the target after the input action settles');
  assert.equal(race.fixture.activePageId(), 'transition-page-b');
  await race.fixture.close();
}


{
  const race = await createInputTransitionFixture();
  race.blockNextAttach();
  const switching = race.fixture.switchPage('transition-page-b');
  await race.attachStarted;
  const click = race.fixture.click({ type: 'id', value: 'input-after-transition' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(race.inputCalls(), 0,
    'new input must remain queued while the page transition is active');
  race.releaseAttach();
  await switching;
  await race.inputStarted;
  assert.equal(race.inputCalls(), 1,
    'queued input should start once the new page session is active');
  race.releaseInput();
  await click;
  assert.equal(race.fixture.activePageId(), 'transition-page-b');
  await race.fixture.close();
}


{
  const race = await createInputTransitionFixture();
  const click = race.fixture.click({ type: 'id', value: 'input-before-shutdown' });
  await race.inputStarted;
  const shutdown = race.fixture.close();
  await waitForCondition(() => race.fixture.pageTransitionActive,
    'close() did not acquire the transition lock');
  assert.equal(race.transportClosed(), false,
    'browser shutdown must wait until the active input sequence has settled');
  race.releaseInput();
  await click;
  await shutdown;
  assert.equal(race.transportClosed(), true);
  await race.fixture.close();
}


// A page transition must wait for an already-running page-bound CDP operation.
{
  const race = await createInputTransitionFixture();
  race.blockNextEvaluate();
  const evaluating = race.fixture.evaluate('1');
  await race.evaluateStarted;
  const switching = race.fixture.switchPage('transition-page-b');
  await waitForCondition(() => race.fixture.pageTransitionActive,
    'switchPage did not acquire the transition lock while evaluate was active');
  assert.equal(race.commands.some(command => command.method === 'Target.detachFromTarget'), false,
    'switchPage must wait for the active evaluate operation');
  race.releaseEvaluate();
  assert.equal(await evaluating, 1);
  await switching;
  assert.equal(race.fixture.activePageId(), 'transition-page-b');
  await race.fixture.close();
}

// closePage() without an explicit target resolves the active page after queued transitions.
{
  const race = await createInputTransitionFixture();
  race.blockNextAttach();
  const switching = race.fixture.switchPage('transition-page-b');
  await race.attachStarted;
  const closing = race.fixture.closePage();
  race.releaseAttach();
  await switching;
  await closing;
  assert.ok(race.commands.some(command =>
    command.method === 'Target.closeTarget' && command.params.targetId === 'transition-page-b'),
  'closePage() should close the page active when its transition begins');
  assert.equal(race.fixture.activePageId(), 'transition-page-a');
  await race.fixture.close();
}

// A transition queued behind shutdown must reject instead of using the closed CDP transport.
{
  const race = await createInputTransitionFixture();
  const click = race.fixture.click({ type: 'id', value: 'input-before-queued-switch' });
  await race.inputStarted;
  const shutdown = race.fixture.close();
  await waitForCondition(() => race.fixture.pageTransitionActive,
    'close() did not acquire the transition lock');
  const queuedSwitch = race.fixture.switchPage('transition-page-b');
  race.releaseInput();
  await click;
  await shutdown;
  await assert.rejects(queuedSwitch, /AutoNava browser is closed/);
  await race.fixture.close();
}


 // An evaluate requested during Target.attachToTarget must wait until the
 // destination execution context and engines have been initialised.
{
  const race = await createInputTransitionFixture();
  race.blockNextAttach();
  const switching = race.fixture.switchPage('transition-page-b');
  await race.attachStarted;
  const evaluating = race.fixture.evaluate('1');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(race.commands.some(command => command.method === 'Runtime.evaluate'), false,
    'evaluate must not run while the destination page is only partially attached');
  race.releaseAttach();
  await switching;
  assert.equal(await evaluating, 1);
  const evaluateCommand = race.commands.find(command => command.method === 'Runtime.evaluate');
  assert.equal(evaluateCommand.sessionId, 'transition-session-b',
    'evaluate should use the fully activated destination session');
  await race.fixture.close();
}

console.log('AutoNava browser lifecycle regression tests: PASS');
