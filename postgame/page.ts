import { readFileSync } from "node:fs";
import { assess, clock, followed, metricName, patterns, show, type FindingCode, type Pattern } from "./assess";
import type { Death, Game } from "./game";
import { build, withDisplayNames, type Names } from "./names";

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
  zone: "You died three or more times in the same area outside your lane",
};

function patternDetail({ code, games, wins, restGames, restWins }: Pattern): string {
  // A thrown lead is a loss by definition, so its win count says nothing.
  if (code === "lead") return "";
  return `You won ${wins} of those ${games}` + (restGames ? `, and ${restWins} of the other ${restGames}.` : ".");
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

export function view(games: Game[], names: Map<string, Names>) {
  const ordered = games.map(game => withDisplayNames(game, names.get(game.patch))).sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  return {
    patterns: patterns(ordered).map(pattern => ({
      title: PATTERN[pattern.code]!, count: `${pattern.games} of ${pattern.of} games`, detail: patternDetail(pattern) })),
    games: ordered.map(game => {
      const { comparison, improve, good } = assess(game, ordered);
      const patch = names.get(game.patch);
      const where = comparison.basis === "champion" ? `${game.champion} ${ROLE[game.role].toLowerCase()}` : ROLE[game.role].toLowerCase();
      return {
        playedAt: game.playedAt, leadName: game.role === "JUNGLE" ? "Your lead over the enemy jungler" : "Your lead over your lane opponent",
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
export function reviewPage(games: Game[], names: Map<string, Names>, options: { label: string; note?: string }): string {
  const asset = (name: string) => readFileSync(new URL(`./page/${name}`, import.meta.url), "utf8");
  const json = JSON.stringify({ ...view(games, names), ...options }).replace(/</g, "\\u003c");
  return asset("index.html").replace("/*STYLE*/", () => asset("style.css"))
    .replace("/*DATA*/", () => json).replace("/*SCRIPT*/", () => asset("page.js"));
}
