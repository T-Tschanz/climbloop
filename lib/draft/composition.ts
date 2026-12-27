import type { DraftCatalog, Plan, Trait } from "./catalog";
import type { DraftSnapshot } from "./contracts";

export function composition(snapshot: DraftSnapshot, catalog: DraftCatalog) {
  const tags = (id: number): readonly Trait[] => catalog.traits[id] ?? [];
  const allies = snapshot.allies.filter(p => p.slot !== snapshot.localSlot);
  const local = snapshot.allies.find(p => p.slot === snapshot.localSlot);
  const picks = [...snapshot.allies, ...snapshot.enemies];
  const count = (side: typeof picks, trait: Trait) =>
    side.filter(p => tags(p.championId).includes(trait)).length;
  // No enemy role assignment is visible. Use team totals instead of guessing lanes by slot.
  return {
    coverage: picks.filter(p => tags(p.championId).length > 0).length,
    solePhysicalCarry: !!local && tags(local.championId).includes("physicalDps") &&
      count(allies, "physicalDps") === 0,
    peel: count(allies, "peel"),
    dive: count(snapshot.enemies, "dive"),
    control: count(snapshot.enemies, "control"),
    burst: count(snapshot.enemies, "burst"),
    durability: count(snapshot.enemies, "durable"),
    sustain: count(snapshot.enemies, "sustain"),
  };
}

// Hand-authored ranking points for comparing the two pilot archetypes only.
// They are neither calibrated probabilities nor observations of match outcomes.
export function explain(profile: Plan, c: ReturnType<typeof composition>) {
  if (profile === "popular") return { score: 0, reasons: ["Ordered by how often players choose it."] };
  if (c.coverage < 10) return { score: 0, reasons: ["Incomplete champion data. Showing the default order."] };
  if (profile === "sustained") {
    const reasons = [
      `${c.peel} allies offer peel. ${c.durability} durable opponents may extend fights.`,
      c.solePhysicalCarry
        ? "Your team depends on you for sustained physical damage."
        : "Another ally also offers sustained physical damage.",
    ];
    if (c.sustain) reasons.push("Enemy sustain rewards damage over longer fights.");
    return { score: 2 * c.peel + c.durability + c.sustain + (c.solePhysicalCarry ? 3 : 0), reasons };
  }
  return {
    score: c.dive + c.control + c.burst,
    reasons: [
      `Enemy threats include ${c.dive} divers, ${c.control} sources of crowd control and ${c.burst} burst threats.`,
      c.sustain
        ? "Enemy sustain may prolong fights. Balance protection against damage uptime."
        : "Consider protection if the first engage would take you out of the fight.",
    ],
  };
}
