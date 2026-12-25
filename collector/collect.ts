import { RANKED_SOLO_QUEUE_ID, RIOT_PLATFORM_TO_REGION, type RiotPlatform } from "../lib/riot-api";
import type { PacedClient } from "./client";
import { bootUpgrades, completedItems, normalizeMatch, patchOf, type ItemRules } from "./normalize";
import type { MatchStore } from "./store";

export const LADDER_TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"] as const;
export type Options = {
  platform: RiotPlatform; tiers: readonly (typeof LADDER_TIERS)[number][];
  matches: number; days: number; perPlayer: number; timelines: boolean;
};
export type Deps = {
  client: Pick<PacedClient, "get">; store: MatchStore;
  staticData: (path: string) => Promise<unknown>;
  now?: () => number; random?: () => number;
  progress?: (matches: number) => void; stopped?: () => boolean;
};

const MAX_PAGE = 40; // Deep pages are mostly inactive accounts; empty ones shrink the range below.

function shuffle<T>(values: T[], random: () => number) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

/** Sample ranked players at random, then keep every slot of their recent matches. Players exist
 * only in memory: each run draws a fresh sample, so no identities need to be saved. */
export async function collect(options: Options, deps: Deps): Promise<number> {
  const { client, store, staticData } = deps;
  const random = deps.random ?? Math.random;
  const region = RIOT_PLATFORM_TO_REGION[options.platform];
  const since = Math.floor(((deps.now ?? Date.now)() - options.days * 86_400_000) / 1000);
  const versions = await staticData("/api/versions.json");
  if (!Array.isArray(versions)) throw new Error("Data Dragon did not return its version list.");
  const itemsByPatch = new Map<string, ItemRules>();
  const itemsFor = async (patch: string) => {
    let items = itemsByPatch.get(patch);
    if (!items) {
      const version = versions.find(v => typeof v === "string" && v.startsWith(`${patch}.`));
      // An unlisted patch has unknown items, never the items of a neighbouring patch.
      const data = version ? await staticData(`/cdn/${version}/data/en_US/item.json`) : null;
      items = { completed: completedItems(data), boots: bootUpgrades(data) };
      itemsByPatch.set(patch, items);
    }
    return items;
  };

  const strata = options.tiers.flatMap(tier => ["I", "II", "III", "IV"].map(division =>
    ({ tier, division, lastPage: MAX_PAGE, used: new Set<number>() })));
  const players = new Set<string>();
  let added = 0;
  let playersBeforePass = 0;
  const finished = () => added >= options.matches || deps.stopped?.() === true;

  while (!finished()) {
    const open = strata.filter(s => s.used.size < s.lastPage);
    if (!open.length) {
      // Each visit samples a few players per page, so go round again while that still finds new ones.
      if (players.size === playersBeforePass) break;
      playersBeforePass = players.size;
      for (const stratum of strata) stratum.used.clear();
      continue;
    }
    for (const stratum of shuffle(open, random)) {
      if (finished()) break;
      const pages = Array.from({ length: stratum.lastPage }, (_, i) => i + 1).filter(p => !stratum.used.has(p));
      if (!pages.length) continue;
      const page = pages[Math.floor(random() * pages.length)];
      stratum.used.add(page);
      const entries = await client.get(options.platform,
        `/lol/league/v4/entries/RANKED_SOLO_5x5/${stratum.tier}/${stratum.division}?page=${page}`);
      if (!Array.isArray(entries) || !entries.length) {
        stratum.lastPage = page - 1;
        for (const used of stratum.used) if (used >= page) stratum.used.delete(used);
        continue;
      }
      // A few players per page keeps the sample spread across the ladder.
      const sample = shuffle(entries.map(e => e?.puuid).filter((p): p is string =>
        typeof p === "string" && !players.has(p)), random).slice(0, 10);
      for (const puuid of sample) {
        if (finished()) break;
        players.add(puuid);
        const ids = await client.get(region, `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids` +
          `?queue=${RANKED_SOLO_QUEUE_ID}&startTime=${since}&count=${options.perPlayer}`);
        for (const matchId of Array.isArray(ids) ? ids : []) {
          if (finished()) break;
          if (typeof matchId !== "string" || store.has(matchId)) continue;
          const path = `/lol/match/v5/matches/${encodeURIComponent(matchId)}`;
          const match = await client.get(region, path);
          const patch = patchOf(match);
          // Validate before spending a second request on the timeline.
          const usable = patch !== null && normalizeMatch(match, null, { completed: new Set(), boots: new Set() }, store.salt).length === 10;
          const timeline = usable && options.timelines ? await client.get(region, `${path}/timeline`) : null;
          const rows = usable ? normalizeMatch(match, timeline, await itemsFor(patch), store.salt) : [];
          store.add(matchId, rows);
          if (rows.length) {
            added++;
            deps.progress?.(added);
          }
        }
      }
    }
  }
  return added;
}
