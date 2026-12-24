import type { Game, Kill, Metrics } from "./game";

export type MetricKey = keyof Metrics;
export type Compared = {
  key: MetricKey;
  value: number | null;
  /** The middle half of the comparison games. Null when fewer than MIN_GAMES have this number. */
  usual: { low: number; mid: number; high: number; games: number } | null;
  /** "close" is outside the usual range, but by too little to matter. */
  verdict: "better" | "usual" | "close" | "worse" | null;
};
export type Comparison = { basis: "champion" | "role" | null; games: number; champions: number; metrics: Compared[] };
export type FindingCode = "objective" | "lead" | "swing" | "early" | "zone" | "conversion" | MetricKey;
export type Finding = { code: FindingCode; weight: number; at: number | null; title: string; detail: string };
export type Pattern = { code: FindingCode; games: number; wins: number; of: number; restGames: number; restWins: number };

export const MIN_GAMES = 5;
const MIN_CHAMPION_GAMES = 8;
const LOWER_IS_BETTER: ReadonlySet<MetricKey> = new Set(["earlyDeaths", "deaths"]);
const KEYS: MetricKey[] = ["gold10", "gold15", "csPerMinute", "earlyDeaths", "deaths", "killParticipation", "damageShare", "visionPerMinute"];
/** Smaller gaps from the median are noise, even when a narrow usual range excludes them. */
const NOTICEABLE: Record<MetricKey, number> = {
  gold10: 150, gold15: 250, csPerMinute: 0.4, earlyDeaths: 1, deaths: 1,
  killParticipation: 0.07, damageShare: 0.03, visionPerMinute: 0.2,
};
const SWING_MS = 180_000;
const BIG_SWING = 3500;
const BIG_LEAD = 3000;
/** An objective that falls sooner than this was probably already being taken. */
const OBJECTIVE_AFTER_SECONDS = 10;
/** Roughly a respawn plus the walk back, which both take longer as the game goes on. */
const outOfPlaySeconds = (at: number) => Math.min(75, 20 + 1.5 * at / 60_000);
/** Vision grows through a game, so a short game always looks worse per minute. */
const VISION_MINUTES = 20;
/** Deaths in your own lane say where you play, not where you go wrong. */
const OWN_LANE: Partial<Record<Game["role"], string>> = { TOP: "Top lane", MID: "Mid lane", BOTTOM: "Bot lane", SUPPORT: "Bot lane" };

