import { createHmac } from "node:crypto";
import { normalizeLoadoutEvidence } from "../lib/loadout-evidence";
import type { RunePage } from "../lib/draft/contracts";
import { RANKED_SOLO_QUEUE_ID } from "../lib/riot-api";
import type { Role } from "../lib/types";

type Json = Record<string, unknown>;

/** One player slot in the shape analysis/draft/ingest.py accepts. */
export type PopulationRow = {
  match: string; slot: number; start: number; end: number; patch: string;
  queue: number; source: "authorized"; championId: number; role: Role;
  enemies: number[]; won: boolean; candidateId: string | null; firstItem: number | null;
  // Absent in rows collected before these were recorded. Absent means unknown, not empty.
  starters?: number[]; boots?: number | null; items?: number[];
  // Player minus the opponent in the same role. Null when the game ended first or a frame is missing.
  lead10?: LaneLead | null; lead15?: LaneLead | null;
};
export type LaneLead = { gold: number; cs: number; xp: number };
export type ItemRules = { completed: ReadonlySet<number>; boots: ReadonlySet<number> };

const SUMMONERS_RIFT = 11;
const ROLES: Record<string, Role> = {
  TOP: "TOP", JUNGLE: "JUNGLE", MIDDLE: "MID", BOTTOM: "BOTTOM", UTILITY: "SUPPORT",
};

function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}
function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record) : [];
}
function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Stable, reversible name for an exact page: styles, six perks, three shards.
 * Secondary runes have no order in game, so sort them to avoid splitting a page. */
export function pageId(page: RunePage): string {
  const secondary = page.perks.slice(4).sort((a, b) => a - b);
  return [page.primary, page.secondary, ...page.perks.slice(0, 4), ...secondary, ...page.shards].join("-");
}

/** The salt stays on the collecting computer, so rows cannot be joined to match IDs elsewhere. */
export function matchKey(matchId: string, salt: string): string {
  return createHmac("sha256", salt).update(matchId).digest("hex").slice(0, 32);
}

/** Every boot upgrade. Plain Boots are a component. */
export function bootUpgrades(itemJson: unknown): Set<number> {
  return new Set(Object.entries(record(record(itemJson).data)).filter(([key, raw]) => {
    const { tags, gold, maps } = record(raw);
    return key !== "1001" && Array.isArray(tags) && tags.includes("Boots") &&
      Number(record(gold).total) >= 900 && record(maps)[String(SUMMONERS_RIFT)] === true;
  }).map(([key]) => Number(key)));
}

/** Finished items from Data Dragon: expensive, bought in the normal shop, not boots,
 * and with no further purchasable upgrade. */
export function completedItems(itemJson: unknown): Set<number> {
  const data = record(record(itemJson).data);
  const purchasable = (key: string) => {
    const item = record(data[key]);
    return record(item.gold).purchasable === true && item.inStore !== false &&
      record(item.maps)[String(SUMMONERS_RIFT)] === true && !item.requiredAlly && !item.requiredChampion;
  };
  const done = new Set<number>();
  for (const [key, raw] of Object.entries(data)) {
    const item = record(raw);
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const into = Array.isArray(item.into) ? item.into.map(String) : [];
    if (purchasable(key) && Number(record(item.gold).total) >= 2000 && !tags.includes("Boots") &&
        !tags.includes("Consumable") && !into.some(purchasable)) done.add(Number(key));
  }
  return done;
}

/** lib/purchase-history.ts rejects a whole history when any item appears without a purchase.
 * Rune-granted items do that, which would drop players according to their runes. Only purchases
 * and undos matter here, so ignore the other transitions. */
export function purchases(timeline: unknown, slot: number): { itemId: number; timestamp: number }[] {
  const events = list(record(record(timeline).info).frames).flatMap(frame => list(frame.events))
    .filter(event => event.participantId === slot)
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  const bought: { itemId: number; timestamp: number }[] = [];
  for (const { type, itemId, beforeId, timestamp } of events) {
    if (type === "ITEM_PURCHASED" && id(itemId)) bought.push({ itemId, timestamp: Number(timestamp) });
    else if (type === "ITEM_UNDO" && id(beforeId)) {
      const index = bought.findLastIndex(item => item.itemId === beforeId);
      if (index !== -1) bought.splice(index, 1);
    }
  }
  return bought;
}

const STARTING_MS = 60_000;

