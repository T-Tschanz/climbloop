import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { KeyRejected, PacedClient, type Clock, type Fetch } from "../collector/client";
import { collect, type Options } from "../collector/collect";
import { completedItems, bootUpgrades, itemPath, laneLead, newestPatch, normalizeMatch, pageId } from "../collector/normalize";
import { ladderPlayers, loadPlayers, savePlayers } from "../collector/players";
import { MatchStore } from "../collector/store";

const START = 1_790_000_000_000;
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
const perks = {
  statPerks: { offense: 5005, flex: 5008, defense: 5001 },
  styles: [
    { description: "primaryStyle", style: 8000, selections: [8008, 8009, 9104, 8017].map(perk => ({ perk })) },
    { description: "subStyle", style: 8200, selections: [8236, 8233].map(perk => ({ perk })) },
  ],
};
type Player = Record<string, unknown>;
function match(matchId: string, edit: (info: Record<string, unknown>, players: Player[]) => void = () => {}) {
  const participants: Player[] = Array.from({ length: 10 }, (_, i) => ({
    participantId: i + 1, puuid: `secret-${i}`, riotIdGameName: "SecretName", championId: 101 + i,
    teamId: i < 5 ? 100 : 200, teamPosition: POSITIONS[i % 5], win: i < 5, perks, gameEndedInEarlySurrender: false,
  }));
  const info: Record<string, unknown> = {
    queueId: 420, mapId: 11, gameVersion: "16.24.735.1", gameStartTimestamp: START,
    gameEndTimestamp: START + 1_800_000, participants,
  };
  edit(info, participants);
  return { metadata: { matchId }, info };
}
const item = (total: number, extra: object = {}) =>
  ({ gold: { total, purchasable: true }, maps: { 11: true }, tags: [], ...extra });
const itemJson = { data: {
  1038: item(1300, { into: ["3031"] }), 3031: item(3450), 3006: item(1100, { tags: ["Boots"] }),
  3004: item(2900, { into: ["3042"] }), 3042: { ...item(2900), gold: { total: 2900, purchasable: false } },
  9999: item(3000, { maps: { 11: false } }), 7000: item(3000, { requiredAlly: "Ornn" }),
} };
const buy = (timestamp: number, itemId: number, participantId = 1) =>
  ({ type: "ITEM_PURCHASED", timestamp, itemId, participantId });
const timeline = (...events: object[]) => ({ info: { frames: [{ timestamp: 0, events }] } });

test("normalizes ten slots without identities", () => {
  const rows = normalizeMatch(match("NA1_1"), timeline(buy(1, 1038), buy(2, 3031)), { completed: new Set([3031]), boots: new Set() }, "salt");
  assert.equal(rows.length, 10);
  assert.deepEqual({ ...rows[2], match: "" }, {
    match: "", slot: 3, start: START, end: START + 1_800_000, patch: "16.24", queue: 420, source: "authorized",
    championId: 103, role: "MID", enemies: [106, 107, 108, 109, 110], won: true,
    candidateId: "8000-8200-8008-8009-9104-8017-8233-8236-5005-5008-5001", firstItem: null,
    starters: [], boots: null, items: [], lead10: null, lead15: null,
  });
  assert.equal(rows[0].firstItem, 3031);
  assert.doesNotMatch(JSON.stringify(rows), /secret|NA1_1/i);
});

test("treats secondary rune order as the same page", () => {
  const page = { primary: 1, secondary: 2, perks: [3, 4, 5, 6, 8, 7], shards: [9, 9, 9] };
  assert.equal(pageId(page), pageId({ ...page, perks: [3, 4, 5, 6, 7, 8] }));
  assert.deepEqual(page.perks, [3, 4, 5, 6, 8, 7]);
});

test("measures lane leads only at minutes the game reached", () => {
  const stats = (totalGold: number, minionsKilled: number, xp: number) =>
    ({ totalGold, minionsKilled, jungleMinionsKilled: 4, xp });
  const frame = (timestamp: number, own: object, other: object) =>
    ({ timestamp, events: [], participantFrames: { 3: own, 8: other } });
  const frames = [
    frame(540_100, stats(1, 1, 1), stats(9, 9, 9)), frame(600_200, stats(3500, 80, 4000), stats(3200, 85, 4100)),
    frame(899_000, stats(9000, 200, 9000), stats(1, 1, 1)), // The game ended just before 15:00.
  ];
  const rules = { completed: new Set<number>(), boots: new Set<number>() };
  const rows = normalizeMatch(match("NA1_1"), { info: { frames } }, rules, "salt");
  assert.deepEqual([rows[2].lead10, rows[2].lead15], [{ gold: 300, cs: -5, xp: -100 }, null]);
  assert.deepEqual(rows[7].lead10, { gold: -300, cs: 5, xp: 100 });
  assert.equal(rows[0].lead10, null); // No stats for this player in the frame.
  assert.ok(!("lead10" in normalizeMatch(match("NA1_1"), null, rules, "salt")[2])); // Unknown without a timeline.
  assert.equal(laneLead({ info: { frames: [frame(600_000, stats(1, 1, 1), { totalGold: 1, xp: 1 })] } }, 3, 8, 10), null);
});

