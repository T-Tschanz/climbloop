import { RANKED_SOLO_QUEUE_ID, RIOT_PLATFORM_TO_REGION, type RiotPlatform } from "../lib/riot-api";
import type { PacedClient } from "./client";
import { releaseFor } from "../lib/draft/catalog-build/static-data";
import { bootUpgrades, comparePatches, completedItems, normalizeMatch, patchOf } from "./normalize";
import type { MatchStore } from "./store";

export const LADDER_TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"] as const;
export type Options = {
  platform: RiotPlatform; tiers: readonly (typeof LADDER_TIERS)[number][];
  matches: number; days: number; perPlayer: number; timelines: boolean;
  patch?: string; // The newest patch Riot has published data for, unless given.
  players?: readonly string[]; // Sample these instead of today's ladder.
};
export type Deps = {
  client: Pick<PacedClient, "get">; store: MatchStore;
  staticData: (path: string) => Promise<unknown>;
  now?: () => number; random?: () => number;
  started?: (patch: string) => void;
  progress?: (matches: number) => void; stopped?: () => boolean;
};

export const DIVISIONS = ["I", "II", "III", "IV"] as const;
export const MAX_PAGE = 40; // Deep pages are mostly inactive accounts; empty ones shrink the range below.

export function ladderPage(platform: RiotPlatform, tier: string, division: string, page: number) {
  return [platform, `/lol/league/v4/entries/RANKED_SOLO_5x5/${tier}/${division}?page=${page}`] as const;
}
export function puuidsOf(entries: unknown): string[] {
  return Array.isArray(entries) ? entries.map(e => e?.puuid).filter((p): p is string => typeof p === "string") : [];
}

function shuffle<T>(values: T[], random: () => number) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
}

/** Sample ranked players at random, then keep every slot of their recent matches on
 * one patch. This saves no identities. Only `players.ts` does, when asked to. */
export async function collect(options: Options, deps: Deps): Promise<number> {
  const { client, store, staticData } = deps;
  const random = deps.random ?? Math.random;
  const region = RIOT_PLATFORM_TO_REGION[options.platform];
  const since = Math.floor(((deps.now ?? Date.now)() - options.days * 86_400_000) / 1000);
  const versions = await staticData("/api/versions.json");
  if (!Array.isArray(versions)) throw new Error("Data Dragon did not return its version list.");
  const patch = options.patch ?? patchOf({ info: { gameVersion: versions[0] } }) ?? "";
  const release = releaseFor(patch, versions);
  // Without the patch's own items, every saved build would be permanently blank.
  if (!release) throw new Error(`Riot has not published item data for patch ${patch}. Its list starts at ${versions[0]}.`);
  const items = await staticData(`/cdn/${release}/data/en_US/item.json`);
  const rules = { completed: completedItems(items), boots: bootUpgrades(items) };
  deps.started?.(patch);

  const strata = options.tiers.flatMap(tier => DIVISIONS.map(division =>
    ({ tier, division, lastPage: MAX_PAGE, used: new Set<number>() })));
  const players = new Set<string>();
  let added = 0;
  let playersBeforePass = 0;
  const otherPatch = new Set<string>(); // Not saved, so a later run for that patch can still use them.
  const finished = () => added >= options.matches || deps.stopped?.() === true;

  const visit = async (puuid: string) => {
    players.add(puuid);
    const ids = await client.get(region, `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids` +
      `?queue=${RANKED_SOLO_QUEUE_ID}&startTime=${since}&count=${options.perPlayer}`);
    for (const matchId of Array.isArray(ids) ? ids : []) {
      if (finished()) break;
      if (typeof matchId !== "string" || store.has(matchId) || otherPatch.has(matchId)) continue;
      const path = `/lol/match/v5/matches/${encodeURIComponent(matchId)}`;
      const match = await client.get(region, path);
      const played = patchOf(match);
      if (played !== null && played !== patch) {
        otherPatch.add(matchId);
        // Riot lists the newest match first, so the rest of this player's matches are older still.
        if (comparePatches(played, patch) < 0) break;
        continue;
      }
      // Validate before spending a second request on the timeline.
      const usable = normalizeMatch(match, null, { completed: new Set(), boots: new Set() }, store.salt).length === 10;
      const timeline = usable && options.timelines ? await client.get(region, `${path}/timeline`) : null;
      const rows = usable ? normalizeMatch(match, timeline, rules, store.salt) : [];
      store.add(matchId, rows);
      if (rows.length) {
        added++;
        deps.progress?.(added);
      }
    }
  };

  if (options.players) {
    for (const puuid of shuffle([...options.players], random)) {
      if (finished()) break;
      await visit(puuid);
    }
    return added;
  }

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
      const entries = await client.get(...ladderPage(options.platform, stratum.tier, stratum.division, page));
      if (!Array.isArray(entries) || !entries.length) {
        stratum.lastPage = page - 1;
        for (const used of stratum.used) if (used >= page) stratum.used.delete(used);
        continue;
      }
      // A few players per page keeps the sample spread across the ladder.
      const sample = shuffle(puuidsOf(entries).filter(p => !players.has(p)), random).slice(0, 10);
      for (const puuid of sample) {
        if (finished()) break;
        await visit(puuid);
      }
    }
  }
  return added;
}
