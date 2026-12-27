import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { assertPublicV1 } from '../../lib/draft/contracts';
import { DemoSource, demoSteps } from '../companion/demo';
import { RIOT_NOTICE } from '../../lib/notice';
import { Companion } from '../companion/follow';
import { serve } from '../companion/server';
import type { View } from '../companion/view';

const settle = () => new Promise(resolve => setTimeout(resolve, 5));

function start() {
  const views: View[] = [];
  const records: Record<string, unknown>[] = [];
  const source = new DemoSource();
  const companion = new Companion(() => views.push(companion.view()), entry => records.push(entry), true);
  void companion.follow(source);
  return { source, companion, views, records };
}
/** Plays a whole draft and returns the view after each step. */
async function play(change: (session: Record<string, unknown>) => void = () => {}) {
  const run = start();
  await settle();
  const seen: View[] = [];
  for (const step of demoSteps()) {
    if (step.session) change(step.session as Record<string, unknown>);
    run.source.apply(step);
    await settle();
    seen.push(run.companion.view());
  }
  return { ...run, seen };
}

test('follows a draft from planning to loading with roles, bans, turns, trades and role swaps', async () => {
  const { seen } = await play();
  const stages = seen.map(v => v.draft?.stage).filter((s, i, all) => s && s !== all[i - 1]);
  assert.deepEqual(stages, ['planning', 'bans', 'picks', 'final']);
  // The invented draft marks all bans in progress during planning, as the real client does.
  assert.ok(seen.find(v => v.draft?.stage === 'planning')!.draft!.allies.every(s => s.turn === null));
  const partial = seen.find(v => v.draft?.bans.allies.length === 1)!.draft!;
  assert.deepEqual(partial.bans, { allies: [157], enemies: [] });
  const mine = seen.find(v => v.draft?.allies[3].turn === 'pick')!.draft!;
  assert.deepEqual(mine.allies[3], { slot: 3, championId: 0, role: 'BOTTOM', you: true, turn: 'pick' });

  const finals = seen.filter(v => v.draft?.stage === 'final');
  assert.equal(finals.length, 3);
  assert.ok(finals.every(v => v.draft!.ready && v.draft!.bans.enemies.length === 5));
  assert.equal(finals[0].change, null);
  assert.deepEqual(finals[1].change, { kind: 'trade', team: 'allies', slots: [3, 4] });
  assert.equal(finals[1].draft!.allies[3].championId, 117);
  assert.deepEqual(finals[2].change, { kind: 'role', role: 'SUPPORT' });
  assert.ok(finals[2].draft!.remainingMs! > 17_000 && finals[2].draft!.remainingMs! <= 18_000);
  assert.deepEqual(seen.slice(-2).map(v => [v.status, v.draft]), [['loading', null], ['loading', null]]);
});

test('identities, hovers and enemy positions never reach the window or the record', async () => {
  const { views, records } = await play(session => {
    for (const member of [...session.myTeam as object[], ...session.theirTeam as object[]]) {
      Object.assign(member, { puuid: 'private-fixture', gameName: 'private-fixture', championPickIntent: 987654 });
    }
    for (const member of session.theirTeam as object[]) Object.assign(member, { assignedPosition: 'top' });
    for (const action of (session.actions as { completed: boolean }[][]).flat()) {
      if (!action.completed) Object.assign(action, { championId: 987654 });
    }
  });
  assert.ok(views.length > 10);
  views.forEach(assertPublicV1);
  assert.doesNotMatch(JSON.stringify([views, records]), /private-fixture|987654/);
  assert.ok(views.every(v => v.draft?.enemies.every(s => s.role === null) ?? true));
});

test('a dodge clears the draft, keeps its message in the lobby and the next draft starts clean', async () => {
  const run = start();
  await settle();
  const steps = demoSteps();
  const trade = steps.findIndex(s => (s.session as { timer: { phase: string } }).timer.phase === 'FINALIZATION') + 1;
  for (const step of steps.slice(0, trade + 1)) { run.source.apply(step); await settle(); }
  assert.equal(run.companion.view().change?.kind, 'trade');
  run.source.apply({ wait: 0, session: null, phase: 'Matchmaking' });
  assert.deepEqual([run.companion.view().status, run.companion.view().draft], ['ended', null]);
  run.source.apply(steps[0]);
  await settle();
  const next = run.companion.view();
  assert.deepEqual([next.status, next.change, next.draft?.bans], ['draft', null, { allies: [], enemies: [] }]);
});

