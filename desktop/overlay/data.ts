import { IMAGES } from '../companion/names';
import { parseItems, type Items } from './items';

async function get(address: string) {
  const response = await fetch(address, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Item data unavailable (${response.status})`);
  return response;
}

/** One patch's items from Riot's public Data Dragon, the newest unless a patch such as 16.24 is given. */
export async function loadAll(patch = ''): Promise<{ version: string; items: Items }> {
  const versions = await (await get(IMAGES + '/api/versions.json')).json() as string[];
  const version = patch ? versions.find(v => v.startsWith(patch + '.')) : versions[0];
  if (!version) throw new Error('No item data for patch ' + patch);
  const { data } = await (await get(`${IMAGES}/cdn/${version}/data/en_US/item.json`)).json() as { data: Parameters<typeof parseItems>[0] };
  return { version, items: parseItems(data, `${IMAGES}/cdn/${version}/img/item/`) };
}

/** The newest patch's items, limited to these and their parts. */
export async function loadItems(ids: number[]): Promise<{ version: string; items: Items }> {
  const { version, items: all } = await loadAll();
  const items: Items = {};
  const add = (id: number) => {
    if (items[id]) return;
    if (!all[id]) throw new Error(`Item ${id} is not in patch ${version}`);
    items[id] = all[id];
    all[id].from.forEach(add);
  };
  ids.forEach(add);
  return { version, items };
}

export const picture = async (address: string) => Buffer.from(await (await get(address)).arrayBuffer());
