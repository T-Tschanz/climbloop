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
/** The copy the owner approved. Rebuilding leaves it alone. */
export const APPROVED_COUNTERS = join(root, 'outputs', 'approved-counters.json');
/** The post-game review keeps the player's own games in the folder beside this one. */
const REVIEWS = join(root, '..', 'ClimbLoop-review', 'outputs', 'postgame');

export const ROLES: Role[] = ['TOP', 'JUNGLE', 'MID', 'BOTTOM', 'SUPPORT'];
/** Games in the exact matchup before the panel says more than "too few games". */
export const MIN_GAMES = 10;
/** Only top and mid. `analysis/draft/lane-signal.mjs` on 9,842 matches of patch 16.24 found lane gold
 * at 15 minutes depends on the matchup there, and found nothing beyond champion strength in the other
 * roles. The number is how many games a matchup needs before its own record gets half the weight. */
const HALF_TRUST = { TOP: 32, MID: 72 };
type Lane = keyof typeof HALF_TRUST;
const LANES = Object.keys(HALF_TRUST) as Lane[];
const MIN_LEAD = 100;
const MIN_LENGTH_MS = 5 * 60_000;
const MIN_CHANCE = 0.15;
const LIMIT = 4;

/** [champion, opponent, games, estimated gold lead of the first at 15 minutes]. Lower id first. */
type Pair = [number, number, number, number];
export type CountersFile = {
  version: 2; status: 'unreviewed' | 'reviewed'; patch: string;
  matches: number; // With lane leads. Role counts use every match.
  roles: Record<Role, [number, number][]>; // [champion, games]
  lanes: Record<Lane, Pair[]>;
};
type Row = {
  championId: number; role: Role; patch: string; start: number; end: number;
  lead15?: { gold: number } | null; // Against the player in the same role.
};
export type Played = { champion: string; role: Role; games: number };

type Game = { a: number; b: number; lead: number };
/** How far ahead each champion usually is, allowing for the opponents they met. */
function strengths(games: Game[]): Map<number, number> {
  const ids = [...new Set(games.flatMap(g => [g.a, g.b]))];
  const strength = new Map(ids.map(id => [id, 0]));
  const faced = new Map(ids.map(id => [id, [] as { other: number; lead: number }[]]));
  for (const { a, b, lead } of games) {
    faced.get(a)!.push({ other: b, lead });
    faced.get(b)!.push({ other: a, lead: -lead });
  }
  for (let round = 0; round < 12; round++) for (const id of ids) {
    const list = faced.get(id)!;
    // Three imaginary even games keep rare champions near zero.
    strength.set(id, list.reduce((sum, g) => sum + g.lead + strength.get(g.other)!, 0) / (list.length + 3));
  }
  return strength;
}

export function buildCounters(matches: Row[][], patch: string): CountersFile {
  const kept = matches.filter(rows => rows.length === 10 && rows[0].patch === patch && rows[0].end - rows[0].start >= MIN_LENGTH_MS);
  const roles = Object.fromEntries(ROLES.map(role => {
    const games = new Map<number, number>();
    for (const row of kept.flat()) if (row.role === role) games.set(row.championId, (games.get(row.championId) ?? 0) + 1);
    return [role, [...games]];
  })) as CountersFile['roles'];
  const lanes = Object.fromEntries(LANES.map(role => {
    const games = kept.flatMap((rows): Game[] => {
      const [a, b] = rows.filter(row => row.role === role).sort((x, y) => x.championId - y.championId);
      return a && b && typeof a.lead15?.gold === 'number' ? [{ a: a.championId, b: b.championId, lead: a.lead15.gold }] : [];
    });
    const strength = strengths(games);
    const pairs = new Map<string, { a: number; b: number; games: number; extra: number }>();
    for (const { a, b, lead } of games) {
      const pair = pairs.get(a + '-' + b) ?? { a, b, games: 0, extra: 0 };
      pair.games++;
      pair.extra += lead - strength.get(a)! + strength.get(b)!;
      pairs.set(a + '-' + b, pair);
    }
    return [role, [...pairs.values()].map(({ a, b, games: n, extra }): Pair =>
      [a, b, n, Math.round(strength.get(a)! - strength.get(b)! + extra / (n + HALF_TRUST[role]))])];
  })) as CountersFile['lanes'];
  return { version: 2, status: 'unreviewed', patch, matches: kept.filter(rows => rows.some(row => row.lead15)).length, roles, lanes };
}

export function parseCounters(value: unknown): CountersFile {
  const file = value as CountersFile | null;
  const rows = (list: unknown, length: number) => Array.isArray(list) && list.every(row => Array.isArray(row) &&
    row.length === length && row.every(Number.isSafeInteger) && row.slice(0, 3).every(n => n > 0));
  if (file?.version !== 2 || typeof file.patch !== 'string' || !Number.isSafeInteger(file.matches) ||
      !ROLES.every(role => rows(file.roles?.[role], 2)) || !LANES.every(role => rows(file.lanes?.[role], 4))) {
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
    const games = ROLES.map(r => file.roles[r].find(c => c[0] === id)?.[1] ?? 0);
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

/** Every champion met by one opponent in one lane, largest estimated lead first. */
export function recordsAgainst(opponent: number, pairs: Pair[]) {
  return pairs.filter(([a, b]) => a === opponent || b === opponent)
    .map(([a, b, games, lead]) => a === opponent ? { championId: b, games, lead: -lead } : { championId: a, games, lead })
    .sort((x, y) => y.lead - x.lead || y.games - x.games);
}

type Matchup = ReturnType<typeof recordsAgainst>[number];
const enough = (r: Matchup) => r.games >= MIN_GAMES;
export const doesWell = (r: Matchup) => enough(r) && r.lead >= MIN_LEAD;

function picksAgainst(opponent: number, pairs: Pair[], taken: Set<number>, played: Map<number, number>) {
  const records = recordsAgainst(opponent, pairs).filter(r => !taken.has(r.championId));
  const show = (r: Matchup): CounterPick =>
    ({ championId: r.championId, games: r.games, lead: enough(r) ? r.lead : null, played: played.get(r.championId) ?? 0 });
  const known = new Map(records.map(r => [r.championId, r]));
  const yours = [...played.keys()].filter(id => !taken.has(id) && id !== opponent)
    .map(championId => known.get(championId) ?? { championId, games: 0, lead: 0 })
    // A champion the player knows is listed whatever its record, so a bad matchup is visible too.
    .sort((a, b) => Number(enough(b)) - Number(enough(a)) ||
      (enough(a) ? b.lead - a.lead : played.get(b.championId)! - played.get(a.championId)!));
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
  if (role !== 'TOP' && role !== 'MID') return { state: 'none', role };
  const enemies = draft.enemies.map(seat => seat.championId).filter(id => id > 0);
  const chances = chancesIn(role, enemies, file);
  const taken = new Set([...enemies, ...draft.allies.map(seat => seat.championId), ...draft.bans.allies, ...draft.bans.enemies]);
  const mine = playedIn(role, played, champions);
  const opponents = enemies.map((championId, index) => ({ championId, chance: chances[index] }))
    .filter(o => o.chance >= MIN_CHANCE).sort((a, b) => b.chance - a.chance).slice(0, 3)
    .map(o => ({ championId: o.championId, likely: o.chance >= 0.7, ...picksAgainst(o.championId, file.lanes[role], taken, mine) }));
  if (!opponents.length) return { state: 'waiting' };
  return { state: 'ready', role, reviewed: file.status === 'reviewed', patch: file.patch, matches: file.matches, opponents };
}