export const clock = (ms: number) =>
  `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
export const thousands = (gold: number) => `${(Math.abs(gold) / 1000).toFixed(1)}k`;
const plural = (count: number, one: string, many = one + "s") => `${count} ${count === 1 ? one : many}`;

function quantile(sorted: number[], q: number) {
  const place = (sorted.length - 1) * q;
  const low = Math.floor(place);
  return sorted[low] + (sorted[Math.ceil(place)] - sorted[low]) * (place - low);
}

/** Compare one game with the player's other games in that role, on that champion when
 * there are enough. The game itself never counts toward its own usual range. */
export function compare(game: Game, games: Game[]): Comparison {
  const role = games.filter(other => other.id !== game.id && other.role === game.role);
  const champion = role.filter(other => other.champion === game.champion);
  const basis = champion.length >= MIN_CHAMPION_GAMES ? "champion" : role.length >= MIN_GAMES ? "role" : null;
  const others = basis === "champion" ? champion : role;
  const read = (from: Game, key: MetricKey) =>
    key === "visionPerMinute" && from.minutes < VISION_MINUTES ? null : from.metrics[key];
  return {
    basis, games: others.length, champions: new Set(others.map(other => other.champion)).size,
    metrics: KEYS.filter(key => !(key === "csPerMinute" && game.role === "SUPPORT")).map((key): Compared => {
      const value = game.metrics[key];
      const seen = others.map(other => read(other, key)).filter(v => v !== null).sort((a, b) => a - b);
      if (seen.length < MIN_GAMES) return { key, value, usual: null, verdict: null };
      const usual = { low: quantile(seen, 0.25), mid: quantile(seen, 0.5), high: quantile(seen, 0.75), games: seen.length };
      if (value === null || read(game, key) === null) return { key, value, usual, verdict: null };
      const side = value < usual.low ? -1 : value > usual.high ? 1 : 0;
      if (side && Math.abs(value - usual.mid) < NOTICEABLE[key]) return { key, value, usual, verdict: "close" };
      const good = LOWER_IS_BETTER.has(key) ? -side : side;
      return { key, value, usual, verdict: good > 0 ? "better" : good < 0 ? "worse" : "usual" };
    }),
  };
}

/** The three minutes in which the team's gold position fell the most. */
export function worstSwing(game: Game, after = 0): { from: number; to: number; change: number } | null {
  let worst: { from: number; to: number; change: number } | null = null;
  for (const start of game.curve) for (const end of game.curve) {
    if (start.at < after || end.at <= start.at || end.at - start.at > SWING_MS + 5000 || start.team === null || end.team === null) continue;
    const change = end.team - start.team;
    if (!worst || change < worst.change) worst = { from: start.at, to: end.at, change };
  }
  return worst;
}

/** The objective fell while the player who died was still out of play. */
export function followed({ at, objective }: Pick<Kill, "at" | "objective">): boolean {
  return objective !== null && objective.seconds >= OBJECTIVE_AFTER_SECONDS && objective.seconds <= outOfPlaySeconds(at);
}

function conversion(game: Game): Finding[] {
  const useful = (game.kills ?? []).filter(followed);
  if (!useful.length) return [];
  const best = useful.find(kill => /Baron|Elder/.test(kill.objective!.name)) ?? useful[0];
  // Several kills can come before the same objective. Count it once.
  const falls = useful.map(kill => kill.at + kill.objective!.seconds * 1000).sort((a, b) => a - b);
  const more = falls.filter((at, i) => i > 0 && at - falls[i - 1] > 1500).length;
  return [{
    code: "conversion", weight: 2.5 + more / 2, at: best.at,
    title: `Your team took ${best.objective!.name} ${best.objective!.seconds} seconds after your kill`,
    detail: `You killed ${best.victim} at ${clock(best.at)}.` +
      (more ? ` ${plural(more, "other objective")} also followed your kills.` : ""),
  }];
}

/** Fixed rules over recorded events. They say what happened, not what caused the result. */
export function eventFindings(game: Game): Finding[] {
  const found: Finding[] = [];
  const costly = game.deaths.filter(followed);
  if (costly.length) {
    const big = costly.find(death => /Baron|Elder/.test(death.objective!.name));
    const first = big ?? costly[0];
    const { name, seconds } = first.objective!;
    const more = costly.length - 1;
    found.push({
      code: "objective", weight: (big ? 5 : 3) + more, at: first.at,
      title: `The enemy took ${name} ${seconds} seconds after you died`,
      detail: `You died at ${clock(first.at)}${first.zone ? ` (${first.zone.toLowerCase()})` : ""}.` +
        (more ? ` The same thing happened after ${plural(more, "other death")}.` : ""),
    });
  }

  const peak = game.curve.reduce<{ at: number; team: number } | null>((best, { at, team }) =>
    team !== null && (!best || team > best.team) ? { at, team } : best, null);
  const thrown = !game.won && peak !== null && peak.team >= BIG_LEAD;
  // Only what came after the peak can explain where a lead went.
  const swing = worstSwing(game, thrown ? peak.at : 0);
  const inSwing = swing ? game.deaths.filter(d => d.at >= swing.from && d.at <= swing.to).length : 0;
  const swingText = swing && swing.change <= -BIG_SWING
    ? `The worst stretch was ${clock(swing.from)} to ${clock(swing.to)}, when your team lost ${thousands(swing.change)} of ground. ` +
      (inSwing ? `You died ${inSwing === 1 ? "once" : plural(inSwing, "time")} in it.` : "You did not die in it.")
    : "";
  if (thrown) found.push({
    code: "lead", weight: 4, at: swingText ? swing!.from : peak.at,
    title: `Your team led by ${thousands(peak.team)} and lost`,
    detail: `The lead peaked at ${clock(peak.at)}. ${swingText}`.trim(),
  });
  // Nearly every game has a bad stretch. It is worth a look when the player died in it.
  else if (swingText && inSwing) found.push({
    code: "swing", weight: 3, at: swing!.from,
    title: `The gold turned against you at ${clock(swing!.from)}`, detail: swingText,
  });

  const early = game.deaths.filter(death => death.at < 600_000);
  if (early.length >= 2) {
    const ganks = early.filter(death => death.kind === "gank").length;
    found.push({
      code: "early", weight: 1.5 + early.length, at: early[0].at,
      title: `You died ${early.length} times before 10 minutes`,
      detail: `At ${early.map(death => clock(death.at)).join(", ")}. ` +
        (ganks ? `${ganks} of ${early.length} looked like ${ganks === 1 ? "a gank" : "ganks"}.` : "None looked like a gank."),
    });
  }

  const zones = new Map<string, number[]>();
  for (const { zone, at } of game.deaths) if (zone && zone !== OWN_LANE[game.role]) zones.set(zone, [...zones.get(zone) ?? [], at]);
  const [zone] = [...zones].sort((a, b) => b[1].length - a[1].length);
  if (zone && zone[1].length >= 3) found.push({
    code: "zone", weight: 0.5 + zone[1].length / 2, at: zone[1][0],
    title: `${zone[1].length} of your ${game.deaths.length} deaths were in the same area`,
    detail: `${zone[0]}, at ${zone[1].map(clock).join(", ")}.`,
  });
  return found;
}

const METRIC_NAMES: Record<MetricKey, string> = {
  gold10: "Lane gold at 10", gold15: "Lane gold at 15", csPerMinute: "CS per minute",
  earlyDeaths: "Deaths before 10", deaths: "Deaths", killParticipation: "Kill participation",
  damageShare: "Share of team damage", visionPerMinute: "Vision per minute",
};
/** Junglers have no lane, so their leads are against the enemy jungler. */
export function metricName(key: MetricKey, role: Game["role"]): string {
  if (role !== "JUNGLE" || (key !== "gold10" && key !== "gold15")) return METRIC_NAMES[key];
  return `Gold against enemy jungler at ${key === "gold10" ? 10 : 15}`;
}
export function show(key: MetricKey, value: number | null): string {
  if (value === null) return "Not available";
  if (key === "gold10" || key === "gold15") return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(Math.round(value))}`;
  if (key === "killParticipation" || key === "damageShare") return `${Math.round(value * 100)}%`;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

