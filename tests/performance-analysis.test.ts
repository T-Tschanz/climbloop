import assert from "node:assert/strict";
import test from "node:test";
import { championComparisons, EMPTY_FILTERS, filterMatches, isAnalysisMatch, performanceBlocks, publicAnalysisMatch,
  summarizeMatches, wilsonInterval, type AnalysisMatch } from "../lib/performance-analysis";
const match = (changes: Partial<AnalysisMatch> = {}): AnalysisMatch => ({ playedAt: "2026-07-20T12:00:00Z", champion: "Ahri", role: "MID", patch: "26.14", won: true, goldDiffAt10: 100, deathsBefore10: 0, ...changes });

test("filters combine champion, role, patch and inclusive UTC date boundaries", () => {
  const rows = [match({ playedAt: "2026-07-19T23:30:00-05:00" }), match({ role: "SUPPORT" }), match({ patch: "26.15" }), match({ champion: "Vex" }), match({ playedAt: "2026-07-21T00:00:00Z" })];
  const filters = { champion: "Ahri", role: "MID", patch: "26.14", from: "2026-07-20", to: "2026-07-20" };
  assert.equal(filterMatches(rows, filters).length, 1);
  assert.equal(filterMatches(rows, { ...filters, from: "2026-07-21" }).length, 0);
});
test("missing timeline and lane evidence never becomes zero evidence", () => {
  const result = summarizeMatches([match(), match({ won: false, goldDiffAt10: null, deathsBefore10: null })]);
  assert.equal(result.winRate, .5); assert.equal(result.goldGames, 1); assert.equal(result.meanGold10, 100);
  assert.equal(result.timingGames, 1); assert.equal(result.earlyDeathRate, 0);
  assert.equal(summarizeMatches([match({ deathsBefore10: null })]).earlyDeathRate, null);
  assert.equal(summarizeMatches([]).winRate, null);
});
test("Wilson intervals retain uncertainty for a single win or loss", () => {
  assert.equal(wilsonInterval(0, 0), null);
  assert.ok(Math.abs(wilsonInterval(0, 1)![1] - .7934506856) < 1e-9);
  assert.ok(Math.abs(wilsonInterval(1, 1)![0] - .2065493144) < 1e-9);
});
test("champion selection preserves same-role reference cohort within patch and date filters", () => {
  const rows = [match({ won: false }), match({ champion: "Vex" }), match({ role: "SUPPORT", champion: "Lux" }), match({ patch: "26.15" })];
  const groups = championComparisons(rows, { ...EMPTY_FILTERS, champion: "Ahri", patch: "26.14" });
  assert.equal(groups.length, 1); assert.equal(groups[0].baseline, .5); assert.equal(groups[0].adjustedRate, 5 / 11);
});
test("blocks are chronological, non-overlapping and preserve incomplete final block", () => {
  const rows = Array.from({ length: 12 }, (_, i) => match({ playedAt: new Date(Date.UTC(2026, 6, 20, i)).toISOString(), won: i < 10 }));
  assert.deepEqual(performanceBlocks(rows.reverse()).map((block) => [block.label, block.games, block.wins]), [["1–10", 10, 10], ["11–12", 2, 0]]);
  assert.throws(() => performanceBlocks(rows, 0)); assert.deepEqual(performanceBlocks([]), []);
});
test("cached rows are validated and exports strip unknown identity fields", () => {
  assert.ok(isAnalysisMatch(match()));
  assert.ok(!isAnalysisMatch(match({ playedAt: "invalid" })));
  assert.ok(!isAnalysisMatch(match({ goldDiffAt10: NaN })));
  assert.ok(!isAnalysisMatch(match({ deathsBefore10: -1 })));
  const exported = publicAnalysisMatch({ ...match(), puuid: "private-identity" } as AnalysisMatch);
  assert.doesNotMatch(JSON.stringify(exported), /private-identity|puuid/);
});


import { buildAnalysisExport } from "../lib/performance-analysis";
import demo from "../analysis/demo-matches.json";

test("filtered exports preserve reference aggregates without exporting unrelated rows", () => {
  const filters = { ...EMPTY_FILTERS, champion: "Ahri", role: "MID", patch: "26.14" };
  const output = buildAnalysisExport(demo.matches, filters, "demo");
  assert.equal(output.schemaVersion, 2);
  assert.deepEqual(output.filters, filters);
  assert.equal(output.matches.length, 2);
  assert.ok(output.matches.every((row) => row.champion === "Ahri"));
  assert.deepEqual(output.roleBaselines, [{ role: "MID", games: 6, wins: 4 }]);
  const expected = championComparisons(demo.matches, filters)[0];
  const reference = output.roleBaselines[0];
  const wins = output.matches.filter((row) => row.won).length;
  assert.ok(Math.abs((wins + 10 * reference.wins / reference.games) / (output.matches.length + 10) - expected.adjustedRate) < 1e-12);
  assert.doesNotMatch(JSON.stringify(output), /puuid|matchId|riotId/);
});
