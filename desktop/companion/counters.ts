import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role } from '../../lib/types';
import type { Named } from './names';
import type { CounterAdvice, CounterPick, DraftView } from './view';

const root = fileURLToPath(new URL('../../', import.meta.url));
/** Written by `npm --prefix desktop run build-counters`, always unreviewed. */
export const BUILT = join(root, 'outputs', 'counters.json');
/** The copy Tyler approved. Rebuilding leaves it alone. */
export const APPROVED_COUNTERS = join(root, 'outputs', 'approved-counters.json');
/** The post-game review keeps the player's own games in the folder beside this one. */
const REVIEWS = join(root, '..', 'ClimbLoop-review', 'outputs', 'postgame');

export const ROLES: Role[] = ['TOP', 'JUNGLE', 'MID', 'BOTTOM', 'SUPPORT'];
export const MIN_GAMES = 20;
/** Weight of the expected result, in games. In 8,105 matches on patch 16.24, results between lane
 * opponents varied barely more than chance, so a short record should hardly move the estimate. */
const PRIOR_GAMES = 600;
const OVERALL_PRIOR = 25;
const MIN_ESTIMATE = 0.505;
const MIN_CHANCE = 0.15;
const LIMIT = 4;

/** [champion, wins, games] in one role. */
type Overall = [number, number, number];
/** [champion, opponent, wins for the first, games]. Each pair is stored once, lower id first. */
type Pair = [number, number, number, number];
export type RoleCounters = { champions: Overall[]; pairs: Pair[] };
export type CountersFile = {
  version: 1; status: 'unreviewed' | 'reviewed'; patch: string; matches: number;
  roles: Record<Role, RoleCounters>;
};
type Row = { championId: number; role: Role; won: boolean; patch: string };
export type Played = { champion: string; role: Role; games: number };

/** Counts lane against lane from collected matches. Both players of a role in one match form a pair. */
export function buildCounters(matches: Row[][], patch: string): CountersFile {
  const roles = {} as CountersFile['roles'];
  const kept = matches.filter(rows => rows.length === 10 && rows[0].patch === patch);
  for (const role of ROLES) {
    const champions = new Map<number, Overall>(), pairs = new Map<string, Pair>();
    for (const rows of kept) {
      const lane = rows.filter(row => row.role === role).sort((a, b) => a.championId - b.championId);
      if (lane.length !== 2 || lane[0].won === lane[1].won) continue;
      for (const { championId, won } of lane) {
        const total = champions.get(championId) ?? [championId, 0, 0];
        total[1] += Number(won);
        total[2]++;
        champions.set(championId, total);
      }
      const [a, b] = lane;
      const key = `${a.championId}-${b.championId}`;
      const pair = pairs.get(key) ?? [a.championId, b.championId, 0, 0];
      pair[2] += Number(a.won);
      pair[3]++;
      pairs.set(key, pair);
    }
    roles[role] = { champions: [...champions.values()], pairs: [...pairs.values()] };
  }
  return { version: 1, status: 'unreviewed', patch, matches: kept.length, roles };
}

export function parseCounters(value: unknown): CountersFile {
  const file = value as CountersFile | null;
  const counts = (rows: unknown, length: number) => Array.isArray(rows) && rows.every(row => Array.isArray(row) &&
    row.length === length && row.every(n => Number.isSafeInteger(n) && n >= 0) && row[length - 2] <= row[length - 1]);
  if (file?.version !== 1 || typeof file.patch !== 'string' || !Number.isSafeInteger(file.matches) ||
      !ROLES.every(role => counts(file.roles?.[role]?.champions, 3) && counts(file.roles[role].pairs, 4))) {
    throw new Error('Unrecognized counterpicks file');
  }
  return { ...file, status: file.status === 'reviewed' ? 'reviewed' : 'unreviewed' };
}

export async function loadCounters(path = existsSync(APPROVED_COUNTERS) ? APPROVED_COUNTERS : BUILT): Promise<CountersFile | null> {
  const text = await readFile(path, 'utf8').catch(() => null);
  return text === null ? null : parseCounters(JSON.parse(text));
}

