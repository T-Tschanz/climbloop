import assert from "node:assert/strict";
import test from "node:test";
import { purchaseDecisions, reconstructPurchases, readPurchases } from "../lib/purchase-history";

function event(type: string, timestamp: number, itemId: number, participantId = 1) {
  return { type, timestamp, itemId, participantId };
}
function buy(timestamp: number, itemId: number) {
  return event("ITEM_PURCHASED", timestamp, itemId);
}
function undo(timestamp: number, beforeId: number, afterId: number) {
  return { type: "ITEM_UNDO", timestamp, participantId: 1, beforeId, afterId };
}
function frame(timestamp: number, events: unknown[], totalGold = 0) {
  return {
    timestamp, events,
    participantFrames: { "1": { totalGold, privateField: "redact", xp: 700 } },
  };
}

test("purchases retain repeated items, explicit component consumption, sales and both undo directions", () => {
  const frames = [
    frame(0, []),
    frame(100, [
      event("ITEM_PURCHASED", 8, 9999, 2),
      buy(10, 1001), buy(11, 1001),
      event("ITEM_DESTROYED", 20, 1001), buy(20, 2001),
      event("ITEM_SOLD", 25, 1001), undo(30, 0, 1001),
      buy(40, 3001), undo(45, 3001, 0),
      buy(50, 4001), event("ITEM_SOLD", 51, 4001), buy(60, 5001),
    ]),
  ];
  const history = reconstructPurchases(frames, 1);
  assert.ok(history);
  const decisions = purchaseDecisions(history)!;
  assert.deepEqual(decisions.map((d) => d.itemId), [1001, 1001, 2001, 4001, 5001]);
  assert.deepEqual(decisions[2].inventoryBefore, [1001, 1001]);
  assert.deepEqual(decisions[3].inventoryBefore, [1001, 2001]);
  assert.deepEqual(decisions[4].inventoryBefore, [1001, 2001]);
  assert.doesNotMatch(JSON.stringify(history), /redact|privateField|9999|participantId/);
  assert.deepEqual(readPurchases(JSON.parse(JSON.stringify(history))), history);
});

test("prior features exclude same-timestamp events and frames, independent of later data", () => {
  const before = frame(9, [], 500);
  const tied = frame(10, [buy(10, 3002), buy(10, 1001)], 800);
  const later = frame(19, [buy(19, 8001)], 900);
  const history = reconstructPurchases([later, before, tied], 1)!;
  const decisions = purchaseDecisions(history)!;
  assert.deepEqual(decisions.map((d) => d.itemId), [3002, 1001, 8001]);
  assert.deepEqual(decisions.map((d) => d.inventoryBefore), [[], [], [3002, 1001]]);
  assert.deepEqual(decisions.map((d) => d.prior?.totalGold), [500, 500, 800]);
  assert.deepEqual(decisions[0].prior, { timestamp: 9, totalGold: 500, xp: 700 });
  const changed = reconstructPurchases([before, frame(10, tied.events, 6000), frame(90, [buy(20, 9001)])], 1)!;
  assert.deepEqual(purchaseDecisions(changed)!.slice(0, 2), decisions.slice(0, 2));
  assert.equal(purchaseDecisions(reconstructPurchases([tied], 1)!)![0].prior, null);
  assert.equal(readPurchases([{ ...history[0], prior: { timestamp: 10, totalGold: 700, xp: 0 } }]), null);
});

test("invalid or ambiguous paths abstain instead of reconstructing from final slots", () => {
  for (const events of [
    [], [event("ITEM_SOLD", 1, 1001)], [undo(5, 123, 0)],
    [buy(2, 1001), undo(3, 1002, 0)],
    [buy(2, 1001), undo(3, 1001, 1111)],
    [buy(1, 101), event("ITEM_DESTROYED", 2, 101), buy(2, 102), undo(3, 102, 0)],
    [buy(2, 1001), event("ITEM_DESTROYED", 3, 999)],
    [buy(1, 1001), buy(-1, 123)], [buy(2, 0)],
    [buy(2, 123), { type: "ITEM_PURCHASED", participantId: 1 }],
  ]) assert.equal(reconstructPurchases([frame(10, events)], 1), null);
  assert.equal(reconstructPurchases(undefined, 1), null);
  assert.equal(reconstructPurchases([{ timestamp: 5 }, frame(10, [buy(3, 123)])], 1), null);
  assert.equal(readPurchases([{ kind: "purchase", timestamp: 5, itemId: -1 }]), null);
});
