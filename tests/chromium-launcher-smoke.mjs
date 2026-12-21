import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChromiumLauncher, resolveChromiumExecutable } from '../dist/src/browser/ChromiumLauncher.js';

// Non-Windows platforms retain the existing PATH-based default.
assert.equal(resolveChromiumExecutable({}, 'linux', {}, () => false), 'chromium');

// Explicit launch options take precedence over all environment variables.
assert.equal(
  resolveChromiumExecutable(
    { executablePath: 'D:\\tools\\chrome.exe' },
    'win32',
    { CHROMIUM_PATH: 'C:\\override\\chrome.exe' },
    () => true
  ),
  'D:\\tools\\chrome.exe'
);

// Environment overrides take precedence over automatic Windows detection.
assert.equal(
  resolveChromiumExecutable(
    {},
    'win32',
    {
      CHROMIUM_PATH: 'C:\\custom\\chromium.exe',
      CHROME_PATH: 'C:\\other\\chrome.exe',
      PROGRAMFILES: 'C:\\Program Files'
    },
    () => true
  ),
  'C:\\custom\\chromium.exe'
);

// Detect a machine-wide Chrome installation in Program Files.
const programFilesChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
assert.equal(
  resolveChromiumExecutable(
    {},
    'win32',
    { PROGRAMFILES: 'C:\\Program Files' },
    candidate => candidate === programFilesChrome
  ),
  programFilesChrome
);

// Detect the 32-bit Program Files and per-user LocalAppData locations too.
const programFilesX86Chrome = 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe';
assert.equal(
  resolveChromiumExecutable(
    {},
    'win32',
    { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' },
    candidate => candidate === programFilesX86Chrome
  ),
  programFilesX86Chrome
);

const localChrome = 'C:\\Users\\tester\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
assert.equal(
  resolveChromiumExecutable(
    {},
    'win32',
    { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' },
    candidate => candidate === localChrome
  ),
  localChrome
);

// Fail early with actionable setup guidance when Windows Chrome is not found.
assert.throws(
  () => resolveChromiumExecutable({}, 'win32', {}, () => false),
  /Google Chrome was not found.*CHROMIUM_PATH.*CHROME_PATH/
);

console.log('AutoNava Chromium executable resolution tests: PASS');

// Exercise real child-process startup and cleanup with a tiny fake Chromium executable.
if (process.platform !== 'win32') {
  const fixtureDir = await mkdtemp(join(tmpdir(), 'autonava-launcher-test-'));
  const fakeBrowser = join(fixtureDir, 'fake-chromium');
  const writeActivePort = true;
  await writeFile(
    fakeBrowser,
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) AUTONAVA_TEST_PROFILE=$(printf "%s\\n" "$arg" | sed "s/^--user-data-dir=//") ;;
  esac
done
export AUTONAVA_TEST_PROFILE
exec node -e '
const fs = require("node:fs");
const path = require("node:path");
const profile = process.env.AUTONAVA_TEST_PROFILE;
if (${writeActivePort ? 'true' : 'false'} && profile) {
  fs.writeFileSync(path.join(profile, "DevToolsActivePort"), "9222\\n/devtools/browser/fake");
}
setInterval(() => {}, 1000);
'
`,
    'utf8'
  );
  await chmod(fakeBrowser, 0o755);

  try {
    const launcher = new ChromiumLauncher();
    await launcher.launch({ executablePath: fakeBrowser, startupTimeoutMs: 1500 });
    const profile = launcher.userDataDir;
    assert.ok(profile, 'launcher should retain its temporary profile while running');
    assert.equal(launcher.browserWebSocketUrl, 'ws://127.0.0.1:9222/devtools/browser/fake');
    await assert.rejects(
      () => launcher.launch({ executablePath: fakeBrowser, startupTimeoutMs: 500 }),
      /already running/
    );
    await launcher.close();
    await assert.rejects(() => stat(profile), { code: 'ENOENT' });
    assert.equal(launcher.userDataDir, undefined);
    assert.equal(launcher.browserWebSocketUrl, undefined);
    assert.equal(launcher.process, undefined);

    const invalidTimeoutLauncher = new ChromiumLauncher();
    await assert.rejects(
      () => invalidTimeoutLauncher.launch({ executablePath: fakeBrowser, startupTimeoutMs: 0 }),
      /startupTimeoutMs must be a positive finite number/
    );
    assert.equal(invalidTimeoutLauncher.userDataDir, undefined);

    const missingBinaryLauncher = new ChromiumLauncher();
    await assert.rejects(
      () => missingBinaryLauncher.launch({ executablePath: join(fixtureDir, 'missing-chromium'), startupTimeoutMs: 1000 }),
      /Could not start Chromium/
    );
    assert.equal(missingBinaryLauncher.userDataDir, undefined);
    assert.equal(missingBinaryLauncher.process, undefined);

    const noPortBrowser = join(fixtureDir, 'fake-chromium-no-port');
    await writeFile(
      noPortBrowser,
      `#!/bin/sh
exec node -e '
setInterval(() => {}, 1000);
'
`,
      'utf8'
    );
    await chmod(noPortBrowser, 0o755);

    const timeoutLauncher = new ChromiumLauncher();
    await assert.rejects(
      () => timeoutLauncher.launch({ executablePath: noPortBrowser, startupTimeoutMs: 350 }),
      /Timed out waiting for Chromium/
    );
    assert.equal(timeoutLauncher.userDataDir, undefined);
    assert.equal(timeoutLauncher.browserWebSocketUrl, undefined);
    assert.equal(timeoutLauncher.process, undefined);
  } finally {
    await rm(fixtureDir, { recursive: true, force: true });
  }
}

console.log('AutoNava Chromium process lifecycle tests: PASS');
