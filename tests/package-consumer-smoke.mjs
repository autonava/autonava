import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const tempDir = mkdtempSync(join(tmpdir(), 'autonava-consumer-'));
let tarballPath;

writeFileSync(join(tempDir, 'package.json'), JSON.stringify({ name: 'autonava-consumer-check', private: true, type: 'module' }, null, 2));

try {
  const packOutput = execFileSync('npm', ['pack', '--json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const [packed] = JSON.parse(packOutput);
  assert.ok(packed?.filename, 'npm pack must return a tarball filename');

  const packedFiles = new Set(packed.files.map(file => file.path));
  for (const required of [
    'dist/src/index.js',
    'dist/src/index.d.ts',
    'README.md',
    'LICENSE',
    'CHANGELOG.md'
  ]) {
    assert.ok(packedFiles.has(required), `Package is missing required file: ${required}`);
  }
  assert.ok(![...packedFiles].some(file => file.startsWith('tests/')),
    'Test fixtures must not be published');

  tarballPath = resolve(root, packed.filename);
  execFileSync('npm', [
    'install', '--prefix', tempDir, '--ignore-scripts',
    '--no-audit', '--no-fund', '--no-package-lock', tarballPath
  ], { cwd: root, stdio: 'inherit' });

  const entry = pathToFileURL(join(tempDir, 'node_modules', 'autonava-core', 'dist', 'src', 'index.js')).href;
  const api = await import(entry);
  assert.equal(typeof api.AutoNavaBrowser, 'function', 'Public browser API must be importable');
  assert.equal(typeof api.LocatorSelfHealingEngine, 'function', 'Public locator engine exports must be importable');

  console.log('AutoNava clean-consumer package smoke test: PASS');
} finally {
  rmSync(tempDir, { recursive: true, force: true });
  if (tarballPath) rmSync(tarballPath, { force: true });
}
