import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  const initialPages = await browser.listPages();
  assert.ok(initialPages.length >= 1, 'Chromium should start with at least one page');
  const firstPageId = browser.activePageId();
  assert.ok(initialPages.some(page => page.targetId === firstPageId));

  const secondPageId = await browser.newPage('about:blank');
  assert.notEqual(secondPageId, firstPageId);
  assert.equal(browser.activePageId(), secondPageId);
  assert.ok((await browser.listPages()).some(page => page.targetId === secondPageId));

  await browser.setContent('<!doctype html><html><body><h1 id="tab-title">Second tab</h1></body></html>');
  assert.equal(await browser.getText({ type: 'id', value: 'tab-title' }), 'Second tab');

  await browser.switchPage(firstPageId);
  assert.equal(browser.activePageId(), firstPageId);
  assert.equal(await browser.url(), 'about:blank');

  await browser.switchPage(secondPageId);
  assert.equal(await browser.getText({ type: 'id', value: 'tab-title' }), 'Second tab');

  await browser.closePage(secondPageId);
  assert.equal(browser.activePageId(), firstPageId);
  assert.ok(!(await browser.listPages()).some(page => page.targetId === secondPageId));

  // Closing the last active tab must first create a replacement, preventing
  // Chromium from exiting and leaving AutoNava disconnected.
  await browser.closePage(firstPageId);
  assert.notEqual(browser.activePageId(), firstPageId);
  assert.equal(await browser.url(), 'about:blank');
  assert.ok((await browser.listPages()).some(page => page.targetId === browser.activePageId()));

  console.log('AutoNava tab management smoke tests: PASS');
} finally {
  await browser.close();
}
