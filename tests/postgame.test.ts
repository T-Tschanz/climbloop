import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assess, compare, eventFindings, worstSwing } from "../postgame/assess";
import { DEMO_PUUID, demoGame, demoGames, type DemoPlan } from "../postgame/demo";
import { readGame, type Game } from "../postgame/game";
import { build } from "../postgame/names";
import { reviewPage, view } from "../postgame/page";
import { GameStore } from "../postgame/store";
import { difference, trends } from "../postgame/trends";
import { parseRiotId, sync, waitForGame } from "../postgame/sync";

function game(plan: Partial<DemoPlan> = {}): Game {
  const { id, detail, timeline } = demoGame({ index: 0, won: true, team: () => 0, ...plan });
  return readGame(id, detail, timeline, DEMO_PUUID)!;
}

test("a game keeps leads, deaths and the objective that followed, without identities", () => {
  const { id, detail, timeline } = demoGames()[0];
  const read = readGame(id, detail, timeline, DEMO_PUUID)!;
  assert.equal(read.metrics.gold10, 420);
  assert.equal(read.curve.find(p => Math.round(p.at / 60_000) === 20)?.team, 4300);
  assert.equal(read.deaths.length, 4);
  assert.deepEqual(read.deaths.map(d => d.objective?.name ?? null), [null, "Dragon", "Baron", "Elder Dragon"]);
  assert.equal(read.deaths[0].kind, "gank");
  assert.equal(read.keystone, 8112);
  assert.doesNotMatch(JSON.stringify(read), /demo-player|other-|puuid/);
});

test("kills keep the victim, area, help and the objective that followed", () => {
  const { id, detail, timeline } = demoGames()[0];
  const read = readGame(id, detail, timeline, DEMO_PUUID)!;
  assert.equal(read.kills!.length, read.score.kills);
  assert.deepEqual(read.kills![1], { at: 806_000, victim: "LeeSin", zone: "Bot-side river", helpers: 1, bounty: 0,
    objective: { name: "Dragon", seconds: 34 } });
  const shown = view([read], new Map()).games[0];
  assert.equal(shown.kills!.summary, "4 kills: 2 without help, 1 followed by an objective for your team, 300 shutdown gold collected.");
  assert.match(shown.good[0].title, /Dragon 34 seconds after your kill/);
  const names = new Map([["16.24", { champions: { leesin: "Lee Sin" }, items: {}, runes: {}, listed: new Set<number>() }]]);
  assert.equal(view([read], names).games[0].kills!.rows[1].victim, "Lee Sin");
  // The player's own deaths are not kills, and an unknown list is not an empty one.
  assert.equal(readGame(id, detail, null, DEMO_PUUID)!.kills, undefined);
  assert.equal(view([{ ...read, kills: undefined }], new Map()).games[0].kills, null);
});

test("an objective after several kills counts once", () => {
  const good = (objectives: number[]) => assess(game({ kills: [{ at: 1_746_000 }, { at: 1_755_000 }],
    objectives: objectives.map(at => ({ at, type: "BARON_NASHOR", ours: true })) }), []).good[0].detail;
  assert.doesNotMatch(good([1_775_400]), /other/);
  const two = game({ kills: [{ at: 1_200_000 }, { at: 1_755_000 }], objectives: [
    { at: 1_220_000, type: "DRAGON", ours: true }, { at: 1_775_000, type: "BARON_NASHOR", ours: true }] });
  assert.match(assess(two, []).good[0].detail, /1 other objective also followed your kills/);
});

test("leads are from the player's side when they play red", () => {
  const { id, detail, timeline } = demoGame({ index: 0, won: false, team: m => m * 100, laneGold: 300 });
  const red = readGame(id, detail, timeline, "other-7")!;
  assert.equal(red.metrics.gold10, -300);
  assert.equal(red.curve.at(-1)!.team, -3000);
});

test("a missing timeline stays unknown", () => {
  const { id, detail } = demoGame({ index: 0, won: true, team: () => 0, deaths: [{ at: 300_000 }] });
  const read = readGame(id, detail, null, DEMO_PUUID)!;
  assert.equal(read.metrics.gold10, null);
  assert.equal(read.metrics.earlyDeaths, null);
  assert.equal(read.metrics.deaths, 1);
  assert.deepEqual(eventFindings(read), []);
});

