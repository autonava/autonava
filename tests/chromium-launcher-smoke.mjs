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
  await writeFile(
    fakeBrowser,
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) AUTONAVA_TEST_PROFILE="\${arg#*=}" ;;
  esac
done
if [ -n "$AUTONAVA_TEST_PROFILE" ]; then
  printf '9222\\n/devtools/browser/fake\\n' > "$AUTONAVA_TEST_PROFILE/DevToolsActivePort"
fi
exec sleep 30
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
    let missingBinaryProfile;
    const closeMissingBinaryLauncher = missingBinaryLauncher.close.bind(missingBinaryLauncher);
    missingBinaryLauncher.close = async () => {
      missingBinaryProfile = missingBinaryLauncher.userDataDir;
      await closeMissingBinaryLauncher();
    };
    await assert.rejects(
      () => missingBinaryLauncher.launch({ executablePath: join(fixtureDir, 'missing-chromium'), startupTimeoutMs: 1000 }),
      /Could not start Chromium/
    );
    assert.equal(missingBinaryLauncher.userDataDir, undefined);
    assert.equal(missingBinaryLauncher.process, undefined);
    assert.ok(missingBinaryProfile);
    await assert.rejects(() => stat(missingBinaryProfile), { code: 'ENOENT' });

    const noPortBrowser = join(fixtureDir, 'fake-chromium-no-port');
    const timeoutPidMarker = join(fixtureDir, 'timeout.pid');
    await writeFile(
      noPortBrowser,
      `#!/bin/sh
printf '%s' "$$" > "${timeoutPidMarker}"
exec sleep 30
`,
      'utf8'
    );
    await chmod(noPortBrowser, 0o755);

    const timeoutLauncher = new ChromiumLauncher();
    let timeoutProfile;
    const closeTimeoutLauncher = timeoutLauncher.close.bind(timeoutLauncher);
    timeoutLauncher.close = async () => {
      timeoutProfile = timeoutLauncher.userDataDir;
      await closeTimeoutLauncher();
    };
    await assert.rejects(
      () => timeoutLauncher.launch({ executablePath: noPortBrowser, startupTimeoutMs: 350 }),
      /Timed out waiting for Chromium/
    );
    assert.equal(timeoutLauncher.userDataDir, undefined);
    assert.equal(timeoutLauncher.browserWebSocketUrl, undefined);
    assert.equal(timeoutLauncher.process, undefined);
    assert.ok(timeoutProfile);
    await assert.rejects(() => stat(timeoutProfile), { code: 'ENOENT' });
    const timeoutPid = Number(await readFile(timeoutPidMarker, 'utf8'));
    assert.throws(() => process.kill(timeoutPid, 0), { code: 'ESRCH' },
      'startup timeout must terminate the Chromium child process');

    // A process that exits before publishing DevToolsActivePort must fail
    // immediately and release the temporary profile.
    const earlyExitBrowser = join(fixtureDir, 'fake-chromium-early-exit');
    await writeFile(earlyExitBrowser, '#!/bin/sh\nexit 17\n', 'utf8');
    await chmod(earlyExitBrowser, 0o755);

    const earlyExitLauncher = new ChromiumLauncher();
    let earlyExitProfile;
    const closeEarlyExitLauncher = earlyExitLauncher.close.bind(earlyExitLauncher);
    earlyExitLauncher.close = async () => {
      earlyExitProfile = earlyExitLauncher.userDataDir;
      await closeEarlyExitLauncher();
    };
    await assert.rejects(
      () => earlyExitLauncher.launch({ executablePath: earlyExitBrowser, startupTimeoutMs: 2000 }),
      /Chromium exited with code 17/
    );
    assert.equal(earlyExitLauncher.userDataDir, undefined);
    assert.equal(earlyExitLauncher.browserWebSocketUrl, undefined);
    assert.equal(earlyExitLauncher.process, undefined);
    assert.ok(earlyExitProfile);
    await assert.rejects(() => stat(earlyExitProfile), { code: 'ENOENT' });

    // Signal-based early exits must be reported immediately as well.
    const signalExitBrowser = join(fixtureDir, 'fake-chromium-signal-exit');
    await writeFile(signalExitBrowser, '#!/bin/sh\nkill -TERM $$\n', 'utf8');
    await chmod(signalExitBrowser, 0o755);
    const signalExitLauncher = new ChromiumLauncher();
    let signalExitProfile;
    const closeSignalExitLauncher = signalExitLauncher.close.bind(signalExitLauncher);
    signalExitLauncher.close = async () => {
      signalExitProfile = signalExitLauncher.userDataDir;
      await closeSignalExitLauncher();
    };
    await assert.rejects(
      () => signalExitLauncher.launch({ executablePath: signalExitBrowser, startupTimeoutMs: 2000 }),
      /Chromium exited with signal SIGTERM/
    );
    assert.equal(signalExitLauncher.userDataDir, undefined);
    assert.equal(signalExitLauncher.process, undefined);
    assert.ok(signalExitProfile);
    await assert.rejects(() => stat(signalExitProfile), { code: 'ENOENT' });
    // A process that ignores SIGTERM must be escalated to SIGKILL, and its
    // temporary profile must still be removed.
    const stubbornBrowser = join(fixtureDir, 'fake-chromium-ignore-term');
    const stubbornPidMarker = join(fixtureDir, 'stubborn.pid');
    await writeFile(
      stubbornBrowser,
      `#!/bin/sh
trap '' TERM
for arg in "$@"; do
  case "$arg" in
    --user-data-dir=*) profile="\${arg#*=}" ;;
  esac
done
printf '%s' "$$" > "${stubbornPidMarker}"
printf '9223\\n/devtools/browser/stubborn\\n' > "$profile/DevToolsActivePort"
while :; do :; done
`,
      'utf8'
    );
    await chmod(stubbornBrowser, 0o755);

    const stubbornLauncher = new ChromiumLauncher();
    await stubbornLauncher.launch({ executablePath: stubbornBrowser, startupTimeoutMs: 2000 });
    const stubbornProfile = stubbornLauncher.userDataDir;
    const stubbornPid = Number(await readFile(stubbornPidMarker, 'utf8'));
    assert.ok(stubbornProfile);
    await stubbornLauncher.close();
    await assert.rejects(() => stat(stubbornProfile), { code: 'ENOENT' });
    assert.equal(stubbornLauncher.process, undefined);
    assert.equal(stubbornLauncher.userDataDir, undefined);
    let stubbornProcessRunning = true;
    try {
      process.kill(stubbornPid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') stubbornProcessRunning = false;
      else throw error;
    }
    assert.equal(stubbornProcessRunning, false, 'forced shutdown must terminate the stubborn Chromium process');
  } finally {
    await rm(fixtureDir, { recursive: true, force: true });
  }
}

console.log('AutoNava Chromium process lifecycle tests: PASS');
