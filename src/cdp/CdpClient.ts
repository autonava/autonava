export interface CdpResponse<T = unknown> {
  id: number;
  result?: T;
  error?: { code: number; message: string; data?: string };
  sessionId?: string;
}
type CdpEventListener = (params: any, sessionId?: string) => void;
interface PendingCommand {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
export class CdpClient {
  private socket?: WebSocket;
  private nextId = 0;
  private pending = new Map<number, PendingCommand>();
  private listeners = new Map<string, Set<CdpEventListener>>();

  constructor(private readonly createSocket: (url: string) => WebSocket = url => new WebSocket(url)) {}

  async connect(url: string, timeoutMs = 10000): Promise<void> {
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) {
      throw new Error('CDP client is already connected or connecting');
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('CDP connection timeoutMs must be a positive finite number');
    }

    let socket: WebSocket;
    try {
      socket = this.createSocket(url);
    } catch (error) {
      throw new Error(`Unable to create CDP WebSocket: ${this.errorMessage(error)}`);
    }
    this.socket = socket;

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          socket.removeEventListener('open', onOpen);
          socket.removeEventListener('error', onError);
          socket.removeEventListener('close', onClose);
        };
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (error) reject(error);
          else resolve();
        };
        const onOpen = () => finish();
        const onError = () => finish(new Error('Unable to connect to CDP WebSocket'));
        const onClose = () => finish(new Error('CDP WebSocket closed before connection was established'));
        const timer = setTimeout(() => {
          finish(new Error(`Timed out connecting to CDP WebSocket after ${timeoutMs}ms`));
          try { socket.close(); } catch { /* Best-effort cleanup. */ }
        }, timeoutMs);
        socket.addEventListener('open', onOpen, { once: true });
        socket.addEventListener('error', onError, { once: true });
        socket.addEventListener('close', onClose, { once: true });
      });
    } catch (error) {
      if (this.socket === socket) this.socket = undefined;
      try { if (socket.readyState < WebSocket.CLOSING) socket.close(); } catch { /* Best-effort cleanup. */ }
      throw error;
    }

    socket.addEventListener('message', event => this.onMessage(String(event.data)));
    socket.addEventListener('error', () => this.rejectPending(new Error('CDP WebSocket encountered a connection error')));
    socket.addEventListener('close', () => {
      this.rejectPending(new Error('CDP connection closed while commands were pending'));
      if (this.socket === socket) this.socket = undefined;
    });
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 15000): Promise<T> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP socket is not open'));
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new Error('CDP command timeoutMs must be a positive finite number'));
    }
    const id = ++this.nextId;
    const message: Record<string, unknown> = { id, method, params };
    if (sessionId) message.sessionId = sessionId;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        const item = this.pending.get(id);
        if (!item) return;
        this.pending.delete(id);
        item.reject(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        socket.send(JSON.stringify(message));
      } catch (error) {
        const item = this.pending.get(id);
        if (item) {
          clearTimeout(item.timer);
          this.pending.delete(id);
          item.reject(new Error(`Failed to send CDP command ${method}: ${this.errorMessage(error)}`));
        }
      }
    });
  }

  on(eventName: string, callback: CdpEventListener): () => void {
    const set = this.listeners.get(eventName) ?? new Set<CdpEventListener>();
    set.add(callback);
    this.listeners.set(eventName, set);
    return () => {
      set.delete(callback);
      if (set.size === 0) this.listeners.delete(eventName);
    };
  }

  /**
   * Rejects pending commands and waits for the WebSocket close event.
   * Throws if the transport does not finish closing within timeoutMs.
   */
  async close(timeoutMs = 1000): Promise<void> {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('CDP close timeoutMs must be a positive finite number');
    }
    const socket = this.socket;
    if (!socket) return;

    this.rejectPending(new Error('CDP client closed while commands were pending'));
    if (socket.readyState === WebSocket.CLOSED) {
      if (this.socket === socket) this.socket = undefined;
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        socket.removeEventListener('close', onClose);
      };
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (this.socket === socket) this.socket = undefined;
        if (error) reject(error);
        else resolve();
      };
      const onClose = () => finish();
      const timer = setTimeout(() => {
        finish(new Error(`Timed out closing CDP WebSocket after ${timeoutMs}ms`));
      }, timeoutMs);
      socket.addEventListener('close', onClose, { once: true });
      try {
        if (socket.readyState < WebSocket.CLOSING) socket.close();
      } catch (error) {
        finish(new Error(`Failed to close CDP WebSocket: ${this.errorMessage(error)}`));
      }
    });
  }

  private rejectPending(error: Error): void {
    for (const [id, item] of this.pending) {
      clearTimeout(item.timer);
      this.pending.delete(id);
      item.reject(new Error(`${error.message} (command ${id})`));
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private onMessage(raw: string): void {
    let message: any;
    try { message = JSON.parse(raw); } catch { return; }
    if (typeof message.id === 'number') {
      const item = this.pending.get(message.id);
      if (!item) return;
      clearTimeout(item.timer);
      this.pending.delete(message.id);
      if (message.error) item.reject(new Error(`${message.error.message} (${message.error.code})`));
      else item.resolve(message.result);
      return;
    }
    if (typeof message.method === 'string') {
      for (const callback of [...(this.listeners.get(message.method) ?? [])]) {
        try { callback(message.params ?? {}, message.sessionId); }
        catch { /* Isolate listener failures so other subscribers still receive the event. */ }
      }
    }
  }
}