test('says when a queue is unsupported, and retries a draft it could not read', async () => {
  const run = start();
  await settle();
  run.source.context = async () => ({ queue: 450, map: 12, patch: '16.24' });
  run.source.apply(demoSteps()[0]);
  await settle();
  assert.equal(run.companion.view().status, 'unsupported');
  run.source.apply({ wait: 0, phase: 'Lobby', session: null });
  assert.equal(run.companion.view().status, 'idle');

  let failures = 1;
  run.source.context = async () => {
    if (failures-- > 0) throw new Error('private-fixture');
    return { queue: 420, map: 11, patch: '16.24' };
  };
  run.source.apply(demoSteps()[0]);
  await settle();
  assert.equal(run.companion.view().status, 'problem');
  assert.doesNotMatch(run.companion.view().detail, /private-fixture/);
  await new Promise(resolve => setTimeout(resolve, 1600));
  assert.equal(run.companion.view().status, 'draft');
});

test('serves only the keyed window address, pushes updates and notices when the window closes', async () => {
  let gone = 0;
  const server = await serve(() => ({ view: { version: 1 } }), () => { gone++; }, 20);
  const status = (url: string, options = {}) => new Promise<number>((resolve, reject) =>
    get(url, options, res => { res.resume(); resolve(res.statusCode!); }).on('error', reject));
  try {
    const base = server.address.split('?')[0];
    assert.equal(await status(server.address), 200);
    const page = await new Promise<string>(resolve => get(server.address, res => { let text = ''; res.on('data', chunk => { text += chunk; }).on('end', () => resolve(text)); }));
    assert.ok(page.includes(`<footer>${RIOT_NOTICE}</footer>`));
    assert.equal(await status(base), 403);
    assert.equal(await status(base + 'events?key=wrong'), 403);
    assert.equal(await status(server.address, { headers: { Host: 'example.com' } }), 403);
    assert.equal(await status(server.address, { method: 'POST' }), 403);
    assert.equal(await status(base, { path: '//' }), 403);

    let body = '';
    const stream = get(server.address.replace('/?', '/events?'), res => res.on('data', chunk => { body += chunk; }).on('error', () => {}));
    stream.on('error', () => {});
    while (!body.includes('event: view')) await settle();
    server.push('view', { version: 1, status: 'idle' });
    while (!body.includes('"idle"')) await settle();
    assert.equal(gone, 0);
    stream.destroy();
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(gone, 1);
  } finally { server.close(); }
});

test('a resent timer keeps counting down, and a newly measured one replaces it', async () => {
  const run = start();
  await settle();
  const steps = demoSteps();
  const opening = steps.findIndex(s => JSON.stringify(s.session).includes('"type":"pick","actorCellId":0,"championId":0,"completed":false,"isInProgress":true'));
  const send = (step: number, stamp?: number) => {
    const session = steps[step].session as { timer: object };
    run.source.apply({ ...steps[step], session: { ...session, timer: { ...session.timer, adjustedTimeLeftInPhase: 31_400, internalNowInEpochMs: stamp } } });
    return run.companion.view().draft!;
  };
  run.source.apply(steps[0]);
  await settle();
  send(opening - 1, 1000);
  await new Promise(resolve => setTimeout(resolve, 60));
  const resent = send(opening, 1000);
  assert.equal(resent.allies[0].turn, 'pick');
  assert.ok(resent.remainingMs! <= 31_345, String(resent.remainingMs));
  assert.ok(send(opening, 7000).remainingMs! > 31_380);
  // Without a timestamp, an equal value may be a new turn, so it starts again.
  send(opening);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(send(opening + 1).remainingMs! > 31_380);
});
