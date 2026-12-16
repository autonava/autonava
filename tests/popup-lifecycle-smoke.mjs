import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const openerId = browser.activePageId();

  await browser.setContent(`<!doctype html>
    <html><body>
      <a id="open-popup-one" href="about:blank" target="_blank">Popup one</a>
      <a id="open-popup-two" href="about:blank" target="_blank">Popup two</a>
      <a id="open-noopener" href="about:blank" target="_blank" rel="noopener">No-opener popup</a>
    </body></html>`);

  // Two popups from the same opener must be detected independently, while
  // the first popup remains open.
  const firstPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup-one' });
  const firstPopup = await firstPromise;

  assert.equal(firstPopup.type, 'page');
  assert.equal(firstPopup.openerId, openerId);
  assert.equal(browser.activePageId(), firstPopup.targetId);

  await browser.switchPage(openerId);
  const secondPromise = browser.waitForPopup({ timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'open-popup-two' });
  const secondPopup = await secondPromise;

  assert.equal(secondPopup.type, 'page');
  assert.equal(secondPopup.openerId, openerId);
  assert.notEqual(secondPopup.targetId, firstPopup.targetId);
  assert.equal(browser.activePageId(), secondPopup.targetId);

  const openPages = await browser.listPages();
  assert.ok(openPages.some(page => page.targetId === firstPopup.targetId));
  assert.ok(openPages.some(page => page.targetId === secondPopup.targetId));

  // rel="noopener" deliberately removes the opener relationship. AutoNava
  // must still detect the newly-created page while the wait is armed.
  await browser.switchPage(openerId);
  const noOpenerPromise = browser.waitForPopup({ timeoutMs: 5000, switchTo: false });
  await browser.click({ type: 'id', value: 'open-noopener' });
  const noOpenerPopup = await noOpenerPromise;

  assert.equal(noOpenerPopup.type, 'page');
  assert.notEqual(noOpenerPopup.targetId, firstPopup.targetId);
  assert.notEqual(noOpenerPopup.targetId, secondPopup.targetId);
  assert.equal(browser.activePageId(), openerId, 'switchTo:false must preserve the active opener');

  // CDP may retain openerId as target metadata even when rel="noopener"
  // severs the page's Window.opener reference. Verify the web-platform
  // behavior from inside the popup instead of inferring it from targetInfo.
  await browser.switchPage(noOpenerPopup.targetId);
  assert.equal(await browser.evaluate<boolean>('window.opener === null'), true,
    'noopener popup must not have an accessible window.opener');
  await browser.switchPage(openerId);

  // Close the no-opener and second popup while the opener is active. The first
  // popup remains as the only page that can be adopted after the opener closes.
  await browser.closePage(noOpenerPopup.targetId);
  await browser.closePage(secondPopup.targetId);
  const beforeClosingOpener = await browser.listPages();
  assert.ok(beforeClosingOpener.some(page => page.targetId === openerId));
  assert.ok(beforeClosingOpener.some(page => page.targetId === firstPopup.targetId));

  // Closing the active opener must leave the surviving popup usable and make
  // it AutoNava's new active page.
  await browser.closePage(openerId);
  assert.equal(browser.activePageId(), firstPopup.targetId);
  const afterClosingOpener = await browser.listPages();
  assert.ok(!afterClosingOpener.some(page => page.targetId === openerId));
  assert.ok(afterClosingOpener.some(page => page.targetId === firstPopup.targetId));

  await browser.setContent('<!doctype html><html><body><h1 id="survivor">Popup survived opener</h1></body></html>');
  assert.equal(await browser.getText({ type: 'id', value: 'survivor' }), 'Popup survived opener');

  console.log('AutoNava popup lifecycle regression tests: PASS');
} finally {
  await browser.close();
}
