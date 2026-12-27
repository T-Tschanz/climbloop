import {
  comparable, diedInSwing, eventFindings, KEYS, LOWER_IS_BETTER, MIN_CHAMPION_GAMES, MIN_GAMES, NOTICEABLE, type FindingCode, type MetricKey,
} from "./assess";
import type { Game } from "./game";

type Share = { hits: number; games: number };
type Direction = "better" | "worse" | null;
export type TrendMetric = {
  key: MetricKey;
  /** Averages. Null when no game in that part has the number, and for wins and losses under MIN_GAMES. */
  recent: number | null; before: number | null; wins: number | null; losses: number | null;
  /** How the recent games differ from the earlier ones. Null when it could easily be chance. */
  change: Direction;
  /** True when wins and losses differ by more than chance would easily give. */
  split: boolean;
  /** Oldest first. The average covers this game and up to four before it. */
  points: { id: string; at: string; champion: string; won: boolean; value: number; average: number }[];
};
export type Habit = { code: FindingCode; all: Share; won: Share; lost: Share; recent: Share; before: Share | null };
export type Trend = {
  /** Null role means every role together, where the numbers cannot be compared. */
  role: Game["role"] | null; champion: string | null;
  games: number; needed: number;
  recent: Share; before: Share | null;
  habits: Habit[]; metrics: TrendMetric[];
  deaths: number;
  zones: { name: string; deaths: number; games: number }[];
  /** Deaths per ten minutes played in each stretch, since many games end partway through one. */
  phases: { name: string; rate: number; games: number }[];
};

const RECENT = 10;
const ROLLING = 5;
const HABIT_GAMES = 3;
const PHASES = [[0, 10], [10, 20], [20, 30], [30, Infinity]];

const mean = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
const variance = (values: number[]) => {
  const middle = mean(values)!;
  return values.reduce((total, value) => total + (value - middle) ** 2, 0) / (values.length - 1);
};

/** The difference in averages when it is noticeable and at least two standard errors wide.
 * That still lets some chance through, so the page never calls it proof. */
export function difference(a: number[], b: number[], noticeable: number): number | null {
  if (a.length < MIN_GAMES || b.length < MIN_GAMES) return null;
  const gap = mean(a)! - mean(b)!;
  const error = Math.sqrt(variance(a) / a.length + variance(b) / b.length);
  return Math.abs(gap) >= noticeable && Math.abs(gap) >= 2 * error ? gap : null;
}

/** Games are newest first. */
function trend(games: Game[], role: Trend["role"], champion: string | null): Trend {
  // Splitting needs a full recent block and enough games to compare it with.
  const split = games.length >= RECENT + MIN_GAMES;
  const recent = split ? games.slice(0, RECENT) : games;
  const before = split ? games.slice(RECENT) : null;
  const wins = (list: Game[]): Share => ({ hits: list.filter(game => game.won).length, games: list.length });

  const recorded = (list: Game[]) => list.filter(game => game.hasTimeline);
  const codes = new Map(games.map((game): [Game, Set<FindingCode>] => {
    const found = new Set(eventFindings(game).map(finding => finding.code));
    // One game reports a lost lead instead of the swing, but both count when looking for habits.
    if (diedInSwing(game)) found.add("swing");
    return [game, found];
  }));
  const share = (list: Game[], code: FindingCode): Share =>
    ({ hits: recorded(list).filter(game => codes.get(game)!.has(code)).length, games: recorded(list).length });
  const habits = [...new Set([...codes.values()].flatMap(set => [...set]))].map((code): Habit => ({
    code, all: share(games, code), won: share(games.filter(game => game.won), code),
    lost: share(games.filter(game => !game.won), code),
    recent: share(recent, code), before: before && share(before, code),
  })).filter(habit => habit.all.hits >= HABIT_GAMES).sort((a, b) => b.all.hits - a.all.hits);

  const numbers = (list: Game[], key: MetricKey) => list.map(game => comparable(game, key)).filter(value => value !== null);
  // CS, damage and vision mean different things in different roles, so a mix has no trend.
  const metrics = !role ? [] : KEYS.filter(key => !(key === "csPerMinute" && role === "SUPPORT")).map((key): TrendMetric => {
    const now = numbers(recent, key), then = numbers(before ?? [], key);
    const won = numbers(games.filter(game => game.won), key), lost = numbers(games.filter(game => !game.won), key);
    const gap = before && difference(now, then, NOTICEABLE[key] / 2);
    const seen = [...games].reverse().filter(game => comparable(game, key) !== null);
    return {
      key, recent: mean(now), before: before && mean(then), wins: won.length < MIN_GAMES ? null : mean(won), losses: lost.length < MIN_GAMES ? null : mean(lost),
      change: !gap ? null : gap > 0 === LOWER_IS_BETTER.has(key) ? "worse" : "better",
      split: difference(won, lost, NOTICEABLE[key] / 2) !== null,
      points: seen.map((game, index) => ({
        id: game.id, at: game.playedAt, champion: game.champion, won: game.won, value: comparable(game, key)!,
        average: mean(numbers(seen.slice(Math.max(0, index - ROLLING + 1), index + 1), key))!,
      })),
    };
  }).filter(metric => metric.points.length >= MIN_GAMES);

  const zones = new Map<string, { deaths: number; games: Set<string> }>();
  for (const game of games) for (const { zone } of game.deaths) if (zone) {
    const seen = zones.get(zone) ?? { deaths: 0, games: new Set<string>() };
    seen.deaths++;
    seen.games.add(game.id);
    zones.set(zone, seen);
  }
  return {
    role, champion, games: games.length, needed: RECENT + MIN_GAMES,
    recent: wins(recent), before: before && wins(before), habits, metrics,
    deaths: [...zones.values()].reduce((total, zone) => total + zone.deaths, 0),
    zones: [...zones].map(([name, zone]) => ({ name, deaths: zone.deaths, games: zone.games.size }))
      .sort((a, b) => b.deaths - a.deaths),
    phases: PHASES.map(([from, to]) => {
      const reached = recorded(games).filter(game => game.minutes > from);
      const deaths = reached.flatMap(game => game.deaths).filter(({ at }) => at >= from * 60_000 && at < to * 60_000).length;
      const played = reached.reduce((total, game) => total + Math.min(game.minutes, to) - from, 0);
      return { name: to === Infinity ? `After ${from} min` : `${from} to ${to} min`, games: reached.length,
        rate: 10 * deaths / Math.max(1, played) };
    }).filter(phase => phase.games >= MIN_GAMES),
  };
}

/** One trend per role and champion with enough games, the largest role first, then all roles
 * together. Games are newest first. */
export function trends(games: Game[]): Trend[] {
  const roles = [...new Set(games.map(game => game.role))].map(role => games.filter(game => game.role === role))
    .filter(list => list.length >= MIN_GAMES).sort((a, b) => b.length - a.length);
  const result = roles.flatMap(list => {
    const champions = [...new Set(list.map(game => game.champion))].map(name => list.filter(game => game.champion === name))
      // A role played on one champion would only repeat itself.
      .filter(own => own.length >= MIN_CHAMPION_GAMES && own.length < list.length).sort((a, b) => b.length - a.length);
    return [trend(list, list[0].role, null), ...champions.map(own => trend(own, own[0].role, own[0].champion))];
  });
  return games.length >= MIN_GAMES ? [...result, trend(games, null, null)] : result;
}
