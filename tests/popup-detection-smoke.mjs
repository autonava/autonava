import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const openerId = browser.activePageId();
  await browser.setContent(`<!doctype html><html><body>
    <a id="open-popup" href="about:blank" target="_blank">Open popup</a>
  </body></html>`);

  // A popup wait must be armed before the click that creates the new page.
  const beforeClickPages = await browser.listPages();
  const targetEventOff = browser.cdp.on('Target.targetCreated', params => {
    console.log('DEBUG Target.targetCreated:', JSON.stringify(params));
  });
  const targetChangedOff = browser.cdp.on('Target.targetInfoChanged', params => {
    console.log('DEBUG Target.targetInfoChanged:', JSON.stringify(params));
  });
  console.log('STEP 1: before first wait');
  const popupPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup' });
  const popup = await popupPromise;
  console.log('STEP 2: first popup wait resolved', popup.targetId);
  targetEventOff();
  targetChangedOff();

  assert.ok(popup.targetId, 'Popup should expose a target ID');
  assert.equal(popup.type, 'page');
  assert.equal(popup.openerId, openerId);
  assert.equal(browser.activePageId(), popup.targetId, 'Popup should become the active page by default');

  await browser.setContent('<!doctype html><html><body><h1 id="popup-title">Popup adopted</h1></body></html>');
  console.log('STEP 3: popup content set');
  assert.equal(await browser.getText({ type: 'id', value: 'popup-title' }), 'Popup adopted');

  await browser.switchPage(openerId);
  console.log('STEP 4: switched to opener', browser.activePageId());
  assert.equal(browser.activePageId(), openerId);

  // Observation without adopting should leave the active tab unchanged.
  console.log('STEP 5: before passive wait');
  const passivePopupPromise = browser.waitForPopup({ timeoutMs: 5000, switchTo: false });
  await browser.click({ type: 'id', value: 'open-popup' });
  const passivePopup = await passivePopupPromise;
  console.log('STEP 6: passive popup wait resolved', passivePopup.targetId);
  assert.notEqual(passivePopup.targetId, popup.targetId);
  assert.equal(browser.activePageId(), openerId);

  await browser.switchPage(passivePopup.targetId);
  assert.equal(browser.activePageId(), passivePopup.targetId);
  await browser.closePage(passivePopup.targetId);
  assert.equal(browser.activePageId(), openerId);

  // Failed waits must unregister listeners and allow a subsequent wait.
  console.log('STEP 7: before expected timeout');
  await assert.rejects(
    browser.waitForPopup({ timeoutMs: 50 }),
    /Timed out waiting for a popup/
  );
  console.log('STEP 8: before third popup wait');
  const nextPopupPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup' });
  const nextPopup = await nextPopupPromise;
  console.log('STEP 9: third popup wait resolved', nextPopup.targetId);
  assert.equal(browser.activePageId(), nextPopup.targetId);

  console.log('AutoNava popup detection smoke tests: PASS');
} finally {
  await browser.close();
}
