export type Item = {
  name: string; total: number; base: number; from: number[]; icon: string;
  /** The item this one transforms from, such as Muramana from Manamune. It is never bought itself. */
  special?: number;
};
export type Items = Record<number, Item>;

type Raw = {
  name: string; image: { full: string }; gold: { base: number; total: number };
  from?: string[]; specialRecipe?: number;
};

/** Reads Data Dragon's item.json. Prices and recipes belong to the patch it was downloaded for. */
export function parseItems(data: Record<string, Raw>, images: string): Items {
  return Object.fromEntries(Object.entries(data).map(([id, raw]) => [Number(id), {
    name: raw.name, total: raw.gold.total, base: raw.gold.base, from: (raw.from ?? []).map(Number),
    icon: images + raw.image.full, ...(raw.specialRecipe ? { special: raw.specialRecipe } : {}),
  }]));
}

/** A part of an item, with the gold still needed once the parts already owned are used up. */
export type Part = { id: number; left: number; owned: boolean; parts: Part[] };

/** The purchasable form of an item. */
export function bought(id: number, items: Items): number {
  const special = items[id]?.special;
  return special && items[special] ? special : id;
}

function madeFrom(id: number, part: number, items: Items): boolean {
  return (items[id]?.from ?? []).some(from => from === part || madeFrom(from, part, items));
}

/** Uses up `pool` from the largest parts down, so nothing owned is counted twice. */
export function quote(id: number, pool: number[], items: Items): Part {
  const at = pool.indexOf(id);
  if (at >= 0) {
    pool.splice(at, 1);
    return { id, left: 0, owned: true, parts: [] };
  }
  const item = items[id];
  if (!item) throw new Error('Unknown item ' + id);
  const parts = item.from.map(from => quote(from, pool, items));
  return { id, left: parts.reduce((sum, part) => sum + part.left, item.base), owned: false, parts };
}

const BOOTS = 1001;

export type Progress = { done: boolean[]; target: number; quote: Part | null };

/** Finds which path items are finished and which one is being built. That is the first unfinished
 * item, unless more has already been spent on a later one. */
export function progress(path: number[], inventory: number[], items: Items): Progress {
  const pool = inventory.map(id => bought(id, items));
  const wanted = path.map(id => bought(id, items));
  const done = wanted.map(id => {
    let at = pool.indexOf(id);
    if (at < 0) at = pool.findIndex(owned => madeFrom(owned, id, items));
    if (at >= 0) pool.splice(at, 1);
    return at >= 0;
  });
  let target = -1, most = -1;
  wanted.forEach((id, index) => {
    if (done[index]) return;
    // Plain boots are bought early whatever comes next, so they say nothing about the order.
    const spent = items[id].total - quote(id, pool.filter(owned => owned !== BOOTS), items).left;
    if (spent > most) [target, most] = [index, spent];
  });
  return { done, target, quote: target < 0 ? null : quote(wanted[target], [...pool], items) };
}
