import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent('<!doctype html><html><body><a id="navigate">Navigate</a></body></html>');
  const destinationHtml = '<!doctype html><html><head><title>Navigation ready</title></head><body><h1 id="ready">Data URL navigation completed</h1></body></html>';
  const destination = `data:text/html,${encodeURIComponent(destinationHtml)}`;
  await browser.evaluate(`document.querySelector('#navigate').href = ${JSON.stringify(destination)};`);

  console.log('[wait-nav-debug] before', {
    sessionId: browser.sessionId, frameId: browser.mainFrameId,
    loaderId: browser.mainFrameLoaderId,
    tree: await browser.cdp.send('Page.getFrameTree', {}, browser.sessionId)
  });
  const navigation = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'navigate' });
  console.log('[wait-nav-debug] after-click', {
    url: await browser.url(),
    frameId: browser.mainFrameId,
    loaderId: browser.mainFrameLoaderId,
    tree: await browser.cdp.send('Page.getFrameTree', {}, browser.sessionId),
    ready: await browser.cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }, browser.sessionId)
  });
  await navigation;

  assert.equal(await browser.url(), destination);
  assert.equal(await browser.getText({ type: 'id', value: 'ready' }), 'Data URL navigation completed');
  console.log('AutoNava waitForNavigation smoke tests: PASS');

  // Same-document navigation should resolve without waiting for a new loader.
  const sameDocument = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 2000 });
  await browser.evaluate("history.pushState({}, '', '#route-change')");
  await sameDocument;
  assert.ok((await browser.url()).endsWith('#route-change'));
} finally {
  await browser.close();
}
