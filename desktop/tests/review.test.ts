import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftSession } from '../../lib/draft/session';
import { recommend } from '../../lib/draft/recommend';
import type { StoredRiotMatch } from '../../lib/riot-dashboard';
import { pilotCatalog } from '../../tests/fixtures/catalog/pilot';
import { finalDraft } from '../../tests/fixtures/draft/scenarios';
import { reviewMatches, type ReviewSelection } from '../review/index';

function selection(id: string | null): ReviewSelection {
  const draft = new DraftSession().update({ type: 'session', input: finalDraft() }, 100)!;
  const recommendation = recommend(draft, pilotCatalog);
  return {
    selectedMatchId: id, draft, recommendation, choiceId: 'sustained',
    result: {
      version: 1,
      runes: { status: 'verified', reason: 'Simulation' },
      items: { status: 'skipped', reason: 'Simulation' },
    },
  };
}

function match(id: string): StoredRiotMatch {
  const draft = finalDraft();
  const playedAtMs = Date.UTC(2026, 10, 1);
  return {
    playedAtMs, role: 'BOTTOM', champion: 'Jinx', opponentChampion: 'Kaisa',
    goldDiffAt10: -325, xpDiffAt10: null, playerDiedFirstBefore10: true,
    deaths: [], timelineAvailable: true,
    record: {
      id, playedAt: new Date(playedAtMs).toISOString(), queue: 'RANKED_SOLO_5x5',
      champion: 'Jinx', championSlug: 'jinx', opponentChampion: 'Kaisa', role: 'BOTTOM',
      won: false, patch: draft.patch, durationMinutes: 22, kills: 2, deaths: 2, assists: 3,
      csPerMinute: 6, goldDiffAt10: -325, xpDiffAt10: 0, deathsBefore10: 1,
      killParticipation: 0.5, objectiveParticipation: 0, visionScore: 8,
    },
    loadout: {
      version: 1, draft: {
        championId: 222, teamId: 200, role: draft.role,
        red: draft.allies.map(p => p.championId).reverse(),
        blue: draft.enemies.map(p => p.championId),
      },
      runes: pilotCatalog.candidates[1].page,
      purchases: [
        { kind: 'purchase', timestamp: 10, itemId: 1055, prior: null },
        { kind: 'undo', timestamp: 11, beforeId: 1055, afterId: 0 },
        { kind: 'purchase', timestamp: 12, itemId: 1036, prior: null },
      ],
    },
  };
}

test('compares selected setup, simulation readback and observed play separately', () => {
  const result = reviewMatches([selection('private-match')], [match('private-match')]);
  const row = result.rows[0];
  assert.equal(row.proposed?.choiceId, 'sustained');
  assert.deepEqual(row.applied, { runes: 'verified', items: 'skipped', simulated: true });
  assert.equal(row.played?.sameRunePage, false);
  assert.deepEqual(row.played?.itemPurchases, [1036]);
  assert.doesNotMatch(JSON.stringify(result), /private-match|Simulation/);
});

test('requires a unique user-selected match and matching draft and recommendation', () => {
  const a = match('a');
  const pick = selection('a');
  const changed = selection('a');
  changed.draft.enemies[0].championId = 77;
  const stale = selection('a');
  stale.recommendation.revision++;
  const cases: [ReviewSelection[], StoredRiotMatch[]][] = [
    [[selection(null)], [a]], [[selection('other')], [a]], [[pick], [a, a]],
    [[pick, pick], [a]], [[pick], [{ ...a, loadout: undefined }]],
    [[changed], [a]], [[stale], [a]], [[pick], [{ ...a, role: 'TOP' }]],
  ];
  for (const [selections, matches] of cases) {
    const report = reviewMatches(selections, matches);
    assert.equal(report.coverage.matched, 0);
    assert.equal(report.rows[0].played, null);
    assert.deepEqual(report.goldDiffAt10, { games: 0, mean: null });
  }
});

test('retains separate sample sizes and never fills missing evidence with zeros', () => {
  const a = match('a');
  const b = match('b');
  b.timelineAvailable = false;
  b.goldDiffAt10 = null;
  b.loadout = { ...(b.loadout as object), runes: null, purchases: null };
  const report = reviewMatches([selection('a'), { ...selection('b'), result: null }, selection(null)], [a, b]);
  assert.deepEqual(report.coverage, { matched: 2, total: 3, runes: 1, purchases: 1 });
  assert.deepEqual(report.earlyDeaths, { games: 1, total: 1, gamesWithDeath: 1 });
  assert.deepEqual(report.goldDiffAt10, { games: 1, mean: -325 });
  assert.equal(report.rows[1].applied, null);
  assert.equal(report.rows[1].played?.sameRunePage, null);
  assert.equal(report.rows[1].played?.itemPurchases, null);
});
