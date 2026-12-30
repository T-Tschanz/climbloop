import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RiotPlatform } from "../lib/riot-api";
import type { PacedClient } from "./client";
import { DIVISIONS, ladderPage, MAX_PAGE, puuidsOf, type Options } from "./collect";

const KEEP_DAYS = 45;
type Saved = { version: 1; savedAt: number; players: string[] };
const fileIn = (folder: string) => join(folder, "players.json");

/** Everyone listed on the first pages of each division. */
export async function ladderPlayers(
  platform: RiotPlatform, tiers: Options["tiers"], client: Pick<PacedClient, "get">, progress?: (players: number) => void,
): Promise<string[]> {
  const players = new Set<string>();
  for (const tier of tiers) for (const division of DIVISIONS) for (let page = 1; page <= MAX_PAGE; page++) {
    const found = puuidsOf(await client.get(...ladderPage(platform, tier, division, page)));
    if (!found.length) break;
    for (const puuid of found) players.add(puuid);
    progress?.(players.size);
  }
  return [...players];
}

/** A season reset puts everyone in the same rank, so a list saved before it is the only record of who
 * played at which level. A list saved afterwards must not replace it. */
export function assertNoPlayers(folder: string) {
  if (existsSync(fileIn(folder))) throw new Error(`${fileIn(folder)} already exists. Delete it first to save a new list.`);
}

/** Riot's encrypted player IDs, without names. The one place the collector keeps identities. */
export function savePlayers(folder: string, players: string[], now = Date.now()) {
  assertNoPlayers(folder);
  if (!players.length) throw new Error("The ladder listed no players, so nothing was saved.");
  mkdirSync(folder, { recursive: true });
  writeFileSync(fileIn(folder), JSON.stringify({ version: 1, savedAt: now, players } satisfies Saved), { mode: 0o600 });
}

/** The saved list, which is deleted instead once it is too old to describe anyone's level. */
export function loadPlayers(folder: string, now = Date.now()): string[] {
  const file = fileIn(folder);
  if (!existsSync(file)) throw new Error(`No saved players in ${folder}. Run npm run stats:players first.`);
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
  if (saved.version !== 1 || !Array.isArray(saved.players) || !Number.isFinite(saved.savedAt)) throw new Error(`Unrecognized ${file}.`);
  if (now - saved.savedAt > KEEP_DAYS * 86_400_000) {
    rmSync(file);
    throw new Error(`The saved players were more than ${KEEP_DAYS} days old and have been deleted.`);
  }
  return saved.players;
}
