/** Browser-safe descriptive statistics; no Riot identities or raw payloads. */
export interface AnalysisMatch {
  playedAt: string;
  champion: string;
  role: string;
  patch: string;
  won: boolean;
  goldDiffAt10: number | null;
  deathsBefore10: number | null;
}
export interface AnalysisFilters {
  champion: string; role: string; patch: string; from: string; to: string;
}
export const EMPTY_FILTERS: AnalysisFilters = { champion: "", role: "", patch: "", from: "", to: "" };
const Z = 1.959963984540054;

export function isAnalysisMatch(value: unknown): value is AnalysisMatch {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<AnalysisMatch>;
  return typeof row.playedAt === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(row.playedAt) && Number.isFinite(Date.parse(row.playedAt)) &&
    typeof row.champion === "string" && Boolean(row.champion) &&
    typeof row.role === "string" && ["TOP", "JUNGLE", "MID", "BOTTOM", "SUPPORT"].includes(row.role) &&
    typeof row.patch === "string" && Boolean(row.patch) && typeof row.won === "boolean" &&
    (row.goldDiffAt10 === null || (typeof row.goldDiffAt10 === "number" && Number.isFinite(row.goldDiffAt10))) &&
    (row.deathsBefore10 === null || (typeof row.deathsBefore10 === "number" && Number.isInteger(row.deathsBefore10) && row.deathsBefore10 >= 0));
}
/** Explicit export allowlist also strips unknown fields from device-cached rows. */
export function publicAnalysisMatch(row: AnalysisMatch): AnalysisMatch {
  return { playedAt: row.playedAt, champion: row.champion, role: row.role, patch: row.patch,
    won: row.won, goldDiffAt10: row.goldDiffAt10, deathsBefore10: row.deathsBefore10 };
}
/** Wilson score interval for a binomial proportion; descriptive, not predictive. */
export function wilsonInterval(wins: number, games: number): [number, number] | null {
  if (games <= 0) return null;
  const p = wins / games;
  const denominator = 1 + Z * Z / games;
  const center = (p + Z * Z / (2 * games)) / denominator;
  const half = Z * Math.sqrt(p * (1 - p) / games + Z * Z / (4 * games * games)) / denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}
function matchingSelection(match: AnalysisMatch, filters: AnalysisFilters): boolean {
  const day = new Date(match.playedAt).toISOString().slice(0, 10);
  return (!filters.champion || match.champion === filters.champion) &&
    (!filters.role || match.role === filters.role) && (!filters.patch || match.patch === filters.patch) &&
    (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to);
}

function chronological(matches: AnalysisMatch[]): AnalysisMatch[] {
  return [...matches].sort((a, b) => Date.parse(a.playedAt) - Date.parse(b.playedAt));
}

export function filterMatches(matches: AnalysisMatch[], filters: AnalysisFilters): AnalysisMatch[] {
  return chronological(matches.filter((match) => matchingSelection(match, filters)));
}

export interface RoleBaseline { role: string; games: number; wins: number }

function comparisonData(matches: AnalysisMatch[], filters: AnalysisFilters) {
  const selected: AnalysisMatch[] = [];
  const roles = new Map<string, RoleBaseline>();
  const referenceFilters = { ...filters, champion: "" };
  for (const match of matches) {
    if (!matchingSelection(match, referenceFilters)) continue;
    let role = roles.get(match.role);
    if (!role) {
      role = { role: match.role, games: 0, wins: 0 };
      roles.set(match.role, role);
    }
    role.games += 1;
    role.wins += Number(match.won);
    if (!filters.champion || match.champion === filters.champion) selected.push(match);
  }
  return { selected, roles };
}

/** Version 2 carries reference aggregates, so a champion filter is reproducible. */
export function buildAnalysisExport(matches: AnalysisMatch[], filters: AnalysisFilters, source: "demo" | "riot") {
  const { selected, roles } = comparisonData(matches, filters);
  return { schemaVersion: 2, source,
    description: source === "demo" ? "Illustrative ClimbLoop fixture; not observed player results." : "Derived personal match evidence. Review timestamps before sharing.",
    filters: { ...filters },
    roleBaselines: [...roles.values()].sort((a, b) => a.role.localeCompare(b.role)),
    matches: chronological(selected).map(publicAnalysisMatch) };
}

export function summarizeMatches(matches: AnalysisMatch[]) {
  const games = matches.length;
  const wins = matches.filter((match) => match.won).length;
  const lane = matches.flatMap((match) => match.goldDiffAt10 === null ? [] : [match.goldDiffAt10]);
  const timing = matches.filter((match) => match.deathsBefore10 !== null);
  const earlyGames = timing.filter((match) => match.deathsBefore10! > 0).length;
  return { games, wins, winRate: games ? wins / games : null, interval: wilsonInterval(wins, games),
    goldGames: lane.length, meanGold10: lane.length ? lane.reduce((sum, value) => sum + value, 0) / lane.length : null,
    timingGames: timing.length, earlyDeathRate: timing.length ? earlyGames / timing.length : null,
    earlyInterval: wilsonInterval(earlyGames, timing.length) };
}
export function championComparisons(matches: AnalysisMatch[], filters: AnalysisFilters) {
  const { selected, roles } = comparisonData(matches, filters);
  const groups = new Map<string, AnalysisMatch[]>();
  for (const match of selected) {
    const key = `${match.role}:${match.champion}`;
    const group = groups.get(key);
    if (group) group.push(match);
    else groups.set(key, [match]);
  }
  return [...groups.values()].map((group) => {
    const summary = summarizeMatches(group);
    const reference = roles.get(group[0].role)!;
    const baseline = reference.wins / reference.games;
    return { ...summary, champion: group[0].champion, role: group[0].role, baseline,
      adjustedRate: (summary.wins + 10 * baseline) / (summary.games + 10) };
  }).sort((a, b) => b.games - a.games || a.champion.localeCompare(b.champion) || a.role.localeCompare(b.role));
}
export function performanceBlocks(matches: AnalysisMatch[], size = 10) {
  if (!Number.isInteger(size) || size < 1) throw new Error("Block size must be a positive integer");
  const sorted = [...matches].sort((a, b) => Date.parse(a.playedAt) - Date.parse(b.playedAt));
  const blocks = [];
  for (let index = 0; index < sorted.length; index += size) {
    const block = sorted.slice(index, index + size);
    blocks.push({ ...summarizeMatches(block), label: `${index + 1}–${index + block.length}`,
      from: block[0].playedAt, to: block[block.length - 1].playedAt });
  }
  return blocks;
}
