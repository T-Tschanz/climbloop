import { RIOT_NOTICE } from "../lib/notice";
import { readFileSync } from "node:fs";
import { assess, clock, followed, metricName, show, type FindingCode, type MetricKey } from "./assess";
import type { Death, Game } from "./game";
import { build, withDisplayNames, type Names } from "./names";
import { trends, type Trend } from "./trends";

const ROLE = { TOP: "Top", JUNGLE: "Jungle", MID: "Mid", BOTTOM: "Bot", SUPPORT: "Support" };
const KIND: Record<Death["kind"], string> = {
  gank: "likely gank", caught: "caught with little help nearby", rotation: "while moving around the map",
  teamfight: "teamfight", other: "",
};
const GOLD: Record<Death["goldState"], string> = {
  ahead: "ahead of your opponent in gold", even: "level with your opponent in gold",
  behind: "behind your opponent in gold", unknown: "",
};
const PATTERN: Partial<Record<FindingCode, string>> = {
  objective: "The enemy took a major objective soon after you died",
  lead: "Your team led by 3k gold or more and lost",
  swing: "Your team lost 3.5k gold or more in a three-minute stretch where you died",
  early: "You died twice or more before 10 minutes",
  zone: "You died three or more times in one area (your own lane not counted)",
};

const of = ({ hits, games }: { hits: number; games: number }) => `${hits} of ${games}`;

const average = (key: MetricKey, value: number | null) =>
  value === null || /gold|kill|damage/.test(key) ? show(key, value) : value.toFixed(1);

function trendView(trend: Trend) {
  const { role, recent, before } = trend;
  const name = (key: Trend["metrics"][number]["key"]) => role ? metricName(key, role)
    : key === "gold10" || key === "gold15" ? `Gold against your opponent at ${key === "gold10" ? 10 : 15}` : metricName(key, "MID");
  return {
    label: trend.champion ? `${trend.champion} ${ROLE[role!].toLowerCase()}` : role ? ROLE[role] : "All roles", games: trend.games,
    record: before ? `You won ${recent.hits} of your last ${recent.games} games here, and ${of(before)} before that.`
      : `You won ${of(recent)} games here. Changes appear once there are ${trend.needed} games.`,
    habits: trend.habits.map(({ code, all, won, lost, recent: now, before: then }) => ({
      title: code === "zone" && role === "JUNGLE" ? "You died three or more times in one area" : PATTERN[code]!, count: `${of(all)} games`,
      detail: [
        // A thrown lead is a loss by definition, so its win count says nothing.
        code === "lead" ? "" : `It happened in ${of(won)} wins and ${of(lost)} losses.`,
        then ? `Last ${now.games} games: ${now.hits}. Before that: ${of(then)}.` : "",
      ].filter(Boolean).join(" "),
    })),
    metrics: trend.metrics.map(({ key, recent: now, before: then, wins, losses, change, split, points }) => ({
      name: name(key), change, split,
      now: average(key, now), then: then === null ? null : average(key, then),
      results: wins === null || losses === null ? "Too few wins or losses to compare."
        : `${average(key, wins)} in wins, ${average(key, losses)} in losses${split ? ", a clear gap" : ""}.`,
      points: points.map(point => ({ ...point, shown: show(key, point.value) })),
    })),
    zones: trend.zones, phases: trend.phases, deaths: trend.deaths,
  };
}

function moments(game: Game) {
  return [
    ...game.deaths.map(death => ({
      at: death.at, what: "You died", tone: "death",
      detail: [death.zone, KIND[death.kind], GOLD[death.goldState],
        death.bounty ? `${death.bounty} shutdown gold` : ""].filter(Boolean).join(", "),
    })),
    ...game.objectives.map(({ at, name, ours }) => ({
      at, what: `${ours ? "Your team" : "Enemy"} took ${name}`, tone: ours ? "ours" : "theirs", detail: "" })),
  ].sort((a, b) => a.at - b.at).map(moment => ({ ...moment, time: clock(moment.at) }));
}

