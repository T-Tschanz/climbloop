import test from "node:test";
import assert from "node:assert/strict";
import { validCandidates } from "../lib/draft/catalog";
import { pilotCatalog } from "./fixtures/catalog/pilot";

const target = { championId: 222, role: "BOTTOM", map: 11, patch: "fixture-1" } as const;

test("pilot only contains two distinct, supported Jinx pages for its specific patch and map", () => {
  const choices = validCandidates(pilotCatalog, target);
  assert.deepEqual(choices.map(c => c.id), ["sustained", "survival"]);
  assert.notDeepEqual(choices[0].page, choices[1].page);
  assert.notDeepEqual(choices[0].blocks, choices[1].blocks);
  for (const mismatch of [{ championId: 81 }, { map: 12 }, { role: "TOP" as const }, { patch: "next" }]) {
    assert.deepEqual(validCandidates(pilotCatalog, { ...target, ...mismatch }), []);
  }
});

test("drop only broken pages or blocks, and reject ambiguous choice IDs", () => {
  const bad = structuredClone(pilotCatalog);
  for (const edit of [
    () => { bad.candidates[0].page.perks[1] = 9104; },
    () => { bad.candidates[0].page.perks.splice(4, 2, 8234, 8233); },
    () => { bad.candidates[0].page.secondary = 8000; },
    () => { bad.candidates[0].page.perks.pop(); },
    () => { bad.candidates[0].page.shards[2] = 5005; },
    () => { bad.candidates[0].blocks[0].items.push(999999); },
    () => { bad.candidates[0].blocks[0].items = []; },
    () => { bad.candidates[0].blocks = []; },
  ]) {
    bad.candidates[0] = structuredClone(pilotCatalog.candidates[0]);
    edit();
    assert.deepEqual(validCandidates(bad, target).map(c => c.id), ["survival"]);
  }
  bad.candidates[0] = structuredClone(pilotCatalog.candidates[1]);
  assert.deepEqual(validCandidates(bad, target), []);
});
