import type { PopulationRow } from "../../../collector/normalize";
import type { Role } from "../../types";
import { validCandidates, type DraftCatalog } from "../catalog";
import type { Candidate, Counts, RunePage } from "../contracts";
import { SHARD_ROWS, type StaticData } from "./static-data";

export const MIN_GROUP_GAMES = 50;
export const MIN_OPTION_GAMES = 20;
const MIN_MATCH_MS = 5 * 60_000; // Shorter games were abandoned and say nothing about a build.
const MIN_OPTION_SHARE = 0.1;
const MIN_STEP_GAMES = 5;
const MAX_OPTIONS = 3;

export type Picked<T> = { value: T; counts: Counts };
export type BuildOption = {
  id: string; keystone: number; page: RunePage;
  counts: Counts; // Every game with this keystone. The page and items below are narrower.
  pageCounts: Counts;
  firstItems: Picked<number>[];
  starters: Picked<number[]> | null;
  boots: Picked<number> | null;
  path: Picked<number>[]; // Each step counts only games that already followed the earlier steps.
};
export type OptionGroup = { championId: number; role: Role; counts: Counts; options: BuildOption[] };
export type OptionsFile = {
  version: 1; status: "unreviewed"; patch: string; staticVersion: string;
  matches: number; from: number; to: number;
  uncovered: number; // Champion-role pairs below the game minimum.
  rejectedPages: number; // Popular pages the validator refused. Many would mean stale legality rules.
  groups: OptionGroup[];
};

function tally(rows: PopulationRow[]): Counts {
  return { wins: rows.filter(row => row.won).length, games: rows.length };
}

/** Most games first. Win rate never decides the order. */
function rank<T>(rows: PopulationRow[], choose: (row: PopulationRow) => T | null | undefined) {
  const groups = new Map<string, { value: T; rows: PopulationRow[] }>();
  for (const row of rows) {
    const value = choose(row);
    if (value === null || value === undefined) continue;
    const key = JSON.stringify(value);
    const group = groups.get(key) ?? { value, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups].sort(([a, x], [b, y]) => y.rows.length - x.rows.length || (a < b ? -1 : 1)).map(([, group]) => group);
}

export function readPage(id: string): RunePage | null {
  const n = id.split("-").map(Number);
  if (n.length !== 11 || n.some(value => !Number.isSafeInteger(value) || value <= 0)) return null;
  return { primary: n[0], secondary: n[1], perks: n.slice(2, 8), shards: n.slice(8) };
}

function picked<T>(group: { value: T; rows: PopulationRow[] } | undefined): Picked<T> | null {
  return group && group.rows.length >= MIN_STEP_GAMES ? { value: group.value, counts: tally(group.rows) } : null;
}

function describe(rows: PopulationRow[], pageName: string, data: StaticData): BuildOption {
  const page = readPage(pageName)!;
  const path: BuildOption["path"] = [];
  let following = rows;
  for (let step = 0; step < 3; step++) {
    // Older rows know only the first item, so they cannot take part in later steps.
    const next = rank(following, row => step ? row.items?.[step] : row.firstItem)[0];
    const choice = picked(next);
    if (!choice) break;
    path.push(choice);
    following = next.rows;
  }
  return {
    id: pageName, keystone: page.perks[0], page, counts: tally(rows),
    pageCounts: tally(rows.filter(row => row.candidateId === pageName)),
    firstItems: rank(rows, row => row.firstItem).slice(0, 3)
      .flatMap(group => picked(group) ?? []),
    // Trinkets are free and match-by-match noise.
    starters: picked(rank(rows, row => {
      const paid = row.starters?.filter(item => data.items[item]?.gold);
      return paid?.length ? paid : null;
    })[0]),
    boots: picked(rank(rows, row => row.boots)[0]),
    path,
  };
}

/** Blocks for the draft contract. Only steps with evidence appear. */
export function toCandidate(option: BuildOption, group: OptionGroup, data: StaticData): Candidate {
  const blocks = [
    { label: "Start", items: option.starters?.value ?? [] },
    { label: "Core", items: option.path.map(step => step.value) },
    { label: "Boots", items: option.boots ? [option.boots.value] : [] },
    { label: "Other first items", items: option.firstItems.map(item => item.value).filter(item => item !== option.path[0]?.value) },
  ].filter(block => block.items.length);
  return {
    id: option.id, label: data.runes[option.keystone] ?? String(option.keystone),
    championId: group.championId, role: group.role, page: option.page, blocks,
  };
}

/** The live validator decides legality, so a proposed page cannot pass here and fail in a draft. */
function legal(option: BuildOption, group: OptionGroup, patch: string, data: StaticData): boolean {
  const catalog: DraftCatalog = {
    version: 1, patch, map: 11, source: "unreviewed", traits: { [group.championId]: [] },
    styles: data.styles, shardRows: SHARD_ROWS, availableItems: Object.keys(data.items).map(Number),
    plans: { [option.id]: "popular" }, candidates: [toCandidate(option, group, data)],
  };
  return validCandidates(catalog, { championId: group.championId, role: group.role, map: 11, patch }).length === 1;
}

export function buildOptions(rows: PopulationRow[], patch: string, data: StaticData): OptionsFile {
  const current = rows.filter(row => row.patch === patch && row.end - row.start >= MIN_MATCH_MS);
  if (!current.length) throw new Error(`No matches on patch ${patch}.`);
  const scopes = rank(current, row => [row.championId, row.role] as const);
  const groups: OptionGroup[] = [];
  let rejectedPages = 0;
  for (const scope of scopes) {
    if (scope.rows.length < MIN_GROUP_GAMES || !data.champions[scope.value[0]]) continue;
    const group: OptionGroup = { championId: scope.value[0], role: scope.value[1], counts: tally(scope.rows), options: [] };
    for (const keystone of rank(scope.rows, row => row.candidateId ? readPage(row.candidateId)?.perks[0] : null)) {
      if (group.options.length === MAX_OPTIONS || keystone.rows.length < MIN_OPTION_GAMES ||
          keystone.rows.length < scope.rows.length * MIN_OPTION_SHARE) break;
      // Use a page someone really played: mixing popular runes could create a page nobody runs.
      for (const page of rank(keystone.rows, row => row.candidateId)) {
        const option = describe(keystone.rows, page.value, data);
        if (!legal(option, group, patch, data)) {
          rejectedPages++;
          continue;
        }
        group.options.push(option);
        break;
      }
    }
    if (group.options.length) groups.push(group);
  }
  return {
    version: 1, status: "unreviewed", patch, staticVersion: data.version,
    matches: new Set(current.map(row => row.match)).size,
    from: current.reduce((min, row) => Math.min(min, row.start), Infinity),
    to: current.reduce((max, row) => Math.max(max, row.end), 0),
    uncovered: scopes.length - groups.length, rejectedPages, groups,
  };
}
