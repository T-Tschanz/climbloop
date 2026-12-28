import type { Role } from '../../lib/types';
import type { Named } from '../companion/names';
import type { Options } from '../companion/options';
import { progress, type Items } from './items';

const ROLES: Record<string, Role> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MID', BOTTOM: 'BOTTOM', UTILITY: 'SUPPORT' };
const MODES = ['CLASSIC', 'PRACTICETOOL'];

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): Json[] => Array.isArray(value) ? value.map(record) : [];
const plain = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export type Plan = { championId: number; role: Role | null; path: number[]; why: 'ready' | 'patch' | 'none' };

/** True for Summoner's Rift games with normal item prices. Other modes keep the overlay closed. */
export function supported(live: unknown): boolean {
  const { gameMode, mapNumber } = record(record(live).gameData);
  return mapNumber === 11 && MODES.includes(String(gameMode));
}

/** Draft, blind and quick play. Ranked is left out until Riot says the overlay is allowed there. */
const QUEUES = [400, 430, 490];
export const practice = (live: unknown) => record(record(live).gameData).gameMode === 'PRACTICETOOL';

/** Whether the overlay may open. The live data does not tell ranked from normal games, so the queue
 * comes from the League client, and any queue not listed, or not known, keeps the overlay closed. */
export const allowed = (live: unknown, queue: number | null): boolean =>
  supported(live) && (practice(live) || (queue !== null && QUEUES.includes(queue)));

/** Chooses the approved build for the player's champion and role. Among several it takes the one
 * closest to the runes they brought, then the most played. */
export function planFor(live: unknown, options: Options | null, patch: string, champions: Named, items: Items): Plan | null {
  const data = record(live), active = record(data.activePlayer);
  const you = list(data.allPlayers).find(player => typeof active.riotId === 'string' && player.riotId === active.riotId);
  if (!you) return null;
  // The raw name ends in the same key as the champion's picture, whatever language League is in.
  const key = plain(String(you.rawChampionName ?? '').split('_').pop() ?? ''), name = plain(String(you.championName ?? ''));
  const champion = Object.entries(champions).find(([, c]) => plain(c.icon.split('/').pop()!.replace(/\.png$/, '')) === key || plain(c.name) === name);
  if (!champion) return null;
  const championId = Number(champion[0]), played = ROLES[String(you.position)] ?? null;
  const none = (why: 'patch' | 'none'): Plan => ({ championId, role: played, path: [], why });
  if (!options?.reviewed) return none('none');
  if (options.patch !== patch) return none('patch');
  // Practice Tool gives no role, so it uses the champion's most played one.
  const group = options.groups.filter(g => g.championId === championId && (!played || g.role === played))
    .sort((a, b) => b.games - a.games)[0];
  if (!group) return none('none');

  const runes = record(active.fullRunes);
  const brought = new Set([record(runes.keystone).id, ...list(runes.generalRunes).map(rune => rune.id)]);
  const shared = (perks: number[]) => perks.filter(id => brought.has(id)).length + (brought.has(perks[0]) ? 10 : 0);
  const choice = [...group.choices].sort((a, b) => shared(b.perks) - shared(a.perks) || b.games - a.games)[0];
  const inventory = list(you.items).flatMap(({ itemID }) => typeof itemID === 'number' ? [itemID] : []);
  // Someone who already finished another common first item keeps it in the path.
  const first = (choice.firstItems.find(({ item }) => items[item] && progress([item], inventory, items).done[0]) ?? choice.firstItems[0])?.item;
  const path = [...new Set([first, choice.boots?.item, ...choice.laterItems.map(step => step.item)])].filter(id => id !== undefined);
  return path.length && path.every(id => items[id]) ? { championId, role: group.role, path, why: 'ready' } : none('none');
}

export const WITHOUT = { patch: 'No approved build for this patch', none: 'No approved build for this pick', ready: 'Build finished' };