test("a game is compared with other games only, and needs enough of them", () => {
  const others = [1, 2, 3, 4, 5].map(index => game({ index, cs: 6 + index / 10 }));
  const target = game({ index: 0, cs: 9 });
  assert.equal(compare(target, [target, ...others.slice(1)]).basis, null);
  const result = compare(target, [target, ...others]);
  assert.equal(result.basis, "role");
  const cs = result.metrics.find(metric => metric.key === "csPerMinute")!;
  assert.deepEqual([cs.usual!.games, cs.usual!.mid, cs.verdict], [5, 6.3, "better"]);
  // Other roles never count.
  assert.equal(compare(game({ position: "TOP" }), others).games, 0);
});

test("a gap too small to notice is usual even outside a narrow range", () => {
  const others = [1, 2, 3, 4, 5].map(index => game({ index, cs: 7 }));
  const verdict = (cs: number) => compare(game({ cs }), others).metrics.find(metric => metric.key === "csPerMinute")!.verdict;
  assert.deepEqual([verdict(7.2), verdict(7.6), verdict(6.4)], ["close", "better", "worse"]);
});

test("fewer deaths count as better", () => {
  const others = [1, 2, 3, 4, 5].map(index => game({ index, deaths: [{ at: 1_200_000 }, { at: 1_300_000 }] }));
  const verdict = (target: Game) => compare(target, others).metrics.find(metric => metric.key === "deaths")!.verdict;
  assert.equal(verdict(game()), "better");
  assert.equal(verdict(game({ deaths: [1, 2, 3].map(n => ({ at: 1_200_000 + n * 60_000 })) })), "worse");
});

test("champion games are used once there are eight", () => {
  const ahri = Array.from({ length: 8 }, (_, i) => game({ index: i + 1 }));
  const other = game({ index: 20, champion: "Orianna" });
  assert.deepEqual([compare(game(), [...ahri, other]).basis, compare(game(), [...ahri, other]).games], ["champion", 8]);
  assert.deepEqual([compare(game(), [...ahri.slice(1), other]).basis, compare(game(), [...ahri.slice(1), other]).games], ["role", 8]);
});

test("a thrown lead names the peak and the worst three minutes", () => {
  const [first] = demoGames();
  const read = readGame(first.id, first.detail, first.timeline, DEMO_PUUID)!;
  assert.equal(worstSwing(read)!.change, -3150);
  const found = eventFindings(read);
  assert.ok(found.some(f => f.code === "lead" && f.title.includes("4.3k") && f.detail.includes("20:00")));
  assert.ok(!found.some(f => f.code === "swing"));
  assert.match(found.find(f => f.code === "objective")!.title, /Baron 43 seconds/);
  assert.equal(assess(read, [read]).improve.length, 3);
});

test("findings leave out what would mislead", () => {
  const codes = (plan: Partial<DemoPlan>) => eventFindings(game(plan)).map(finding => finding.code);
  const objective = (gap: number) => codes({ deaths: [{ at: 1_200_000 }],
    objectives: [{ at: 1_200_000 + gap, type: "DRAGON", ours: false }] });
  assert.deepEqual([objective(4000), objective(20_000), objective(80_000)], [[], ["objective"], []]);
  const drop = (minute: number) => minute < 20 ? 0 : -4000;
  assert.deepEqual(codes({ team: drop }), []);
  assert.deepEqual(codes({ team: drop, deaths: [{ at: 1_170_000 }] }), ["swing"]);
  const spots = (x: number, y: number) => [900_000, 1_000_000, 1_100_000].map(at => ({ at, x, y }));
  assert.deepEqual(codes({ deaths: spots(7000, 7000) }), []);
  assert.deepEqual(codes({ deaths: spots(9800, 5200) }), ["zone"]);
  assert.deepEqual(codes({ deaths: [{ at: 1_200_000, bounty: 900 }] }), []);
});

test("an early objective long after a respawn is not linked to the death", () => {
  const linked = (at: number) => eventFindings(game({ deaths: [{ at }],
    objectives: [{ at: at + 60_000, type: "DRAGON", ours: false }] })).length;
  assert.deepEqual([linked(318_000), linked(1_680_000)], [0, 1]);
});

test("a thrown lead ignores stretches before its peak", () => {
  const team = (m: number) => m < 10 ? 0 : m < 13 ? -4000 : m <= 25 ? 5000 : 5000 - (m - 25) * 1400;
  const lead = eventFindings(game({ won: false, team })).find(finding => finding.code === "lead")!;
  assert.match(lead.detail, /worst stretch was 2[5-7]:/);
});

