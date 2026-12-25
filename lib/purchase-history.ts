/** Only explicit Match-V5 transitions are retained. Final item slots cannot tell
 * us what was bought first, sold, combined, consumed, or undone. */
type Snapshot = { timestamp: number; totalGold: number | null; xp: number | null };
type Transition =
  | { kind: "purchase"; timestamp: number; itemId: number; prior: Snapshot | null }
  | { kind: "sale" | "destroy"; timestamp: number; itemId: number }
  | { kind: "undo"; timestamp: number; beforeId: number; afterId: number };
export type PurchaseHistory = Transition[];
type Decision = { timestamp: number; itemId: number; inventoryBefore: number[]; prior: Snapshot | null };

function record(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function valid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Stable sort preserves source order for tied timestamps. Inventory features
 * use the state before the entire timestamp, including before recipe removals. */
export function purchaseDecisions(history: PurchaseHistory): Decision[] | null {
  const inventory: number[] = [];
  const actions: (
    | { kind: "sale"; itemId: number; index: number }
    | { kind: "purchase"; itemId: number; decision: Decision }
  )[] = [];
  let previous = -1;
  let inventoryBefore: number[] = [];
  for (const event of history) {
    const { timestamp } = event;
    if (timestamp < previous) return null;
    if (timestamp !== previous) inventoryBefore = [...inventory];
    previous = timestamp;
    if (event.kind === "purchase") {
      const { itemId, prior } = event;
      actions.push({ kind: "purchase", itemId, decision: { itemId, timestamp, prior, inventoryBefore } });
      inventory.push(itemId);
    } else if (event.kind === "undo") {
      const last = actions.pop();
      if (!last) return null;
      if (event.beforeId) {
        if (last.kind !== "purchase" || last.itemId !== event.beforeId) return null;
        const consumed = history.filter((e) =>
          e.timestamp === last.decision.timestamp && e.kind === "destroy");
        // Do not invent the missing components of an undone recipe.
        if (consumed.length || event.afterId) {
          if (consumed.length !== 1 || consumed[0].kind !== "destroy" ||
              consumed[0].itemId !== event.afterId) return null;
        }
        const index = inventory.lastIndexOf(event.beforeId);
        if (index === -1) return null;
        inventory.splice(index, 1);
        if (event.afterId) inventory.push(event.afterId);
      } else if (last.kind !== "sale" || last.itemId !== event.afterId) return null;
      else inventory.splice(last.index, 0, event.afterId);
    } else {
      const index = inventory.indexOf(event.itemId);
      if (index === -1) return null;
      inventory.splice(index, 1);
      if (event.kind === "sale") actions.push({ kind: "sale", itemId: event.itemId, index });
    }
  }
  return actions.flatMap((action) => action.kind === "purchase" ? [action.decision] : []);
}

/** Validate both freshly extracted and persisted transitions before use. */
export function readPurchases(value: unknown): PurchaseHistory | null {
  if (!Array.isArray(value) || !value.length || value.length > 512) return null;
  const history: PurchaseHistory = [];
  for (const entry of value) {
    const { kind, timestamp, beforeId, afterId, itemId, prior } = record(entry) ?? {};
    if (!valid(timestamp)) return null;
    if (kind === "undo") {
      if (!valid(beforeId) || !valid(afterId) || beforeId === afterId) return null;
      history.push({ kind, timestamp, beforeId, afterId });
    } else if (!valid(itemId) || !itemId) return null;
    else if (kind === "sale" || kind === "destroy") {
      history.push({ kind, timestamp, itemId });
    } else if (kind === "purchase") {
      let snapshot: Snapshot | null = null;
      if (prior !== null) {
        const { timestamp: time, totalGold, xp } = record(prior) ?? {};
        if (!valid(time) || time >= timestamp ||
            !(totalGold === null || valid(totalGold)) || !(xp === null || valid(xp))) return null;
        snapshot = { timestamp: time, totalGold, xp };
      }
      history.push({ kind, timestamp, itemId, prior: snapshot });
    } else return null;
  }
  return purchaseDecisions(history) === null ? null : history;
}

export function reconstructPurchases(frames: unknown, participantId: number): PurchaseHistory | null {
  if (!Array.isArray(frames) || !valid(participantId) || !participantId) return null;
  const snapshots: Snapshot[] = [];
  const transitions: Record<string, unknown>[] = [];
  for (const raw of frames) {
    const { timestamp, participantFrames, events } = record(raw) ?? {};
    if (!valid(timestamp) || !Array.isArray(events)) return null;
    const player = record(record(participantFrames)?.[String(participantId)]);
    if (player) snapshots.push({
      timestamp,
      totalGold: valid(player.totalGold) ? player.totalGold : null,
      xp: valid(player.xp) ? player.xp : null,
    });
    for (const entry of events) {
      const event = record(entry);
      if (!event || typeof event.type !== "string") return null;
      if (!event.type.startsWith("ITEM_")) continue;
      if (!valid(event.participantId)) return null;
      if (event.participantId !== participantId) continue;
      const { timestamp, type, itemId, beforeId, afterId } = event;
      if (!valid(timestamp)) return null;
      if (type === "ITEM_PURCHASED") transitions.push({ kind: "purchase", itemId, timestamp });
      else if (type === "ITEM_SOLD") transitions.push({ kind: "sale", itemId, timestamp });
      else if (type === "ITEM_DESTROYED") transitions.push({ kind: "destroy", itemId, timestamp });
      else if (type === "ITEM_UNDO") transitions.push({ kind: "undo", beforeId, afterId, timestamp });
      else return null;
    }
  }
  snapshots.sort((a, b) => a.timestamp - b.timestamp);
  transitions.sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  let index = 0;
  for (const event of transitions) {
    if (event.kind !== "purchase") continue;
    while (index < snapshots.length && snapshots[index].timestamp < Number(event.timestamp)) index++;
    event.prior = snapshots[index - 1] ?? null;
  }
  return readPurchases(transitions);
}
