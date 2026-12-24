import { readFileSync } from "node:fs";
import { assess, clock, METRIC_NAMES, patterns, show, type FindingCode, type Pattern } from "./assess";
import type { Death, Game } from "./game";
import { build, type Names } from "./names";

const ROLE = { TOP: "Top", JUNGLE: "Jungle", MID: "Mid", BOTTOM: "Bot", SUPPORT: "Support" };
const KIND: Record<Death["kind"], string> = {
  gank: "likely gank", caught: "caught with little help nearby", rotation: "while moving around the map",
  teamfight: "teamfight", other: "",
};
const PATTERN: Partial<Record<FindingCode, string>> = {
  objective: "The enemy took a major objective soon after you died",
  lead: "Your team led by 3k gold or more and lost",
  swing: "Your team lost 2.5k gold or more within three minutes",
  early: "You died twice or more before 10 minutes",
  bounty: "Your deaths gave away 300 or more shutdown gold",
  zone: "You died three or more times in the same area",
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
      detail: [death.zone, KIND[death.kind], death.goldState === "unknown" ? "" : `${death.goldState} in lane gold`,
        death.bounty ? `${death.bounty} shutdown gold` : ""].filter(Boolean).join(", "),
    })),
    ...game.objectives.map(({ at, name, ours }) => ({
      at, what: `${ours ? "Your team" : "Enemy"} took ${name}`, tone: ours ? "ours" : "theirs", detail: "" })),
  ].sort((a, b) => a.at - b.at).map(moment => ({ ...moment, time: clock(moment.at) }));
}

export function view(games: Game[], names: Map<string, Names>) {
  const ordered = [...games].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  return {
    patterns: patterns(ordered).map(pattern => ({
      title: PATTERN[pattern.code]!, count: `${pattern.games} of ${pattern.of} games`, detail: patternDetail(pattern) })),
    games: ordered.map(game => {
      const { comparison, improve, good } = assess(game, ordered);
      const patch = names.get(game.patch);
      const where = comparison.basis === "champion" ? `${game.champion} ${ROLE[game.role].toLowerCase()}` : ROLE[game.role].toLowerCase();
      return {
        playedAt: game.playedAt, champion: game.champion, opponent: game.opponent, role: ROLE[game.role], won: game.won,
        score: `${game.score.kills} / ${game.score.deaths} / ${game.score.assists}`,
        length: clock(game.minutes * 60_000), patch: game.patch,
        improve: improve.map(({ title, detail }) => ({ title, detail })),
        good: good.map(({ title, detail }) => ({ title, detail })),
        basis: comparison.basis ? `Usual means the middle half of your ${comparison.games} other ${where} games here.`
          : `Only ${comparison.games} other ${where} games are here, too few to say what is usual for you.`,
        metrics: comparison.metrics.map(({ key, value, usual, verdict }) => ({
          name: METRIC_NAMES[key], value: show(key, value), verdict,
          usual: usual ? `${show(key, usual.low)} to ${show(key, usual.high)}` : "Too few games" })),
        hasTimeline: game.hasTimeline, curve: game.curve, deaths: game.deaths.map(({ at }) => at), moments: moments(game),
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
