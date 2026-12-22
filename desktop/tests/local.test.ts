import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { DraftSession } from '../../lib/draft/session';
import { DraftClient } from '../client/index';
import { frames, LocalClient, parseLock, patchOf, PHASE, SESSION, sessionShape } from '../client/local';
import { rejectOwner, verifyLeague, type Owner } from '../client/owner';

// Throwaway self-signed pair, generated for this loopback test server and used nowhere else.
const key = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgcdIoo4zrUa+V8rwo
joS9Z8q1zGrgFG0/TAV4duKDuz2hRANCAARdKDMETS6nL+OTEu0r4qZUiQmG++uh
plOGS7nDKi/6lFrSLXSLWE5dRd59xFTa6fNqjH7wFg9O0a+kbnwcJr1G
-----END PRIVATE KEY-----`;
const cert = `-----BEGIN CERTIFICATE-----
MIIBpDCCAUqgAwIBAgIUAbtu6xT8Jb6QyfVr/5zJpELuu70wCgYIKoZIzj0EAwIw
HjEcMBoGA1UEAwwTY2xpbWJsb29wLXRlc3Qtb25seTAgFw0yNjEyMjIxNDI3MDZa
GA8yMTI2MTEyODE0MjcwNlowHjEcMBoGA1UEAwwTY2xpbWJsb29wLXRlc3Qtb25s
eTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABF0oMwRNLqcv45MS7SviplSJCYb7
66GmU4ZLucMqL/qUWtItdItYTl1F3n3EVNrp82qMfvAWD07Rr6RufBwmvUajZDBi
MB0GA1UdDgQWBBTPr8NasVTQK9dKWx2oH69LSZ4OMTAfBgNVHSMEGDAWgBTPr8Na
sVTQK9dKWx2oH69LSZ4OMTAPBgNVHRMBAf8EBTADAQH/MA8GA1UdEQQIMAaHBH8A
AAEwCgYIKoZIzj0EAwIDSAAwRQIgV5+hDS+LIAGh7GM00UdjaOK1Xpt11CnOoPcb
jeVyXIECIQDoOv4q8EzHEdBLuh90ExQrp4kV6Laap4Na2nCW+l65AQ==
-----END CERTIFICATE-----`;
const password = 'fixture-password';
const trusted = async () => {};

function draft() {
  const members = Array.from({ length: 10 }, (_, cellId) => ({ cellId, championId: cellId + 1,
    assignedPosition: 'bottom', puuid: 'private-fixture' }));
  return { localPlayerCellId: 2, myTeam: members.slice(0, 5), theirTeam: members.slice(5),
    actions: [members.map(p => ({ type: 'pick', actorCellId: p.cellId, championId: p.championId, completed: true }))],
    timer: { phase: 'FINALIZATION', adjustedTimeLeftInPhase: 20000, isInfinite: false } };
}

function text(value: string) {
  const body = Buffer.from(value);
  const head = body.length < 126 ? Buffer.from([0x81, body.length])
    : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, body]);
}

async function start() {
  const requests: string[] = [];
  const topics: string[] = [];
  const sockets = new Set<Duplex>();
  let upgradeAuth: string | undefined;
  const replies: Record<string, unknown> = {
    [PHASE]: 'ChampSelect', [SESSION]: draft(),
    '/lol-gameflow/v1/session': { gameData: { queue: { id: 420, mapId: 11 } } },
    '/lol-patch/v1/game-version': '16.24.700.1234',
  };
  const auth = 'Basic ' + Buffer.from('riot:' + password).toString('base64');
  const server = createServer({ key, cert }, (req, res) => {
    requests.push(req.method + ' ' + req.url);
    if (req.headers.authorization !== auth) return res.writeHead(401).end();
    const reply = replies[req.url!];
    if (reply === undefined) return res.writeHead(404).end();
    res.end(JSON.stringify(reply));
  });
  server.on('upgrade', (req, socket) => {
    upgradeAuth = req.headers.authorization;
    sockets.add(socket);
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: wamp\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      // Client frames here are masked and shorter than 126 bytes.
      while (pending.length >= 6 && pending.length >= 6 + (pending[1] & 127)) {
        const size = pending[1] & 127;
        const mask = pending.subarray(2, 6);
        const body = pending.subarray(6, 6 + size).map((byte, i) => byte ^ mask[i % 4]);
        if ((pending[0] & 15) === 1) topics.push(Buffer.from(body).toString());
        pending = pending.subarray(6 + size);
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    lock: { pid: process.pid, port: (server.address() as AddressInfo).port, password }, requests, topics, replies, auth,
    upgradeAuth: () => upgradeAuth,
    push: (uri: string, eventType: string, data: unknown) => {
      for (const s of sockets) { s.write(text('')); s.write(text(JSON.stringify([8, 'OnJsonApiEvent', { uri, eventType, data }]))); }
    },
    drop: () => { for (const s of sockets) s.destroy(); },
    stop: () => { for (const s of sockets) s.destroy(); server.closeAllConnections(); server.close(); },
  };
}

async function until(check: () => boolean) {
  const end = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > end) assert.fail('Timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('lockfile and version parsing reject unknown formats without quoting them', () => {
  assert.deepEqual(parseLock('LeagueClient:123:54321:secret:https\n'), { pid: 123, port: 54321, password: 'secret' });
  for (const bad of ['', 'LeagueClient:x:5000:secret:https', 'LeagueClient:1:0:secret:https', 'LeagueClient:1:70000:secret:https',
    'LeagueClient:1:5000:secret:http', 'LeagueClient:1:5000:secret:https:extra']) {
    assert.throws(() => parseLock(bad), (error: Error) => !error.message.includes('secret'));
  }
  assert.equal(patchOf('16.24.700.1234'), '16.24');
  assert.equal(patchOf(null), '');
});

test('accepts only the Riot-signed client in the League folder as the port owner', () => {
  const folder = 'C:\\Riot Games\\League of Legends';
  const lock = { pid: 7, port: 5000, password };
  const good: Owner = { listeners: [{ address: '127.0.0.1', pid: 7 }],
    path: 'c:\\riot games\\League of Legends\\LeagueClient.exe', signature: 'Valid', signer: 'Riot Games, Inc.' };
  assert.equal(rejectOwner(good, lock, folder), null);
  assert.match(rejectOwner({ ...good, listeners: [] }, lock, folder)!, /port/);
  assert.match(rejectOwner({ ...good, listeners: [...good.listeners, { address: '0.0.0.0', pid: 8 }] }, lock, folder)!, /port/);
  assert.match(rejectOwner({ ...good, path: 'C:\\Temp\\LeagueClient.exe' }, lock, folder)!, /folder/);
  assert.match(rejectOwner({ ...good, signature: 'NotSigned' }, lock, folder)!, /signed/);
  assert.match(rejectOwner({ ...good, signer: 'Riot Games' }, lock, folder)!, /signed/);
});

test('real Windows check refuses this test process before any request or password', async () => {
  const server = await start();
  try {
    await assert.rejects(LocalClient.connect(server.lock, lock => verifyLeague(lock, 'C:\\Riot Games\\League of Legends')),
      /not LeagueClient\.exe/);
    await assert.rejects(LocalClient.connect(server.lock, lock => verifyLeague({ ...lock, pid: process.ppid }, 'C:\\')),
      /another program/);
    assert.deepEqual(server.requests, []);
    assert.equal(server.upgradeAuth(), undefined);
  } finally { server.stop(); }
});

test('event frames survive splitting, fragments, pings and long payloads', () => {
  const seen: string[] = [];
  const pings: string[] = [];
  let stops = 0;
  const parse = frames(t => seen.push(t), d => pings.push(d.toString()), () => { stops++; });
  const long = 'x'.repeat(70_000);
  const head = Buffer.alloc(10);
  head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(70_000n, 2);
  const bytes = Buffer.concat([Buffer.from([0x01, 2]), Buffer.from('ab'), Buffer.from([0x89, 1]), Buffer.from('p'),
    Buffer.from([0x80, 1]), Buffer.from('c'), head, Buffer.from(long), text('é'.repeat(100))]);
  for (let i = 0; i < bytes.length; i += 997) parse(bytes.subarray(i, i + 997));
  assert.deepEqual(seen, ['abc', long, 'é'.repeat(100)]);
  assert.deepEqual(pings, ['p']);
  parse(Buffer.from([0x88, 0]));
  parse(text('late'));
  assert.equal(stops, 1);
  assert.equal(seen.length, 3);
});

test('drives the draft adapter over real loopback TLS and WebSocket using reads only', async () => {
  const server = await start();
  const session = new DraftSession();
  let closed = 0;
  try {
    const local = await LocalClient.connect(server.lock, trusted);
    await until(() => server.topics.length === 2);
    assert.deepEqual(server.topics.map(t => JSON.parse(t)), [
      [5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase'],
      [5, 'OnJsonApiEvent_lol-champ-select_v1_session']]);
    assert.equal(server.upgradeAuth(), server.auth);
    const context = await local.context();
    assert.deepEqual(context, { queue: 420, map: 11, patch: '16.24' });
    const client = new DraftClient(local, event => { session.update(event, performance.now()); });
    await client.connect(context);
    assert.equal(client.status, 'active');
    const first = session.current(performance.now())!;
    assert.ok(first.ready);

    const trade = draft();
    [trade.myTeam[2].championId, trade.myTeam[4].championId] = [5, 3];
    server.push(SESSION, 'Update', trade);
    await until(() => session.current(performance.now())?.revision === first.revision + 1);
    assert.equal(session.current(performance.now())!.allies[2].championId, 5);

    local.subscribe(PHASE, () => {}, () => { closed++; });
    server.drop();
    await until(() => closed === 1);
    assert.equal(client.status, 'disconnected');
    assert.equal(session.current(performance.now()), null);
    await assert.rejects(local.get(SESSION), /closed/);
    assert.ok(server.requests.length > 0 && server.requests.every(r => r.startsWith('GET ')));
  } finally { server.stop(); }
});

test('session shape keeps counts and phase names only', () => {
  const shape = sessionShape(draft());
  assert.deepEqual(shape, { timerPhase: 'FINALIZATION', allies: 5, enemies: 5, picksLocked: 10, bansLocked: 0 });
  assert.equal(sessionShape(null).timerPhase, null);
});
