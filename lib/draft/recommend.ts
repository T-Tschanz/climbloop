import { type DraftCatalog, validCandidates } from "./catalog";
import { composition, explain } from "./composition";
import { assertPublicV1, type DraftSnapshot, type Recommendation } from "./contracts";

export function recommend(snapshot: DraftSnapshot, catalog: DraftCatalog): Recommendation {
  const result: Recommendation = {
    version: 1, generation: snapshot.generation, revision: snapshot.revision,
    patch: snapshot.patch, expiresMs: snapshot.deadlineMs, packId: "baseline",
    source: catalog.source, choices: [], reason: "Waiting for ten confirmed picks and a valid timer.",
  };
  assertPublicV1(snapshot);
  assertPublicV1(catalog);
  if (catalog.source === "unreviewed") return { ...result, reason: "These options have not been reviewed yet." };
  if (snapshot.queue !== 420 || snapshot.map !== 11 || snapshot.map !== catalog.map ||
      !snapshot.patch || snapshot.patch !== catalog.patch)
    return { ...result, reason: "Unsupported queue, map or patch." };

  const picks = [...snapshot.allies, ...snapshot.enemies];
  if (!snapshot.ready || snapshot.phase !== "finalization" ||
      snapshot.allies.length !== 5 || snapshot.enemies.length !== 5 ||
      picks.some(p => !p.locked || !Number.isSafeInteger(p.championId) || p.championId <= 0) ||
      new Set(picks.map(p => p.championId)).size !== 10 ||
      new Set(picks.map(p => p.slot)).size !== 10 ||
      !Number.isFinite(snapshot.remainingMs) || (snapshot.remainingMs ?? 0) <= 0 ||
      !Number.isFinite(snapshot.deadlineMs)) return result;

  const local = snapshot.allies.find(p => p.slot === snapshot.localSlot);
  if (!local || !snapshot.role) return { ...result, reason: "Confirm your champion and role." };
  const candidates = validCandidates(catalog, {
    championId: local.championId, role: snapshot.role, map: snapshot.map, patch: snapshot.patch,
  });
  if (!candidates.length) return { ...result, reason: "No verified options for this champion and role." };
  const context = composition(snapshot, catalog);
  const choices = candidates.map(candidate => ({
    ...structuredClone(candidate), ...explain(catalog.plans[candidate.id], context), evidence: null,
  })).sort((a, b) => b.score - a.score);

  return {
    ...result, choices,
    reason: `${context.coverage}/10 champions covered. Enemy roles unknown. Win rates unavailable. ` +
      (context.coverage < 10 ? "Baseline order." : "Ordered by composition rules."),
  };
}