test("rejects remakes, other queues and incomplete matches", () => {
  const edits: Parameters<typeof match>[1][] = [
    info => { info.queueId = 440; }, info => { info.mapId = 12; }, info => { delete info.gameEndTimestamp; },
    (_, players) => { players[4].gameEndedInEarlySurrender = true; }, (_, players) => { players[0].teamPosition = ""; },
    (_, players) => { players.pop(); }, (_, players) => { players[0].win = false; },
    (_, players) => { players[9].championId = 101; }, info => { info.gameVersion = "unknown"; },
  ];
  for (const edit of edits) assert.deepEqual(normalizeMatch(match("NA1_1", edit), null, { completed: new Set(), boots: new Set() }, "salt"), []);
});

test("finds finished items and resolves undone purchases", () => {
  const done = completedItems(itemJson);
  assert.deepEqual([...done].sort(), [3004, 3031]);
  const undo = { type: "ITEM_UNDO", timestamp: 3, beforeId: 3004, afterId: 0, participantId: 1 };
  const grantedItem = { type: "ITEM_DESTROYED", timestamp: 1, itemId: 2010, participantId: 1 };
  const rules = { completed: done, boots: bootUpgrades(itemJson) };
  assert.deepEqual([...rules.boots], [3006]);
  const events = timeline(buy(1, 2003), buy(1, 1055), grantedItem, buy(2, 3004), undo, buy(70_000, 3006),
    buy(80_000, 3031), buy(90_000, 3004), buy(95_000, 3031));
  assert.deepEqual(itemPath(events, 1, rules), { starters: [1055, 2003], boots: 3006, items: [3031, 3004] });
  assert.deepEqual(itemPath(timeline(buy(2, 3031, 2)), 1, rules), { starters: [], boots: null, items: [] });
});

function fakeClock() {
  let time = 0;
  const clock: Clock & { slept: number[] } = {
    slept: [], now: () => time, sleep: async ms => { clock.slept.push(ms); time += ms; },
  };
  return clock;
}

test("paces requests to the advertised limit for each host", async () => {
  const clock = fakeClock();
  const headers = { "x-app-rate-limit": "2:1,3:10" };
  const client = new PacedClient("key", async () => Response.json({}, { headers }), clock);
  for (let i = 0; i < 4; i++) await client.get("na1", "/x");
  assert.ok(clock.now() >= 10_000, `sent the fourth request after ${clock.now()} ms`);
  const before = clock.now();
  await client.get("americas", "/x");
  assert.equal(clock.now(), before);
});

test("waits when told to, retries outages and stops on a rejected key", async () => {
  const clock = fakeClock();
  const replies = [
    new Response("", { status: 429, headers: { "retry-after": "7" } }), new Response("", { status: 503 }),
    Response.json([1]), new Response("", { status: 404 }), new Response("", { status: 403 }),
  ];
  const client = new PacedClient("key", async () => replies.shift()!, clock);
  assert.deepEqual(await client.get("na1", "/x"), [1]);
  assert.ok(clock.slept[0] >= 7000);
  assert.equal(await client.get("na1", "/x"), null);
  await assert.rejects(client.get("na1", "/x"), KeyRejected);
});

const options: Options = { platform: "na1", tiers: ["EMERALD"], matches: 100, days: 14, perPlayer: 10, timelines: true };
const staticData = async (path: string) => path.endsWith("versions.json") ? ["16.24.1", "16.23.1"] : itemJson;

