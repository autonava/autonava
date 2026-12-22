import assert from 'node:assert/strict';
import { PageSession } from '../dist/src/browser/PageSession.js';

const page = new PageSession();
assert.equal(page.isActive(), false);
assert.throws(() => page.snapshot(), /not active/);

const first = page.activate({
  sessionId: 'session-1',
  targetId: 'target-1',
  contextId: 11,
  mainFrameId: 'frame-1',
  mainFrameLoaderId: 'loader-1'
});
assert.equal(first.generation, 1);
assert.equal(page.isActive(), true);
assert.equal(page.matches('session-1', 'target-1'), true);
assert.equal(page.matches('session-1', 'target-1', 0), false);
assert.equal(Object.isFrozen(first), true);

const second = page.activate({
  sessionId: 'session-2',
  targetId: 'target-2',
  contextId: 22,
  mainFrameId: 'frame-2'
});
assert.equal(second.generation, 2);
assert.equal(page.matches('session-1', 'target-1'), false);
assert.equal(page.matches('session-2', 'target-2'), true);
assert.equal(second.mainFrameLoaderId, undefined);

page.clear();
assert.equal(page.isActive(), false);
assert.equal(page.generation, 3);
assert.equal(page.matches('session-2', 'target-2'), false);
assert.throws(() => page.snapshot(), /not active/);

console.log('PageSession model smoke test passed');
