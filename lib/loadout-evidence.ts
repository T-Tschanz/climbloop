import type { RunePage } from "./draft/contracts";
import { readPurchases, reconstructPurchases, type PurchaseHistory } from "./purchase-history";
import type { Role } from "./types";

type RecordValue = Record<string, unknown>;
type Quality = "complete" | "missing" | "invalid";

type PlayedDraft = {
  teamId: 100 | 200;
  championId: number;
  role: Role;
  blue: number[];
  red: number[];
};

/** Private normalized evidence only. Keep identities and enemy role labels out. */
export type LoadoutEvidence = {
  version: 1;
  draft: PlayedDraft | null;
  runes: RunePage | null;
  purchases: PurchaseHistory | null;
  quality: { draft: Quality; runes: Quality; purchases: Quality };
};

function record(value: unknown): RecordValue | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as RecordValue;
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function ids(value: unknown, count: number): value is number[] {
  return Array.isArray(value) && value.length === count && Array.from(value).every(id);
}

function draftFrom(value: unknown): PlayedDraft | null {
  const { teamId, championId, role, blue, red } = record(value) ?? {};
  if (
    (teamId !== 100 && teamId !== 200) || !id(championId) ||
    (role !== "TOP" && role !== "JUNGLE" && role !== "MID" && role !== "BOTTOM" && role !== "SUPPORT") ||
    !ids(blue, 5) || !ids(red, 5) || new Set([...blue, ...red]).size !== 10 ||
    !(teamId === 100 ? blue : red).includes(championId)
  ) return null;
  // Team order is canonical. Never encode inferred enemy lanes through array order.
  return { teamId, championId, role, blue: [...blue].sort((a,b) => a-b), red: [...red].sort((a,b) => a-b) };
}

function pageFrom(value: unknown): RunePage | null {
  const { primary, secondary, perks, shards } = record(value) ?? {};
  if (
    !id(primary) || !id(secondary) || primary === secondary ||
    !ids(perks, 6) || new Set(perks).size !== 6 || !ids(shards, 3)
  ) return null;
  return { primary, secondary, perks: [...perks], shards: [...shards] };
}

function playedPage(value: unknown): RunePage | null {
  const { styles, statPerks } = record(value) ?? {};
  if (!Array.isArray(styles) || styles.length !== 2) return null;
  const trees = styles.map(record);
  const primary = trees.find((tree) => tree?.description === "primaryStyle");
  const secondary = trees.find((tree) => tree?.description === "subStyle");
  const stats = record(statPerks);
  if (
    !Array.isArray(primary?.selections) || primary.selections.length !== 4 ||
    !Array.isArray(secondary?.selections) || secondary.selections.length !== 2 || !stats
  ) return null;
  return pageFrom({
    primary: primary.style,
    secondary: secondary.style,
    perks: [...primary.selections, ...secondary.selections].map((entry) => record(entry)?.perk),
    shards: [stats.offense, stats.flex, stats.defense],
  });
}

export function normalizeLoadoutEvidence(
  participants: { teamId: number; raw: RecordValue }[],
  player: RecordValue,
  role: Role,
  frames: unknown,
): LoadoutEvidence {
  const team = (side: number) => participants.filter((p) => p.teamId === side).map((p) => p.raw.championId);
  const draft = participants.length === 10 ? draftFrom({
    teamId: player.teamId, championId: player.championId, role, blue: team(100), red: team(200),
  }) : null;
  const runes = playedPage(player.perks);
  const purchases = id(player.participantId) ? reconstructPurchases(frames, player.participantId) : null;
  return {
    version: 1, draft, runes, purchases,
    quality: {
      draft: draft ? "complete" : participants.length < 10 ? "missing" : "invalid",
      runes: runes ? "complete" : player.perks == null ? "missing" : "invalid",
      purchases: purchases ? "complete" : frames == null ? "missing" : "invalid",
    },
  };
}

/** A damaged optional section cannot invalidate a match or vouch for its quality. */
export function readLoadoutEvidence(value: unknown): LoadoutEvidence | undefined {
  const raw = record(value);
  if (raw?.version !== 1) return undefined;
  const quality = record(raw.quality);
  const draft = draftFrom(raw.draft);
  const runes = pageFrom(raw.runes);
  const purchases = readPurchases(raw.purchases);
  return {
    version: 1, draft, runes, purchases,
    quality: {
      draft: draft ? "complete" : raw.draft == null && quality?.draft === "missing" ? "missing" : "invalid",
      runes: runes ? "complete" : raw.runes == null && quality?.runes === "missing" ? "missing" : "invalid",
      purchases: purchases ? "complete" : raw.purchases == null && quality?.purchases === "missing" ? "missing" : "invalid",
    },
  };
}
