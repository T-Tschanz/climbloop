import { bootUpgrades, completedItems } from "../collector/normalize";
import { buildStatic, releaseFor } from "../lib/draft/catalog-build/static-data";
import type { Game } from "./game";

/** Names for one patch, and which purchases are worth listing. */
export type Names = {
  /** Match data spells champions as IDs such as LeeSin. Keys are lowercase. */
  champions?: Record<string, string>;
  items: Record<number, string>;
  runes: Record<number, string>;
  listed: ReadonlySet<number>;
};

export async function namesFor(patches: string[], fetchJson: (path: string) => Promise<unknown>): Promise<Map<string, Names>> {
  const versions = await fetchJson("/api/versions.json");
  const names = new Map<string, Names>();
  for (const patch of new Set(patches)) {
    const release = releaseFor(patch, versions);
    if (!release) continue;
    const [champions, runes, items] = await Promise.all(["champion", "runesReforged", "item"]
      .map(file => fetchJson(`/cdn/${release}/data/en_US/${file}.json`)));
    const data = buildStatic(release, champions, runes, items);
    const entries = Object.entries((champions as { data: Record<string, { name: string }> }).data);
    names.set(patch, {
      champions: Object.fromEntries(entries.map(([id, { name }]) => [id.toLowerCase(), name])),
      items: Object.fromEntries(Object.entries(data.items).map(([id, item]) => [id, item.name])),
      runes: data.runes, listed: new Set([...completedItems(items), ...bootUpgrades(items)]),
    });
  }
  return names;
}

/** The same game with champion names as the League client writes them. */
export function withDisplayNames(game: Game, names?: Names): Game {
  const name = (id: string) => names?.champions?.[id.toLowerCase()] ?? id;
  return {
    ...game, champion: name(game.champion), opponent: game.opponent && name(game.opponent),
    ...(game.kills ? { kills: game.kills.map(kill => ({ ...kill, victim: name(kill.victim) })) } : {}),
  };
}

/** Boots and finished items in the order they were bought, each once. */
export function build(game: Game, names?: Names): { name: string; at: number }[] {
  const seen = new Set<number>();
  return game.bought.filter(({ itemId }) => names?.listed.has(itemId) && !seen.has(itemId) && seen.add(itemId))
    .map(({ itemId, timestamp }) => ({ name: names!.items[itemId] ?? `Item ${itemId}`, at: timestamp }));
}
