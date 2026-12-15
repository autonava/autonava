import assert from 'node:assert/strict';
import { resolveChromiumExecutable } from '../dist/src/browser/ChromiumLauncher.js';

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
