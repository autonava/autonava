import { spawn, ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export interface ChromiumLaunchOptions {
  executablePath?: string;
  headless?: boolean;
  /** Disable Chrome's sandbox only in controlled CI/container environments. */
  noSandbox?: boolean;
  args?: string[];
  startupTimeoutMs?: number;
}

/**
 * Resolve the browser binary without introducing a browser automation dependency.
 * Explicit options and environment variables always take precedence over auto-detection.
 */
export function resolveChromiumExecutable(
  options: Pick<ChromiumLaunchOptions, 'executablePath'> = {},
  platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  isFile: (path: string) => boolean = path => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  }
): string {
  const configured = options.executablePath?.trim() ||
    env.CHROMIUM_PATH?.trim() ||
    env.CHROME_PATH?.trim();

  if (configured) return configured;

  if (platform === 'win32') {
    const pathJoin = win32.join;
    const installRoots = [
      env.PROGRAMFILES,
      env['ProgramFiles(x86)'],
      env.PROGRAMW6432,
      env.LOCALAPPDATA
    ].filter((root): root is string => Boolean(root?.trim()));

    const candidates = [...new Set(installRoots.map(root =>
      pathJoin(root, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ))];

    const detected = candidates.find(isFile);
    if (detected) return detected;

    throw new Error(
      'Google Chrome was not found in the standard Windows installation locations. ' +
      'Install Google Chrome, pass executablePath to AutoNava, or set CHROMIUM_PATH or CHROME_PATH.'
    );
  }

  return 'chromium';
}

export class ChromiumLauncher {
  process?: ChildProcess;
  userDataDir?: string;
  browserWebSocketUrl?: string;

  async launch(options: ChromiumLaunchOptions = {}): Promise<void> {
    if (this.process && this.process.exitCode === null && this.process.signalCode === null) {
      throw new Error('Chromium is already running for this launcher');
    }
    const timeoutMs = options.startupTimeoutMs ?? 20000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Chromium startupTimeoutMs must be a positive finite number');
    }

    const executable = resolveChromiumExecutable(options);
    this.browserWebSocketUrl = undefined;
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

    let child: ChildProcess;
    try {
      child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      await this.close();
      throw new Error(`Could not start Chromium (${executable}): ${error instanceof Error ? error.message : String(error)}`);
    }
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
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown;

    while (Date.now() < deadline) {
      if (spawnError) {
        await this.close();
        throw new Error(`Could not start Chromium (${executable}): ${spawnError.message}${stderr ? `\\nChromium stderr:\\n${stderr}` : ''}`);
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        const exitDetail = child.signalCode
          ? `signal ${child.signalCode}`
          : `code ${child.exitCode}`;
        await this.close();
        throw new Error(`Chromium exited with ${exitDetail}. Executable: ${executable}.${stderr ? `\\nChromium stderr:\\n${stderr}` : ''}`);
      }

      if (this.browserWebSocketUrl) return;

      try {
        const contents = await readFile(activePortFile, 'utf8');
        const [port, browserPath] = contents.trim().split(/\r?\n/);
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
    const child = this.process;
    try {
      if (child && child.exitCode === null && child.signalCode === null) {
        // Register before sending the signal so a fast exit cannot be missed.
        const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
        child.kill('SIGTERM');
        await Promise.race([exited, delay(3000)]);
        if (child.exitCode === null && child.signalCode === null) {
          const killed = new Promise<void>(resolve => child.once('exit', () => resolve()));
          child.kill('SIGKILL');
          await Promise.race([killed, delay(1000)]);
        }
      }
    } finally {
      if (this.userDataDir) {
        await rm(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
      this.userDataDir = undefined;
      this.browserWebSocketUrl = undefined;
      this.process = undefined;
    }
  }
}
