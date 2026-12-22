import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button id="save-primary">Save</button>
    <button id="save-secondary">Save another</button>
    <button id="unique-action" data-testid="unique-action">Run action</button>
    <label for="email">Email address</label>
    <input id="email" name="email" placeholder="Enter email" data-qa="email-field">
    <label for="consent">Accept terms</label><input id="consent" type="checkbox">
    <button id="aria-action" aria-label="Archive record">Archive</button>
    <span id="account-label">Account identifier</span><input id="account" aria-labelledby="account-label">
    <output id="result"></output>
  </body></html>`);

  const resolution = await browser.resolveLocator([
    { locator: { type: 'css', value: 'button' }, priority: 100, label: 'preferred but ambiguous' },
    { locator: { type: 'id', value: 'unique-action' }, priority: 80, label: 'stable id fallback' }
  ]);
  assert.deepEqual(resolution.locator, { type: 'id', value: 'unique-action' });
  assert.equal(resolution.attempts.length, 2);
  assert.equal(resolution.attempts[0]?.status, 'ambiguous');
  assert.equal(resolution.attempts[0]?.count, 4);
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


  // Accessible role/name strategy: native and explicit accessible names.
  const roleButton = await browser.find({ type: 'role', role: 'button', name: 'Archive record' });
  assert.equal(roleButton.length, 1);
  await browser.click({ type: 'role', role: 'button', name: 'Archive record' });

  const roleTextbox = await browser.find({ type: 'role', role: 'textbox', name: 'Email address' });
  assert.equal(roleTextbox.length, 1);
  await browser.type({ type: 'role', role: 'textbox', name: 'Email address' }, 'qa@example.com');
  assert.equal(await browser.evaluate("document.querySelector('#email').value"), 'qa@example.com');

  // Role matching is exact by default; substring matching is opt-in.
  assert.equal((await browser.find({ type: 'role', role: 'button', name: 'Save' })).length, 1);
  assert.equal((await browser.find({ type: 'role', role: 'button', name: 'Save', exact: false })).length, 2);
  await browser.setChecked({ type: 'role', role: 'checkbox', name: 'Accept terms' }, true);
  assert.equal(await browser.evaluate("document.querySelector('#consent').checked"), true);

  // Attribute, ARIA-label and placeholder strategies.
  assert.equal((await browser.find({ type: 'attribute', name: 'data-qa', value: 'email-field' })).length, 1);
  assert.equal((await browser.find({ type: 'aria-label', value: 'Archive record' })).length, 1);
  assert.equal((await browser.find({ type: 'placeholder', value: 'Enter email' })).length, 1);
  assert.equal((await browser.find({ type: 'role', role: 'textbox', name: 'Account identifier' })).length, 1,
    'aria-labelledby references should contribute to the supported accessible-name approximation');

  // Shadow DOM traversal must find nested elements without crossing closed roots.
  await browser.evaluate(`(() => {
    const host = document.createElement('div');
    host.id = 'shadow-host';
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<button id="shadow-save">Shadow Save</button><span>Shadow status</span>';
    root.querySelector('button').addEventListener('click', () => { root.querySelector('span').textContent = 'Shadow clicked'; });
  })()`);
  assert.equal((await browser.find({ type: 'deep-css', value: '#shadow-save' })).length, 1);
  assert.equal((await browser.find({ type: 'deep-text', value: 'Shadow status' })).length, 1);
  await browser.click({ type: 'deep-css', value: '#shadow-save' });
  assert.equal(await browser.evaluate("document.querySelector('#shadow-host').shadowRoot.querySelector('span').textContent"), 'Shadow clicked');

  // Closed Shadow DOM is intentionally unsupported because page scripts cannot traverse its root.
  await browser.evaluate(`(() => {
    const host = document.createElement('div');
    host.id = 'closed-shadow-host';
    document.body.append(host);
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<button id="closed-shadow-action">Closed action</button>';
  })()`);
  assert.equal((await browser.find({ type: 'deep-css', value: '#closed-shadow-action' })).length, 0);
  await assert.rejects(browser.click({ type: 'deep-css', value: '#closed-shadow-action' }), /Element not found/i);

  console.log('AutoNava Locator Engine 2.0 smoke tests: PASS');
} finally {
  await browser.close();
}
