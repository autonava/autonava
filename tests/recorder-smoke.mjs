import assert from 'node:assert/strict';
import { AutoNavaBrowser } from '../dist/src/index.js';
const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.open('about:blank');
  await browser.setContent(`<!doctype html><html><head><title>AutoNava recorder test</title></head><body><label for="fullName">Full name</label><input id="fullName" name="fullName" placeholder="Enter your name" data-testid="full-name"><label for="password">Password</label><input id="password" name="password" type="password" value="never-export-this"><button id="save" type="button" data-testid="save-action">Save</button></body></html>`);
  await browser.startRecording();
  await browser.type({ type: 'id', value: 'fullName' }, 'AutoNava User');
  await browser.type({ type: 'id', value: 'password' }, 'secret-value');
  await browser.click({ type: 'id', value: 'save' });
  const steps = await browser.stopRecording();
  assert.ok(steps.some(step => step.action === 'fill' && step.value === 'AutoNava User'));
  assert.ok(steps.some(step => step.action === 'click' && step.locator?.unique));
  const captured = await browser.inspectElement({ type: 'testid', value: 'save-action' });
  assert.equal(captured.locatorCandidates.find(candidate => candidate.strategy === 'testid')?.value, 'save-action');
  assert.ok(steps.some(step => step.action === 'fill' && step.sensitive === true));
  assert.ok(!JSON.stringify(steps).includes('secret-value'));
  assert.ok(!JSON.stringify(steps).includes('never-export-this'));
  browser.clearRecording();
  assert.equal(browser.getRecordedSteps().length, 0);
  console.log('AutoNava recorder smoke tests: PASS');
} finally { await browser.close(); }
