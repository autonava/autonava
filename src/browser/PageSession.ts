/** Immutable identity for one active Chromium page generation, with its live CDP context. */
export interface PageSessionSnapshot {
  readonly sessionId: string;
  readonly targetId: string;
  readonly contextId: number;
  readonly mainFrameId: string;
  readonly mainFrameLoaderId?: string;
  readonly generation: number;
}

export interface ActivatePageSession {
  sessionId: string;
  targetId: string;
  contextId: number;
  mainFrameId: string;
  mainFrameLoaderId?: string;
}

/**
 * Owns the identity and execution-context coordinates of the currently
 * activated page. A new activation advances generation so asynchronous work
 * can detect that it belongs to a stale page, even when identifiers are reused.
 */
export class PageSession {
  sessionId?: string;
  targetId?: string;
  contextId?: number;
  mainFrameId?: string;
  mainFrameLoaderId?: string;
  generation = 0;

  activate(page: ActivatePageSession): PageSessionSnapshot {
    this.sessionId = page.sessionId;
    this.targetId = page.targetId;
    this.contextId = page.contextId;
    this.mainFrameId = page.mainFrameId;
    this.mainFrameLoaderId = page.mainFrameLoaderId;
    this.generation += 1;
    return this.snapshot();
  }

  snapshot(): PageSessionSnapshot {
    if (!this.sessionId || !this.targetId || this.contextId === undefined || !this.mainFrameId) {
      throw new Error('Page session is not active');
    }
    return Object.freeze({
      sessionId: this.sessionId,
      targetId: this.targetId,
      contextId: this.contextId,
      mainFrameId: this.mainFrameId,
      mainFrameLoaderId: this.mainFrameLoaderId,
      generation: this.generation
    });
  }

  matches(sessionId: string, targetId: string, generation = this.generation): boolean {
    return this.sessionId === sessionId && this.targetId === targetId && this.generation === generation;
  }

  isActive(): boolean {
    return Boolean(this.sessionId && this.targetId && this.contextId !== undefined && this.mainFrameId);
  }

  clear(): void {
    this.sessionId = undefined;
    this.targetId = undefined;
    this.contextId = undefined;
    this.mainFrameId = undefined;
    this.mainFrameLoaderId = undefined;
    this.generation += 1;
  }
}
