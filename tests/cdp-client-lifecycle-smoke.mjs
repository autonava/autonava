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
  deferClose = false;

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
    if (this.deferClose) {
      this.readyState = FakeWebSocket.CLOSING;
      return;
    }
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close');
  }
  finishClose() {
    this.readyState = FakeWebSocket.CLOSED;
    this.emit('close');
  }
  fail() {
    this.emit('error');
  }
}

const createClient = () => {
  const socket = new FakeWebSocket();
  const client = new CdpClient(() => socket);
  return { client, socket };
};

const createReconnectableClient = () => {
  const sockets = [];
  const client = new CdpClient(() => {
    const socket = new FakeWebSocket();
    sockets.push(socket);
    return socket;
  });
  return { client, sockets };
};

// A normal command resolves and its timer is cleared.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
  const response = client.send('Browser.getVersion');
  const command = socket.sent.at(-1);
  socket.respond(command.id, { product: 'Chrome/test' });
  assert.deepEqual(await response, { product: 'Chrome/test' });
  await client.close();
}

// A timed-out command is removed and rejects with the method name.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
  await assert.rejects(client.send('Runtime.evaluate', {}, undefined, 10), /timed out: Runtime.evaluate/);
  await client.close();
}

// A synchronous WebSocket send error rejects and cleans up the pending command.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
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
  const { client, socket } = createClient();
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
  const first = client.send('Page.enable');
  const second = client.send('Runtime.enable');
  socket.close();
  await assert.rejects(first, /connection closed while commands were pending/);
  await assert.rejects(second, /connection closed while commands were pending/);
  await client.close();
}

// A throwing event listener does not prevent later listeners from running.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://fake');
  socket.open();
  await connecting;
  let received = false;
  client.on('Page.loadEventFired', () => { throw new Error('consumer failure'); });
  const off = client.on('Page.loadEventFired', () => { received = true; });
  socket.emit('message', { data: JSON.stringify({ method: 'Page.loadEventFired', params: {} }) });
  assert.equal(received, true);
  off();
  await client.close();
}

// A connection that never opens is bounded by the configured timeout.
{
  const { client, socket } = createClient();
  await assert.rejects(client.connect('ws://never-opens', 10), /Timed out connecting to CDP WebSocket/);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED, 'connection timeout closes the WebSocket');
}


 
// A WebSocket factory failure is surfaced with context and does not leave a socket attached.
{
  const client = new CdpClient(() => { throw new Error('factory exploded'); });
  await assert.rejects(client.connect('ws://factory-fails'), /Unable to create CDP WebSocket: factory exploded/);
}

// A connection error closes the failed socket and rejects the connect attempt.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://connection-error');
  socket.fail();
  await assert.rejects(connecting, /Unable to connect to CDP WebSocket/);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
}

// A close before the open event rejects connection establishment.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://closed-before-open');
  socket.close();
  await assert.rejects(connecting, /closed before connection was established/);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
}

// Malformed messages and duplicate/unknown responses are ignored without disrupting later commands.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://malformed');
  socket.open();
  await connecting;
  socket.emit('message', { data: '{not-json' });
  socket.emit('message', { data: JSON.stringify({ method: 'Page.loadEventFired', params: {} }) });
  const response = client.send('Browser.getVersion');
  const command = socket.sent.at(-1);
  socket.respond(command.id, { product: 'Chrome/test' });
  socket.respond(command.id, { product: 'duplicate-response' });
  assert.deepEqual(await response, { product: 'Chrome/test' });
  await client.close();
}

// Repeated close calls notify disconnect observers exactly once.
{
  const { client, socket } = createClient();
  const connecting = client.connect('ws://idempotent-close');
  socket.open();
  await connecting;
  let notifications = 0;
  client.on('CDP.disconnected', () => { notifications += 1; });
  await client.close();
  await client.close();
  assert.equal(notifications, 1);
  assert.equal(socket.readyState, FakeWebSocket.CLOSED);
}


/*
 * A closing old socket must not affect a newly established connection.
 * The delayed close event models the asynchronous WebSocket CLOSING state.
 */
{
  const { client, sockets } = createReconnectableClient();
  const firstConnect = client.connect('ws://first');
  const first = sockets[0];
  first.open();
  await firstConnect;
  first.deferClose = true;
  await client.close();
  assert.equal(first.readyState, FakeWebSocket.CLOSING);

  const secondConnect = client.connect('ws://second');
  const second = sockets[1];
  second.open();
  await secondConnect;
  let disconnects = 0;
  client.on('CDP.disconnected', () => { disconnects += 1; });

  const pending = client.send('Browser.getVersion');
  const command = second.sent.at(-1);
  first.finishClose();
  assert.equal(disconnects, 0, 'stale close must not notify the new connection');
  second.respond(command.id, { product: 'Chrome/reconnected' });
  assert.deepEqual(await pending, { product: 'Chrome/reconnected' });
  await client.close();
}

/* A post-connect socket error detaches the failed transport and rejects work. */
{
  const { client, sockets } = createReconnectableClient();
  const firstConnect = client.connect('ws://error-after-open');
  const first = sockets[0];
  first.open();
  await firstConnect;
  let disconnects = 0;
  client.on('CDP.disconnected', () => { disconnects += 1; });
  const pending = client.send('Page.enable');
  first.fail();
  await assert.rejects(pending, /connection error/);
  assert.equal(disconnects, 1);
  await assert.rejects(client.send('Runtime.enable'), /socket is not open/);

  const secondConnect = client.connect('ws://after-error');
  const second = sockets[1];
  second.open();
  await secondConnect;
  first.finishClose();
  assert.equal(disconnects, 1, 'late close after error must not notify twice');
  const recovered = client.send('Browser.getVersion');
  const command = second.sent.at(-1);
  second.respond(command.id, { product: 'Chrome/recovered' });
  assert.deepEqual(await recovered, { product: 'Chrome/recovered' });
  await client.close();
}

/* Repeated reconnect/fault cycles settle each pending command exactly once. */
{
  const { client, sockets } = createReconnectableClient();
  for (let index = 0; index < 25; index += 1) {
    const connecting = client.connect(`ws://stress-${index}`);
    const socket = sockets[index];
    socket.open();
    await connecting;
    const pending = client.send('Runtime.evaluate');
    socket.fail();
    await assert.rejects(pending, /connection error/);
    assert.equal(client['pending'].size, 0, 'failed transport must leave no pending commands');
  }
}

console.log('AutoNava CDP client lifecycle tests: PASS');
