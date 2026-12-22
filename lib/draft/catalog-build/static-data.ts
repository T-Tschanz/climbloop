type Json = Record<string, unknown>;
function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}
function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record) : [];
}

export type StaticData = {
  version: string; // Data Dragon release, for example 16.24.1.
  champions: Record<number, string>;
  runes: Record<number, string>;
  styles: Record<number, number[][]>;
  items: Record<number, { name: string; gold: number }>;
};

/** Data Dragon does not list stat shards. Order: offense, flex, defense. */
export const SHARD_ROWS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];
export const SHARD_NAMES: Record<number, string> = {
  5001: "Scaling health", 5005: "Attack speed", 5007: "Ability haste", 5008: "Adaptive force",
  5010: "Move speed", 5011: "Health", 5013: "Tenacity and slow resist",
};

/** Displayed patch to static release, only through Riot's own version list. An unlisted patch
 * is unsupported. It never borrows a neighbour's data. */
export function releaseFor(patch: string, versions: unknown): string | null {
  if (!Array.isArray(versions) || !/^[1-9]\d*\.\d+$/.test(patch)) return null;
  return versions.find((v): v is string => typeof v === "string" && v.startsWith(`${patch}.`)) ?? null;
}

export function buildStatic(version: string, championJson: unknown, runeJson: unknown, itemJson: unknown): StaticData {
  const result: StaticData = { version, champions: {}, runes: {}, styles: {}, items: {} };
  for (const champion of Object.values(record(record(championJson).data)).map(record))
    result.champions[Number(champion.key)] = String(champion.name);
  for (const style of list(runeJson)) {
    result.runes[Number(style.id)] = String(style.name);
    result.styles[Number(style.id)] = list(style.slots).map(slot => list(slot.runes).map(rune => {
      result.runes[Number(rune.id)] = String(rune.name);
      return Number(rune.id);
    }));
  }
  for (const [id, raw] of Object.entries(record(record(itemJson).data))) {
    const item = record(raw);
    if (record(item.maps)["11"] === true)
      result.items[Number(id)] = { name: String(item.name), gold: Number(record(item.gold).total) };
  }
  if (!Object.keys(result.champions).length || !Object.keys(result.styles).length || !Object.keys(result.items).length)
    throw new Error("Incomplete Data Dragon release.");
  return result;
}
