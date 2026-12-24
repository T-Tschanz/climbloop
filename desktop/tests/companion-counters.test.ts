import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCounters, chancesIn, countersFor, loadPlayed, parseCounters, recordsAgainst, ROLES, type CountersFile } from '../companion/counters';
import { countersPage } from '../companion/counters-page';
import { DemoSource, demoSteps } from '../companion/demo';
import { Companion } from '../companion/follow';
import type { DraftView } from '../companion/view';

const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const NAMES = { 51: { name: 'Caitlyn', icon: '' }, 222: { name: 'Jinx', icon: '' }, 15: { name: 'Sivir', icon: '' }, 96: { name: "Kog'Maw", icon: '' } };
const PLAYED = [{ champion: 'Jinx', role: 'BOTTOM' as const, games: 6 }, { champion: 'KogMaw', role: 'BOTTOM' as const, games: 2 },
  { champion: 'Caitlyn', role: 'MID' as const, games: 9 }];

function file(status: 'unreviewed' | 'reviewed' = 'unreviewed'): CountersFile {
  const empty = { champions: [], pairs: [] };
  return { version: 1, status, patch: '16.24', matches: 900, roles: {
    TOP: { champions: [[54, 100, 200]], pairs: [] }, JUNGLE: { champions: [[254, 100, 200]], pairs: [] },
    MID: { champions: [[134, 100, 200], [145, 5, 10]], pairs: [] }, SUPPORT: empty,
    BOTTOM: {
      champions: [[15, 100, 200], [22, 100, 200], [51, 100, 200], [96, 100, 200], [145, 150, 300], [222, 100, 200]],
      // Against 145: Sivir 30/50, Ashe 5/6, Caitlyn 26/60, Kog'Maw 2/3, Jinx 33/60.
      pairs: [[15, 145, 30, 50], [22, 145, 5, 6], [51, 145, 26, 60], [96, 145, 2, 3], [145, 222, 27, 60]],
    },
  } };
}
function draft(change: Partial<DraftView> = {}): DraftView {
  return { stage: 'picks', patch: '16.24', ready: false, remainingMs: 1, bans: { allies: [], enemies: [] },
    allies: [{ slot: 3, championId: 0, role: 'BOTTOM', you: true, turn: 'pick' }],
    enemies: [54, 254, 134, 145, 0].map((championId, i) => ({ slot: 5 + i, championId, role: null, you: false, turn: null })), ...change };
}
const show = (d = draft()) => {
  const result = countersFor(file(), d, true, PLAYED, NAMES);
  assert.ok(result.state === 'ready');
  return result.opponents;
};

test('counts both sides of each lane once and ignores other patches', () => {
  const match = (a: number, b: number, won: boolean, patch = '16.24') => ROLES.flatMap((role, i) =>
    [{ championId: a + i * 1000, role, won, patch }, { championId: b + i * 1000, role, won: !won, patch }]);
  const built = buildCounters([match(5, 9, true), match(9, 5, true), match(9, 5, false), match(5, 9, true, '16.23')], '16.24');
  assert.equal(built.matches, 3);
  assert.deepEqual(built.roles.TOP, { champions: [[5, 2, 3], [9, 1, 3]], pairs: [[5, 9, 2, 3]] });
  assert.deepEqual(parseCounters(JSON.parse(JSON.stringify(built))), built);
  assert.throws(() => parseCounters({ ...built, version: 2 }), /Unrecognized/);
  assert.throws(() => parseCounters(null), /Unrecognized/);
});

test('unreviewed or old counterpicks never reach a real draft', () => {
  assert.deepEqual(countersFor(file(), draft(), false), { state: 'off' });
  assert.deepEqual(countersFor(null, draft(), false), { state: 'off' });
  assert.deepEqual(countersFor(parseCounters({ ...file(), status: 'Reviewed' }), draft(), false), { state: 'off' });
  assert.equal(countersFor(file('reviewed'), draft(), false).state, 'ready');
  assert.deepEqual(countersFor(file('reviewed'), draft({ patch: '16.25' }), false), { state: 'patch', patch: '16.24' });
});

test('guesses the lane opponent from how often each champion is played there', () => {
  const chances = chancesIn('BOTTOM', [54, 254, 134, 145], file());
  assert.ok(chances[3] > 0.7 && chances.slice(0, 3).every(c => c < 0.15));
  // With no other mid shown, the same champion is a little less certain than with one.
  assert.ok(chancesIn('MID', [145], file())[0] > chancesIn('MID', [134, 145], file())[1]);
  assert.deepEqual(chancesIn('MID', [], file()), []);
  assert.deepEqual(show().map(o => [o.championId, o.likely]), [[145, true]]);
});

test('lists your champions first with honest counts, then others that did well', () => {
  const [{ yours, others }] = show();
  assert.deepEqual(yours, [
    { championId: 222, wins: 33, games: 60, enough: true, played: 6 },
    { championId: 96, wins: 2, games: 3, enough: false, played: 2 },
  ]);
  // Ashe has too few games and Caitlyn lost more than they won.
  assert.deepEqual(others.map(p => p.championId), [15]);
});

test('leaves out banned and picked champions, and stops once you lock in', () => {
  const [{ yours, others }] = show(draft({ bans: { allies: [15], enemies: [222] } }));
  assert.deepEqual([yours.map(p => p.championId), others], [[96], []]);
  const locked = draft();
  locked.allies[0].championId = 222;
  assert.deepEqual(countersFor(file(), locked, true), { state: 'locked' });
  assert.deepEqual(countersFor(file(), draft({ enemies: [] }), true), { state: 'waiting' });
});

test('a short lucky record ranks below a long solid one', () => {
  const data = { champions: [[1, 50, 100], [2, 50, 100], [3, 50, 100]] as [number, number, number][],
    pairs: [[1, 3, 14, 20], [2, 3, 120, 200]] as [number, number, number, number][] };
  assert.deepEqual(recordsAgainst(3, data).map(r => r.championId), [2, 1]);
});

test('follows a whole draft: waiting, ready before the lock, then hidden', async () => {
  const source = new DemoSource();
  const companion = new Companion(() => {}, () => {}, true, null, null, { file: file(), played: PLAYED, champions: NAMES });
  void companion.follow(source);
  await settle();
  const seen: string[] = [];
  for (const step of demoSteps()) {
    source.apply(step);
    await settle();
    const { state } = companion.view().counters;
    if (state !== seen.at(-1)) seen.push(state);
  }
  assert.deepEqual(seen, ['waiting', 'ready', 'locked', 'waiting']);
});

test('reads your champions from saved reviews and skips anything unreadable', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'climbloop-played-'));
  try {
    for (const [name, text] of [['me', JSON.stringify({ version: 1, games: { a: { champion: 'Jinx', role: 'BOTTOM' }, b: null, c: { champion: 'Jinx', role: 'BOTTOM' } } })], ['bad', '{']]) {
      mkdirSync(join(folder, name));
      writeFileSync(join(folder, name, 'games.json'), text);
    }
    assert.deepEqual(await loadPlayed(folder), [{ champion: 'Jinx', role: 'BOTTOM', games: 2 }]);
    assert.deepEqual(await loadPlayed(join(folder, 'none')), []);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('the review page lists what the window could show and escapes names', () => {
  const page = countersPage(file(), { ...NAMES, 15: { name: '<b>Sivir', icon: '' } });
  assert.match(page, /&#60;b&#62;Sivir <small>30 of 50/);
  assert.doesNotMatch(page, /5 of 6/);
});
