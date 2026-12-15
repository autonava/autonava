import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';
const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body><h1 id="status">Ready</h1><button id="delayed">Continue</button><auto-widget></auto-widget></body></html>`);
  await browser.evaluate(`(() => { const root=document.querySelector('auto-widget').attachShadow({mode:'open'}); root.innerHTML='<label for="inside">Search in component</label><input id="inside"><button class="go">Run shadow action</button>'; })()`);
  await browser.waitForVisible({type:'id',value:'status'});
  await browser.waitForText({type:'id',value:'status'},'Ready');
  await browser.waitForEnabled({type:'id',value:'delayed'},3000);
  await browser.waitForUrl('about:blank');
  const globalUrlPattern = /about:blank/g;
  await browser.waitForUrl(globalUrlPattern, 50);
  await browser.waitForUrl(globalUrlPattern, 50);
  const stickyUrlPattern = /about:blank/y;
  await browser.waitForUrl(stickyUrlPattern, 50);
  await browser.waitForUrl(stickyUrlPattern, 50);
  assert.equal(globalUrlPattern.lastIndex, 0, 'waitForUrl must not mutate a caller-owned RegExp');
  assert.equal(stickyUrlPattern.lastIndex, 0, 'waitForUrl must not mutate a caller-owned sticky RegExp');
  const shadowButton = await browser.find({type:'deep-css',value:'button.go'});
  assert.equal(shadowButton.length,1);
  assert.equal(shadowButton[0].tagName,'button');
  await browser.type({type:'deep-css',value:'input#inside'},'AutoNava');

  // SPA route changes are same-document navigations and should be observable
  // without waiting for a full document load.
  const firstSpaNavigation = browser.waitForNavigation({ waitUntil: 'commit', timeoutMs: 2000 });
  await browser.evaluate(`history.pushState({ source: 'autonava-test' }, '', '#autonava-route-one')`);
  await firstSpaNavigation;
  assert.equal(new URL(await browser.url()).hash, '#autonava-route-one');

  // A timeout must remove its listeners so later navigations can still be observed.
  await assert.rejects(
    browser.waitForNavigation({ waitUntil: 'commit', timeoutMs: 50 }),
    /Timed out waiting for main-frame navigation/
  );
  const secondSpaNavigation = browser.waitForNavigation({ waitUntil: 'commit', timeoutMs: 2000 });
  await browser.evaluate(`history.pushState({ source: 'autonava-test' }, '', '#autonava-route-two')`);
  await secondSpaNavigation;
  assert.equal(new URL(await browser.url()).hash, '#autonava-route-two');

  console.log('AutoNava v0.6 navigation and DOM smoke tests: PASS');
} finally { await browser.close(); }
