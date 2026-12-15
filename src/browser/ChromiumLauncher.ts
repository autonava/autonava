import { spawn, ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
export interface ChromiumLaunchOptions { executablePath?: string; headless?: boolean; args?: string[]; }
export class ChromiumLauncher {
  process?: ChildProcess;
  userDataDir?: string;
  browserWebSocketUrl?: string;
  async launch(options: ChromiumLaunchOptions = {}): Promise<void> {
    const executable = options.executablePath ?? process.env.CHROMIUM_PATH ?? process.env.CHROME_PATH ?? 'chromium';
    this.userDataDir = await mkdtemp(join(tmpdir(), 'autonava-chromium-'));
    const args = [
      '--remote-debugging-port=0', `--user-data-dir=${this.userDataDir}`,
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-component-update',
      ...(typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []),
      ...(options.headless === false ? [] : ['--headless=new']), ...(options.args ?? []), 'about:blank'
    ];
    const child = spawn(executable, args, { stdio: 'ignore' });
    this.process = child;
    let spawnError: Error | undefined;
    child.once('error', error => { spawnError = error; });
    const activePortFile = join(this.userDataDir, 'DevToolsActivePort');
    let lastError: unknown;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (spawnError) throw new Error(`Could not start Chromium (${executable}): ${spawnError.message}`);
      if (child.exitCode !== null) throw new Error(`Chromium exited with code ${child.exitCode}. Check CHROMIUM_PATH.`);
      try {
        const contents = await readFile(activePortFile, 'utf8');
        const [port, browserPath] = contents.trim().split(/\r?\n/);
        if (port && browserPath) { this.browserWebSocketUrl = `ws://127.0.0.1:${port}${browserPath}`; return; }
      } catch (error) { lastError = error; }
      await delay(100);
    }
    await this.close();
    throw new Error(`Timed out waiting for Chromium DevToolsActivePort. ${String(lastError ?? '')}`);
  }
  async close(): Promise<void> {
    if (this.process && this.process.exitCode === null) {
      this.process.kill('SIGTERM');
      await Promise.race([new Promise<void>(resolve => this.process?.once('exit', () => resolve())), delay(3000)]);
      if (this.process.exitCode === null) this.process.kill('SIGKILL');
    }
    if (this.userDataDir) await rm(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
