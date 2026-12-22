import assert from 'node:assert/strict';
import test from 'node:test';
import type { DraftInput } from '../lib/draft/contracts';
import { DraftSession } from '../lib/draft/session';

function input(): DraftInput {
  const team = (start: number) => Array.from({ length: 5 }, (_, i) => ({
    slot: i + start, championId: i + start + 1, locked: true,
  }));
  return {
    version: 1, phase: 'finalization', queue: 420, map: 11, patch: '16.24',
    allies: team(0), enemies: team(5), localSlot: 2, role: 'MID', remainingMs: 10_000,
  };
}

test('only complete, supported drafts with a local role and timer are ready', () => {
  const read = (data: DraftInput) =>
    new DraftSession().update({ type: 'session', input: data }, 0);
  assert.equal(read(input())?.ready, true);
  for (const change of [
    { phase: 'drafting' as const }, { queue: 430 }, { map: 12 }, { role: null },
    { localSlot: 6 }, { remainingMs: null }, { remainingMs: 0 },
    { enemies: input().enemies.slice(1) }, { enemies: input().allies },
  ]) {
    assert.ok(!read({ ...input(), ...change })?.ready);
  }
  const data = input();
  data.allies[3].locked = false;
  assert.equal(read(data)?.ready, false);
  assert.equal(read(data)?.allies[3].championId, 0);
  data.allies[3].locked = true;
  data.allies[3].slot = 0;
  assert.ok(!read(data)?.ready);
});

test('duplicates and timer ticks preserve revision, while trades and local role changes invalidate', () => {
  const session = new DraftSession();
  const data = input();
  const update = (time: number) => session.update({ type: 'session', input: data }, time)!;
  const original = update(1);
  data.enemies.reverse();
  data.remainingMs = 9_500;
  assert.equal(update(501).revision, original.revision);
  assert.equal(session.current(1_001)?.remainingMs, 9_000);
  [data.allies[1].championId, data.allies[2].championId] =
    [data.allies[2].championId, data.allies[1].championId];
  const traded = update(1_001);
  assert.ok(traded.revision > original.revision);
  assert.equal(original.allies[2].championId, 3);
  data.role = 'TOP';
  assert.ok(update(1_002).revision > traded.revision);
  traded.allies[2].championId = 999;
  assert.equal(session.current(1_003)?.allies[2].championId, 2);
});

test('a repeated timer or a clock rollback cannot revive expired choices', () => {
  const session = new DraftSession();
  const event = { type: 'session' as const, input: input() };
  const original = session.update(event, 20)!;
  assert.equal(session.update(event, 500)?.deadlineMs, original.deadlineMs);
  assert.ok(!session.current(10_020)?.ready);
  assert.ok(!session.current(50)?.ready);
  assert.ok(!session.update(event, 10_021)?.ready);
  const drafting = session.update({ type: 'session', input: { ...input(), phase: 'drafting' } }, 20_000);
  assert.ok(drafting && drafting.generation > original.generation);
  assert.equal(session.update(event, 23_000)?.ready, true);
});

test('session boundaries invalidate identical drafts, even if disconnects repeat', () => {
  const session = new DraftSession();
  const event = { type: 'session' as const, input: input() };
  let before = session.update(event, 0)!;
  for (const type of ['dodge', 'disconnect', 'disconnect', 'reconnect', 'loading'] as const) {
    assert.equal(session.update({ type }, 1), null);
    assert.equal(session.current(2), null);
    const next = session.update(event, 3)!;
    assert.ok(next.generation > before.generation);
    before = next;
  }
});
