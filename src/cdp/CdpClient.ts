export interface CdpResponse<T = unknown> {
  id: number;
  result?: T;
  error?: { code: number; message: string; data?: string };
  sessionId?: string;
}
interface PendingCommand {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}
export class CdpClient {
  private socket!: WebSocket;
  private nextId = 0;
  private pending = new Map<number, PendingCommand>();
  private listeners = new Map<string, Set<(params: any, sessionId?: string) => void>>();
  private disconnectNotified = false;
  async connect(url: string): Promise<void> {
    this.disconnectNotified = false;
    this.socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const onOpen = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error(`Unable to connect to CDP WebSocket: ${url}`)); };
      const cleanup = () => { this.socket.removeEventListener('open', onOpen); this.socket.removeEventListener('error', onError); };
      this.socket.addEventListener('open', onOpen, { once: true });
      this.socket.addEventListener('error', onError, { once: true });
    });
    this.socket.addEventListener('message', event => this.onMessage(String(event.data)));
    this.socket.addEventListener('close', () => {
      // Surface transport loss to long-running browser operations that are
      // waiting for protocol lifecycle events rather than pending commands.
      this.notifyDisconnected();
      for (const [id, item] of this.pending) {
        clearTimeout(item.timer);
        item.reject(new Error(`CDP connection closed while command ${id} was pending`));
      }
      this.pending.clear();
    });
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 15000): Promise<T> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP socket is not open'));
    const id = ++this.nextId;
    const message: Record<string, unknown> = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP command timed out: ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify(message));
    });
  }
  on(eventName: string, callback: (params: any, sessionId?: string) => void): () => void {
    const set = this.listeners.get(eventName) ?? new Set();
    set.add(callback); this.listeners.set(eventName, set);
    return () => set.delete(callback);
  }
  async close(): Promise<void> {
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) {
      this.notifyDisconnected();
      this.socket.close();
    }
  }
  private notifyDisconnected(): void {
    if (this.disconnectNotified) return;
    this.disconnectNotified = true;
    for (const callback of [...(this.listeners.get('CDP.disconnected') ?? [])]) {
      try { callback({}); } catch { /* disconnect observers must not block cleanup */ }
    }
  }
  private onMessage(raw: string): void {
    let message: any;
    try { message = JSON.parse(raw); } catch { return; }
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer); this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${message.error.message} (${message.error.code})`));
      else pending.resolve(message.result);
      return;
    }
    if (message.method) for (const callback of this.listeners.get(message.method) ?? []) callback(message.params ?? {}, message.sessionId);
  }
}
