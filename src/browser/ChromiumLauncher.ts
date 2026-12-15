import { spawn, ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export interface ChromiumLaunchOptions {
  executablePath?: string;
  headless?: boolean;
  /** Disable Chrome's sandbox only in controlled CI/container environments. */
  noSandbox?: boolean;
  args?: string[];
  startupTimeoutMs?: number;
}

export class ChromiumLauncher {
  process?: ChildProcess;
  userDataDir?: string;
  browserWebSocketUrl?: string;

  async launch(options: ChromiumLaunchOptions = {}): Promise<void> {
    const executable = options.executablePath ?? process.env.CHROMIUM_PATH ?? process.env.CHROME_PATH ?? 'chromium';
    this.userDataDir = await mkdtemp(join(tmpdir(), 'autonava-chromium-'));

    const noSandbox = options.noSandbox ??
      (process.env.AUTONAVA_NO_SANDBOX === 'true' ||
       (typeof process.getuid === 'function' && process.getuid() === 0));
    const disableDevShm = process.env.AUTONAVA_DISABLE_DEV_SHM_USAGE === 'true' ||
      process.env.CI === 'true';

    const args = [
      '--remote-debugging-port=0',
      `--user-data-dir=${this.userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      ...(noSandbox ? ['--no-sandbox'] : []),
      ...(disableDevShm ? ['--disable-dev-shm-usage'] : []),
      ...(options.headless === false ? [] : ['--headless=new']),
      ...(options.args ?? []),
      'about:blank'
    ];

    const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    this.process = child;

    let spawnError: Error | undefined;
    let stderr = '';
    child.once('error', error => { spawnError = error; });
    child.stderr?.on('data', chunk => {
      stderr = (stderr + String(chunk)).slice(-12000);
      // Newer Chrome for Testing builds may announce the browser endpoint on stderr
      // without creating DevToolsActivePort. Keep this as a standards-compatible fallback.
      const announcementMarker = 'DevTools listening on ';
      const announcementIndex = stderr.lastIndexOf(announcementMarker);
      if (announcementIndex >= 0) {
        const endpoint = stderr.slice(announcementIndex + announcementMarker.length).trim().split(' ')[0];
        if (endpoint?.startsWith('ws://')) this.browserWebSocketUrl = endpoint;
      }
    });

    const activePortFile = join(this.userDataDir, 'DevToolsActivePort');
    const timeoutMs = options.startupTimeoutMs ?? 20000;
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;

    while (Date.now() < deadline) {
      if (spawnError) {
        await this.close();
        throw new Error(`Could not start Chromium (${executable}): ${spawnError.message}${stderr ? `\\nChromium stderr:\\n${stderr}` : ''}`);
      }
      if (child.exitCode !== null) {
        await this.close();
        throw new Error(`Chromium exited with code ${child.exitCode}. Executable: ${executable}.${stderr ? `\\nChromium stderr:\\n${stderr}` : ''}`);
      }

      if (this.browserWebSocketUrl) return;

      try {
        const contents = await readFile(activePortFile, 'utf8');
        const [port, browserPath] = contents.trim().split(/\\r?\\n/);
        if (port && browserPath) {
          this.browserWebSocketUrl = `ws://127.0.0.1:${port}${browserPath}`;
          return;
        }
      } catch (error) {
        lastError = error;
      }

      await delay(100);
    }

    await this.close();
    throw new Error(
      `Timed out waiting for Chromium DevToolsActivePort or its announced WebSocket endpoint after ${timeoutMs}ms. Executable: ${executable}. ${String(lastError ?? '')}${stderr ? `\\nChromium stderr:\\n${stderr}` : ''}`
    );
  }

  async close(): Promise<void> {
    if (this.process && this.process.exitCode === null && this.process.signalCode === null) {
      this.process.kill('SIGTERM');
      await Promise.race([
        new Promise<void>(resolve => this.process?.once('exit', () => resolve())),
        delay(3000)
      ]);
      if (this.process.exitCode === null && this.process.signalCode === null) {
        this.process.kill('SIGKILL');
      }
    }
    if (this.userDataDir) {
      await rm(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      this.userDataDir = undefined;
    }
  }
}
