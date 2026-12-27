import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Role } from '../../lib/types';
import type { Advice, Choice, DraftView, Used } from './view';

const root = fileURLToPath(new URL('../../', import.meta.url));
/** Written by the collector, which always marks it unreviewed. The statistics folder sits beside this one. */
export const COLLECTED = join(root, '..', 'ClimbLoop-stats', 'outputs', 'population', 'na1-diamond-emerald', 'options.json');
/** The copy the owner approved. Rebuilding the collected file leaves it alone. */
export const APPROVED = join(root, 'outputs', 'approved-options.json');

type Group = { championId: number; role: Role; games: number; choices: Choice[] };
export type Options = { reviewed: boolean; patch: string; matches: number; groups: Group[] };

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): Json[] => Array.isArray(value) ? value.map(record) : [];
const whole = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const ids = (value: unknown, length: number): number[] | null =>
  Array.isArray(value) && value.length === length && value.every(whole) ? value : null;

function used({ value, counts }: Json): Used | null {
  const { games } = record(counts);
  return whole(value) && whole(games) ? { item: value, games } : null;
}

function choice(raw: Json): Choice | null {
  const page = record(raw.page);
  const perks = ids(page.perks, 6), shards = ids(page.shards, 3);
  const games = record(raw.counts).games, pageGames = record(raw.pageCounts).games;
  if (!perks || !shards || !whole(page.primary) || !whole(page.secondary) || !whole(games) || !whole(pageGames)) return null;
  const starters = record(raw.starters), started = record(starters.counts).games;
  const path = list(raw.path).map(used);
  const gap = path.indexOf(null);
  return {
    primary: page.primary, secondary: page.secondary, perks, shards, games, pageGames,
    firstItems: list(raw.firstItems).flatMap(step => used(step) ?? []),
    starters: Array.isArray(starters.value) && starters.value.length && starters.value.every(whole) && whole(started)
      ? { items: starters.value, games: started } : null,
    boots: used(record(raw.boots)),
    // A later item only makes sense after the one before it.
    laterItems: (gap < 0 ? path : path.slice(0, gap)).slice(1).flatMap(step => step ?? []),
  };
}

/** Reads the options.json that `npm run stats:options` writes. Anything not marked reviewed counts as unreviewed. */
export function parseOptions(value: unknown): Options {
  const file = record(value);
  if (file.version !== 1 || typeof file.patch !== 'string' || !whole(file.matches)) throw new Error('Unrecognized options file');
  return {
    reviewed: file.status === 'reviewed', patch: file.patch, matches: file.matches,
    groups: list(file.groups).flatMap(group => {
      const games = record(group.counts).games;
      const choices = list(group.options).flatMap(option => choice(option) ?? []);
      return whole(group.championId) && whole(games) && choices.length
        ? [{ championId: group.championId, role: group.role as Role, games, choices }] : [];
    }),
  };
}

/** Marks a copy as reviewed. The collected file itself is never changed. */
export function approve(value: unknown) {
  const file = { ...record(value), status: 'reviewed' };
  const options = parseOptions(file);
  if (!options.groups.length) throw new Error('The options file has nothing to approve');
  return { file, options };
}

export async function loadOptions(path = existsSync(APPROVED) ? APPROVED : COLLECTED): Promise<Options | null> {
  const text = await readFile(path, 'utf8').catch(() => null);
  return text === null ? null : parseOptions(JSON.parse(text));
}

/** What the runes and items panel may show. Unreviewed options never leave here in a real draft. */
export function adviceFor(options: Options | null, draft: DraftView | null, simulated: boolean): Advice {
  if (!simulated && !options?.reviewed) return { state: 'off' };
  if (!options) return { state: 'missing' };
  if (!simulated && draft && draft.patch !== options.patch) return { state: 'patch', patch: options.patch };
  const you = draft?.allies.find(seat => seat.you);
  if (!you?.championId || !you.role) return { state: 'waiting' };
  const { championId, role } = you;
  const group = options.groups.find(g => g.championId === championId && g.role === role);
  if (!group) return { state: 'none', championId, role };
  return { state: 'ready', championId, role, reviewed: options.reviewed, patch: options.patch, games: group.games, choices: group.choices };
}
