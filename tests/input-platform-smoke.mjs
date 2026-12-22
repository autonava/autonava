import assert from 'node:assert/strict';
import { InputEngine } from '../dist/src/input/InputEngine.js';

async function clearWithPlatform(platform) {
  const commands = [];
  let evaluationCount = 0;
  const cdp = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === 'Runtime.evaluate') {
        evaluationCount += 1;
        if (evaluationCount === 1) return { result: { value: true } }; // scrollIntoView
        if (evaluationCount === 2) return { result: { value: { x: 0, y: 0, width: 20, height: 10 } } }; // actionability
        return { result: { value: true } }; // selection
      }
      return {};
    }
  };
  const locators = {
    async find() {
      return [{ rect: { x: 0, y: 0, width: 20, height: 10 } }];
    }
  };
  const input = new InputEngine(cdp, 'session', 1, locators, platform);
  await input.clear({ type: 'id', value: 'field' });
  return commands
    .filter(command => command.method === 'Input.dispatchKeyEvent')
    .map(command => command.params);
}

for (const os of ['darwin', 'linux', 'win32']) {
  const keys = await clearWithPlatform(os);
  assert.ok(keys.some(key => key.type === 'keyDown' && key.key === 'Backspace' && key.code === 'Backspace'),
    `${os} clear should dispatch Backspace after selecting the target contents`);
  assert.ok(keys.some(key => key.type === 'keyUp' && key.key === 'Backspace'),
    `${os} clear should release Backspace`);
  assert.ok(!keys.some(key => key.key === 'a' || key.key === 'Control' || key.key === 'Meta'),
    `${os} clear should not rely on a platform-specific select-all chord`);
}

console.log('AutoNava input platform smoke tests: PASS');