/** Opening purchase, first boot upgrade and the first three finished items, in order. */
export function itemPath(timeline: unknown, slot: number, rules: ItemRules) {
  const bought = purchases(timeline, slot);
  const ids = bought.map(item => item.itemId);
  return {
    starters: bought.filter(item => item.timestamp <= STARTING_MS).map(item => item.itemId).sort((a, b) => a - b),
    boots: ids.find(item => rules.boots.has(item)) ?? null,
    items: [...new Set(ids.filter(item => rules.completed.has(item)))].slice(0, 3),
  };
}

const FRAME_TOLERANCE_MS = 30_000;

/** Frames arrive each minute, slightly late. Never use an earlier one: that would report a
 * lead for a minute the game did not reach. */
export function laneLead(timeline: unknown, slot: number, opponent: number, minute: number): LaneLead | null {
  const target = minute * 60_000;
  const frame = list(record(record(timeline).info).frames).find(({ timestamp }) =>
    typeof timestamp === "number" && timestamp >= target && timestamp <= target + FRAME_TOLERANCE_MS);
  const [own, other] = [slot, opponent].map(id => {
    const { totalGold, minionsKilled, jungleMinionsKilled, xp } = record(record(frame?.participantFrames)[String(id)]);
    return { gold: totalGold, cs: Number(minionsKilled ?? NaN) + Number(jungleMinionsKilled ?? NaN), xp };
  });
  const lead = {
    gold: Number(own.gold ?? NaN) - Number(other.gold ?? NaN), cs: own.cs - other.cs,
    xp: Number(own.xp ?? NaN) - Number(other.xp ?? NaN),
  };
  return Object.values(lead).every(Number.isSafeInteger) ? lead : null;
}

export function patchOf(match: unknown): string | null {
  const version = record(record(match).info).gameVersion;
  return typeof version === "string" ? /^([1-9]\d*\.\d+)\./.exec(version)?.[1] ?? null : null;
}

/** Negative when the first patch is older. Riot numbers patches 16.9, 16.10, ..., 16.24, 17.1. */
export function comparePatches(a: string, b: string): number {
  const [x, y] = [a, b].map(patch => patch.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1];
}

/** Builds describe the newest patch collected, even while an older one still has far more games. */
export function newestPatch(patches: Iterable<string>): string | undefined {
  return [...patches].sort(comparePatches).at(-1);
}

/** All ten slots, or nothing when the match is a remake, incomplete or another mode. */
export function normalizeMatch(
  match: unknown, timeline: unknown, rules: ItemRules, salt: string,
): PopulationRow[] {
  const info = record(record(match).info);
  const matchId = record(record(match).metadata).matchId;
  const players = list(info.participants);
  const patch = patchOf(match);
  const { gameStartTimestamp: start, gameEndTimestamp: end } = info;
  if (info.queueId !== RANKED_SOLO_QUEUE_ID || info.mapId !== SUMMONERS_RIFT || typeof matchId !== "string" ||
      !patch || !id(start) || !id(end) || end <= start || players.length !== 10 ||
      players.some(p => p.gameEndedInEarlySurrender === true)) return [];
  const slots = new Set(players.map(p => p.participantId));
  const champions = new Set(players.map(p => p.championId));
  const sides = [100, 200].map(team => players.filter(p => p.teamId === team));
  const complete = sides.every(side => side.length === 5 &&
    new Set(side.map(p => ROLES[String(p.teamPosition)]).filter(Boolean)).size === 5 &&
    side.every(p => p.win === side[0].win));
  if (!complete || sides[0][0].win === sides[1][0].win || champions.size !== 10 || slots.size !== 10 ||
      players.some(p => !id(p.championId) || !id(p.participantId) || p.participantId > 10 ||
        typeof p.win !== "boolean")) return [];

  const everyone = players.map(raw => ({ teamId: raw.teamId as number, raw }));
  return players.map(player => {
    const role = ROLES[String(player.teamPosition)];
    const slot = player.participantId as number;
    const path = timeline ? itemPath(timeline, slot, rules) : null;
    const opponent = players.find(p => p.teamId !== player.teamId && p.teamPosition === player.teamPosition);
    const leads = timeline ? {
      lead10: laneLead(timeline, slot, opponent?.participantId as number, 10),
      lead15: laneLead(timeline, slot, opponent?.participantId as number, 15),
    } : null;
    const { runes } = normalizeLoadoutEvidence(everyone, player, role, null);
    return {
      match: matchKey(matchId, salt), slot, start, end, patch, queue: RANKED_SOLO_QUEUE_ID,
      source: "authorized", championId: player.championId as number, role,
      enemies: players.filter(p => p.teamId !== player.teamId).map(p => p.championId as number).sort((a, b) => a - b),
      won: player.win as boolean, candidateId: runes ? pageId(runes) : null,
      firstItem: path?.items[0] ?? null, ...path, ...leads,
    };
  });
}
