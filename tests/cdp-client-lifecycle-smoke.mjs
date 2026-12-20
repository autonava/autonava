import assert from 'node:assert/strict';
import { CdpClient } from '../dist/src/cdp/CdpClient.js';

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  readyState = FakeWebSocket.CONNECTING;
  listeners = new Map();
  sent = [];
  sendError;

  addEventListener(name, callback) {
    const set = this.listeners.get(name) ?? new Set();
    set.add(callback);
    this.listeners.set(name, set);
  }
  removeEventListener(name, callback) {
    this.listeners.get(name)?.delete(callback);
  }
  emit(name, event = {}) {
    for (const callback of [...(this.listeners.get(name) ?? [])]) callback(event);
  }
  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.emit('open');
  }
  send(raw) {
    if (this.sendError) throw this.sendError;
    this.sent.push(JSON.parse(raw));
  }
  respond(id, result) {
    this.emit('message', { data: JSON.stringify({ id, result }) });
  }
  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close');
  }
  fail() {
    this.emit('error');
  }
}

const createClient = (sockets = [new FakeWebSocket()]) => {
  const client = new CdpClient(() => {
    const socket = sockets.shift();
    if (!socket) throw new Error('No fake socket available');
    return socket;
  });
  return client;
};

const connectFake = async (client, socket) => {
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
};

// A normal command resolves and its timer is cleared.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  const response = client.send('Browser.getVersion');
  const command = socket.sent.at(-1);
  socket.respond(command.id, { product: 'Chrome/test' });
  assert.deepEqual(await response, { product: 'Chrome/test' });
  await client.close();
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
}

// A timed-out command is removed and rejects with the method name.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  await assert.rejects(client.send('Runtime.evaluate', {}, undefined, 10), /timed out: Runtime.evaluate/);
  await client.close();
}

// A synchronous WebSocket send error rejects and cleans up the pending command.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  socket.sendError = new Error('socket send exploded');
  await assert.rejects(client.send('Page.enable'), /Failed to send CDP command Page.enable: socket send exploded/);
  socket.sendError = undefined;
  const next = client.send('Page.enable');
  const command = socket.sent.at(-1);
  socket.respond(command.id, {});
  assert.deepEqual(await next, {});
  await client.close();
}

// Closing the socket rejects every outstanding command promptly.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  const first = client.send('Page.enable');
  const second = client.send('Runtime.enable');
  socket.close();
  await assert.rejects(first, /connection closed while commands were pending/);
  await assert.rejects(second, /connection closed while commands were pending/);
  await client.close();
}

// An established socket error rejects all pending commands promptly.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  const first = client.send('Page.enable');
  const second = client.send('Runtime.enable');
  socket.fail();
  await assert.rejects(first, /connection error/);
  await assert.rejects(second, /connection error/);
  await client.close();
}

// A throwing event listener does not prevent later listeners from running.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  let received = false;
  client.on('Page.loadEventFired', () => { throw new Error('consumer failure'); });
  const off = client.on('Page.loadEventFired', () => { received = true; });
  socket.emit('message', { data: JSON.stringify({ method: 'Page.loadEventFired', params: {} }) });
  assert.equal(received, true);
  off();
  await client.close();
}

// A connection timeout clears the failed socket and allows a fresh connection.
{
  const timedOutSocket = new FakeWebSocket();
  const retrySocket = new FakeWebSocket();
  const client = createClient([timedOutSocket, retrySocket]);
  await assert.rejects(client.connect('ws://never-opens', 10), /Timed out connecting to CDP WebSocket/);
  assert.equal(timedOutSocket.readyState, FakeWebSocket.CLOSED);
  await connectFake(client, retrySocket);
  await client.close();
}

// An initial connection error also cleans up and allows a fresh connection.
{
  const failedSocket = new FakeWebSocket();
  const retrySocket = new FakeWebSocket();
  const client = createClient([failedSocket, retrySocket]);
  const connecting = client.connect('ws://fails');
  failedSocket.fail();
  await assert.rejects(connecting, /Unable to connect to CDP WebSocket/);
  assert.equal(failedSocket.readyState, FakeWebSocket.CLOSED);
  await connectFake(client, retrySocket);
  await client.close();
}

// close() waits until the WebSocket has emitted its close event.
{
  const socket = new FakeWebSocket();
  const client = createClient([socket]);
  await connectFake(client, socket);
  let closeResolved = false;
  const closing = client.close().then(() => { closeResolved = true; });
  await closing;
  assert.equal(closeResolved, true);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
}

console.log('AutoNava CDP client lifecycle tests: PASS');
