import { assertPublicV1, type Counts, type DraftInput, type EvidencePack, type Recommendation } from "./contracts";

type Scope = {
  mode: "fixture" | "live";
  nowMs: number; // UTC epoch, unrelated to the local monotonic draft timer.
  maxAgeMs: number;
  context: string;
  rerankFixture?: boolean;
};

// Same definition as the offline pilot producer. Changing the definition requires
// regenerating the pack. No player identity or inferred opponent lane is used.
const divers = new Set([54, 254, 145, 111]);
export function contextForDraft(snapshot: DraftInput): "dive" | "all" {
  return snapshot.enemies.filter(p => p.locked && divers.has(p.championId)).length >= 3 ? "dive" : "all";
}

const verified = new WeakMap<EvidencePack, string>();
function counts(value: unknown): value is Counts {
  if (!value || typeof value !== "object") return false;
  const { games, wins } = value as Counts;
  return Number.isSafeInteger(games) && games > 0 && Number.isSafeInteger(wins) && wins >= 0 && wins <= games;
}

function subset(a: Counts, b: Counts) {
  return a.wins <= b.wins && a.games - a.wins <= b.games - b.wins;
}

function valid(value: unknown): value is EvidencePack {
  try { assertPublicV1(value); } catch { return false; }
  const p = value as EvidencePack;
  if ((p.source !== "reviewed" && p.source !== "fixture") ||
      typeof p.patch !== "string" || !p.patch || !Number.isSafeInteger(p.championId) || p.championId <= 0 ||
      !["TOP", "MID", "BOTTOM", "JUNGLE", "SUPPORT"].includes(p.role) ||
      !Number.isSafeInteger(p.cutoff) || p.cutoff <= 0 || !Number.isFinite(p.priorStrength) ||
      p.priorStrength <= 0 || !counts(p.baseline) || !Array.isArray(p.rows) || !p.rows.length) return false;
  const grouped = new Map<string, Map<string, Counts>>();
  const totals = new Map<string, Counts>();
  for (const row of p.rows) {
    if (!row || typeof row.candidateId !== "string" || !row.candidateId ||
        !["dive", "all"].includes(row.context) || !counts(row.counts)) return false;
    const bucket = grouped.get(row.context) ?? new Map<string, Counts>();
    if (bucket.has(row.candidateId)) return false;
    bucket.set(row.candidateId, row.counts);
    grouped.set(row.context, bucket);
    const total = totals.get(row.context) ?? { games: 0, wins: 0 };
    total.games += row.counts.games;
    total.wins += row.counts.wins;
    if (!counts(total) || !subset(total, p.baseline)) return false;
    totals.set(row.context, total);
  }
  for (const [id, sub] of grouped.get("dive") ?? []) {
    const all = grouped.get("all")?.get(id);
    if (all && !subset(sub, all)) return false;
  }
  return true;
}

// Call once before queueing. The trusted digest must come from the reviewed release
// manifest, never from the file being checked. Only this immutable instance is trusted.
export async function loadPack(jsonText: string, trustedSha256: string): Promise<EvidencePack> {
  const bytes = new TextEncoder().encode(jsonText);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const digest = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
  if (digest !== trustedSha256) throw new Error("Evidence pack digest mismatch");
  const pack: unknown = JSON.parse(jsonText);
  if (!valid(pack) || pack.source !== "reviewed") throw new Error("Invalid reviewed evidence pack");
  for (const row of pack.rows) {
    Object.freeze(row.counts);
    Object.freeze(row);
  }
  Object.freeze(pack.baseline);
  Object.freeze(pack.rows);
  Object.freeze(pack);
  verified.set(pack, digest);
  return pack;
}

export function withEvidence(base: Recommendation, input: unknown, scope: Scope): Recommendation {
  if (!base.choices.length) return base;
  const fallback = (): Recommendation => ({
    ...base, packId: "baseline", choices: base.choices.map(c => ({ ...c, evidence: null })),
    reason: "Baseline order. Compatible historical evidence unavailable.",
  });
  if (base.packId !== "baseline" || !valid(input) ||
      (scope.mode !== "live" && scope.mode !== "fixture") ||
      base.source !== input.source || input.patch !== base.patch ||
      !Number.isSafeInteger(scope.nowMs) || !Number.isSafeInteger(scope.maxAgeMs) || scope.maxAgeMs <= 0 ||
      input.cutoff > scope.nowMs || scope.nowMs - input.cutoff > scope.maxAgeMs ||
      base.choices.some(c => c.championId !== input.championId || c.role !== input.role)) return fallback();
  const fixture = scope.mode === "fixture";
  const digest = verified.get(input);
  if (fixture ? input.source !== "fixture" : input.source !== "reviewed" || !digest) return fallback();

  const { baseline, priorStrength } = input;
  const choices = base.choices.map(choice => {
    const row = input.rows.find(r => r.candidateId === choice.id && r.context === scope.context);
    if (!row || row.counts.games === baseline.games) return { ...choice, evidence: null };
    // Exclude the row from its own prior. Missing complement = no adjusted estimate.
    const { wins, games } = row.counts;
    const prior = (baseline.wins - wins) / (baseline.games - games);
    const adjusted = (wins + priorStrength * prior) / (games + priorStrength);
    return { ...choice, evidence: { wins, games, adjusted, context: row.context } };
  });
  if (!choices.some(c => c.evidence)) return fallback();

  // This support threshold belongs to the simulation only. Real ranking is held
  // for a reviewed out-of-time evaluation and explicit promotion decision.
  const rerank = fixture && scope.rerankFixture === true &&
    choices.every(c => c.evidence && c.evidence.games >= 50);
  if (rerank) {
    choices.sort((a, b) => (b.evidence?.adjusted ?? 0) - (a.evidence?.adjusted ?? 0));
    for (const c of choices) {
      const e = c.evidence;
      if (e) c.reasons = [...c.reasons, `Synthetic ranking from ${e.wins}/${e.games} wins in ${e.context} drafts after shrinkage.`];
    }
  }
  const label = fixture ? "Synthetic example" : "Historical observations";
  return {
    ...base, choices, packId: digest ?? `fixture-${input.cutoff}`,
    reason: `${label} (${scope.context}). ${rerank ? "Simulated ranking." : "Baseline order retained."}`,
  };
}
