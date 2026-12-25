import test from 'node:test';
import assert from 'node:assert/strict';
import { DraftSession } from '../../lib/draft/session';
import { assertPublicV1, type DraftEvent } from '../../lib/draft/contracts';
import { DraftClient, parseSession, type LocalReader } from '../client/index';

const context = { queue: 420, map: 11, patch: '16.24' };
const endpoint = '/lol-champ-select/v1/session';
function payload() {
  const members = Array.from({ length: 10 }, (_, cellId) => ({
    cellId, championId: cellId + 1, assignedPosition: cellId === 7 ? 'utility' : 'middle',
    championPickIntent: 999, puuid: 'private-fixture', displayName: 'private-fixture',
  }));
  return {
    localPlayerCellId: 7,
    myTeam: members.slice(5), theirTeam: members.slice(0, 5),
    actions: members.map(p => [{ type: 'pick', actorCellId: p.cellId,
      championId: p.championId, completed: true }]),
    timer: { phase: 'FINALIZATION', adjustedTimeLeftInPhase: 15000, isInfinite: false },
    chatDetails: { authorization: 'private-fixture' },
  };
}

function fake() {
  const calls: string[] = [];
  const events: DraftEvent[] = [];
  const session = new DraftSession();
  let time = 100;
  let notify!: (message: unknown) => void;
  let dropped!: () => void;
  const transport: LocalReader = {
    host: '127.0.0.1', verified: true,
    subscribe(path, receive, closed) {
      calls.push('subscribe ' + path);
      notify = receive;
      dropped = closed;
      return () => { calls.push('unsubscribe'); };
    },
    async get(path) {
      calls.push('get ' + path);
      return payload();
    },
  };
  const client = new DraftClient(transport, event => {
    events.push(event);
    session.update(event, time);
  }, () => time);
  return {
    transport, client, calls, events, current: () => session.current(time),
    advance: (ms: number) => { time += ms; },
    handler: () => notify, drop: () => dropped(),
  };
}

test('projects visible locks and the local role only, including after a trade', () => {
  const raw = payload();
  [raw.myTeam[0].championId, raw.myTeam[2].championId] = [8, 6];
  const draft = parseSession(context, raw)!;
  assert.equal(draft.role, 'SUPPORT');
  assert.deepEqual(draft.allies[2], { slot: 7, championId: 6, locked: true });
  assertPublicV1(draft);
  assert.doesNotMatch(JSON.stringify(draft), /private-fixture|999|middle/i);
  raw.actions[3][0].completed = false;
  assert.deepEqual(parseSession(context, raw)?.enemies[3], { slot: 3, championId: 0, locked: false });
  raw.myTeam[2].assignedPosition = '';
  raw.timer.isInfinite = true;
  assert.equal(parseSession(context, raw)?.role, null);
  assert.equal(parseSession(context, raw)?.remainingMs, null);
  assert.equal(parseSession(context, { ...raw, myTeam: 'malformed' }), null);
});

test('subscribes before reading and invalidates immediately on close or session deletion', async () => {
  const f = fake();
  await f.client.connect(context);
  assert.deepEqual(f.calls, ['subscribe ' + endpoint, 'get ' + endpoint]);
  const initial = f.current()!;
  assert.ok(initial.ready);
  const stale = f.handler();
  stale({ uri: endpoint + '/other', eventType: 'Delete' });
  assert.deepEqual(f.current(), initial);
  f.drop();
  assert.equal(f.current(), null);
  await f.client.connect(context);
  assert.ok(f.current()!.generation > initial.generation);
  stale({ uri: endpoint, eventType: 'Delete' });
  assert.ok(f.current()?.ready);
  f.handler()({ uri: endpoint, eventType: 'Delete' });
  assert.equal(f.current(), null);
  assert.equal(f.calls.filter(c => c.startsWith('get')).length, 2);
  assert.doesNotMatch(JSON.stringify(f.events), /private-fixture/);
});

test('a concurrent WS change triggers a fresh read, never publishing a stale snapshot', async () => {
  const f = fake();
  let reads = 0;
  f.transport.get = async () => {
    const raw = payload();
    if (++reads === 1) {
      f.handler()({ uri: endpoint, eventType: 'Update', data: payload() });
    } else {
      raw.myTeam[2].assignedPosition = 'top';
    }
    f.advance(25);
    return raw;
  };
  await f.client.connect(context);
  assert.equal(reads, 2);
  assert.equal(f.current()?.remainingMs, 14975);
  assert.equal(f.current()?.role, 'TOP');
  assert.equal(f.events.filter(e => e.type === 'session').length, 1);
  f.handler()({ uri: endpoint, eventType: 'Update', data: payload() });
  assert.equal(f.current()?.role, 'SUPPORT');
  f.handler()({ uri: endpoint, eventType: 'Update', data: {} });
  assert.equal(f.current(), null);
});

test('reconnecting discards late reads from the previous transport generation', async () => {
  const f = fake();
  const original = f.transport.get;
  let finish!: (data: unknown) => void;
  f.transport.get = () => new Promise(resolve => { finish = resolve; });
  const old = f.client.connect(context);
  await Promise.resolve();
  f.transport.get = original;
  await f.client.connect(context);
  const before = f.current();
  finish(null);
  await old;
  assert.ok(before?.ready);
  assert.deepEqual(f.current(), before);
  f.client.disconnect();
  assert.equal(f.current(), null);
});

test('blocks unsupported queue and nonlocal or unverified readers without requesting data', async () => {
  const f = fake();
  await f.client.connect({ ...context, queue: 450 });
  assert.equal(f.client.status, 'unsupported-queue');
  assert.deepEqual(f.calls, []);
  f.transport.verified = false;
  await f.client.connect(context);
  assert.equal(f.client.status, 'untrusted');
  f.transport.verified = true;
  f.transport.host = 'example.com';
  await f.client.connect(context);
  assert.equal(f.client.status, 'untrusted');
  assert.deepEqual(f.calls, []);
  assert.equal(f.current(), null);
});

test('reader errors do not leak raw details or leave stale state', async () => {
  const f = fake();
  await f.client.connect(context);
  f.transport.get = async () => { throw new Error('private-fixture'); };
  await f.client.connect(context);
  assert.equal(f.current(), null);
  assert.equal(f.client.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(f.events), /private-fixture/);
});

test('a finished draft moves to loading and clears the choice instead of reporting a dodge', async () => {
  const f = fake();
  await f.client.connect(context);
  assert.ok(f.current()?.ready);
  const raw = payload();
  raw.timer.phase = 'GAME_STARTING';
  f.handler()({ uri: endpoint, eventType: 'Update', data: raw });
  assert.equal(f.events.at(-1)?.type, 'loading');
  assert.equal(f.client.status, 'waiting');
  assert.equal(f.current(), null);
});
