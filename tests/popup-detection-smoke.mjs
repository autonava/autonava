import assert from 'node:assert/strict';
import { AutoNavaBrowser, AutoNavaNavigationError } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const openerId = browser.activePageId();
  await browser.setContent(`<!doctype html><html><body>
    <a id="open-popup" href="about:blank" target="_blank">Open popup</a>
  </body></html>`);

  // A popup wait must be armed before the click that creates the new page.
  const beforeClickPages = await browser.listPages();
  const popupPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup' });
  const popup = await popupPromise;

  assert.ok(popup.targetId, 'Popup should expose a target ID');
  assert.equal(popup.type, 'page');
  assert.equal(popup.openerId, openerId);
  assert.equal(browser.activePageId(), popup.targetId, 'Popup should become the active page by default');

  await browser.setContent('<!doctype html><html><body><h1 id="popup-title">Popup adopted</h1></body></html>');
  assert.equal(await browser.getText({ type: 'id', value: 'popup-title' }), 'Popup adopted');

  await browser.switchPage(openerId);
  assert.equal(browser.activePageId(), openerId);

  // Observation without adopting should leave the active tab unchanged.
  const passivePopupPromise = browser.waitForPopup({ timeoutMs: 5000, switchTo: false });
  await browser.click({ type: 'id', value: 'open-popup' });
  const passivePopup = await passivePopupPromise;
  assert.notEqual(passivePopup.targetId, popup.targetId);
  assert.equal(browser.activePageId(), openerId);

  await browser.switchPage(passivePopup.targetId);
  assert.equal(browser.activePageId(), passivePopup.targetId);
  await browser.closePage(passivePopup.targetId);
  assert.equal(browser.activePageId(), openerId);

  // Failed waits must unregister listeners and allow a subsequent wait.
  await assert.rejects(
    browser.waitForPopup({ timeoutMs: 50 }),
    /Timed out waiting for a popup/
  );
  const nextPopupPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup' });
  const nextPopup = await nextPopupPromise;
  assert.equal(browser.activePageId(), nextPopup.targetId);

  // A new page with no opener must not be mistaken for this popup by default.
  await browser.switchPage(openerId);
  const unrelatedWait = browser.waitForPopup({ timeoutMs: 250, switchTo: false });
  const unrelatedRejection = assert.rejects(
    unrelatedWait,
    error => error instanceof AutoNavaNavigationError && error.code === 'AUTONAVA_NAVIGATION' && error.details.operation === 'waitForPopup'
  );
  const unrelatedPageId = await browser.newPage('about:blank');
  await unrelatedRejection;
  await browser.closePage(unrelatedPageId);
  await browser.switchPage(openerId);

  console.log('AutoNava popup detection smoke tests: PASS');
} finally {
  await browser.close();
}