/** Champions in the player's own reviewed games. Missing or unreadable files just mean none. */
export async function loadPlayed(folder = REVIEWS): Promise<Played[]> {
  const counts = new Map<string, Played>();
  for (const account of await readdir(folder).catch(() => [])) {
    let games: unknown[];
    try { games = Object.values(JSON.parse(await readFile(join(folder, account, 'games.json'), 'utf8')).games); }
    catch { continue; }
    for (const game of games as ({ champion?: unknown; role?: unknown } | null)[]) {
      if (typeof game?.champion !== 'string' || !ROLES.includes(game.role as Role)) continue;
      const key = game.champion + game.role;
      const entry = counts.get(key) ?? { champion: game.champion, role: game.role as Role, games: 0 };
      entry.games++;
      counts.set(key, entry);
    }
  }
  return [...counts.values()];
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Saved games hold champion names, the draft holds ids. */
export function playedIn(role: Role, played: Played[], champions: Named): Map<number, number> {
  const ids = new Map(Object.entries(champions).map(([id, { name }]) => [plain(name), Number(id)]));
  return new Map(played.filter(p => p.role === role).flatMap(p => {
    const id = ids.get(plain(p.champion));
    return id === undefined ? [] : [[id, p.games] as const];
  }));
}

/** League never says which role an enemy has. This weighs every way the shown enemies could
 * fill the five roles by how often each champion is played there. */
export function chancesIn(role: Role, enemies: number[], file: CountersFile): number[] {
  const shares = enemies.map(id => {
    const games = ROLES.map(r => file.roles[r].champions.find(c => c[0] === id)?.[2] ?? 0);
    const total = games.reduce((sum, n) => sum + n, 0);
    // The small addition keeps an unusual pick possible.
    return games.map(n => (n + 0.5) / (total + 2.5));
  });
  const target = ROLES.indexOf(role);
  const weights = enemies.map(() => 0);
  let sum = 0;
  const place = (index: number, free: number[], weight: number, holder: number) => {
    if (index === enemies.length) {
      sum += weight;
      if (holder >= 0) weights[holder] += weight;
      return;
    }
    for (const r of free) place(index + 1, free.filter(f => f !== r), weight * shares[index][r], r === target ? index : holder);
  };
  place(0, [0, 1, 2, 3, 4], 1, -1);
  return weights.map(weight => sum ? weight / sum : 0);
}

const logit = (p: number) => Math.log(p / (1 - p));

/** Every champion's record against one opponent in one role, best estimate first. The estimate
 * starts from how both champions do overall and moves toward their record as games add up. */
export function recordsAgainst(opponent: number, { champions, pairs }: RoleCounters) {
  const strength = new Map(champions.map(([id, wins, games]) =>
    [id, logit((wins + OVERALL_PRIOR) / (games + 2 * OVERALL_PRIOR))]));
  return pairs.filter(([a, b]) => a === opponent || b === opponent).map(([a, b, won, games]) => {
    const championId = a === opponent ? b : a;
    const wins = a === opponent ? games - won : won;
    const expected = 1 / (1 + Math.exp((strength.get(opponent) ?? 0) - (strength.get(championId) ?? 0)));
    return { championId, wins, games, estimate: (wins + PRIOR_GAMES * expected) / (games + PRIOR_GAMES) };
  }).sort((x, y) => y.estimate - x.estimate || y.games - x.games);
}

type Matchup = ReturnType<typeof recordsAgainst>[number];
const enough = (r: Matchup) => r.games >= MIN_GAMES;
/** Both the estimate and the plain record have to favor the pick. */
export const doesWell = (r: Matchup) => enough(r) && r.estimate >= MIN_ESTIMATE && r.wins * 2 > r.games;

function picksAgainst(opponent: number, data: RoleCounters, taken: Set<number>, played: Map<number, number>) {
  const records = recordsAgainst(opponent, data).filter(r => !taken.has(r.championId));
  const show = ({ championId, wins, games }: Matchup): CounterPick =>
    ({ championId, wins, games, enough: games >= MIN_GAMES, played: played.get(championId) ?? 0 });
  const known = new Map(records.map(r => [r.championId, r]));
  const yours = [...played.keys()].filter(id => !taken.has(id) && id !== opponent)
    .map(championId => known.get(championId) ?? { championId, wins: 0, games: 0, estimate: 0 })
    // A champion the player knows is listed whatever its record, so a bad matchup is visible too.
    .sort((a, b) => Number(enough(b)) - Number(enough(a)) ||
      (enough(a) ? b.estimate - a.estimate : played.get(b.championId)! - played.get(a.championId)!));
  return {
    yours: yours.slice(0, LIMIT).map(show),
    others: records.filter(r => !played.has(r.championId) && doesWell(r)).slice(0, LIMIT).map(show),
  };
}

/** What the counterpicks panel may show. Unreviewed data never leaves here in a real draft. */
export function countersFor(file: CountersFile | null, draft: DraftView | null, simulated: boolean,
  played: Played[] = [], champions: Named = {}): CounterAdvice {
  if (!simulated && file?.status !== 'reviewed') return { state: 'off' };
  if (!file) return { state: 'missing' };
  if (!simulated && draft && draft.patch !== file.patch) return { state: 'patch', patch: file.patch };
  const you = draft?.allies.find(seat => seat.you);
  if (!draft || !you?.role) return { state: 'waiting' };
  if (you.championId) return { state: 'locked' };
  const { role } = you;
  const enemies = draft.enemies.map(seat => seat.championId).filter(id => id > 0);
  const chances = chancesIn(role, enemies, file);
  const taken = new Set([...enemies, ...draft.allies.map(seat => seat.championId), ...draft.bans.allies, ...draft.bans.enemies]);
  const mine = playedIn(role, played, champions);
  const opponents = enemies.map((championId, index) => ({ championId, chance: chances[index] }))
    .filter(o => o.chance >= MIN_CHANCE).sort((a, b) => b.chance - a.chance).slice(0, 3)
    .map(o => ({ championId: o.championId, likely: o.chance >= 0.7, ...picksAgainst(o.championId, file.roles[role], taken, mine) }));
  if (!opponents.length) return { state: 'waiting' };
  return { state: 'ready', role, reviewed: file.status === 'reviewed', patch: file.patch, matches: file.matches, opponents };
}
