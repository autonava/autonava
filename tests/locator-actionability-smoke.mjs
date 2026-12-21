import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button id="visible">Visible action</button>
    <button id="hidden" style="display:none">Hidden action</button>
    <button id="disabled" disabled>Disabled action</button>
    <div id="aria-disabled" role="button" aria-disabled="true">Unavailable action</div>
    <button id="covered">Covered action</button>
    <div id="overlay" style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.01)"></div>
    <input id="editable" value="before">
    <input id="readonly" value="locked" readonly>
    <input id="disabled-input" value="locked" disabled>
    <input id="hidden-input" style="display:none">
    <div id="not-editable">Static content</div>
    <output id="result"></output>
  </body></html>`);

  await assert.rejects(browser.click({ type: 'id', value: 'hidden' }), /not visible/i);
  await assert.rejects(browser.click({ type: 'id', value: 'disabled' }), /disabled/i);
  await assert.rejects(browser.click({ type: 'id', value: 'aria-disabled' }), /disabled/i);
  await assert.rejects(browser.click({ type: 'id', value: 'covered' }), /obscured/i);
  await assert.rejects(browser.type({ type: 'id', value: 'readonly' }, 'nope'), /read-only/i);
  await assert.rejects(browser.clear({ type: 'id', value: 'readonly' }), /read-only/i);
  await assert.rejects(browser.type({ type: 'id', value: 'disabled-input' }, 'nope'), /disabled/i);
  await assert.rejects(browser.type({ type: 'id', value: 'hidden-input' }, 'nope'), /not visible/i);
  await assert.rejects(browser.type({ type: 'id', value: 'not-editable' }, 'nope'), /not an editable/i);

  await browser.evaluate("document.querySelector('#overlay').remove()");
  await browser.click({ type: 'id', value: 'visible' });
  // Native typing inserts at the current caret; place it at the end for this append assertion.
  await browser.evaluate("(() => { const input = document.querySelector('#editable'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); })()");
  await browser.type({ type: 'id', value: 'editable' }, ' after');
  assert.equal(await browser.evaluate("document.querySelector('#editable').value"), 'before after');
  await browser.clear({ type: 'id', value: 'editable' });
  assert.equal(await browser.evaluate("document.querySelector('#editable').value"), '');

  await browser.evaluate("document.querySelector('body').insertAdjacentHTML('beforeend', '<div id=\\"editable-content\\" contenteditable>content to clear</div>')");
  await browser.clear({ type: 'id', value: 'editable-content' });
  assert.equal(await browser.evaluate("document.querySelector('#editable-content').textContent"), '');

  await browser.evaluate(`(() => {
    const host = document.createElement('div');
    host.id = 'action-shadow-host';
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<button id="shadow-action">Shadow action</button>';
  })()`);
  await browser.click({ type: 'deep-css', value: '#shadow-action' });

  await browser.evaluate("document.querySelector('#visible').remove()");
  await assert.rejects(browser.click({ type: 'id', value: 'visible' }), /Element not found/i);

  console.log('AutoNava locator actionability regression tests: PASS');
} finally {
  await browser.close();
}
