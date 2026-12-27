export const IMAGES = 'https://ddragon.leagueoflegends.com';
export type Named = Record<number, { name: string; icon: string }>;
export type Names = { champions: Named; runes: Named; items: Named };
type Image = { full: string };
type Rune = { id: number; name: string; icon: string };

async function json<T>(path: string): Promise<T> {
  const response = await fetch(IMAGES + path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Game data names unavailable (${response.status})`);
  return response.json() as Promise<T>;
}

/** Names and pictures from Riot's public Data Dragon. Nothing about the player is sent. */
export async function loadNames(): Promise<Names> {
  const [version] = await json<string[]>('/api/versions.json');
  const data = `/cdn/${version}/data/en_US/`, images = `${IMAGES}/cdn/${version}/img/`;
  const [champions, runes, items] = await Promise.all([
    json<{ data: Record<string, { key: string; name: string; image: Image }> }>(data + 'champion.json'),
    json<(Rune & { slots: { runes: Rune[] }[] })[]>(data + 'runesReforged.json'),
    json<{ data: Record<string, { name: string; image: Image }> }>(data + 'item.json'),
  ]);
  return {
    champions: Object.fromEntries(Object.values(champions.data).map(c =>
      [Number(c.key), { name: c.name, icon: `${images}champion/${c.image.full}` }])),
    // Rune pictures are the one kind stored outside the version folder.
    runes: Object.fromEntries(runes.flatMap(tree => [tree, ...tree.slots.flatMap(slot => slot.runes)])
      .map(r => [r.id, { name: r.name, icon: `${IMAGES}/cdn/img/${r.icon}` }])),
    items: Object.fromEntries(Object.entries(items.data).map(([id, i]) =>
      [Number(id), { name: i.name, icon: `${images}item/${i.image.full}` }])),
  };
}
