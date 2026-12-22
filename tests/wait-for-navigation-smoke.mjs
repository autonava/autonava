import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { AutoNavaBrowser } from '../dist/src/index.js';

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end('<!doctype html><html><head><title>Navigation ready</title></head><body><h1 id="ready">HTTP navigation completed</h1></body></html>');
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Unable to determine local test server port');
const destination = `http://127.0.0.1:${address.port}/destination`;

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body><a id="navigate" href="${destination}">Navigate</a></body></html>`);

  const navigation = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 5000 });
  await browser.click({ type: 'id', value: 'navigate' });
  await navigation;

  assert.equal(await browser.url(), destination);
  assert.equal(await browser.getText({ type: 'id', value: 'ready' }), 'HTTP navigation completed');
  console.log('AutoNava waitForNavigation smoke tests: PASS');

  // Same-document navigation should resolve without waiting for a new loader.
  const sameDocument = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 2000 });
  await browser.evaluate("history.pushState({}, '', '#route-change')");
  await sameDocument;
  assert.ok((await browser.url()).endsWith('#route-change'));

  // A reload destroys the prior execution context. The next page operation
  // must use a freshly-created isolated world and rebuilt page engines.
  const reload = browser.waitForNavigation({ waitUntil: 'load', timeoutMs: 5000 });
  await browser.evaluate('location.reload()');
  await reload;
  assert.equal(await browser.getText({ type: 'id', value: 'ready' }), 'HTTP navigation completed',
    'page-bound locators must work after a full document reload');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
