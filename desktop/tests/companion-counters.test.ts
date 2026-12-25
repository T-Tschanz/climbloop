import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCounters, chancesIn, countersFor, loadPlayed, parseCounters, ROLES, type CountersFile } from '../companion/counters';
import { countersPage } from '../companion/counters-page';
import { DemoSource, demoSteps } from '../companion/demo';
import { Companion } from '../companion/follow';
import type { DraftView } from '../companion/view';

const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const NAMES = { 13: { name: 'Ryze', icon: '' }, 103: { name: 'Ahri', icon: '' }, 38: { name: 'Kassadin', icon: '' }, 96: { name: "Kog'Maw", icon: '' } };
const PLAYED = [{ champion: 'Ryze', role: 'MID' as const, games: 18 }, { champion: 'KogMaw', role: 'MID' as const, games: 2 },
  { champion: 'Ahri', role: 'BOTTOM' as const, games: 9 }];

function file(status: 'unreviewed' | 'reviewed' = 'unreviewed'): CountersFile {
  return { version: 2, status, patch: '16.24', matches: 900, roles: {
    TOP: [[54, 200]], JUNGLE: [[254, 200]], MID: [[134, 200], [145, 10]], BOTTOM: [[145, 300]], SUPPORT: [],
  }, lanes: { TOP: [],
    // Against Syndra (134): Ryze -220/40, Kassadin +310/25, Ahri +60/50, Annie +900/6, Kog'Maw +500/3, Zed +150/12.
    MID: [[13, 134, 40, -220], [38, 134, 25, 310], [103, 134, 50, 60], [1, 134, 6, 900], [96, 134, 3, 500], [134, 238, 12, -150]],
  } };
}
function draft(change: Partial<DraftView> = {}): DraftView {
  return { stage: 'picks', patch: '16.24', ready: false, remainingMs: 1, bans: { allies: [], enemies: [] },
    allies: [{ slot: 2, championId: 0, role: 'MID', you: true, turn: 'pick' }],
    enemies: [54, 254, 134, 145, 0].map((championId, i) => ({ slot: 5 + i, championId, role: null, you: false, turn: null })), ...change };
}
const show = (d = draft()) => {
  const result = countersFor(file(), d, true, PLAYED, NAMES);
  assert.ok(result.state === 'ready');
  return result.opponents;
};
/** One match. Champion a holds every role's first seat, with the same lead in each lane. */
const match = (a: number, b: number, lead?: number, patch = '16.24', end = 1_500_000) => ROLES.flatMap((role, i) => {
  const base = { role, patch, start: 0, end };
  const side = (gold?: number) => gold === undefined ? {} : { lead15: { gold } };
  return [{ ...base, championId: a + i * 1000, ...side(lead) }, { ...base, championId: b + i * 1000, ...side(lead === undefined ? lead : -lead) }];
});

test('counts roles from every match, but leads only where they were recorded', () => {
  const built = buildCounters([match(5, 9, 600), match(9, 5, -600), match(5, 9), match(5, 9, 600, '16.23'), match(5, 9, 600, '16.24', 60_000)], '16.24');
  assert.equal(built.matches, 2);
  assert.deepEqual(built.roles.TOP, [[5, 3], [9, 3]]);
  const [[a, b, games, lead]] = built.lanes.TOP;
  assert.deepEqual([a, b, games], [5, 9, 2]);
  assert.ok(lead > 0 && lead < 600);
  assert.deepEqual(parseCounters(JSON.parse(JSON.stringify(built))), built);
  assert.throws(() => parseCounters({ ...built, version: 1 }), /Unrecognized/);
  assert.throws(() => parseCounters(null), /Unrecognized/);
});

test('a matchup needs many games before it moves away from champion strength', () => {
  // Champion 1 is even with everyone except 2, whom they lead by 1000.
  const against = (n: number) => {
    const others = [3, 4, 5, 6].flatMap(x => [1, 2].flatMap(c => Array.from({ length: 200 }, () => match(c, x, 0))));
    const lanes = buildCounters([...others, ...Array.from({ length: n }, () => match(1, 2, 1000))], '16.24').lanes.TOP;
    return lanes.find(([a, b]) => a === 1 && b === 2)![3];
  };
  const [few, many] = [against(3), against(200)];
  assert.ok(few < 200 && many > 700, `${few} ${many}`);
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
  assert.deepEqual(show().map(o => [o.championId, o.likely]), [[134, true]]);
});

test('lists your champions first, even when behind, then others that are clearly ahead', () => {
  const [{ yours, others }] = show();
  assert.deepEqual(yours, [
    { championId: 13, games: 40, lead: -220, played: 18 },
    { championId: 96, games: 3, lead: null, played: 2 },
  ]);
  // Annie has too few games and Ahri is about even.
  assert.deepEqual(others.map(p => [p.championId, p.lead]), [[38, 310], [238, 150]]);
});

test('says so in roles where matchups made no measurable difference', () => {
  for (const role of ['JUNGLE', 'BOTTOM', 'SUPPORT'] as const) {
    const d = draft();
    d.allies[0].role = role;
    assert.deepEqual(countersFor(file(), d, true), { state: 'none', role });
  }
});

test('leaves out banned and picked champions, and stops once you lock in', () => {
  const [{ yours, others }] = show(draft({ bans: { allies: [38], enemies: [13] } }));
  assert.deepEqual([yours.map(p => p.championId), others.map(p => p.championId)], [[96], [238]]);
  const locked = draft();
  locked.allies[0].championId = 13;
  assert.deepEqual(countersFor(file(), locked, true), { state: 'locked' });
  assert.deepEqual(countersFor(file(), draft({ enemies: [] }), true), { state: 'waiting' });
});

test('follows a whole draft: waiting, ready before the lock, then hidden', async () => {
  const states = async (role: 'middle' | 'bottom') => {
    const source = new DemoSource();
    const companion = new Companion(() => {}, () => {}, true, null, null, { file: file(), played: PLAYED, champions: NAMES });
    void companion.follow(source);
    await settle();
    const seen: string[] = [];
    for (const step of demoSteps(role)) {
      source.apply(step);
      await settle();
      const { state } = companion.view().counters;
      if (state !== seen.at(-1)) seen.push(state);
    }
    return seen;
  };
  assert.deepEqual(await states('middle'), ['waiting', 'ready', 'locked', 'waiting']);
  assert.deepEqual(await states('bottom'), ['none', 'locked', 'waiting']);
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
  const page = countersPage(file(), { ...NAMES, 38: { name: '<b>Kassadin', icon: '' } });
  assert.match(page, /&#60;b&#62;Kassadin <small>\+300 gold, 25 games/);
  assert.doesNotMatch(page, /900 gold/);
});
