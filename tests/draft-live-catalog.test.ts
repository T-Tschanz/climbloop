import assert from "node:assert/strict";
import { test } from "node:test";
import type { PopulationRow } from "../collector/normalize";
import { reviewPage } from "../collector/review-page";
import { buildOptions, toCandidate } from "../lib/draft/catalog-build/options";
import { buildStatic, releaseFor, SHARD_ROWS } from "../lib/draft/catalog-build/static-data";
import { recommend } from "../lib/draft/recommend";
import { DraftSession } from "../lib/draft/session";
import { finalDraft } from "./fixtures/draft/scenarios";

const slots = (...rows: number[][]) => rows.map(row => ({ runes: row.map(id => ({ id, name: `Rune ${id}` })) }));
const item = (name: string, total: number) => ({ name, gold: { total }, maps: { 11: true } });
const data = buildStatic("16.24.1",
  { data: { Jinx: { key: "222", name: "Jinx</script>" } } },
  [{ id: 8000, name: "Precision", slots: slots([8008, 8021], [8009], [9104], [8017]) },
    { id: 8200, name: "Sorcery", slots: slots([8229], [8224], [8233], [8236]) }],
  { data: { 1055: item("Blade", 450), 3340: item("Trinket", 0), 3006: item("Greaves", 1100), 3031: item("Edge", 3500),
    3085: item("Hurricane", 2650), 3036: item("Regards", 3300) } });
const page = (keystone: number, shard = 5008) => `8000-8200-${keystone}-8009-9104-8017-8233-8236-5005-${shard}-5001`;
let next = 0;
function rows(count: number, changes: Partial<PopulationRow> = {}): PopulationRow[] {
  return Array.from({ length: count }, (_, i) => ({
    match: `m${next++}`, slot: 1, start: 1000 + i, end: 1_801_000 + i, patch: "16.24", queue: 420, source: "authorized",
    championId: 222, role: "BOTTOM", enemies: [1, 2, 3, 4, 5], won: i % 2 === 0, candidateId: page(8008), firstItem: 3031,
    ...changes,
  }));
}
const full = { starters: [1055, 3340], boots: 3006, items: [3031, 3085, 3036] };

test("maps a patch only to its own static release", () => {
  const versions = ["16.24.1", "16.2.1"];
  assert.equal(releaseFor("16.24", versions), "16.24.1");
  assert.equal(releaseFor("16.2", versions), "16.2.1");
  assert.equal(releaseFor("16.25", versions), null);
  assert.equal(releaseFor("fixture-1", versions), null);
});

test("orders options by popularity and leaves out thin evidence", () => {
  const file = buildOptions([...rows(40, { won: false, ...full }), ...rows(20, { candidateId: page(8021), won: true }),
    ...rows(49, { role: "MID" }), ...rows(90, { patch: "16.23" }),
    ...rows(30, { end: 200_000 })], "16.24", data);
  assert.equal(file.status, "unreviewed");
  assert.equal(file.uncovered, 1);
  assert.deepEqual(file.groups[0].options.map(o => [o.keystone, o.counts.games]), [[8008, 40], [8021, 20]]);
  const [popular, older] = file.groups[0].options;
  assert.deepEqual(popular.path.map(step => step.value), [3031, 3085, 3036]);
  assert.deepEqual(popular.starters?.value, [1055]); // The free trinket is dropped.
  assert.deepEqual([older.path.length, older.boots, older.starters], [1, null, null]); // Unknown, not invented.
  assert.deepEqual(toCandidate(popular, file.groups[0], data).blocks.map(b => b.label), ["Start", "Core", "Boots"]);
});

test("skips a page that is not legal on the patch", () => {
  const file = buildOptions([...rows(40, { candidateId: page(8008, 9999) }), ...rows(20)], "16.24", data);
  assert.equal(file.groups[0].options[0].id, page(8008));
  assert.equal(file.groups[0].options[0].pageCounts.games, 20);
  assert.equal(file.rejectedPages, 1);
});

test("the draft engine refuses unreviewed options and keeps popularity order after review", () => {
  const file = buildOptions([...rows(40), ...rows(20, { candidateId: page(8021) })], "16.24", data);
  const session = new DraftSession();
  session.update({ type: "session", input: { ...finalDraft(), patch: "16.24" } }, 1);
  const snapshot = session.current(2)!;
  const catalog = (source: "unreviewed" | "reviewed") => ({
    version: 1 as const, patch: "16.24", map: 11, source, traits: { 222: [] }, styles: data.styles, shardRows: SHARD_ROWS,
    availableItems: Object.keys(data.items).map(Number),
    plans: Object.fromEntries(file.groups[0].options.map(o => [o.id, "popular" as const])),
    candidates: file.groups[0].options.map(o => toCandidate(o, file.groups[0], data)),
  });
  assert.deepEqual(recommend(snapshot, catalog("unreviewed")).choices, []);
  assert.deepEqual(recommend(snapshot, catalog("reviewed")).choices.map(c => c.id), [page(8008), page(8021)]);
});

test("the review page cannot be broken by names", () => {
  const html = reviewPage(buildOptions(rows(60), "16.24", data), data);
  assert.equal(html.match(/<\/script>/g)?.length, 2);
  assert.match(html, /Jinx\\u003c/);
});

test("the review page says that World Atlas is missing for supports only", () => {
  const html = (role: "SUPPORT" | "BOTTOM") => reviewPage(buildOptions(rows(60, { role, ...full }), "16.24", data), data);
  assert.match(html("SUPPORT"), /World Atlas is not in the match data/);
  assert.doesNotMatch(html("BOTTOM"), /World Atlas/);
});
