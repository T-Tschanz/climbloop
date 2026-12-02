import assert from "node:assert/strict";
import test from "node:test";
import { displayEvidence, explorerIdentity, parsePlanProgress } from "../lib/device-state";

test("device progress preserves a reset and handles malformed persisted values", () => {
  assert.equal(parsePlanProgress("0"), 0);
  assert.equal(parsePlanProgress("5"), 5);
  for (const raw of [null, "", "invalid", "NaN", "Infinity", "2.5"]) assert.equal(parsePlanProgress(raw), 2);
  assert.equal(parsePlanProgress("-1"), 0);
  assert.equal(parsePlanProgress("6"), 5);
});
test("explorer identity changes on account or region changes, not refreshes", () => {
  const first = explorerIdentity("riot", "Example#NA1", "NA");
  assert.equal(first, explorerIdentity("riot", "Example#NA1", "NA"));
  assert.notEqual(first, explorerIdentity("riot", "Other#NA1", "NA"));
  assert.notEqual(first, explorerIdentity("riot", "Example#NA1", "EU"));
  assert.notEqual(first, explorerIdentity("demo", "Example#NA1", "NA"));
});
test("missing metrics display as unavailable and observed zero remains zero", () => {
  assert.equal(displayEvidence(null, "%"), "Unavailable");
  assert.equal(displayEvidence(0, "%"), "0%");
  assert.equal(displayEvidence(-200, "g", true), "-200g");
  assert.equal(displayEvidence(100, "g", true), "+100g");
});
