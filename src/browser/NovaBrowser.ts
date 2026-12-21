import { ChromiumLauncher, type ChromiumLaunchOptions } from './ChromiumLauncher.js';
import { CdpClient } from '../cdp/CdpClient.js';
import { LocatorEngine, type Locator } from '../dom/LocatorEngine.js';
import { InputEngine } from '../input/InputEngine.js';
import { DOMCaptureEngine, type CaptureOptions, type ElementCapture } from '../dom/DOMCaptureEngine.js';
import { NovaRecorder, type RecorderOptions, type RecordedStep } from '../recorder/Recorder.js';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';

export interface NovaLaunchOptions extends ChromiumLaunchOptions {}

export type NavigationWaitUntil = 'commit' | 'domcontentloaded' | 'load';

export interface NavigationWaitOptions {
  waitUntil?: NavigationWaitUntil;
  timeoutMs?: number;
}

export interface BrowserPageInfo {
  targetId: string;
  type: string;
  title: string;
  url: string;
  attached?: boolean;
  browserContextId?: string;
  openerId?: string;
  openerFrameId?: string;
}

export interface PopupWaitOptions {
  /** Maximum time to wait for a popup target. Defaults to 10 seconds. */
  timeoutMs?: number;
  /** Switch AutoNava's active CDP session to the popup after detecting it. Defaults to true. */
  switchTo?: boolean;
  /**
   * Also accept newly-created page targets that have no opener metadata.
   * This is useful for noopener popups, but an unrelated page created at the
   * same time can be mistaken for the popup. Defaults to false.
   */
  allowUnverified?: boolean;
}

export class NovaBrowser {
  private readonly launcher = new ChromiumLauncher();
  private readonly cdp = new CdpClient();
  private sessionId!: string;
  private targetId!: string;
  private contextId!: number;
  private mainFrameId!: string;
  private mainFrameLoaderId?: string;
  private locators!: LocatorEngine;
  private input!: InputEngine;
  private domCapture!: DOMCaptureEngine;
  private recorder?: NovaRecorder;
  private popupWaiterActive = false;
  private activeInputActions = 0;
  private inputIdleWaiters: Array<() => void> = [];

  static async launch(options: NovaLaunchOptions = {}): Promise<NovaBrowser> {
    const browser = new NovaBrowser();
    await browser.start(options);
    return browser;
  }

  private async start(options: NovaLaunchOptions): Promise<void> {
    try {
      await this.launcher.launch(options);
      await this.cdp.connect(this.launcher.browserWebSocketUrl!);
      await this.cdp.send('Target.setDiscoverTargets', { discover: true });
      const targets = await this.cdp.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
      let page = targets.targetInfos.find(target => target.type === 'page');
      if (!page) {
        const created = await this.cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
        page = { targetId: created.targetId, type: 'page' };
      }
      await this.activatePage(page.targetId);
    } catch (error) {
      await this.close().catch(() => undefined);
      throw error;
    }
  }

  private initializeEngines(): void {
    this.locators = new LocatorEngine(this.cdp, this.sessionId, this.contextId);
    this.input = new InputEngine(this.cdp, this.sessionId, this.contextId, this.locators);
    this.domCapture = new DOMCaptureEngine(this.cdp, this.sessionId, this.contextId);
  }

  /**
   * Track input commands that must complete on the current target before
   * waitForPopup adopts a newly-created page. Switching CDP sessions while
   * Input.dispatchMouseEvent is still in flight can interrupt the click.
   */
  private async runInputAction<T>(action: () => Promise<T>): Promise<T> {
    this.activeInputActions += 1;
    try {
      return await action();
    } finally {
      this.activeInputActions -= 1;
      if (this.activeInputActions === 0) {
        for (const resolve of this.inputIdleWaiters.splice(0)) resolve();
      }
    }
  }

  private async waitForInputIdle(): Promise<void> {
    if (this.activeInputActions === 0) return;
    await new Promise<void>(resolve => this.inputIdleWaiters.push(resolve));
  }

