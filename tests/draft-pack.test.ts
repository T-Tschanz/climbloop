import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { EvidencePack } from "../lib/draft/contracts";
import { contextForDraft, loadPack, withEvidence } from "../lib/draft/pack";
import { recommend } from "../lib/draft/recommend";
import { pilotCatalog } from "./fixtures/catalog/pilot";
import { finalDraft } from "./fixtures/draft/scenarios";

const snapshot = { ...finalDraft(), ready: true, revision: 1, generation: 1, deadlineMs: 24000 };
const base = recommend(snapshot, pilotCatalog);
const options = { mode: "fixture", nowMs: 1800000000100, maxAgeMs: 60000, context: "dive" } as const;
function golden(): EvidencePack {
  return JSON.parse(readFileSync(new URL("./fixtures/packs/example.json", import.meta.url), "utf8"));
}

test("Python golden pack uses a leave-row-out prior, no reranking by default", () => {
  assert.equal(contextForDraft(snapshot), "dive");
  const fewer = structuredClone(snapshot);
  fewer.enemies[0].championId = 81;
  fewer.enemies[1].championId = 40;
  assert.equal(contextForDraft(fewer), "all");
  const r = withEvidence(base, golden(), options);
  assert.deepEqual(r.choices.map(c => c.id), ["sustained", "survival"]);
  assert.deepEqual(r.choices.map(c => c.evidence?.wins), [35, 65]);
  assert.deepEqual(r.choices.map(c => c.evidence?.adjusted.toFixed(8)), ["0.38333333", "0.61666667"]);
  assert.ok(r.choices.every(c => c.evidence?.context === "dive" && c.evidence.games === 100));
  assert.match(r.reason, /synthetic/i);
  assert.ok(base.choices.every(c => c.evidence === null));
  const all = withEvidence(base, golden(), { ...options, context: "all" });
  assert.ok(all.choices.every(c => c.evidence?.adjusted === 0.5));
});

test("fixture reranking requires explicit opt-in and adequate support for every candidate", () => {
  const opts = { ...options, rerankFixture: true };
  const changed = withEvidence(base, golden(), opts);
  assert.equal(changed.choices[0].id, "survival");
  assert.match(changed.choices[0].reasons.join(" "), /65.*100.*dive/i);
  const sparse = golden();
  sparse.rows = sparse.rows.filter(row => row.context !== "dive" || row.candidateId !== "sustained");
  const fallback = withEvidence(base, sparse, opts);
  assert.equal(fallback.choices[0].id, "sustained");
  assert.equal(fallback.choices[0].evidence, null);
  assert.match(fallback.reason, /baseline/i);
  const thin = golden();
  const row = thin.rows.find(r => r.context === "dive" && r.candidateId === "survival")!;
  row.counts = { wins: 2, games: 2 };
  const weak = withEvidence(base, thin, opts);
  assert.equal(weak.choices[0].id, "sustained");
  assert.equal(weak.choices[1].evidence?.games, 2);
  assert.match(weak.reason, /baseline/i);
});

test("empty prior support abstains, but measured zero wins remain a real observation", () => {
  const pack = golden();
  pack.baseline = { games: 1, wins: 0 };
  pack.rows = [{ context: "all", candidateId: "survival", counts: { games: 1, wins: 0 } }];
  const all = { ...options, context: "all" };
  assert.equal(withEvidence(base, pack, all).packId, "baseline");
  pack.baseline.games++;
  assert.equal(withEvidence(base, pack, all).choices[1].evidence?.adjusted, 0);
});

test("reject malformed, stale, cross-scope or mislabeled packs", () => {
  const p = golden();
  for (const bad of [
    null, {}, { ...p, version: 2 }, { ...p, patch: "prior" }, { ...p, role: "TOP" },
    { ...p, championId: 81 }, { ...p, cutoff: 1 }, { ...p, cutoff: options.nowMs + 1 },
    { ...p, source: "reviewed" }, { ...p, rows: [...p.rows, p.rows[0]] },
    { ...p, rows: [{ ...p.rows[0], counts: { wins: 2, games: 1 } }] },
    { ...p, priorStrength: -1 }, { ...p, baseline: { games: 50, wins: 40 } },
    { ...p, puuid: "never" }, { ...p, rows: [null] },
  ]) {
    const r = withEvidence(base, bad, options);
    assert.equal(r.packId, "baseline");
    assert.ok(r.choices.every(c => c.evidence === null));
  }
  assert.equal(withEvidence(base, p, { ...options, mode: "live" }).packId, "baseline");
});

test("live inputs require a separately verified pack and cannot trigger pilot reranking", async () => {
  const live = { ...base, patch: "reviewed-test", source: "reviewed" as const };
  const p = { ...golden(), patch: live.patch, source: live.source };
  const opts = { ...options, mode: "live" as const, rerankFixture: true };
  assert.equal(withEvidence(live, p, opts).packId, "baseline");
  const json = JSON.stringify(p);
  const digest = createHash("sha256").update(json).digest("hex");
  await assert.rejects(loadPack(json, "0".repeat(64)));
  const loaded = await loadPack(json, digest);
  assert.ok(Object.isFrozen(loaded.rows[0].counts));
  const r = withEvidence(live, loaded, opts);
  assert.equal(r.packId, digest);
  assert.equal(r.choices[0].id, "sustained");
  assert.equal(r.choices[0].evidence?.wins, 35);
});
