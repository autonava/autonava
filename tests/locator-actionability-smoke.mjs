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
    <button id="delayed-visible" style="display:none" onclick="document.querySelector('#result').textContent='visible-ready'">Delayed visible</button>
    <button id="delayed-enabled" disabled onclick="document.querySelector('#result').textContent='enabled-ready'">Delayed enabled</button>
    <button id="moving" style="position:relative;left:0;transition:left 350ms linear" onclick="document.querySelector('#result').textContent='moving-ready'">Moving target</button>
    <div id="overlay" style="position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.01)"></div>
    <input id="editable" value="before">
    <input id="readonly" value="locked" readonly>
    <input id="disabled-input" value="locked" disabled>
    <input id="hidden-input" style="display:none">
    <div id="not-editable">Static content</div>
    <output id="result"></output>
  </body></html>`);

  const shortWait = { timeoutMs: 150 };
  await assert.rejects(browser.click({ type: 'id', value: 'hidden' }, shortWait), /Timed out.*not visible/i);
  await assert.rejects(browser.click({ type: 'id', value: 'disabled' }, shortWait), /Timed out.*disabled/i);
  await assert.rejects(browser.click({ type: 'id', value: 'aria-disabled' }, shortWait), /Timed out.*disabled/i);
  await assert.rejects(browser.click({ type: 'id', value: 'covered' }, shortWait), /Timed out.*obscured/i);
  await assert.rejects(browser.type({ type: 'id', value: 'readonly' }, 'nope', shortWait), /Timed out.*read-only/i);
  await assert.rejects(browser.clear({ type: 'id', value: 'readonly' }, shortWait), /Timed out.*read-only/i);
  await assert.rejects(browser.type({ type: 'id', value: 'disabled-input' }, 'nope', shortWait), /Timed out.*disabled/i);
  await assert.rejects(browser.type({ type: 'id', value: 'hidden-input' }, 'nope', shortWait), /Timed out.*not visible/i);
  await assert.rejects(browser.type({ type: 'id', value: 'not-editable' }, 'nope'), /not an editable/i);
  await browser.evaluate("document.querySelector('#overlay').remove()");

  // A target that becomes visible/enabled should be acted on within the configured deadline.
  await browser.evaluate("setTimeout(() => { document.querySelector('#delayed-visible').style.display = 'inline-block'; }, 120)");
  await browser.click({ type: 'id', value: 'delayed-visible' }, { timeoutMs: 1500 });
  assert.equal(await browser.evaluate("document.querySelector('#result').textContent"), 'visible-ready');
  await browser.evaluate("setTimeout(() => { document.querySelector('#delayed-enabled').disabled = false; }, 120)");
  await browser.click({ type: 'id', value: 'delayed-enabled' }, { timeoutMs: 1500 });
  assert.equal(await browser.evaluate("document.querySelector('#result').textContent"), 'enabled-ready');

  // An overlay that clears shortly after the click is armed must be retried only before dispatch.
  await browser.evaluate("(() => { const overlay=document.createElement('div'); overlay.id='temporary-overlay'; Object.assign(overlay.style,{position:'fixed',inset:'0',zIndex:'9999',background:'rgba(0,0,0,.01)'}); document.body.append(overlay); setTimeout(() => overlay.remove(), 120); })()");
  await browser.click({ type: 'id', value: 'visible' }, { timeoutMs: 1500 });

  // A sticky header occupying the click point must be treated as an interceptor.
  await browser.evaluate(`(() => {
    const container = document.createElement('div');
    container.id = 'sticky-container';
    Object.assign(container.style, { height: '200px', overflow: 'auto', position: 'relative' });
    const header = document.createElement('header');
    header.id = 'sticky-header';
    Object.assign(header.style, { position: 'sticky', top: '0', height: '150px', zIndex: '9999', background: 'rgba(0,0,0,.01)' });
    const spacer = document.createElement('div');
    spacer.id = 'sticky-spacer';
    spacer.style.height = '800px';
    const target = document.createElement('button');
    target.id = 'sticky-covered';
    target.textContent = 'Under sticky header';
    const trailingSpace = document.createElement('div');
    trailingSpace.style.height = '800px';
    container.append(header, spacer, target, trailingSpace);
    document.body.append(container);
  })()`);
  const stickyDiagnostics = await browser.evaluate(`(() => {
    const header = document.querySelector('#sticky-header');
    const target = document.querySelector('#sticky-covered');
    const h = header.getBoundingClientRect();
    const t = target.getBoundingClientRect();
    const x = t.left + t.width / 2, y = t.top + t.height / 2;
    return { header: { top: h.top, bottom: h.bottom }, target: { top: t.top, bottom: t.bottom, centerY: y }, hit: document.elementFromPoint(x, y)?.id, scrollTop: document.querySelector('#sticky-container').scrollTop };
  })()`);
  console.log('Sticky header hit-test diagnostics:', JSON.stringify(stickyDiagnostics));
  await assert.rejects(
    browser.click({ type: 'id', value: 'sticky-covered' }, { timeoutMs: 150 }),
    /Timed out.*obscured/i
  );
  await browser.evaluate("document.querySelector('#sticky-container')?.remove()");

  // Native typing inserts at the current caret; place it at the end for this append assertion.
  await browser.evaluate("(() => { const input = document.querySelector('#editable'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); })()");
  await browser.type({ type: 'id', value: 'editable' }, ' after');
  assert.equal(await browser.evaluate("document.querySelector('#editable').value"), 'before after');
  await browser.clear({ type: 'id', value: 'editable' });
  assert.equal(await browser.evaluate("document.querySelector('#editable').value"), '');

  await browser.evaluate(`document.querySelector('body').insertAdjacentHTML('beforeend', '<div id="editable-content" contenteditable>content to clear</div>')`);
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

  // Geometry must settle before pointer dispatch.
  await browser.evaluate("document.querySelector('#moving').style.left = '120px'");
  await browser.click({ type: 'id', value: 'moving' }, { timeoutMs: 2000 });
  assert.equal(await browser.evaluate("document.querySelector('#result').textContent"), 'moving-ready');

  // A locator must resolve a replacement node rather than retain stale DOM identity.
  await browser.evaluate("(() => { const b=document.createElement('button'); b.id='replaceable'; b.onclick=()=>document.querySelector('#result').textContent='replacement-clicked'; document.body.append(b); })()");
  await browser.evaluate("(() => { const old=document.querySelector('#replaceable'); const replacement=old.cloneNode(true); replacement.textContent='Replacement'; replacement.onclick=()=>document.querySelector('#result').textContent='replacement-clicked'; old.replaceWith(replacement); })()");
  await browser.click({ type: 'id', value: 'replaceable' });
  assert.equal(await browser.evaluate("document.querySelector('#result').textContent"), 'replacement-clicked');

  // Once pointer dispatch begins, a transport error must not replay the click.
  const cdp = browser.cdp;
  const originalSend = cdp.send.bind(cdp);
  let pressedEvents = 0;
  cdp.send = async (method, params, sessionId, timeoutMs) => {
    if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
      pressedEvents += 1;
      throw new Error('Injected pointer dispatch failure');
    }
    return originalSend(method, params, sessionId, timeoutMs);
  };
  try {
    await assert.rejects(browser.click({ type: 'id', value: 'replaceable' }), /Injected pointer dispatch failure/);
    assert.equal(pressedEvents, 1, 'click must not be replayed after pointer dispatch starts');
  } finally {
    cdp.send = originalSend;
  }

  await browser.evaluate("document.querySelector('#visible').remove()");
  await assert.rejects(browser.click({ type: 'id', value: 'visible' }), /Element not found/i);

  console.log('AutoNava locator actionability regression tests: PASS');
} finally {
  await browser.close();
}
