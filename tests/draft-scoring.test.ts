import test from "node:test";
import assert from "node:assert/strict";
import type { DraftSnapshot } from "../lib/draft/contracts";
import { recommend } from "../lib/draft/recommend";
import { pilotCatalog } from "./fixtures/catalog/pilot";

function draft(support = 117, lastEnemy = 111): DraftSnapshot {
  const picks = (ids: number[], start: number) =>
    ids.map((championId, i) => ({ championId, slot: i + start, locked: true }));
  return {
    version: 1, patch: "fixture-1", map: 11, queue: 420, generation: 2, revision: 3,
    localSlot: 3, role: "BOTTOM", ready: true, phase: "finalization",
    deadlineMs: 30000, remainingMs: 20000, allies: picks([516, 113, 61, 222, support], 0),
    enemies: picks([54, 254, 134, 145, lastEnemy], 5),
  };
}

test("projection explains both legal choices, never claims win rates or infers enemy roles", () => {
  const s = draft();
  const r = recommend(s, pilotCatalog);
  assert.equal(r.packId, "baseline");
  assert.equal(r.generation, 2);
  assert.equal(r.revision, 3);
  assert.equal(r.expiresMs, 30000);
  assert.equal(r.source, "fixture");
  assert.deepEqual(r.choices.map(c => c.id), ["sustained", "survival"]);
  assert.ok(r.choices.every(c => c.evidence === null && c.reasons.length >= 1));
  assert.match(r.reason, /role/i);
  s.allies.reverse();
  s.enemies.reverse();
  assert.deepEqual(recommend(s, pilotCatalog), r);
});

test("allied peel and opposing threats change the recommendation independently", () => {
  const result = (s: DraftSnapshot) => recommend(s, pilotCatalog).choices;
  const base = result(draft());
  assert.notDeepEqual(result(draft(81))[0].reasons, base[0].reasons);
  assert.notDeepEqual(result(draft(117, 40))[1].reasons, base[1].reasons);
  assert.match(result(draft(117, 40))[1].reasons.join(" "), /sustain/i);
});

test("unknown traits fall back to the baseline, invalid snapshots abstain", () => {
  const partial = recommend(draft(999), pilotCatalog);
  assert.match(partial.reason, /9\/10/);
  assert.ok(partial.choices.every(c => c.score === 0));
  const unconfirmed = draft();
  unconfirmed.enemies[4].locked = false;
  for (const s of [unconfirmed, draft(117, 117), { ...draft(), map: 12 }, { ...draft(), queue: 400 },
    { ...draft(), role: null }, { ...draft(), ready: false }, { ...draft(), patch: "other" },
    { ...draft(), localSlot: 4 }, { ...draft(), remainingMs: 0 }]) {
    const r = recommend(s, pilotCatalog);
    assert.equal(r.choices.length, 0);
    assert.ok(r.reason);
  }
});
