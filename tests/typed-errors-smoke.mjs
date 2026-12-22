import assert from 'node:assert/strict';
import {
  AutoNavaBrowser,
  AutoNavaActionabilityError,
  AutoNavaBrowserClosedError,
  AutoNavaError,
  AutoNavaEvaluationError,
  AutoNavaProtocolError,
  AutoNavaStrictLocatorError,
  AutoNavaTargetClosedError,
  AutoNavaTimeoutError,
  AutoNavaValidationError
} from '../dist/src/index.js';
import { CdpClient } from '../dist/src/cdp/CdpClient.js';
import { InputEngine } from '../dist/src/input/InputEngine.js';

const browser = await AutoNavaBrowser.launch({ headless: true });
try {
  await browser.setContent(`<!doctype html><html><body>
    <button id="ready">Ready</button>
    <button id="duplicate">One</button><button id="duplicate">Two</button>
    <button id="hidden" style="display:none">Hidden</button>
  </body></html>`);

  await assert.rejects(
    browser.click({ type: 'id', value: 'hidden' }, { timeoutMs: 120 }),
    error => {
      assert.ok(error instanceof AutoNavaTimeoutError);
      assert.ok(error instanceof AutoNavaError);
      assert.equal(error.code, 'AUTONAVA_TIMEOUT');
      assert.equal(error.details.operation, 'click');
      assert.deepEqual(error.details.locator, { type: 'id', value: 'hidden' });
      assert.equal(error.details.timeoutMs, 120);
      assert.ok(error.cause instanceof AutoNavaActionabilityError, 'timeout should retain a typed last readiness failure');
      return true;
    }
  );

  await assert.rejects(
    browser.evaluate("throw new Error('page evaluation failure')"),
    error => error instanceof AutoNavaEvaluationError && error.code === 'AUTONAVA_EVALUATION'
  );

  await assert.rejects(
    browser.waitForNavigation({ timeoutMs: 120 }),
    error => error instanceof AutoNavaTimeoutError && error.details.operation === 'waitForNavigation'
  );

  await assert.rejects(
    browser.click({ type: 'css', value: '#duplicate' }),
    error => error instanceof AutoNavaStrictLocatorError && error.code === 'AUTONAVA_STRICT_LOCATOR'
  );

  await assert.rejects(
    browser.click({ type: 'id', value: 'ready' }, { timeoutMs: 0 }),
    error => error instanceof AutoNavaValidationError && error.code === 'AUTONAVA_VALIDATION'
  );
} finally {
  await browser.close();
}

const closedBrowser = await AutoNavaBrowser.launch({ headless: true });
await closedBrowser.close();
await assert.rejects(
  closedBrowser.url(),
  error => error instanceof AutoNavaBrowserClosedError && error.code === 'AUTONAVA_BROWSER_CLOSED'
);

const unavailableBrowser = await AutoNavaBrowser.launch({ headless: true });
unavailableBrowser.sessionId = undefined;
await assert.rejects(
  unavailableBrowser.url(),
  error => error instanceof AutoNavaTargetClosedError && error.code === 'AUTONAVA_TARGET_CLOSED'
);
await unavailableBrowser.close();

const disconnectedClient = new CdpClient();
await assert.rejects(
  disconnectedClient.send('Runtime.enable'),
  error => error instanceof AutoNavaProtocolError && error.code === 'AUTONAVA_PROTOCOL'
);

const metadataCause = new Error('root cause');
const metadataError = new AutoNavaTimeoutError('example timeout', {
  cause: metadataCause,
  details: { operation: 'example', timeoutMs: 10 }
});
assert.equal(metadataError.cause, metadataCause);
assert.equal(metadataError.details.operation, 'example');
assert.equal(Object.isFrozen(metadataError.details), true);

// Retry classification is driven by stable reason codes, not display wording.
const classifyRetry = InputEngine.prototype.isRetryableReadinessError;
assert.equal(classifyRetry.call({}, new AutoNavaActionabilityError('wording may change freely', {
  details: { actionabilityReason: 'ELEMENT_NOT_VISIBLE' }
})), true);
assert.equal(classifyRetry.call({}, new AutoNavaActionabilityError('same wording, terminal condition', {
  details: { actionabilityReason: 'EVALUATION_FAILED' }
})), false);

console.log('AutoNava typed error contract smoke tests: PASS');