  private async refreshExecutionContext(expectedSessionId = this.sessionId): Promise<void> {
    if (!expectedSessionId) throw new Error('No active page is available to initialize its execution context');
    const frameTree = await this.cdp.send<any>('Page.getFrameTree', {}, expectedSessionId);
    const frame = frameTree.frameTree.frame as { id: string; loaderId?: string };
    const world = await this.cdp.send<{ executionContextId: number }>('Page.createIsolatedWorld', {
      frameId: frame.id, worldName: 'AUTONAVA_Automation', grantUniveralAccess: false
    }, expectedSessionId);
    // A tab switch can happen between either CDP request. Never publish an
    // execution context captured from an old session into the active browser.
    if (this.sessionId !== expectedSessionId) {
      throw new Error('The active browser page changed while its execution context was being initialized');
    }
    this.mainFrameId = frame.id;
    this.mainFrameLoaderId = frame.loaderId;
    this.contextId = world.executionContextId;
  }

  private async activatePage(targetId: string): Promise<void> {
    if (this.recorder?.isRecording()) {
      throw new Error('Stop the active recording before switching browser tabs');
    }

    if (this.sessionId) {
      await this.cdp.send('Target.detachFromTarget', { sessionId: this.sessionId }).catch(() => undefined);
    }

    const attached = await this.cdp.send<{ sessionId: string }>(
      'Target.attachToTarget',
      { targetId, flatten: true }
    );
    this.sessionId = attached.sessionId;
    this.targetId = targetId;
    this.recorder = undefined;

    // Best-effort foreground activation keeps input reliable for background
    // tabs, particularly in Chromium's newer headless mode.
    await this.cdp.send('Target.activateTarget', { targetId }).catch(() => undefined);

    await this.cdp.send('Page.enable', {}, this.sessionId);
    await this.cdp.send('Page.setLifecycleEventsEnabled', { enabled: true }, this.sessionId);
    await this.cdp.send('Runtime.enable', {}, this.sessionId);
    await this.refreshExecutionContext();
    this.initializeEngines();
  }

  /**
   * Wait for a page opened by the currently active page (for example, a
   * target="_blank" link or window.open()).
   *
   * Arm the waiter before the user action:
   *   const popup = browser.waitForPopup();
   *   await browser.click({ type: 'id', value: 'open-window' });
   *   const popupInfo = await popup;
   *
   * By default, AutoNava adopts the popup and switches its active CDP session
   * to that page. Set switchTo:false to only observe the new target.
   */
  async waitForPopup(options: PopupWaitOptions = {}): Promise<BrowserPageInfo> {
    const timeoutMs = options.timeoutMs ?? 10000;
    const switchTo = options.switchTo ?? true;
    const allowUnverified = options.allowUnverified ?? false;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Popup timeoutMs must be a positive finite number');
    }
    if (this.popupWaiterActive) {
      throw new Error('A popup wait is already active on this AutoNavaBrowser');
    }
    if (!this.targetId) throw new Error('No active page is available to observe popups');

    const openerId = this.targetId;
    this.popupWaiterActive = true;

