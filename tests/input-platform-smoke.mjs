import assert from 'node:assert/strict';
import { InputEngine } from '../dist/src/input/InputEngine.js';

async function clearWithPlatform(platform) {
  const commands = [];
  const cdp = {
    async send(method, params = {}) {
      commands.push({ method, params });
      if (method === 'Runtime.evaluate') {
        return { result: { value: { x: 0, y: 0, width: 20, height: 10 } } };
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

const macKeys = await clearWithPlatform('darwin');
assert.ok(macKeys.some(key => key.type === 'keyDown' && key.key === 'Meta' && key.code === 'MetaLeft'),
  'macOS clear should press Meta');
assert.ok(macKeys.some(key => key.type === 'keyDown' && key.key === 'a' && key.modifiers === 4),
  'macOS select-all should use the CDP Meta modifier bit');

const linuxKeys = await clearWithPlatform('linux');
assert.ok(linuxKeys.some(key => key.type === 'keyDown' && key.key === 'Control' && key.code === 'ControlLeft'),
  'Linux clear should press Control');
assert.ok(linuxKeys.some(key => key.type === 'keyDown' && key.key === 'a' && key.modifiers === 2),
  'Linux select-all should use the CDP Control modifier bit');

const windowsKeys = await clearWithPlatform('win32');
assert.ok(windowsKeys.some(key => key.type === 'keyDown' && key.key === 'Control'),
  'Windows clear should continue to use Control');

console.log('AutoNava input platform smoke tests: PASS');
