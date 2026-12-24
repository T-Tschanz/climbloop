import type { PacedClient } from "../collector/client";
import { RANKED_SOLO_QUEUE_ID, RIOT_PLATFORM_TO_REGION, type RiotMatchDto, type RiotPlatform, type RiotTimelineDto } from "../lib/riot-api";
import { readGame } from "./game";
import type { GameStore } from "./store";

type Reader = Pick<PacedClient, "get">;

export function parseRiotId(value: string): { name: string; tag: string } {
  const [name, tag, ...rest] = value.split("#").map(part => part.trim());
  if (!name || !tag || rest.length) throw new Error('Write the Riot ID as "Name#TAG".');
  return { name, tag };
}

/** Download the ranked solo games that are not saved yet. Returns how many were added. */
export async function sync(
  options: { riotId: string; platform: RiotPlatform; count: number },
  { client, store, progress = () => {} }: { client: Reader; store: GameStore; progress?: (done: number, total: number) => void },
): Promise<number> {
  const { name, tag } = parseRiotId(options.riotId);
  const region = RIOT_PLATFORM_TO_REGION[options.platform];
  const account = await client.get(region,
    `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`) as { puuid?: string } | null;
  if (!account?.puuid) throw new Error("Riot found no account with that Riot ID.");
  const ids = await client.get(region, `/lol/match/v5/matches/by-puuid/${encodeURIComponent(account.puuid)}/ids` +
    `?queue=${RANKED_SOLO_QUEUE_ID}&type=ranked&start=0&count=${options.count}`);
  if (!Array.isArray(ids)) throw new Error("Riot returned no match list.");
  const missing = ids.filter((id): id is string => typeof id === "string" && !store.has(id));
  const saved = new Set(store.games().map(game => game.id));
  let added = 0;
  for (const [index, id] of missing.entries()) {
    const path = `/lol/match/v5/matches/${encodeURIComponent(id)}`;
    const detail = await client.get(region, path) as RiotMatchDto | null;
    // Not saved, so the next run asks again.
    if (!detail) continue;
    const timeline = await client.get(region, `${path}/timeline`) as RiotTimelineDto | null;
    const game = readGame(id, detail, timeline, account.puuid);
    const known = saved.has(id);
    // A failed timeline must not replace a saved game that has one.
    if (!known || game?.hasTimeline) store.add(id, game);
    if (game && !known) added++;
    progress(index + 1, missing.length);
  }
  return added;
}