/** Null when the game was saved before kills were recorded. */
function kills(game: Game) {
  if (!game.kills) return null;
  const solo = game.kills.filter(kill => !kill.helpers).length;
  const led = game.kills.filter(followed).length;
  const bounty = game.kills.reduce((total, kill) => total + kill.bounty, 0);
  const facts = [`${solo} without help`, `${led} followed by an objective for your team`,
    ...(bounty ? [`${bounty} shutdown gold collected`] : [])];
  return {
    summary: game.kills.length ? `${game.kills.length} ${game.kills.length === 1 ? "kill" : "kills"}: ${facts.join(", ")}.`
      : "You had no kills in this game.",
    rows: game.kills.map(kill => ({
      at: kill.at, time: clock(kill.at), victim: kill.victim, zone: kill.zone ?? "",
      help: kill.helpers ? `${kill.helpers} helped` : "Solo",
      after: [kill.bounty ? `${kill.bounty} shutdown gold` : "",
        followed(kill) ? `${kill.objective!.name} ${kill.objective!.seconds} seconds later` : ""].filter(Boolean).join(", "),
    })),
  };
}

/** Trends can use more games than the page lists one by one. */
export function view(games: Game[], names: Map<string, Names>, history = games) {
  const prepare = (list: Game[]) => list.map(game => withDisplayNames(game, names.get(game.patch)))
    .sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  const ordered = prepare(games);
  return {
    trends: trends(prepare(history)).map(trendView),
    games: ordered.map(game => {
      const { comparison, improve, good } = assess(game, ordered);
      const patch = names.get(game.patch);
      const where = comparison.basis === "champion" ? `${game.champion} ${ROLE[game.role].toLowerCase()}` : ROLE[game.role].toLowerCase();
      return {
        id: game.id, playedAt: game.playedAt, leadName: game.role === "JUNGLE" ? "Your lead over the enemy jungler" : "Your lead over your lane opponent",
        champion: game.champion, opponent: game.opponent, role: ROLE[game.role], won: game.won,
        score: `${game.score.kills} / ${game.score.deaths} / ${game.score.assists}`,
        length: clock(game.minutes * 60_000), patch: game.patch,
        improve: improve.map(({ title, detail }) => ({ title, detail })),
        good: good.map(({ title, detail }) => ({ title, detail })),
        basis: comparison.basis ? `Usual means the middle half of your ${comparison.games} other ${where} games here` +
          (comparison.basis === "role" && comparison.champions > 1 ? `, across ${comparison.champions} champions.` : ".")
          : `Only ${comparison.games} other ${where} games are here, too few to say what is usual for you.`,
        metrics: comparison.metrics.map(({ key, value, usual, verdict }) => ({
          name: metricName(key, game.role), value: show(key, value), verdict,
          usual: usual ? `${show(key, usual.low)} to ${show(key, usual.high)}` : "Too few games" })),
        hasTimeline: game.hasTimeline, curve: game.curve, deaths: game.deaths.map(({ at }) => at), moments: moments(game), kills: kills(game),
        keystone: game.keystone === null ? null : patch?.runes[game.keystone] ?? null,
        build: build(game, patch).map(({ name, at }) => ({ name, time: clock(at) })),
      };
    }),
  };
}

/** Self-contained page. Every name travels as JSON and is inserted with textContent. */
export function reviewPage(games: Game[], names: Map<string, Names>, options: { label: string; note?: string }, history = games): string {
  const asset = (name: string) => readFileSync(new URL(`./page/${name}`, import.meta.url), "utf8");
  const json = JSON.stringify({ ...view(games, names, history), ...options }).replace(/</g, "\\u003c");
  return asset("index.html").replace("/*STYLE*/", () => asset("style.css")).replace("/*NOTICE*/", () => RIOT_NOTICE)
    .replace("/*DATA*/", () => json).replace("/*SCRIPT*/", () => asset("page.js"));
}
