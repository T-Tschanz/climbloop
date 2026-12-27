import type { Role } from "../types";
import type { Candidate, Catalog, RunePage } from "./contracts";

export type Trait = "peel" | "physicalDps" | "dive" | "durable" | "control" | "sustain" | "burst";
// "popular" options come from collected matches and keep their listed order.
export type Plan = "sustained" | "survival" | "popular";
export type DraftCatalog = Catalog & {
  // All rules are scoped to this catalog's map and patch.
  traits: Record<number, readonly Trait[]>;
  styles: Record<number, number[][]>;
  shardRows: number[][];
  availableItems: number[];
  plans: Record<string, Plan>;
};
type Target = { championId: number; role: Role; map: number; patch: string };

function validPage(page: RunePage, catalog: DraftCatalog) {
  if (!page || page.primary === page.secondary || !Array.isArray(page.perks) ||
      !Array.isArray(page.shards) || page.perks.length !== 6 || page.shards.length !== 3 ||
      new Set(page.perks).size !== 6) return false;
  const primary = catalog.styles[page.primary];
  const secondary = catalog.styles[page.secondary];
  if (primary?.length !== 4 || secondary?.length !== 4) return false;
  // Select a keystone plus one rune per primary row, then two distinct non-keystone rows.
  const secondaryRows = page.perks.slice(4).map(perk => secondary.findIndex(row => row.includes(perk)));
  return primary.every((row, i) => row.includes(page.perks[i])) &&
    secondaryRows.every(row => row > 0) && secondaryRows[0] !== secondaryRows[1] &&
    catalog.shardRows.length === 3 && catalog.shardRows.every((row, i) => row.includes(page.shards[i]));
}

export function validCandidates(catalog: DraftCatalog, target: Target): Candidate[] {
  if (catalog.version !== 1 || catalog.map !== target.map || catalog.patch !== target.patch ||
      !target.patch || !catalog.traits[target.championId]) return [];
  const items = new Set(catalog.availableItems);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { id } of catalog.candidates) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return catalog.candidates.filter(c =>
    c.championId === target.championId && c.role === target.role &&
    c.id && !duplicates.has(c.id) && Object.hasOwn(catalog.plans, c.id) &&
    validPage(c.page, catalog) && Array.isArray(c.blocks) && c.blocks.length > 0 &&
    c.blocks.every(block => block?.label?.trim() && Array.isArray(block.items) &&
      block.items.length > 0 && block.items.every(item => items.has(item))));
}
