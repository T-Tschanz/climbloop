import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoSource, demoSteps } from '../companion/demo';
import { Companion } from '../companion/follow';
import { adviceFor, approve, parseOptions } from '../companion/options';
import type { DraftView } from '../companion/view';

const settle = () => new Promise(resolve => setTimeout(resolve, 5));
/** Same layout as the file from `npm run stats:options`, with invented counts. */
function file(status = 'unreviewed') {
  const option = (keystone: number, games: number) => ({
    id: 'x', keystone, page: { primary: 8000, secondary: 8200, perks: [keystone, 9111, 9104, 8014, 8233, 8236], shards: [5005, 5008, 5011] },
    counts: { wins: 1, games }, pageCounts: { wins: 1, games: 7 },
    firstItems: [{ value: 3031, counts: { wins: 1, games: 31 } }], starters: null, boots: null, path: [],
  });
  return { version: 1, status, patch: '16.24', staticVersion: '16.24.1', matches: 100, from: 1, to: 2, uncovered: 0, rejectedPages: 0,
    groups: [
      { championId: 222, role: 'BOTTOM', counts: { wins: 1, games: 80 }, options: [option(8008, 50), option(8021, 20)] },
      { championId: 117, role: 'SUPPORT', counts: { wins: 1, games: 60 }, options: [option(8008, 40)] },
    ] };
}
function draft(patch = '16.24'): DraftView {
  return { stage: 'final', patch, ready: true, remainingMs: 1, enemies: [], bans: { allies: [], enemies: [] },
    allies: [{ slot: 3, championId: 222, role: 'BOTTOM', you: true, turn: null }] };
}

test('unreviewed options never reach a real draft, whatever the file claims', () => {
  for (const status of ['unreviewed', 'Reviewed', '', undefined]) {
    assert.deepEqual(adviceFor(parseOptions({ ...file(), status }), draft(), false), { state: 'off' });
  }
  assert.deepEqual(adviceFor(null, draft(), false), { state: 'off' });
  const demo = adviceFor(parseOptions(file()), draft(), true);
  assert.ok(demo.state === 'ready' && !demo.reviewed);
});

test('reviewed options show only on their own patch', () => {
  const options = parseOptions(file('reviewed'));
  assert.equal(adviceFor(options, draft(), false).state, 'ready');
  assert.deepEqual(adviceFor(options, draft('16.25'), false), { state: 'patch', patch: '16.24' });
});

test('approving marks a copy, leaves the collected file alone and refuses empty files', () => {
  const collected = file();
  const { file: saved, options } = approve(collected);
  assert.equal(collected.status, 'unreviewed');
  assert.ok(options.reviewed);
  const advice = adviceFor(parseOptions(JSON.parse(JSON.stringify(saved))), draft(), false);
  assert.ok(advice.state === 'ready' && advice.reviewed);
  assert.throws(() => approve({ ...file(), groups: [] }), /nothing to approve/);
});

test('drops malformed options and refuses unknown files', () => {
  const broken = file();
  broken.groups[0].options[0].page.perks.pop();
  broken.groups[1].options = [];
  const { groups } = parseOptions(broken);
  assert.deepEqual(groups.map(g => [g.championId, g.choices.map(c => c.perks[0])]), [[222, [8021]]]);
  assert.throws(() => parseOptions({ ...file(), version: 2 }), /Unrecognized/);
  assert.throws(() => parseOptions(null), /Unrecognized/);
});

test('reads starting items, boots and later items, stopping at the first gap', () => {
  const step = (value: unknown, games = 9) => ({ value, counts: { wins: 1, games } });
  const full = file();
  Object.assign(full.groups[0].options[0], { starters: step([1055, 2003, 2003]), boots: step(3006), path: [step(3031), step(3085), step(3036)] });
  Object.assign(full.groups[0].options[1], { starters: step([1055, null]), boots: step('3006'), path: [step(3031), step(null), step(3036)] });
  const [whole, broken] = parseOptions(full).groups[0].choices;
  assert.deepEqual([whole.starters, whole.boots, whole.laterItems],
    [{ items: [1055, 2003, 2003], games: 9 }, { item: 3006, games: 9 }, [{ item: 3085, games: 9 }, { item: 3036, games: 9 }]]);
  assert.deepEqual([broken.starters, broken.boots, broken.laterItems], [null, null, []]);
});

test('the panel follows your champion and role through lock, trade and role swap', async () => {
  const source = new DemoSource();
  const companion = new Companion(() => {}, () => {}, true, parseOptions(file()));
  void companion.follow(source);
  await settle();
  const seen: string[] = [];
  for (const step of demoSteps()) {
    source.apply(step);
    await settle();
    const { advice } = companion.view();
    const label = 'championId' in advice ? `${advice.state} ${advice.championId} ${advice.role}` : advice.state;
    if (label !== seen.at(-1)) seen.push(label);
  }
  assert.deepEqual(seen, ['waiting', 'ready 222 BOTTOM', 'none 117 BOTTOM', 'ready 117 SUPPORT', 'waiting']);
});
