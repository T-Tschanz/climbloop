import type { ApplyResult, DraftSnapshot, Recommendation, RunePage } from '../../lib/draft/contracts';
import { readLoadoutEvidence } from '../../lib/loadout-evidence';
import { purchaseDecisions } from '../../lib/purchase-history';
import type { StoredRiotMatch } from '../../lib/riot-dashboard';

/** One local choice and its own readback, if any. The user must explicitly select
 * an ID from their own normalized history. No identity inference or time matching. */
export type ReviewSelection = {
  selectedMatchId: string | null;
  draft: DraftSnapshot;
  recommendation: Recommendation;
  choiceId: string;
  result: ApplyResult | null;
};

function sameIds(a: number[], b: number[]) {
  return a.length === b.length && a.every(id => b.includes(id));
}

function samePage(a: RunePage, b: RunePage) {
  return a.primary === b.primary && a.secondary === b.secondary &&
    sameIds(a.perks.slice(0, 4), b.perks.slice(0, 4)) &&
    sameIds(a.perks.slice(4), b.perks.slice(4)) &&
    a.shards.every((id, i) => id === b.shards[i]);
}

function correlate(draft: DraftSnapshot, match?: StoredRiotMatch) {
  const evidence = readLoadoutEvidence(match?.loadout);
  const played = evidence?.draft;
  if (!match || !played || !draft.ready || draft.queue !== 420 || draft.map !== 11 ||
      match.record.queue !== 'RANKED_SOLO_5x5' || match.record.patch !== draft.patch ||
      match.role !== draft.role || match.record.role !== draft.role || played.role !== draft.role ||
      played.championId !== draft.allies.find(p => p.slot === draft.localSlot)?.championId ||
      !sameIds(played.teamId === 100 ? played.blue : played.red, draft.allies.map(p => p.championId)) ||
      !sameIds(played.teamId === 100 ? played.red : played.blue, draft.enemies.map(p => p.championId))) {
    return null;
  }
  return evidence;
}

/** Pure, offline comparison. Supplies descriptive outcomes per available metric.
 * Item sets are menu options, so report ordered purchases instead of inferring adherence. */
export function reviewMatches(selections: ReviewSelection[], matches: StoredRiotMatch[]) {
  const coverage = { matched: 0, total: selections.length, runes: 0, purchases: 0 };
  const earlyDeaths = { games: 0, total: 0, gamesWithDeath: 0 };
  const gold: number[] = [];
  const rows = selections.map(({ selectedMatchId, draft, recommendation, choiceId, result }) => {
    const choices = recommendation.choices.filter(c => c.id === choiceId);
    const choice = choices[0];
    if (choices.length !== 1 || recommendation.revision !== draft.revision ||
        recommendation.generation !== draft.generation || recommendation.patch !== draft.patch ||
        choice.role !== draft.role ||
        choice.championId !== draft.allies.find(p => p.slot === draft.localSlot)?.championId) {
      return { proposed: null, applied: null, played: null };
    }
    const proposed = { choiceId, page: choice.page, blocks: choice.blocks };
    const applied = result ? {
      runes: result.runes.status, items: result.items.status, simulated: recommendation.source === 'fixture',
    } : null;
    const pending = { proposed, applied, played: null };
    if (!selectedMatchId?.trim() || selections.filter(s => s.selectedMatchId === selectedMatchId).length !== 1) {
      return pending;
    }
    const possible = matches.filter(m => m.record.id === selectedMatchId);
    if (possible.length !== 1) return pending;
    const match = possible[0];
    const evidence = correlate(draft, match);
    if (!evidence) return pending;

    coverage.matched++;
    const runes = evidence.runes;
    const itemPurchases = match.timelineAvailable && evidence.purchases
      ? purchaseDecisions(evidence.purchases)?.map(p => p.itemId) ?? null : null;
    if (runes) coverage.runes++;
    if (itemPurchases) coverage.purchases++;
    const { deathsBefore10 } = match.record;
    if (match.timelineAvailable && Number.isSafeInteger(deathsBefore10) && deathsBefore10 >= 0) {
      earlyDeaths.games++;
      earlyDeaths.total += deathsBefore10;
      if (deathsBefore10 > 0) earlyDeaths.gamesWithDeath++;
    }
    if (match.timelineAvailable && match.goldDiffAt10 !== null && Number.isFinite(match.goldDiffAt10)) {
      gold.push(match.goldDiffAt10);
    }
    return { proposed, applied, played: { runes, sameRunePage: runes ? samePage(runes, choice.page) : null, itemPurchases } };
  });
  return {
    rows, coverage, earlyDeaths,
    goldDiffAt10: { games: gold.length, mean: gold.length ? gold.reduce((sum, x) => sum + x, 0) / gold.length : null },
  };
}
