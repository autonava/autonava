import { ChromiumLauncher, type ChromiumLaunchOptions } from './ChromiumLauncher.js';
import { CdpClient } from '../cdp/CdpClient.js';
import { LocatorEngine, type Locator, type LocatorFallbackCandidate, type LocatorResolution } from '../dom/LocatorEngine.js';
import { InputEngine, type ActionOptions } from '../input/InputEngine.js';
import { DOMCaptureEngine, type CaptureOptions, type ElementCapture } from '../dom/DOMCaptureEngine.js';
import { LocatorReviewEngine, type LocatorReviewReport } from '../dom/LocatorReviewEngine.js';
import { LocatorSelfHealingEngine, type LocatorHealingOptions, type LocatorHealingResult, type LocatorHealingSnapshot } from '../dom/LocatorSelfHealingEngine.js';
import { NovaRecorder, type RecorderOptions, type RecordedStep } from '../recorder/Recorder.js';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { PageSession } from './PageSession.js';

const MAX_EXECUTION_CONTEXT_RECOVERY_ATTEMPTS = 5;
import { AutoNavaBrowserClosedError, AutoNavaEvaluationError, AutoNavaNavigationError, AutoNavaProtocolError, AutoNavaStrictLocatorError, AutoNavaTargetClosedError, AutoNavaTimeoutError, AutoNavaValidationError } from '../errors/AutoNavaError.js';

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
  private readonly pageSession = new PageSession();
  private get sessionId(): string { return this.pageSession.sessionId!; }
  private set sessionId(value: string) { this.pageSession.sessionId = value; }
  private get targetId(): string { return this.pageSession.targetId!; }
  private set targetId(value: string) { this.pageSession.targetId = value; }
  private get contextId(): number { return this.pageSession.contextId!; }
  private set contextId(value: number) { this.pageSession.contextId = value; }
  private get mainFrameId(): string { return this.pageSession.mainFrameId!; }
  private set mainFrameId(value: string) { this.pageSession.mainFrameId = value; }
  private get mainFrameLoaderId(): string | undefined { return this.pageSession.mainFrameLoaderId; }
  private set mainFrameLoaderId(value: string | undefined) { this.pageSession.mainFrameLoaderId = value; }
  private locators!: LocatorEngine;
  private input!: InputEngine;
  private domCapture!: DOMCaptureEngine;
  private recorder?: NovaRecorder;
  private popupWaiterActive = false;
  private activeInputActions = 0;
  private inputIdleWaiters: Array<() => void> = [];
  private activePageOperations = 0;
  private pageOperationsIdleWaiters: Array<() => void> = [];
  private pageTransitionActive = false;
  private pageTransitionWaiters: Array<() => void> = [];
  private get pageGeneration(): number { return this.pageSession.generation; }
  private pageGenerationWaiters = new Set<() => void>();
  private closed = false;
  private executionContextInvalidated = false;
  private executionContextInvalidationVersion = 0;
  private executionContextRecovery?: Promise<void>;
  private pageContextListeners: Array<() => void> = [];
  private activeTargetClosedError?: AutoNavaTargetClosedError;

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

  private clearPageContextListeners(): void {
    for (const off of this.pageContextListeners.splice(0)) off();
  }

  private invalidateExecutionContext(sessionId: string): void {
    if (this.sessionId !== sessionId) return;
    this.executionContextInvalidated = true;
    this.executionContextInvalidationVersion += 1;
  }

  private initializeEngines(): void {
    this.clearPageContextListeners();
    this.executionContextInvalidated = false;
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const frameId = this.mainFrameId;
    this.activeTargetClosedError = undefined;
    this.pageContextListeners.push(this.cdp.on('Target.detachedFromTarget', params => {
      if (params.sessionId === sessionId && this.sessionId === sessionId) {
        this.activeTargetClosedError = new AutoNavaTargetClosedError(
          `Active browser page ${targetId ?? '<unknown>'} was detached`,
          { details: { operation: 'activePage', targetId, sessionId } }
        );
      }
    }));
    this.pageContextListeners.push(this.cdp.on('Runtime.executionContextsCleared', (_params, eventSessionId) => {
      if (eventSessionId === sessionId) this.invalidateExecutionContext(sessionId);
    }));
    this.pageContextListeners.push(this.cdp.on('Runtime.executionContextDestroyed', (params, eventSessionId) => {
      if (eventSessionId === sessionId && params.executionContextId === this.contextId) {
        this.invalidateExecutionContext(sessionId);
      }
    }));
    this.pageContextListeners.push(this.cdp.on('Page.frameNavigated', (params, eventSessionId) => {
      const frame = params.frame as { id?: string; parentId?: string } | undefined;
      if (eventSessionId === sessionId && frame?.id === frameId && !frame.parentId) {
        this.invalidateExecutionContext(sessionId);
      }
    }));
    this.locators = new LocatorEngine(this.cdp, this.sessionId, this.contextId);
    this.input = new InputEngine(this.cdp, this.sessionId, this.contextId, this.locators);
    this.domCapture = new DOMCaptureEngine(this.cdp, this.sessionId, this.contextId);
  }

  /** Rebuild page-bound engines after Chromium destroys the current execution context. */
  private async ensureExecutionContext(): Promise<void> {
    if (!this.executionContextInvalidated) return;
    if (this.executionContextRecovery) return this.executionContextRecovery;

    const recovery = (async () => {
      for (let attempt = 1; this.executionContextInvalidated && attempt <= MAX_EXECUTION_CONTEXT_RECOVERY_ATTEMPTS; attempt += 1) {
        const sessionId = this.sessionId;
        const targetId = this.targetId;
        const invalidationVersion = this.executionContextInvalidationVersion;
        if (!sessionId || !targetId) throw new AutoNavaTargetClosedError('No active page is available to recover its execution context');
        await this.refreshExecutionContext(sessionId);
        this.assertPageUnchanged(sessionId, targetId);
        // A second navigation/context-destroyed event may arrive while the
        // isolated world is being created. Retry only a bounded number of times.
        if (invalidationVersion !== this.executionContextInvalidationVersion) {
          if (attempt === MAX_EXECUTION_CONTEXT_RECOVERY_ATTEMPTS) {
            throw new AutoNavaNavigationError('Execution context did not stabilise after repeated invalidation', {
              details: { operation: 'ensureExecutionContext', targetId, sessionId, recoveryAttempts: attempt }
            });
          }
          continue;
        }
        this.initializeEngines();
      }
      if (this.executionContextInvalidated) {
        throw new AutoNavaNavigationError('Execution context could not be recovered within the retry limit', {
          details: { operation: 'ensureExecutionContext', targetId: this.targetId, sessionId: this.sessionId, recoveryAttempts: MAX_EXECUTION_CONTEXT_RECOVERY_ATTEMPTS }
        });
      }
    })();
    this.executionContextRecovery = recovery;
    try {
      await recovery;
    } finally {
      if (this.executionContextRecovery === recovery) this.executionContextRecovery = undefined;
    }
  }

  /**
   * Track input commands that must complete on the current target before
   * waitForPopup adopts a newly-created page. Switching CDP sessions while
   * Input.dispatchMouseEvent is still in flight can interrupt the click.
   */
  private async waitForPageReady(): Promise<void> {
    while (this.pageTransitionActive) {
      await new Promise<void>(resolve => this.pageTransitionWaiters.push(resolve));
    }
    if (this.closed) throw new AutoNavaBrowserClosedError();
    if (this.activeTargetClosedError) throw this.activeTargetClosedError;
    if (!this.sessionId || !this.targetId || !this.contextId) throw new AutoNavaTargetClosedError('No active browser page is ready');
    await this.ensureExecutionContext();
  }

  private async runPageOperation<T>(operation: () => Promise<T>): Promise<T> {
    while (this.pageTransitionActive) {
      await new Promise<void>(resolve => this.pageTransitionWaiters.push(resolve));
    }
    if (this.closed) throw new AutoNavaBrowserClosedError();
    if (this.activeTargetClosedError) throw this.activeTargetClosedError;
    if (!this.sessionId || !this.targetId || !this.contextId) throw new AutoNavaTargetClosedError('No active browser page is ready');
    this.activePageOperations += 1;
    try {
      await this.ensureExecutionContext();
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      const result = await operation();
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      return result;
    } catch (error) {
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      throw error;
    } finally {
      this.activePageOperations -= 1;
      if (this.activePageOperations === 0) {
        for (const resolve of this.pageOperationsIdleWaiters.splice(0)) resolve();
      }
    }
  }

  private async runInputAction<T>(action: () => Promise<T>): Promise<T> {
    while (this.pageTransitionActive) {
      await new Promise<void>(resolve => this.pageTransitionWaiters.push(resolve));
    }
    if (this.closed) throw new AutoNavaBrowserClosedError();
    if (this.activeTargetClosedError) throw this.activeTargetClosedError;
    if (!this.sessionId || !this.targetId || !this.contextId) throw new AutoNavaTargetClosedError('No active browser page is ready');
    this.activeInputActions += 1;
    try {
      await this.ensureExecutionContext();
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      const result = await action();
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      return result;
    } catch (error) {
      if (this.activeTargetClosedError) throw this.activeTargetClosedError;
      throw error;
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

  private async waitForPageOperationsIdle(): Promise<void> {
    if (this.activePageOperations === 0) return;
    await new Promise<void>(resolve => this.pageOperationsIdleWaiters.push(resolve));
  }

  /**
   * Serialize page transitions against input actions. The transition lock is
   * acquired before waiting for existing input to drain, preventing new input
   * from racing in between the idle check and CDP session detachment.
   */
  private async runPageTransition<T>(transition: () => Promise<T>, allowClosed = false): Promise<T> {
    while (this.pageTransitionActive) {
      await new Promise<void>(resolve => this.pageTransitionWaiters.push(resolve));
    }
    if (this.closed && !allowClosed) throw new AutoNavaBrowserClosedError();
    this.pageTransitionActive = true;
    try {
      await Promise.all([this.waitForInputIdle(), this.waitForPageOperationsIdle()]);
      return await transition();
    } finally {
      this.pageTransitionActive = false;
      for (const resolve of this.pageTransitionWaiters.splice(0)) resolve();
    }
  }

  private assertPageUnchanged(sessionId: string, targetId: string): void {
    if (this.activeTargetClosedError) throw this.activeTargetClosedError;
    if (!this.pageSession.matches(sessionId, targetId)) {
      throw new AutoNavaNavigationError('The active browser page changed while the operation was in progress', { details: { operation: 'pageOperation', targetId, sessionId, generation: this.pageSession.generation } });
    }
  }

  private async createExecutionContext(sessionId: string): Promise<{ frameId: string; loaderId?: string; contextId: number }> {
    const frameTree = await this.cdp.send<any>('Page.getFrameTree', {}, sessionId);
    const frame = frameTree.frameTree.frame as { id: string; loaderId?: string };
    const world = await this.cdp.send<{ executionContextId: number }>('Page.createIsolatedWorld', {
      frameId: frame.id, worldName: 'AUTONAVA_Automation', grantUniveralAccess: false
    }, sessionId);
    return { frameId: frame.id, loaderId: frame.loaderId, contextId: world.executionContextId };
  }

  private async refreshExecutionContext(expectedSessionId = this.sessionId): Promise<void> {
    if (!expectedSessionId) throw new AutoNavaTargetClosedError('No active page is available to initialize its execution context');
    const context = await this.createExecutionContext(expectedSessionId);
    // Never publish a context captured from a session that is no longer active.
    if (this.sessionId !== expectedSessionId) {
      throw new AutoNavaNavigationError('The active browser page changed while its execution context was being initialized');
    }
    this.mainFrameId = context.frameId;
    this.mainFrameLoaderId = context.loaderId;
    this.contextId = context.contextId;
  }

  private async activatePage(targetId: string): Promise<void> {
    await this.runPageTransition(() => this.activatePageInternal(targetId));
  }

  private async activatePageInternal(targetId: string): Promise<void> {
    if (this.recorder?.isRecording()) {
      throw new AutoNavaValidationError('Stop the active recording before switching browser tabs', { details: { operation: 'switchPage', targetId } });
    }

    // Keep the current page session published until the destination has been
    // fully attached, enabled and given an isolated execution context. This
    // prevents a failed activation from exposing a half-initialized page.
    const previousSessionId = this.sessionId;
    const attached = await this.cdp.send<{ sessionId: string }>(
      'Target.attachToTarget',
      { targetId, flatten: true }
    );
    const nextSessionId = attached.sessionId;

    try {
      await this.cdp.send('Page.enable', {}, nextSessionId);
      await this.cdp.send('Page.setLifecycleEventsEnabled', { enabled: true }, nextSessionId);
      await this.cdp.send('Runtime.enable', {}, nextSessionId);
      const context = await this.createExecutionContext(nextSessionId);

      // Best-effort foreground activation keeps input reliable for background
      // tabs, particularly in Chromium's newer headless mode.
      await this.cdp.send('Target.activateTarget', { targetId }).catch(() => undefined);

      this.pageSession.activate({
        sessionId: nextSessionId,
        targetId,
        contextId: context.contextId,
        mainFrameId: context.frameId,
        mainFrameLoaderId: context.loaderId
      });
      for (const notify of this.pageGenerationWaiters) notify();
      this.recorder = undefined;
      this.initializeEngines();

      if (previousSessionId && previousSessionId !== nextSessionId) {
        await this.cdp.send('Target.detachFromTarget', { sessionId: previousSessionId }).catch(() => undefined);
      }
    } catch (error) {
      await this.cdp.send('Target.detachFromTarget', { sessionId: nextSessionId }).catch(() => undefined);
      // If the previous target was already closed (closePage), there is no
      // valid session to preserve. Do not leave its listeners attached.
      if (!previousSessionId) this.clearPageContextListeners();
      throw error;
    }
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
    await this.waitForPageReady();
    const timeoutMs = options.timeoutMs ?? 10000;
    const switchTo = options.switchTo ?? true;
    const allowUnverified = options.allowUnverified ?? false;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new AutoNavaValidationError('Popup timeoutMs must be a positive finite number', { details: { operation: 'waitForPopup', timeoutMs } });
    }
    if (this.popupWaiterActive) {
      throw new AutoNavaValidationError('A popup wait is already active on this AutoNavaBrowser', { details: { operation: 'waitForPopup' } });
    }
    if (!this.targetId) throw new AutoNavaTargetClosedError('No active page is available to observe popups', { details: { operation: 'waitForPopup' } });

    const openerId = this.targetId;
    const openerSessionId = this.sessionId;
    const openerGeneration = this.pageGeneration;
    this.popupWaiterActive = true;

    let info: BrowserPageInfo;
    try {
      info = await new Promise<BrowserPageInfo>((resolve, reject) => {
        let settled = false;
        let off = () => {};
        let offPageGeneration = () => {};
        let offOriginDetach = () => {};
        let timer: NodeJS.Timeout | undefined;
        let pollTimer: NodeJS.Timeout | undefined;
        let polling = false;
        let baselineReady = false;
        let existingIds = new Set<string>();

        const cleanup = (): void => {
          off();
          offPageGeneration();
          offOriginDetach();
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

        const onPageGeneration = (): void => {
          if (this.pageGeneration !== openerGeneration) {
            finish(new AutoNavaNavigationError('The active page changed while waiting for a popup', {
              details: { operation: 'waitForPopup', targetId: openerId, sessionId: openerSessionId }
            }));
          }
        };
        this.pageGenerationWaiters.add(onPageGeneration);
        offPageGeneration = () => this.pageGenerationWaiters.delete(onPageGeneration);
        offOriginDetach = this.cdp.on('Target.detachedFromTarget', params => {
          if (params.sessionId === openerSessionId) {
            finish(new AutoNavaTargetClosedError('The popup opener page was detached while waiting for a popup', {
              details: { operation: 'waitForPopup', targetId: openerId, sessionId: openerSessionId }
            }));
          }
        });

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
          finish(new AutoNavaTimeoutError(`Timed out waiting for a popup opened by page ${openerId} after ${timeoutMs}ms`, { details: { operation: 'waitForPopup', targetId: openerId, timeoutMs } }));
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

    if (this.pageGeneration !== openerGeneration || this.sessionId !== openerSessionId || this.targetId !== openerId) {
      throw new AutoNavaNavigationError('The active page changed while waiting for a popup', {
        details: { operation: 'waitForPopup', targetId: openerId, sessionId: openerSessionId }
      });
    }
    if (switchTo) {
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
    return this.runPageTransition(async () => {
      if (this.recorder?.isRecording()) {
        throw new AutoNavaValidationError('Stop the active recording before opening another browser tab', { details: { operation: 'newPage' } });
      }
      const created = await this.cdp.send<{ targetId: string }>('Target.createTarget', { url });
      await this.activatePageInternal(created.targetId);
      return created.targetId;
    });
  }

  /** Switch the active AutoNava page session to an already-open tab. */
  async switchPage(targetId: string): Promise<void> {
    await this.runPageTransition(async () => {
      if (!targetId.trim()) throw new AutoNavaValidationError('A non-empty page target ID is required', { details: { operation: 'switchPage' } });
      if (targetId === this.targetId) return;
      const pages = await this.listPages();
      if (!pages.some(page => page.targetId === targetId)) {
        throw new AutoNavaTargetClosedError(`No open page found for target ID: ${targetId}`, { details: { operation: 'switchPage', targetId } });
      }
      await this.activatePageInternal(targetId);
    });
  }

  /**
   * Close a tab. If it was active, AutoNava selects another open tab or creates
   * a replacement blank tab so the browser instance remains usable.
   */
  async closePage(targetId?: string): Promise<void> {
    await this.runPageTransition(() => this.closePageInternal(targetId ?? this.targetId));
  }

  private async closePageInternal(targetId = this.targetId): Promise<void> {
    if (!targetId) throw new AutoNavaTargetClosedError('No active page to close', { details: { operation: 'closePage' } });
    if (targetId === this.targetId && this.recorder?.isRecording()) {
      throw new AutoNavaValidationError('Stop the active recording before closing its browser tab', { details: { operation: 'closePage', targetId } });
    }

    const pages = await this.listPages();
    if (!pages.some(page => page.targetId === targetId)) {
      throw new AutoNavaTargetClosedError(`No open page found for target ID: ${targetId}`, { details: { operation: 'closePage', targetId } });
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
      throw new AutoNavaTargetClosedError(`Chromium refused to close page: ${targetId}`, { details: { operation: 'closePage', targetId } });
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
    await this.activatePageInternal(nextPage?.targetId ?? replacement!.targetId);
  }

  async open(url: string): Promise<void> {
      return this.runPageOperation(async () => {
      const sessionId = this.sessionId;
      const targetId = this.targetId;
      const frameId = this.mainFrameId;
      if (!sessionId || !targetId || !frameId) throw new AutoNavaTargetClosedError('No active page is available for navigation', { details: { operation: 'waitForNavigation' } });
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
            complete(new AutoNavaTargetClosedError(`Browser page ${targetId} was detached while navigating to ${url}`, { details: { operation: 'open', targetId, sessionId, url } }));
          }
        });
        offDisconnected = this.cdp.on('CDP.disconnected', () => {
          complete(new AutoNavaProtocolError(`CDP connection closed while navigating to ${url}`, { details: { operation: 'open', targetId, sessionId, url } }));
        });
        timer = setTimeout(() => {
          finish(new AutoNavaTimeoutError(`Timed out waiting for navigation to complete: ${url}`, { details: { operation: 'open', targetId, sessionId, url, timeoutMs: 10000 } }));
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
        if (result.errorText) throw new AutoNavaNavigationError(`Navigation failed: ${result.errorText}`, { details: { operation: 'open', targetId, sessionId, url } });
        if (result.frameId && result.frameId !== frameId) {
          throw new AutoNavaNavigationError('Navigation completed for a different frame than the active main frame', { details: { operation: 'open', targetId, sessionId, url } });
        }
        if (result.isDownload) throw new AutoNavaNavigationError('Navigation resulted in a download instead of a document load', { details: { operation: 'open', targetId, sessionId, url } });
  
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
        throw new AutoNavaNavigationError('The active browser page changed while navigation was in progress', { details: { operation: 'open', targetId, sessionId, url } });
      }
      await this.refreshExecutionContext(sessionId);
      if (sessionId !== this.sessionId) {
        throw new AutoNavaNavigationError('The active browser page changed while navigation was in progress', { details: { operation: 'open', targetId, sessionId, url } });
      }
      this.initializeEngines();
    });
  }

  /**
   * Wait for a top-level document navigation or a same-document SPA route change.
   * Call this before the action that triggers navigation:
   *   const navigation = browser.waitForNavigation();
   *   await browser.click({ type: 'css', value: 'a.next' });
   *   await navigation;
   */
  async waitForNavigation(options: NavigationWaitOptions = {}): Promise<void> {
    await this.waitForPageReady();
    const waitUntil = options.waitUntil ?? 'load';
    const timeoutMs = options.timeoutMs ?? 10000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new AutoNavaValidationError('Navigation timeoutMs must be a positive finite number', { details: { operation: 'waitForNavigation', timeoutMs } });
    }

    // Bind the navigation wait to the page/session that was active when it
    // was armed. A later tab switch must not redirect this waiter.
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const frameId = this.mainFrameId;
    if (!sessionId || !targetId || !frameId) throw new AutoNavaTargetClosedError('No active page is available for navigation', { details: { operation: 'waitForNavigation', targetId, sessionId } });

    const startingLoaderId = this.mainFrameLoaderId;
    const expectedLifecycle = waitUntil === 'domcontentloaded' ? 'DOMContentLoaded' : 'load';

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      let completing = false;
      let candidateLoaderId: string | undefined;
      let lifecycleReady = false;
      let loadEventReady = false;
      let offFrameNavigated = () => {};
      let offWithinDocument = () => {};
      let offLifecycle = () => {};
      let offLoadEvent = () => {};
      let offDetached = () => {};
      let offDisconnected = () => {};
      let timer: NodeJS.Timeout | undefined;
      let pollTimer: NodeJS.Timeout | undefined;
      let polling = false;

      const cleanup = (): void => {
        offFrameNavigated();
        offWithinDocument();
        offLifecycle();
        offLoadEvent();
        offDetached();
        offDisconnected();
        if (timer) clearTimeout(timer);
        if (pollTimer) clearTimeout(pollTimer);
      };

      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };

      const finishAfterDocumentReady = async (loaderId?: string): Promise<void> => {
        if (settled || completing) return;
        completing = true;
        try {
          if (this.sessionId !== sessionId) {
            throw new AutoNavaNavigationError(`Browser page ${targetId} changed while waiting for navigation`, { details: { operation: 'waitForNavigation', targetId, sessionId } });
          }
          if (loaderId) this.mainFrameLoaderId = loaderId;
          await this.refreshExecutionContext(sessionId);
          if (settled) return;
          if (this.sessionId !== sessionId) throw new AutoNavaNavigationError(`Browser page ${targetId} changed while waiting for navigation`, { details: { operation: 'waitForNavigation', targetId, sessionId } });
          this.initializeEngines();
          finish();
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      };

      const maybeFinishNavigation = (): void => {
        if (!candidateLoaderId) return;
        if (waitUntil === 'domcontentloaded' && lifecycleReady) {
          void finishAfterDocumentReady(candidateLoaderId);
        } else if (waitUntil === 'load' && (loadEventReady || lifecycleReady)) {
          void finishAfterDocumentReady(candidateLoaderId);
        }
      };

      offFrameNavigated = this.cdp.on('Page.frameNavigated', (params, eventSessionId) => {
        if (eventSessionId !== sessionId) return;
        const frame = params.frame as { id?: string; loaderId?: string } | undefined;
        if (frame?.id !== frameId || !frame.loaderId) return;
        if (startingLoaderId && frame.loaderId === startingLoaderId) return;

        candidateLoaderId = frame.loaderId;
        if (waitUntil === 'commit') void finishAfterDocumentReady(frame.loaderId);
        else maybeFinishNavigation();
      });

      offWithinDocument = this.cdp.on('Page.navigatedWithinDocument', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || params.frameId !== frameId) return;
        // Same-document navigations (hash changes / history.pushState) retain
        // the current execution context, so no isolated world refresh is needed.
        if (this.sessionId !== sessionId) {
          finish(new AutoNavaNavigationError(`Browser page ${targetId} changed while waiting for navigation`, { details: { operation: 'waitForNavigation', targetId, sessionId } }));
          return;
        }
        finish();
      });

      offLifecycle = this.cdp.on('Page.lifecycleEvent', (params, eventSessionId) => {
        if (eventSessionId !== sessionId || params.frameId !== frameId) return;
        if (params.name !== expectedLifecycle || typeof params.loaderId !== 'string') return;
        if (startingLoaderId && params.loaderId === startingLoaderId) return;
        if (candidateLoaderId && params.loaderId !== candidateLoaderId) return;

        candidateLoaderId ??= params.loaderId;
        if (waitUntil === 'commit') void finishAfterDocumentReady(params.loaderId);
        else {
          lifecycleReady = true;
          maybeFinishNavigation();
        }
      });

      // Some Chromium navigations (notably data: URL navigations in headless
      // runs) can omit Page.lifecycleEvent load notifications. This event has
      // no loader ID, so accept it only after a new main-frame loader has been
      // positively observed on the same originating CDP session.
      if (waitUntil === 'load') {
        offLoadEvent = this.cdp.on('Page.loadEventFired', (_params, eventSessionId) => {
          if (eventSessionId !== sessionId || this.sessionId !== sessionId) return;
          if (!candidateLoaderId) return;
          loadEventReady = true;
          maybeFinishNavigation();
        });
      }

      offDetached = this.cdp.on('Target.detachedFromTarget', params => {
        if (params.sessionId === sessionId) {
          finish(new AutoNavaTargetClosedError(`Browser page ${targetId} was detached while waiting for navigation`, { details: { operation: 'waitForNavigation', targetId, sessionId } }));
        }
      });
      offDisconnected = this.cdp.on('CDP.disconnected', () => {
        finish(new AutoNavaProtocolError('CDP connection closed while waiting for navigation', { details: { operation: 'waitForNavigation', targetId, sessionId } }));
      });

      // Poll the frame tree as a fallback for Chromium paths that omit
      // frame/lifecycle events (for example, some data: URL navigations).
      const poll = async (): Promise<void> => {
        if (settled || polling) return;
        polling = true;
        try {
          if (this.sessionId !== sessionId) {
            finish(new AutoNavaNavigationError('Browser page ' + targetId + ' changed while waiting for navigation', { details: { operation: 'waitForNavigation', targetId, sessionId } }));
            return;
          }
          const tree = await this.cdp.send<any>('Page.getFrameTree', {}, sessionId);
          if (settled) return;
          if (this.sessionId !== sessionId) {
            finish(new AutoNavaNavigationError('Browser page ' + targetId + ' changed while waiting for navigation', { details: { operation: 'waitForNavigation', targetId, sessionId } }));
            return;
          }
          const frame = tree?.frameTree?.frame as { id?: string; loaderId?: string } | undefined;
          if (frame?.id === frameId && frame.loaderId && frame.loaderId !== startingLoaderId) {
            candidateLoaderId = frame.loaderId;
            if (waitUntil === 'commit') {
              void finishAfterDocumentReady(frame.loaderId);
              return;
            }
            const ready = await this.cdp.send<any>('Runtime.evaluate', {
              expression: 'document.readyState',
              returnByValue: true,
              awaitPromise: true
            }, sessionId);
            if (settled) return;
            const state = ready?.result?.value;
            const isReady = waitUntil === 'domcontentloaded'
              ? state === 'interactive' || state === 'complete'
              : state === 'complete';
            if (isReady) {
              void finishAfterDocumentReady(frame.loaderId);
              return;
            }
          }
        } catch {
          // A navigation may destroy the old execution context between polls.
          // Retry until the requested timeout or a matching lifecycle event.
        } finally {
          polling = false;
        }
        if (!settled) pollTimer = setTimeout(() => { void poll(); }, 50);
      };

      timer = setTimeout(() => {
        finish(new AutoNavaTimeoutError(`Timed out waiting for main-frame navigation (waitUntil=${waitUntil}) after ${timeoutMs}ms`, { details: { operation: 'waitForNavigation', targetId, sessionId, timeoutMs } }));
      }, timeoutMs);
      timer.unref?.();
      void poll();
    });
  }

  async setContent(html: string): Promise<void> {
    return this.runPageOperation(async () => {
    const expression = `(() => { const parsed=new DOMParser().parseFromString(${JSON.stringify(html)},'text/html'); document.title=parsed.title; document.head.innerHTML=parsed.head.innerHTML; document.body.innerHTML=parsed.body.innerHTML; })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, this.sessionId);
    if (result.exceptionDetails) throw new AutoNavaEvaluationError(result.exceptionDetails.text ?? 'Unable to set page content', { details: { operation: 'setContent', targetId: this.targetId, sessionId: this.sessionId } });
    });
  }

  async evaluate<T = unknown>(expression: string): Promise<T> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const contextId = this.contextId;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true }, sessionId);
    this.assertPageUnchanged(sessionId, targetId);
    if (result.exceptionDetails) throw new AutoNavaEvaluationError(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Page evaluation failed', { details: { operation: 'evaluate', targetId, sessionId } });
    return result.result?.value as T;
    });
  }

  async wait(ms: number): Promise<void> { await delay(ms); }
  async waitFor(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.waitForPageReady();
    const engine = this.locators;
    await this.pollUntilOnPage(async () => (await engine.count(locator)) > 0, timeoutMs, `Timed out waiting for element: ${JSON.stringify(locator)}`);
  }
  async waitForVisible(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.waitForPageReady();
    const engine = this.locators;
    await this.pollUntilOnPage(async () => { const m = await engine.find(locator); return m.length === 1 && !!m[0]!.rect && m[0]!.rect!.width > 0 && m[0]!.rect!.height > 0; }, timeoutMs, `Timed out waiting for visible element: ${JSON.stringify(locator)}`);
  }
  async waitForEnabled(locator: Locator, timeoutMs = 10000): Promise<void> {
    await this.waitForPageReady();
    const engine = this.locators;
    await this.pollUntilOnPage(async () => { const m = await engine.find(locator); return m.length === 1 && !('disabled' in (m[0]!.attributes ?? {})) && m[0]!.attributes?.['aria-disabled'] !== 'true'; }, timeoutMs, `Timed out waiting for enabled element: ${JSON.stringify(locator)}`);
  }
  async waitForText(locator: Locator, expected: string, timeoutMs = 10000): Promise<void> {
    await this.waitForPageReady();
    const engine = this.locators;
    await this.pollUntilOnPage(async () => { const matches = await engine.find(locator); return matches.length === 1 && (matches[0]!.text ?? '').includes(expected); }, timeoutMs, `Timed out waiting for text ${JSON.stringify(expected)}`);
  }
  async waitForUrl(expected: string | RegExp, timeoutMs = 10000): Promise<void> {
    await this.waitForPageReady();
    // Bind the wait to the session and execution context that were active when
    // it started. A tab switch must never redirect a pending wait to another page.
    const sessionId = this.sessionId;
    const contextId = this.contextId;
    const matcher = typeof expected === 'string'
      ? undefined
      : new RegExp(expected.source, expected.flags.replace(/[gy]/g, ''));

    await this.pollUntilOnPage(async () => {
      const result = await this.cdp.send<any>('Runtime.evaluate', {
        expression: 'location.href', contextId, returnByValue: true
      }, sessionId);
      if (result.exceptionDetails) throw new AutoNavaEvaluationError(result.exceptionDetails.text ?? 'URL evaluation failed', { details: { operation: 'waitForUrl', targetId: this.targetId, sessionId } });
      const current = String(result.result?.value ?? '');
      return matcher ? matcher.test(current) : current.includes(expected as string);
    }, timeoutMs, `Timed out waiting for URL: ${String(expected)}`);
  }
  /**
   * Poll only the page/session that was active when the wait began. Reject as
   * soon as Chromium detaches that session or navigates its main document.
   */
  private async pollUntilOnPage(check: () => Promise<boolean>, timeoutMs: number, message: string): Promise<void> {
    await this.waitForPageReady();
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const frameId = this.mainFrameId;
    const startingLoaderId = this.mainFrameLoaderId;

    if (!sessionId || !targetId) throw new AutoNavaTargetClosedError('Cannot wait without an active browser page', { details: { operation: 'pollUntilOnPage', targetId, sessionId } });
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new AutoNavaValidationError('Wait timeoutMs must be a positive finite number', { details: { operation: 'pollUntilOnPage', timeoutMs } });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let timeout: NodeJS.Timeout | undefined;
      const cleanup = (): void => {
        if (timer) clearTimeout(timer);
        if (timeout) clearTimeout(timeout);
        offDetached();
        offNavigated();
      };
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const offDetached = this.cdp.on('Target.detachedFromTarget', params => {
        if (params.sessionId === sessionId) {
          finish(new AutoNavaTargetClosedError(`Browser page ${targetId} was detached while waiting`, { details: { operation: 'wait', targetId, sessionId } }));
        }
      });
      const offNavigated = this.cdp.on('Page.frameNavigated', (params, eventSessionId) => {
        const frame = params.frame as { id?: string; loaderId?: string } | undefined;
        if (eventSessionId === sessionId && frame?.id === frameId &&
            frame.loaderId && frame.loaderId !== startingLoaderId) {
          finish(new AutoNavaNavigationError(`Browser page ${targetId} navigated while waiting`, { details: { operation: 'wait', targetId, sessionId } }));
        }
      });
      const poll = async (): Promise<void> => {
        if (settled) return;
        try {
          const matched = await check();
          if (this.sessionId !== sessionId || this.targetId !== targetId) {
            finish(new AutoNavaNavigationError(`Browser page ${targetId} changed while waiting`, { details: { operation: 'wait', targetId, sessionId } }));
            return;
          }
          if (matched) {
            finish();
            return;
          }
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        if (!settled) timer = setTimeout(() => { void poll(); }, 100);
      };
      timeout = setTimeout(() => finish(new AutoNavaTimeoutError(message, { details: { operation: 'wait', targetId, sessionId, timeoutMs } })), timeoutMs);
      void poll();
    });
  }

  async click(locator: Locator, options: ActionOptions = {}): Promise<void> {
    await this.runInputAction(() => this.input.click(locator, options));
  }
  async type(locator: Locator, value: string, options: ActionOptions = {}): Promise<void> {
    await this.runInputAction(() => this.input.type(locator, value, options));
  }
  async clear(locator: Locator, options: ActionOptions = {}): Promise<void> {
    await this.runInputAction(() => this.input.clear(locator, options));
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
  async find(locator: Locator) {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const matches = await this.locators.find(locator);
    this.assertPageUnchanged(sessionId, targetId);
    return matches;
    });
  }

  /** Resolve the first unique locator from a prioritized fallback list. */
  async resolveLocator(candidates: LocatorFallbackCandidate[]): Promise<LocatorResolution> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const result = await this.locators.resolve(candidates);
    this.assertPageUnchanged(sessionId, targetId);
    return result;
    });
  }

  /** Resolve a unique locator and click it, falling back when earlier strategies fail. */
  async clickWithFallback(candidates: LocatorFallbackCandidate[]): Promise<LocatorResolution> {
    const resolution = await this.resolveLocator(candidates);
    await this.click(resolution.locator);
    return resolution;
  }

  async selectOption(locator: Locator, value: string): Promise<void> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const contextId = this.contextId;
    const expression = `(() => { const l=${JSON.stringify(locator)}; let e;
      if(l.type==='css')e=document.querySelector(l.value); else if(l.type==='id')e=document.getElementById(l.value); else if(l.type==='xpath')e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; else if(l.type==='name')e=document.getElementsByName(l.value)[0]; else if(l.type==='testid')e=Array.from(document.querySelectorAll('[data-testid]')).find(x=>x.getAttribute('data-testid')===l.value);
      if(!(e instanceof HTMLSelectElement))throw new Error('Locator did not resolve to a select element'); const v=${JSON.stringify(value)}; if(!Array.from(e.options).some(o=>o.value===v))throw new Error('Select option value not found: '+v); const setter=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')?.set; setter?.call(e,v); e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return e.value; })()`;
    const result = await this.cdp.send<any>('Runtime.evaluate', { expression, contextId, returnByValue: true }, sessionId);
    this.assertPageUnchanged(sessionId, targetId);
    if (result.exceptionDetails) {
      const message = result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Select operation failed';
      if (message.includes('Locator did not resolve to a select element')) throw new AutoNavaStrictLocatorError(message, { details: { operation: 'selectOption', locator, targetId, sessionId } });
      throw new AutoNavaValidationError(message, { details: { operation: 'selectOption', locator, targetId, sessionId } });
    }
    });
  }

  async setChecked(locator: Locator, checked: boolean): Promise<void> {
    const matches = await this.find(locator);
    if (matches.length !== 1) throw new AutoNavaStrictLocatorError(`Expected one checkbox/radio, found ${matches.length}`, { details: { operation: 'setChecked', locator } });
    const current = await this.evaluate<{checked:boolean;type:string}>(`(() => { const e=${this.resolveElementExpression(locator)}; if(!(e instanceof HTMLInputElement)||!['checkbox','radio'].includes(e.type))throw new Error('Element is not a checkbox/radio'); return {checked:e.checked,type:e.type}; })()`);
    if (current.checked === checked) return;
    if (!checked && current.type === 'radio') throw new AutoNavaValidationError('A selected radio button cannot be unchecked independently', { details: { operation: 'setChecked', locator } });
    await this.click(locator);
  }

  private resolveElementExpression(locator: Locator): string {
    const l = JSON.stringify(locator);
    return `(() => { const l=${l}; if(l.type==='id')return document.getElementById(l.value); if(l.type==='css')return document.querySelector(l.value); if(l.type==='xpath')return document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; if(l.type==='name')return document.getElementsByName(l.value)[0]; if(l.type==='testid')return Array.from(document.querySelectorAll('[data-testid]')).find(x=>x.getAttribute('data-testid')===l.value); if(l.type==='class')return document.getElementsByClassName(l.value)[0]; if(l.type==='role'){const roleOf=x=>{const r=x.getAttribute('role');if(r)return r.trim().split(/\\s+/)[0].toLowerCase();const t=x.tagName.toLowerCase();if(t==='button'||(t==='input'&&['button','submit','reset'].includes(x.type)))return 'button';if(t==='input'&&['text','email','password','tel','url','number'].includes(x.type)||t==='textarea')return 'textbox';if(t==='input'&&x.type==='checkbox')return 'checkbox';if(t==='input'&&x.type==='radio')return 'radio';if(t==='select')return x.multiple?'listbox':'combobox';if(t==='a'&&x.hasAttribute('href'))return 'link';return null;};const nameOf=x=>x.getAttribute('aria-label')||(x.labels&&Array.from(x.labels).map(y=>y.innerText||y.textContent||'').join(' ').replace(/\\s+/g,' ').trim())||(x.innerText||x.textContent||'').replace(/\\s+/g,' ').trim();return Array.from(document.querySelectorAll('body *')).find(x=>roleOf(x)===String(l.role).toLowerCase()&&(l.name===undefined||(l.exact===false?nameOf(x).toLowerCase().includes(l.name.toLowerCase()):nameOf(x)===l.name)));} if(l.type==='text')return Array.from(document.querySelectorAll('body *')).find(x=>x.children.length===0&&(x.textContent||'').trim().includes(l.value)); return null; })()`;
  }

  async startRecording(options: RecorderOptions = {}): Promise<void> {
    return this.runPageOperation(async () => {
      if (!this.recorder) this.recorder = new NovaRecorder(this.cdp, this.sessionId, options);
      if (this.recorder.isRecording()) throw new AutoNavaValidationError('AutoNava recording is already active', { details: { operation: 'startRecording' } });
      await this.recorder.start();
    });
  }
  async stopRecording(): Promise<RecordedStep[]> {
    return this.runPageOperation(async () => this.recorder ? this.recorder.stop() : []);
  }
  getRecordedSteps(): RecordedStep[] { return this.recorder?.getSteps() ?? []; }
  clearRecording(): void { this.recorder?.clear(); }
  async saveRecording(path: string): Promise<void> {
    const workflow = { format: 'autonava-workflow', version: '1.0', recordedAt: new Date().toISOString(), steps: this.getRecordedSteps() };
    await writeFile(path, JSON.stringify(workflow, null, 2), 'utf8');
  }

  async captureDOM(options: CaptureOptions = {}): Promise<ElementCapture[]> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const result = await this.domCapture.captureAll(options);
    this.assertPageUnchanged(sessionId, targetId);
    return result;
    });
  }
  /** Inspect the current page and recommend unique, comparatively stable locators. */
  async reviewLocators(options: CaptureOptions = {}): Promise<LocatorReviewReport> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const captures = await this.domCapture.captureAll(options);
    this.assertPageUnchanged(sessionId, targetId);
    return new LocatorReviewEngine().review(captures);
    });
  }
  async inspectElement(locator: Locator): Promise<ElementCapture> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const result = await this.domCapture.inspect(locator);
    this.assertPageUnchanged(sessionId, targetId);
    return result;
    });
  }

  /** Capture a portable element fingerprint and fallback locators for later recovery. */
  async createHealingSnapshot(locator: Locator): Promise<LocatorHealingSnapshot> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const capture = await this.domCapture.inspect(locator);
    this.assertPageUnchanged(sessionId, targetId);
    return new LocatorSelfHealingEngine().createSnapshot(locator, capture);
    });
  }

  /** Resolve a saved locator snapshot. This method never performs an action. */
  async resolveWithHealing(snapshot: LocatorHealingSnapshot, options: LocatorHealingOptions = {}): Promise<LocatorHealingResult> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const result = await new LocatorSelfHealingEngine().resolve(snapshot, this.locators, options);
    this.assertPageUnchanged(sessionId, targetId);
    return result;
    });
  }
  async getText(locator: Locator): Promise<string> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const matches = await this.locators.find(locator);
    this.assertPageUnchanged(sessionId, targetId);
    if (matches.length !== 1) throw new AutoNavaStrictLocatorError(`Expected one element, found ${matches.length}: ${JSON.stringify(locator)}`, { details: { operation: 'getText', locator, targetId, sessionId } });
    return matches[0]!.text ?? '';
    });
  }
  async getAttribute(locator: Locator, attribute: string): Promise<string | null> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const matches = await this.locators.find(locator);
    this.assertPageUnchanged(sessionId, targetId);
    if (matches.length !== 1) throw new AutoNavaStrictLocatorError(`Expected one element, found ${matches.length}`, { details: { operation: 'getAttribute', locator, targetId, sessionId } });
    if (attribute.toLowerCase() === 'value' && matches[0]!.sensitive) return null;
    return matches[0]!.attributes?.[attribute] ?? null;
    });
  }
  async getTableData(locator: Locator): Promise<string[][]> {
    const expression = `(() => { const l=${JSON.stringify(locator)}; let e; if(l.type==='css')e=document.querySelector(l.value); else if(l.type==='id')e=document.getElementById(l.value); else if(l.type==='xpath')e=document.evaluate(l.value,document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue; else return []; if(!e)throw new Error('Table not found'); return Array.from(e.querySelectorAll('tr')).map(r=>Array.from(r.querySelectorAll('th,td')).map(c=>(c.innerText||c.textContent||'').trim())); })()`;
    return this.evaluate<string[][]>(expression);
  }
  async screenshot(path: string): Promise<void> {
    return this.runPageOperation(async () => {
    const sessionId = this.sessionId;
    const targetId = this.targetId;
    const result = await this.cdp.send<any>('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
    this.assertPageUnchanged(sessionId, targetId);
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path, Buffer.from(result.data, 'base64'));
    });
  }
  async url(): Promise<string> { return this.evaluate<string>('location.href'); }
  async close(): Promise<void> {
    await this.runPageTransition(async () => {
      if (this.closed) return;
      this.closed = true;
      if (this.recorder?.isRecording()) await this.recorder.stop().catch(() => undefined);
      this.clearPageContextListeners();
      await this.cdp.close().catch(() => undefined);
      await this.launcher.close();
    }, true);
  }
}