    let info: BrowserPageInfo;
    try {
      info = await new Promise<BrowserPageInfo>((resolve, reject) => {
        let settled = false;
        let off = () => {};
        let timer: NodeJS.Timeout | undefined;
        let pollTimer: NodeJS.Timeout | undefined;
        let polling = false;
        let baselineReady = false;
        let existingIds = new Set<string>();

        const cleanup = (): void => {
          off();
          if (timer) clearTimeout(timer);
          if (pollTimer) clearTimeout(pollTimer);
          this.popupWaiterActive = false;
        };
        const finish = (error?: Error, result?: BrowserPageInfo): void => {
          if (settled) return;
          settled = true;
          cleanup();
          if (error) reject(error);
          else resolve(result!);
        };

        // Subscribe synchronously, before the first CDP request. The caller can
        // trigger the popup immediately after waitForPopup() returns; taking
        // the initial Target.getTargets snapshot first loses that event.
        off = this.cdp.on('Target.targetCreated', params => {
          const target = params.targetInfo as BrowserPageInfo | undefined;
          if (!target || target.type !== 'page') return;
          // Prefer a positive opener match. Targets with no opener metadata
          // are accepted only when the caller explicitly opts into the
          // ambiguity (for example, for noopener popups).
          if (target.openerId !== openerId && !(allowUnverified && !target.openerId)) return;
          finish(undefined, target);
        });

        const isNewCandidate = (target: BrowserPageInfo | undefined): target is BrowserPageInfo => {
          if (!target || target.type !== 'page' || existingIds.has(target.targetId)) return false;
          return target.openerId === openerId || (allowUnverified && !target.openerId);
        };

        // Polling is a fallback for Chromium versions that omit or delay the
        // targetCreated event. The event listener above remains active while
        // the baseline snapshot is in flight, closing the snapshot race.
        const poll = async (): Promise<void> => {
          if (settled || polling || !baselineReady) return;
          polling = true;
          try {
            const targets = await this.cdp.send<{ targetInfos: BrowserPageInfo[] }>('Target.getTargets');
            const candidate = targets.targetInfos.find(target => isNewCandidate(target));
            if (candidate) {
              finish(undefined, candidate);
              return;
            }
          } catch {
            // Keep waiting; the timeout below reports the popup detection failure.
          } finally {
            polling = false;
          }
          if (!settled) pollTimer = setTimeout(() => { void poll(); }, 100);
        };

        timer = setTimeout(() => {
          finish(new Error(`Timed out waiting for a popup opened by page ${openerId} after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();

        // This request is deliberately started only after the listener has
        // been installed. A popup created during the request is caught by the
        // event listener even if it is already present in the snapshot result.
        void this.listPages().then(pages => {
          existingIds = new Set(pages.map(page => page.targetId));
          baselineReady = true;
          void poll();
        }).catch(() => {
          // Event-based detection can still succeed when the initial snapshot
          // fails. The timeout provides a bounded failure path.
        });
      });
    } catch (error) {
      this.popupWaiterActive = false;
      throw error;
    }

    if (switchTo) {
      // The popup event may arrive during mouseReleased. Let the initiating
      // input sequence finish against the opener before detaching its session.
      await this.waitForInputIdle();
      await this.switchPage(info.targetId);
    }
    return info;
  }

  /** Return the currently open page targets managed by this Chromium instance. */
  async listPages(): Promise<BrowserPageInfo[]> {
    const result = await this.cdp.send<{ targetInfos: BrowserPageInfo[] }>('Target.getTargets');
    return result.targetInfos.filter(target => target.type === 'page');
  }

  /** The CDP target ID of the tab currently controlled by this AutoNavaBrowser. */
  activePageId(): string {
    return this.targetId;
  }

  /** Create a new tab and make it the active tab controlled by AutoNavaBrowser. */
  async newPage(url = 'about:blank'): Promise<string> {
    if (this.recorder?.isRecording()) {
      throw new Error('Stop the active recording before opening another browser tab');
    }
    const created = await this.cdp.send<{ targetId: string }>('Target.createTarget', { url });
    await this.activatePage(created.targetId);
    return created.targetId;
  }

  /** Switch the active AutoNava page session to an already-open tab. */
  async switchPage(targetId: string): Promise<void> {
    if (!targetId.trim()) throw new Error('A non-empty page target ID is required');
    if (targetId === this.targetId) return;
    const pages = await this.listPages();
    if (!pages.some(page => page.targetId === targetId)) {
      throw new Error(`No open page found for target ID: ${targetId}`);
    }
    await this.activatePage(targetId);
  }

  /**
   * Close a tab. If it was active, AutoNava selects another open tab or creates
   * a replacement blank tab so the browser instance remains usable.
   */
  async closePage(targetId = this.targetId): Promise<void> {
    if (!targetId) throw new Error('No active page to close');
    if (targetId === this.targetId && this.recorder?.isRecording()) {
      throw new Error('Stop the active recording before closing its browser tab');
    }

    const pages = await this.listPages();
    if (!pages.some(page => page.targetId === targetId)) {
      throw new Error(`No open page found for target ID: ${targetId}`);
    }

    const wasActive = targetId === this.targetId;
    const closingPage = pages.find(page => page.targetId === targetId);
    // Keep at least one target alive: Chromium may terminate after its last tab closes.
    const replacement = wasActive && pages.length === 1
      ? await this.cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })
      : undefined;

    const closed = await this.cdp.send<{ success: boolean }>('Target.closeTarget', { targetId });
    if (!closed.success) {
      if (replacement) await this.cdp.send('Target.closeTarget', { targetId: replacement.targetId }).catch(() => undefined);
      throw new Error(`Chromium refused to close page: ${targetId}`);
    }
    if (!wasActive) return;

    // Chromium has already detached the session as part of closing the target.
    this.sessionId = undefined as unknown as string;
    this.targetId = undefined as unknown as string;
    this.contextId = undefined as unknown as number;
    this.recorder = undefined;

    // Target.getTargets order is not guaranteed. Prefer the tab that opened the
    // closed page (the natural "go back" target), then any other open tab.
    const remaining = pages.filter(page => page.targetId !== targetId);
    const nextPage = remaining.find(page => page.targetId === closingPage?.openerId) ?? remaining[0];
    await this.activatePage(nextPage?.targetId ?? replacement!.targetId);
  }

  async open(url: string): Promise<void> {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const frameId = this.mainFrameId;
    if (!sessionId || !targetId || !frameId) throw new Error('No active page is available for navigation');
    const normalizedRequestedUrl = (() => {
      try { return new URL(url).href; } catch { return url; }
    })();
    const matchesRequestedUrl = (candidate: string): boolean => {
      try { return new URL(candidate).href === normalizedRequestedUrl; }
      catch { return candidate === url; }
    };

    let expectedLoaderId: string | undefined;
    let navigationResponseReceived = false;
    const observedLoaders = new Set<string>();
    const observedSameDocumentUrls = new Set<string>();
    let settled = false;
    let offLifecycle = () => {};
    let offWithinDocument = () => {};
    let offDetached = () => {};
    let offDisconnected = () => {};
    let timer: NodeJS.Timeout | undefined;
    let complete!: (error?: Error) => void;

    const navigationReady = new Promise<void>((resolve, reject) => {
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        offLifecycle();
        offWithinDocument();
        offDetached();
        offDisconnected();
        if (timer) clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      complete = finish;

      // Page.loadEventFired has no loader or frame identity. Use lifecycle
      // events instead and correlate the event with Page.navigate's loaderId.
      offLifecycle = this.cdp.on('Page.lifecycleEvent', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || sessionId !== this.sessionId) return;
        if (params.frameId !== frameId || params.name !== 'load' || typeof params.loaderId !== 'string') return;
        observedLoaders.add(params.loaderId);
        if (expectedLoaderId && params.loaderId === expectedLoaderId) finish();
      });
      offWithinDocument = this.cdp.on('Page.navigatedWithinDocument', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || sessionId !== this.sessionId || params.frameId !== frameId) return;
        if (typeof params.url === 'string') observedSameDocumentUrls.add(params.url);
        if (navigationResponseReceived && !expectedLoaderId && typeof params.url === 'string' && matchesRequestedUrl(params.url)) finish();
      });
      offDetached = this.cdp.on('Target.detachedFromTarget', params => {
        if (params.sessionId === sessionId) {
          complete(new Error(`Browser page ${targetId} was detached while navigating to ${url}`));
        }
      });
      offDisconnected = this.cdp.on('CDP.disconnected', () => {
        complete(new Error(`CDP connection closed while navigating to ${url}`));
      });
      timer = setTimeout(() => {
        finish(new Error(`Timed out waiting for navigation to complete: ${url}`));
      }, 10000);
      timer.unref?.();
    });
    // The navigation timeout can fire while Page.navigate is still pending.
    // Attach a rejection handler now; the original promise remains awaitable below.
    void navigationReady.catch(() => undefined);

    try {
      const result = await this.cdp.send<{ errorText?: string; frameId?: string; loaderId?: string; isDownload?: boolean }>(
        'Page.navigate', { url }, sessionId
      );
      if (result.errorText) throw new Error(`Navigation failed: ${result.errorText}`);
      if (result.frameId && result.frameId !== frameId) {
        throw new Error('Navigation completed for a different frame than the active main frame');
      }
      if (result.isDownload) throw new Error('Navigation resulted in a download instead of a document load');

      expectedLoaderId = result.loaderId;
      navigationResponseReceived = true;
      if (expectedLoaderId && observedLoaders.has(expectedLoaderId)) complete();
      else if (!expectedLoaderId && [...observedSameDocumentUrls].some(matchesRequestedUrl)) complete();

      await navigationReady;
    } catch (error) {
      complete(error instanceof Error ? error : new Error(String(error)));
      await navigationReady.catch(() => undefined);
      throw error;
    }

    if (sessionId !== this.sessionId) {
      throw new Error('The active browser page changed while navigation was in progress');
    }
    await this.refreshExecutionContext(sessionId);
    if (sessionId !== this.sessionId) {
      throw new Error('The active browser page changed while navigation was in progress');
    }
    this.initializeEngines();
  }

  /**
   * Wait for a top-level document navigation or a same-document SPA route change.
   * Call this before the action that triggers navigation:
   *   const navigation = browser.waitForNavigation();
   *   await browser.click({ type: 'css', value: 'a.next' });
   *   await navigation;
   */
  async waitForNavigation(options: NavigationWaitOptions = {}): Promise<void> {
    const waitUntil = options.waitUntil ?? 'load';
    const timeoutMs = options.timeoutMs ?? 10000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('Navigation timeoutMs must be a positive finite number');
    }

    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const frameId = this.mainFrameId;
    if (!sessionId || !targetId || !frameId) throw new Error('No active page is available for navigation');

    const startingLoaderId = this.mainFrameLoaderId;
    let settled = false;
    let polling = false;
    let timer: NodeJS.Timeout | undefined;
    let pollTimer: NodeJS.Timeout | undefined;
    let offWithinDocument = () => {};
    let offDetached = () => {};
    let offDisconnected = () => {};

    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        if (pollTimer) clearTimeout(pollTimer);
        offWithinDocument();
        offDetached();
        offDisconnected();
      };
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };

      const finishAfterNavigation = async (): Promise<void> => {
        if (settled) return;
        if (this.sessionId !== sessionId) {
          finish(new Error(`Browser page ${targetId} changed while waiting for navigation`));
          return;
        }
        try {
          // refreshExecutionContext reads the current main-frame loader. Do not
          // overwrite it with the loader observed before an intervening nav.
          await this.refreshExecutionContext(sessionId);
          if (settled) return;
          if (this.sessionId !== sessionId) {
            finish(new Error(`Browser page ${targetId} changed while waiting for navigation`));
            return;
          }
          this.initializeEngines();
          finish();
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      };

      offWithinDocument = this.cdp.on('Page.navigatedWithinDocument', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || params.frameId !== frameId) return;
        if (this.sessionId !== sessionId) {
          finish(new Error(`Browser page ${targetId} changed while waiting for navigation`));
          return;
        }
        // Same-document SPA and hash changes keep the current execution context.
        finish();
      });

      offDetached = this.cdp.on('Target.detachedFromTarget', params => {
        if (params.sessionId === sessionId) {
          finish(new Error(`Browser page ${targetId} was detached while waiting for navigation`));
        }
      });
      offDisconnected = this.cdp.on('CDP.disconnected', () => {
        finish(new Error('CDP connection closed while waiting for navigation'));
      });

      // Event delivery differs for some Chromium navigation paths. Poll the
      // main-frame loader directly so data: URLs and headless link navigations
      // are not dependent on Page.lifecycleEvent being emitted.
      const poll = async (): Promise<void> => {
        if (settled || polling) return;
        polling = true;
        try {
          if (this.sessionId !== sessionId) {
            finish(new Error(`Browser page ${targetId} changed while waiting for navigation`));
            return;
          }
          const tree = await this.cdp.send<any>('Page.getFrameTree', {}, sessionId);
          if (this.sessionId !== sessionId) {
            finish(new Error(`Browser page ${targetId} changed while waiting for navigation`));
            return;
          }
          const frame = tree?.frameTree?.frame as { id?: string; loaderId?: string } | undefined;
          if (frame?.id === frameId && frame.loaderId && frame.loaderId !== startingLoaderId) {
            if (waitUntil === 'commit') {
              await finishAfterNavigation();
              return;
            }

            const ready = await this.cdp.send<any>('Runtime.evaluate', {
              expression: 'document.readyState',
              returnByValue: true,
              awaitPromise: true
            }, sessionId);
            const state = ready?.result?.value;
            const isReady = waitUntil === 'domcontentloaded'
              ? state === 'interactive' || state === 'complete'
              : state === 'complete';
            if (isReady) {
              await finishAfterNavigation(frame.loaderId);
              return;
            }
          }
        } catch {
          // A navigation can destroy the old execution context between polls.
          // Retry against Page.getFrameTree until the requested timeout.
        } finally {
          polling = false;
        }
        if (!settled) pollTimer = setTimeout(() => { void poll(); }, 50);
      };

      timer = setTimeout(() => {
        finish(new Error(`Timed out waiting for main-frame navigation (waitUntil=${waitUntil}) after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      void poll();
    });
  }

  async setContent(html: string): Promise<void> {
    const expression = `(() => { const parsed=new DOMParser().parseFromString(${JSON.stringify(html)},'text/html'); document.title=parsed.title; document.head.innerHTML=parsed.head.innerHTML; document.body.innerHTML=parsed.body.innerHTML; })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, this.sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'Unable to set page content');
  }

  async evaluate<T = unknown>(expression: string): Promise<T> {
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, contextId: this.contextId, returnByValue: true, awaitPromise: true }, this.sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Page evaluation failed');
    return result.result?.value as T;
  }

  async wait(ms: number): Promise<void> { await delay(ms); }
  async waitFor(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.pollUntil(async () => (await this.locators.count(locator)) > 0, timeoutMs, `Timed out waiting for element: ${JSON.stringify(locator)}`);
  }
  async waitForVisible(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.pollUntil(async () => { const m = await this.locators.find(locator); return m.length === 1 && !!m[0]!.rect && m[0]!.rect!.width > 0 && m[0]!.rect!.height > 0; }, timeoutMs, `Timed out waiting for visible element: ${JSON.stringify(locator)}`);
  }
  async waitForEnabled(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.pollUntil(async () => { const m = await this.locators.find(locator); return m.length === 1 && !('disabled' in (m[0]!.attributes ?? {})) && m[0]!.attributes?.['aria-disabled'] !== 'true'; }, timeoutMs, `Timed out waiting for enabled element: ${JSON.stringify(locator)}`);
  }
  async waitForText(locator: Locator, expected: string, timeoutMs = 10000): Promise<void> {
    await this.pollUntil(async () => { try { return (await this.getText(locator)).includes(expected); } catch { return false; } }, timeoutMs, `Timed out waiting for text ${JSON.stringify(expected)}`);
  }
  async waitForUrl(expected: string | RegExp, timeoutMs = 10000): Promise<void> {
    // Clone the expression and remove stateful flags. RegExp.test() advances
    // lastIndex for global/sticky expressions, which makes polling inconsistent.
    const matcher = typeof expected === 'string'
      ? undefined
      : new RegExp(expected.source, expected.flags.replace(/[gy]/g, ''));

    await this.pollUntil(async () => {
      const current = await this.url();
      return matcher ? matcher.test(current) : current.includes(expected as string);
    }, timeoutMs, `Timed out waiting for URL: ${String(expected)}`);
  }
  private async pollUntil(check: () => Promise<boolean>, timeoutMs: number, message: string): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) { if (await check()) return; await delay(100); }
    throw new Error(message);
  }

  async click(locator: Locator): Promise<void> {
    await this.runInputAction(() => this.input.click(locator));
  }
  async type(locator: Locator, value: string): Promise<void> {
    await this.runInputAction(() => this.input.type(locator, value));
  }
  async clear(locator: Locator): Promise<void> {
    await this.runInputAction(() => this.input.clear(locator));
  }
  async submit(locator: Locator): Promise<void> {
    await this.runInputAction(() => this.input.submit(locator));
  }
  async press(key: string): Promise<void> {
    await this.runInputAction(() => this.input.press(key));
  }
  async scroll(deltaX = 0, deltaY = 500): Promise<void> {
    await this.runInputAction(() => this.input.scroll(deltaX, deltaY));
  }
  async find(locator: Locator) { return this.locators.find(locator); }

  async selectOption(locator: Locator, value: string): Promise<void> {
    const expression = `(() => { const l=${JSON.stringify(locator)}; let e;
      if(l.type==='css')e=document.querySelector(l.value); else if(l.type==='id')e=document.getElementById(l.value); else if(l.type==='xpath')e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; else if(l.type==='name')e=document.getElementsByName(l.value)[0]; else if(l.type==='testid')e=Array.from(document.querySelectorAll('[data-testid]')).find(x=>x.getAttribute('data-testid')===l.value);
      if(!(e instanceof HTMLSelectElement))throw new Error('Locator did not resolve to a select element'); const v=${JSON.stringify(value)}; if(!Array.from(e.options).some(o=>o.value===v))throw new Error('Select option value not found: '+v); const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')?.set; setter?.call(e,v); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return e.value; })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, contextId: this.contextId, returnByValue: true }, this.sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Select operation failed');
  }

  async setChecked(locator: Locator, checked: boolean): Promise<void> {
    const matches = await this.locators.find(locator);
    if (matches.length !== 1) throw new Error(`Expected one checkbox/radio, found ${matches.length}`);
    const current = await this.evaluate<{checked:boolean;type:string}>(`(() => { const e=${this.resolveElementExpression(locator)}; if(!(e instanceof HTMLInputElement)||!['checkbox','radio'].includes(e.type))throw new Error('Element is not a checkbox/radio'); return {checked:e.checked,type:e.type}; })()`);
    if (current.checked === checked) return;
    if (!checked && current.type === 'radio') throw new Error('A selected radio button cannot be unchecked independently');
    await this.click(locator);
  }

  private resolveElementExpression(locator: Locator): string {
    const l = JSON.stringify(locator);
    return `(() => { const l=${l}; if(l.type==='id')return document.getElementById(l.value); if(l.type==='css')return document.querySelector(l.value); if(l.type==='xpath')return document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; if(l.type==='name')return document.getElementsByName(l.value)[0]; if(l.type==='testid')return Array.from(document.querySelectorAll('[data-testid]')).find(x=>x.getAttribute('data-testid')===l.value); if(l.type==='class')return document.getElementsByClassName(l.value)[0]; if(l.type==='text')return Array.from(document.querySelectorAll('body *')).find(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value)); return null; })()`;
  }

  async startRecording(options: RecorderOptions = {}): Promise<void> {
    if (!this.recorder) this.recorder = new NovaRecorder(this.cdp, this.sessionId, options);
    if (this.recorder.isRecording()) throw new Error('AutoNava recording is already active');
    await this.recorder.start();
  }
  async stopRecording(): Promise<RecordedStep[]> { return this.recorder ? this.recorder.stop() : []; }
  getRecordedSteps(): RecordedStep[] { return this.recorder?.getSteps() ?? []; }
  clearRecording(): void { this.recorder?.clear(); }
  async saveRecording(path: string): Promise<void> {
    const workflow = { format: 'autonava-workflow', version: '1.0', recordedAt: new Date().toISOString(), steps: this.getRecordedSteps() };
    await writeFile(path, JSON.stringify(workflow, null, 2), 'utf8');
  }

  async captureDOM(options: CaptureOptions = {}): Promise<ElementCapture[]> { return this.domCapture.captureAll(options); }
  async inspectElement(locator: Locator): Promise<ElementCapture> { return this.domCapture.inspect(locator); }
  async getText(locator: Locator): Promise<string> {
    const matches = await this.locators.find(locator);
    if (matches.length !== 1) throw new Error(`Expected one element, found ${matches.length}: ${JSON.stringify(locator)}`);
    return matches[0]!.text ?? '';
  }
  async getAttribute(locator: Locator, attribute: string): Promise<string | null> {
    const matches = await this.locators.find(locator);
    if (matches.length !== 1) throw new Error(`Expected one element, found ${matches.length}`);
    if (attribute.toLowerCase() === 'value' && matches[0]!.sensitive) return null;
    return matches[0]!.attributes?.[attribute] ?? null;
  }
  async getTableData(locator: Locator): Promise<string[][]> {
    const expression = `(() => { const l=${JSON.stringify(locator)}; let e; if(l.type==='css')e=document.querySelector(l.value); else if(l.type==='id')e=document.getElementById(l.value); else if(l.type==='xpath')e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; else return []; if(!e)throw new Error('Table not found'); return Array.from(e.querySelectorAll('tr')).map(r=>Array.from(r.querySelectorAll('th,td')).map(c=>(c.innerText||c.textContent||'').trim())); })()`;
    return this.evaluate<string[][]>(expression);
  }
  async screenshot(path: string): Promise<void> {
    const result = await this.cdp.send<any>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, this.sessionId);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path, Buffer.from(result.data, 'base64'));
  }
  async url(): Promise<string> { return this.evaluate<string>('location.href'); }
  async close(): Promise<void> {
    if (this.recorder?.isRecording()) await this.recorder.stop().catch(() => undefined);
    await this.cdp.close().catch(() => undefined);
    await this.launcher.close();
  }
}