test("vision is not judged in short games", () => {
  const others = [1, 2, 3, 4, 5].map(index => game({ index }));
  const vision = (minutes: number) => compare(game({ minutes }), others).metrics.find(m => m.key === "visionPerMinute")!;
  assert.equal(vision(15).verdict, null);
  assert.ok(vision(15).value! > 0);
  assert.notEqual(vision(30).verdict, null);
});

test("habits need three games and count wins, losses and recent games", () => {
  const early = { deaths: [{ at: 200_000 }, { at: 400_000 }] };
  const list = Array.from({ length: 16 }, (_, index) => game({ index, won: index % 2 === 0, ...(index < 2 || index > 13 ? early : {}) }));
  const [habit] = trends(list)[0].habits;
  assert.deepEqual(habit, { code: "early", all: { hits: 4, games: 16 }, won: { hits: 2, games: 8 }, lost: { hits: 2, games: 8 },
    recent: { hits: 2, games: 10 }, before: { hits: 2, games: 6 } });
  assert.deepEqual(trends(list.slice(0, 13))[0].habits, []);
  assert.equal(trends(list.slice(0, 13))[0].before, null);
});

test("a thrown lead still counts as a swing the player died in", () => {
  const team = (m: number) => m <= 20 ? m * 200 : 4000 - (m - 20) * 1500;
  const list = [0, 1, 2, 3, 4].map(index => game({ index, won: false, team, deaths: [{ at: 1_290_000 }] }));
  assert.ok(!eventFindings(list[0]).some(finding => finding.code === "swing"));
  const habits = trends(list)[0].habits.map(habit => [habit.code, habit.all.hits]);
  assert.deepEqual(new Map(habits as [string, number][]), new Map([["lead", 5], ["swing", 5]]));
  // Five losses and no wins are nothing to compare.
  assert.equal(trends(list)[0].metrics[0].wins, null);
});

test("a change needs a real gap, and its direction follows the measure", () => {
  const list = (value: (index: number) => Partial<DemoPlan>) => trends(Array.from({ length: 20 }, (_, index) => game({ index, ...value(index) })))[0];
  const change = (trend: ReturnType<typeof list>, key: string) => trend.metrics.find(metric => metric.key === key)!.change;
  assert.equal(change(list(index => ({ cs: index < 10 ? 7.5 : 6.5 })), "csPerMinute"), "better");
  assert.equal(change(list(index => ({ cs: index < 10 ? 6.6 : 6.5 })), "csPerMinute"), null);
  // The same gap in averages, hidden in games that vary far more.
  assert.equal(change(list(index => ({ cs: (index < 10 ? 7.5 : 6.5) + (index % 2 ? 3 : -3) })), "csPerMinute"), null);
  const deaths = list(index => ({ deaths: Array.from({ length: index < 10 ? 6 : 2 }, (_, n) => ({ at: 900_000 + n * 60_000 })) }));
  assert.equal(change(deaths, "deaths"), "worse");
  assert.equal(difference([1, 1, 1, 1], [9, 9, 9, 9], 1), null);
});

test("trends are split by role and champion, and mixed roles have no numbers", () => {
  const mid = Array.from({ length: 11 }, (_, index) => game({ index, champion: index < 8 ? "Ahri" : "Orianna" }));
  const top = Array.from({ length: 5 }, (_, index) => game({ index: 20 + index, position: "TOP" }));
  const all = trends([...mid, ...top]);
  assert.deepEqual(all.map(t => [t.role, t.champion, t.games]), [["MID", null, 11], ["MID", "Ahri", 8], ["TOP", null, 5], [null, null, 16]]);
  assert.deepEqual(all.at(-1)!.metrics, []);
  const { points } = all[1].metrics[0];
  assert.ok(points[0].at < points.at(-1)!.at);
  assert.deepEqual(trends(mid.slice(0, 4)), []);
});

test("deaths by time only count games that lasted that long", () => {
  const list = Array.from({ length: 10 }, (_, index) => game({ index, minutes: index < 5 ? 19 : 35, deaths: index < 5 ? [{ at: 660_000 }] : [{ at: 1_860_000 }] }));
  assert.deepEqual(trends(list)[0].phases.map(phase => [phase.name, phase.games, Math.round(phase.rate * 100) / 100]),
    // Five deaths in 5 x 9 + 5 x 10 minutes, then one in each game's five minutes after 30.
    [["0 to 10 min", 10, 0], ["10 to 20 min", 10, 0.53], ["20 to 30 min", 5, 0], ["After 30 min", 5, 2]]);
  assert.equal(trends(list.slice(1))[0].phases.length, 4);
  assert.equal(trends(list.slice(0, 9))[0].phases.length, 2);
});

