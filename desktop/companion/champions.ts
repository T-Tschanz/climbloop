export type Champions = Record<number, { name: string; icon: string }>;
export const IMAGES = 'https://ddragon.leagueoflegends.com';

async function json(path: string): Promise<unknown> {
  const response = await fetch(IMAGES + path, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Champion names unavailable (${response.status})`);
  return response.json();
}

/** Names and portraits from Riot's public Data Dragon. Nothing about the player is sent. */
export async function loadChampions(): Promise<Champions> {
  const [version] = await json('/api/versions.json') as string[];
  const { data } = await json(`/cdn/${version}/data/en_US/champion.json`) as
    { data: Record<string, { key: string; name: string; image: { full: string } }> };
  return Object.fromEntries(Object.values(data).map(c =>
    [Number(c.key), { name: c.name, icon: `${IMAGES}/cdn/${version}/img/champion/${c.image.full}` }]));
}