test("collects each match once, resumes and saves no identities", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-"));
  try {
    const paths: string[] = [];
    const fetcher: Fetch = async raw => {
      const { host, pathname, searchParams } = new URL(raw);
      paths.push(pathname);
      if (pathname.includes("/entries/")) {
        assert.equal(host, "na1.api.riotgames.com");
        return Response.json(searchParams.get("page") === "1" ? [{ puuid: "secret-a" }, { puuid: "secret-b" }] : []);
      }
      assert.equal(host, "americas.api.riotgames.com");
      if (pathname.endsWith("/ids")) return Response.json(["NA1_1", "NA1_2"]);
      if (pathname.endsWith("/timeline")) return Response.json(timeline(buy(2, 3031)));
      return Response.json(match(pathname.split("/").at(-1)!, info => {
        if (pathname.endsWith("NA1_2")) info.queueId = 440;
      }));
    };
    const run = () => {
      const store = new MatchStore(folder);
      return collect(options, { store, staticData, client: new PacedClient("key", fetcher, fakeClock()) });
    };
    assert.equal(await run(), 1);
    assert.equal(paths.filter(p => p.endsWith("/timeline")).length, 1); // None for the rejected match.
    const file = join(folder, "matches.jsonl");
    const saved = readFileSync(file, "utf8");
    assert.doesNotMatch(saved, /secret|NA1_/i);
    assert.match(saved, /"firstItem":3031/);

    appendFileSync(file, '{"match":"half');
    paths.length = 0;
    assert.equal(await run(), 0);
    assert.equal(paths.filter(p => /NA1_\d$/.test(p)).length, 0);
    assert.equal(readFileSync(file, "utf8"), saved);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("revisits ladder pages until every listed player was sampled", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-"));
  try {
    // Four divisions sample ten players each per pass, so one pass cannot reach all fifty.
    const listed = Array.from({ length: 50 }, (_, i) => ({ puuid: `p${i}` }));
    const fetcher: Fetch = async raw => {
      const { pathname, searchParams } = new URL(raw);
      if (pathname.includes("/entries/")) return Response.json(searchParams.get("page") === "1" ? listed : []);
      if (pathname.endsWith("/ids")) return Response.json([`NA1_${pathname.split("/").at(-2)}`]);
      return Response.json(match(pathname.split("/").at(-1)!));
    };
    const store = new MatchStore(folder);
    const client = new PacedClient("key", fetcher, fakeClock());
    assert.equal(await collect({ ...options, timelines: false }, { client, store, staticData }), 50);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("builds from the newest patch, not the one with most games", () => {
  assert.equal(newestPatch(["16.24", "17.1", "16.9"]), "17.1");
  assert.equal(newestPatch(["17.10", "17.2"]), "17.10");
  assert.equal(newestPatch([]), undefined);
});

test("collects one patch, and only once Riot has published its items", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-"));
  try {
    const patches: Record<string, string> = { NA1_4: "17.2.1.1", NA1_3: "17.1.1.1", NA1_2: "16.24.1.1", NA1_1: "16.24.1.1" };
    const asked: string[] = [];
    const fetcher: Fetch = async raw => {
      const { pathname } = new URL(raw);
      assert.doesNotMatch(pathname, /entries/); // The saved players replace the ladder.
      if (pathname.endsWith("/ids")) return Response.json(Object.keys(patches));
      const id = pathname.split("/").at(-1)!;
      asked.push(id);
      return Response.json(match(id, info => { info.gameVersion = patches[id]; }));
    };
    const run = (versions: string[]) => collect({ ...options, timelines: false, patch: "17.1", players: ["a", "b"] }, {
      client: new PacedClient("key", fetcher, fakeClock()), store: new MatchStore(folder),
      staticData: async path => path.endsWith("versions.json") ? versions : itemJson,
    });
    await assert.rejects(run(["16.24.1"]), /not published item data for patch 17\.1/);
    assert.deepEqual(asked, []);
    assert.equal(await run(["17.1.1", "16.24.1"]), 1);
    // Newer games are passed over, the first older one ends that player's list.
    assert.deepEqual(asked, ["NA1_4", "NA1_3", "NA1_2", "NA1_1"]);
    assert.equal(new MatchStore(folder).has("NA1_2"), false);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("saves ladder players once and forgets them after 45 days", async () => {
  const folder = mkdtempSync(join(tmpdir(), "climbloop-"));
  try {
    const client = { get: async (_: string, path: string) =>
      path.includes("/I?") && /page=[12]$/.test(path) ? [{ puuid: "a" }, { puuid: path }] : [] };
    const players = await ladderPlayers("na1", ["EMERALD", "DIAMOND"], client);
    assert.equal(players.length, 5);
    assert.throws(() => savePlayers(folder, [], 0), /no players/);
    savePlayers(folder, players, 0);
    assert.throws(() => savePlayers(folder, ["after the reset"], 1), /already exists/);
    assert.deepEqual(loadPlayers(folder, 86_400_000), players);
    assert.throws(() => loadPlayers(folder, 46 * 86_400_000), /deleted/);
    assert.throws(() => loadPlayers(folder, 0), /No saved players/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