test("the build lists each boot and finished item once, only for a known patch", () => {
  const read = game();
  assert.deepEqual(build(read), []);
  const names = { items: { 6655: "Luden's", 3020: "Shoes" }, runes: {}, listed: new Set([6655, 3020]) };
  assert.deepEqual(build({ ...read, bought: [...read.bought, ...read.bought] }, names).map(item => item.name), ["Luden's", "Shoes"]);
});

test("names cannot break out of the page", () => {
  const read = { ...game(), champion: "</script><script>alert(1)</script>$&" };
  const html = reviewPage([read], new Map(), { label: "</script>" });
  assert.equal(html.match(/<script/g)!.length, 2);
  assert.match(html, /<footer[^>]*>ClimbLoop isn't endorsed by Riot Games /);
  const json = /id="data">(.*)<\/script>\r?\n/.exec(html)![1];
  assert.equal(JSON.parse(json).games[0].champion, read.champion);
  assert.equal(view([read], new Map()).games.length, 1);
});

test("sync downloads each game once and never stores the account", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-review-"));
  try {
    const all = demoGames().slice(0, 3);
    const asked: string[] = [];
    const client = { async get(host: string, path: string): Promise<unknown> {
      asked.push(path);
      assert.equal(host, "americas");
      if (path.includes("/accounts/")) return { puuid: DEMO_PUUID };
      if (path.includes("/ids?")) return all.map(g => g.id).concat("GONE");
      const found = all.find(g => path.includes(g.id));
      return found ? path.endsWith("/timeline") ? found.timeline : found.detail : null;
    } };
    const options = { riotId: "Some Name#NA1", platform: "na1" as const, count: 20 };
    assert.equal(await sync(options, { client, store: new GameStore(folder) }), 3);
    assert.match(asked[0], /Some%20Name\/NA1$/);
    asked.length = 0;
    const again = new GameStore(folder);
    assert.equal(await sync(options, { client, store: again }), 0);
    assert.equal(asked.length, 3); // account, list, and the match Riot did not have
    assert.equal(again.games().length, 3);
    assert.doesNotMatch(JSON.stringify(again), /demo-player/);

    // Games saved before kills were recorded are read once more, but are not new.
    const old = { ...again.games()[0], kills: undefined };
    again.add(old.id, old);
    const upgraded = new GameStore(folder);
    assert.equal(await sync(options, { client, store: upgraded }), 0);
    assert.ok(upgraded.games().every(saved => saved.kills));
  } finally { rmSync(folder, { recursive: true }); }
});

test("after a game, the review waits for that game and its timeline", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-review-"));
  try {
    const [latest, older] = demoGames();
    let now = Date.parse(readGame(latest.id, latest.detail, latest.timeline, DEMO_PUUID)!.playedAt) + 34 * 60_000 + 5000;
    let checks = 0;
    const clock = { now: () => now, sleep: async (ms: number) => { now += ms; checks++; } };
    // An older unsaved game first, then the new game without a timeline, then all of it.
    const client = (last: number) => ({ async get(_: string, path: string): Promise<unknown> {
      const step = Math.min(checks, last);
      if (path.includes("/accounts/")) return { puuid: DEMO_PUUID };
      if (path.includes("/ids?")) return step ? [latest.id, older.id] : [older.id];
      const found = path.includes(`${latest.id}/`) || path.endsWith(latest.id) ? latest : older;
      if (!path.endsWith("/timeline")) return found.detail;
      return found === latest && step < 2 ? null : found.timeline;
    } });
    const options = { riotId: "A#B", platform: "na1" as const, count: 20 };
    const store = new GameStore(folder);
    assert.equal(await waitForGame(options, { client: client(9), store }, clock), true);
    assert.equal(checks, 2);
    assert.equal(store.games()[0].hasTimeline, true);
    checks = 0;
    now += 3 * 3_600_000;
    assert.equal(await waitForGame(options, { client: client(9), store }, clock), false);
    assert.equal(checks, 24);
  } finally { rmSync(folder, { recursive: true }); }
});

test("Riot IDs need a name and a tag", () => {
  assert.deepEqual(parseRiotId(" A B # NA1 "), { name: "A B", tag: "NA1" });
  for (const bad of ["Name", "#NA1", "a#b#c"]) assert.throws(() => parseRiotId(bad));
});
