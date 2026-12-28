import { bought, progress, type Items, type Part } from './items';

/** One line of the parts list. `short` is the gold still missing, or 0 when there is enough. */
export type Row = { id: number; left: number; short: number; owned: boolean; nested: boolean };
export type OverlayView = {
  seconds: number; gold: number;
  /** League rounds its live CS down to tens on purpose, so both numbers are minimums. */
  cs: number; perMinute: number | null;
  path: { id: number; state: 'done' | 'next' | 'later' }[];
  next: { id: number; left: number; short: number; rows: Row[] } | null;
};

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): Json[] => Array.isArray(value) ? value.map(record) : [];
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

function rows(parts: Part[], gold: number): Row[] {
  const seen = new Set<number>();
  const row = ({ id, left, owned }: Part, nested: boolean): Row[] => {
    // Two identical missing parts cost the same, so one line covers both.
    if (!owned && seen.has(id)) return [];
    if (!owned) seen.add(id);
    return [{ id, left, short: Math.max(0, left - gold), owned, nested }];
  };
  return parts.flatMap(part => [
    ...row(part, false),
    ...(part.owned || part.left <= gold ? [] : part.parts.filter(p => !p.owned).flatMap(p => row(p, true))),
  ]);
}

/** What the overlay may show, from the game's own Live Client Data. It reads only the player's own
 * gold, CS and items. Nothing about other players, and no names, leave this function. */
export function overlayView(live: unknown, path: number[], items: Items): OverlayView | null {
  const data = record(live), active = record(data.activePlayer), { gameTime } = record(data.gameData);
  const you = list(data.allPlayers).find(player => typeof active.riotId === 'string' && player.riotId === active.riotId);
  const { creepScore } = record(you?.scores);
  if (!you || !amount(gameTime) || !amount(active.currentGold) || !amount(creepScore)) return null;
  if (path.some(id => !items[id])) return null;
  const inventory = list(you.items).flatMap(({ itemID, count }) =>
    amount(itemID) ? Array<number>(amount(count) && count > 0 ? Math.min(count, 10) : 1).fill(itemID) : []);
  const gold = Math.floor(active.currentGold);
  const cs = Math.floor(creepScore / 10) * 10;
  const { done, target, quote } = progress(path, inventory, items);
  return {
    seconds: Math.floor(gameTime), gold, cs,
    // The first minutes have too few minions for a rate to mean anything.
    perMinute: gameTime >= 180 && cs > 0 ? Math.floor(cs / (gameTime / 60) * 10) / 10 : null,
    path: path.map((id, index) => ({ id: bought(id, items), state: done[index] ? 'done' : index === target ? 'next' : 'later' })),
    next: quote && { id: quote.id, left: quote.left, short: Math.max(0, quote.left - gold), rows: rows(quote.parts, gold) },
  };
}
