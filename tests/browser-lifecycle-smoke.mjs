import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

// Browser operations should remain usable when a pending locator wait spans
// tab creation/switching and the original page's DOM changes.
const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const firstPageId = browser.activePageId();
  await browser.setContent('<!doctype html><html><body><h1>First page</h1></body></html>');

  const pendingLocator = browser.waitForVisible(
    { type: 'id', value: 'lifecycle-ready' },
    5000
  );

  const secondPageId = await browser.newPage('about:blank');
  await browser.setContent('<!doctype html><html><body><h1>Second page</h1></body></html>');
  assert.equal(await browser.getText({ type: 'css', value: 'h1' }), 'Second page');

  await browser.switchPage(firstPageId);
  await browser.setContent('<!doctype html><html><body><h1 id="lifecycle-ready">Ready after tab switch</h1></body></html>');
  await pendingLocator;
  assert.equal(await browser.getText({ type: 'id', value: 'lifecycle-ready' }), 'Ready after tab switch');

  // A document navigation must refresh the active execution context so DOM
  // operations after navigation do not use a destroyed context.
  const destination = 'data:text/html,<title>Lifecycle%20Navigation</title><h1 id="after-navigation">Navigation complete</h1>';
  const navigation = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 5000 });
  await browser.open(destination);
  await navigation;
  assert.equal(await browser.url(), destination);
  assert.equal(await browser.getText({ type: 'id', value: 'after-navigation' }), 'Navigation complete');

  // Closing a non-active tab must not disturb the active page/session.
  await browser.closePage(secondPageId);
  assert.equal(browser.activePageId(), firstPageId);
  assert.equal(await browser.getText({ type: 'id', value: 'after-navigation' }), 'Navigation complete');

  console.log('AutoNava browser lifecycle regression tests: PASS');
} finally {
  await browser.close();
}

// close() is intentionally idempotent, including repeated cleanup calls.
const closeBrowser = await AutoNavaBrowser.launch({ headless: true });
await closeBrowser.close();
await closeBrowser.close();

// A failed startup must reject cleanly instead of returning a half-initialized
// browser instance. ChromiumLauncher owns process/profile cleanup on this path.
await assert.rejects(
  () => AutoNavaBrowser.launch({
    executablePath: 'autonava-intentionally-missing-chromium-binary',
    startupTimeoutMs: 1000
  }),
  /Could not start Chromium/
);

console.log('AutoNava browser close and failed-startup regressions: PASS');