const METRIC_WEIGHT: Partial<Record<MetricKey, number>> = {
  gold10: 2.5, csPerMinute: 2, gold15: 1.9, killParticipation: 1.5, visionPerMinute: 1.2, damageShare: 1,
};

export function assess(game: Game, games: Game[]) {
  const comparison = compare(game, games);
  const fromMetrics = (verdict: "better" | "worse") => comparison.metrics
    .filter(metric => metric.verdict === verdict && (verdict === "better" || METRIC_WEIGHT[metric.key]))
    // Both checkpoints describe one lane, so report only the first.
    .filter((metric, _, all) => !(metric.key === "gold15" && all.some(other => other.key === "gold10")))
    .map(({ key, value, usual }): Finding => ({
      code: key, weight: METRIC_WEIGHT[key] ?? 1.8, at: null,
      title: `${metricName(key, game.role)}: ${show(key, value)}`,
      detail: `${verdict === "better" ? "Better" : "Worse"} than most of your games. Your usual is ${show(key, usual!.mid)}.`,
    }));
  const rank = (all: Finding[], count: number) => all.sort((a, b) => b.weight - a.weight).slice(0, count);
  return {
    comparison,
    improve: rank([...eventFindings(game), ...fromMetrics("worse")], 3),
    good: rank([...conversion(game), ...fromMetrics("better")], 3),
  };
}

/** Event findings that repeat. "Worse than usual" is left out because a quarter of games
 * land there by definition. */
export function patterns(games: Game[]): Pattern[] {
  const usable = games.filter(game => game.hasTimeline);
  const codes = usable.map(game => new Set(eventFindings(game).map(finding => finding.code)));
  const wins = (list: Game[]) => list.filter(game => game.won).length;
  return [...new Set(codes.flatMap(set => [...set]))].map((code): Pattern => {
    const hit = usable.filter((_, index) => codes[index].has(code));
    const rest = usable.filter((_, index) => !codes[index].has(code));
    return { code, games: hit.length, wins: wins(hit), of: usable.length, restGames: rest.length, restWins: wins(rest) };
  }).filter(pattern => pattern.games >= 3).sort((a, b) => b.games - a.games);
}
