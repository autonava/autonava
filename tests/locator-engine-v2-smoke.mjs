import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button id="save-primary">Save</button>
    <button id="save-secondary">Save another</button>
    <button id="unique-action" data-testid="unique-action">Run action</button>
    <output id="result"></output>
  </body></html>`);

  const resolution = await browser.resolveLocator([
    { locator: { type: 'css', value: 'button' }, priority: 100, label: 'preferred but ambiguous' },
    { locator: { type: 'id', value: 'unique-action' }, priority: 80, label: 'stable id fallback' }
  ]);
  assert.deepEqual(resolution.locator, { type: 'id', value: 'unique-action' });
  assert.equal(resolution.attempts.length, 2);
  assert.equal(resolution.attempts[0]?.status, 'ambiguous');
  assert.equal(resolution.attempts[0]?.count, 3);
  assert.equal(resolution.attempts[1]?.status, 'unique');
  assert.equal(resolution.selectedIndex, 1);

  const clicked = await browser.clickWithFallback([
    { locator: { type: 'testid', value: 'missing' }, priority: 100, label: 'test id' },
    { locator: { type: 'id', value: 'unique-action' }, priority: 50, label: 'id fallback' }
  ]);
  assert.equal(clicked.locator.type, 'id');
  assert.equal(await browser.getText({ type: 'id', value: 'unique-action' }), 'Run action');

  await assert.rejects(
    browser.resolveLocator([
      { locator: { type: 'css', value: 'button' }, label: 'ambiguous selector' },
      { locator: { type: 'testid', value: 'not-present' }, label: 'missing test id' }
    ]),
    /Unable to resolve a unique element.*ambiguous selector.*ambiguous.*missing test id.*not-found/
  );

  console.log('AutoNava Locator Engine 2.0 smoke tests: PASS');
} finally {
  await browser.close();
}
