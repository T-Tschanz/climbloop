import type { DraftCatalog } from "../../../lib/draft/catalog";

// Synthetic, deliberately small catalog. These rules make fixture pages internally
// consistent. They cannot establish the live patch, legality or historical performance.
export const pilotCatalog: DraftCatalog = {
  version: 1, patch: "fixture-1", source: "fixture", map: 11,
  traits: {
    516: ["durable", "control", "peel"], 113: ["durable", "control", "peel"],
    61: ["burst", "control"], 222: ["physicalDps"], 117: ["peel", "control"],
    54: ["dive", "durable", "control"], 254: ["dive", "control", "burst"],
    134: ["control", "burst"], 145: ["dive", "physicalDps"], 111: ["durable", "control", "dive"],
    40: ["peel", "control", "sustain"], 81: ["physicalDps"],
  },
  styles: {
    8000: [[8008, 8021], [8009, 9111], [9104, 9103], [8014, 8017]],
    8200: [[], [8224], [8233, 8234], [8236]],
    8400: [[], [8446], [8473], [8453]],
  },
  shardRows: [[5005, 5008], [5008, 5010], [5011, 5001]],
  availableItems: [1055, 2003, 1038, 1036, 3006, 3031, 3085, 3036, 3046, 3026, 3156],
  plans: { sustained: "sustained", survival: "survival" },
  candidates: [
    {
      id: "sustained", label: "Sustained damage", championId: 222, role: "BOTTOM",
      page: { primary: 8000, secondary: 8200, perks: [8008, 8009, 9104, 8017, 8233, 8236], shards: [5005, 5008, 5001] },
      blocks: [
        { label: "Start", items: [1055, 2003] }, { label: "First recall options", items: [1038, 1036] },
        { label: "Core", items: [3031, 3006, 3085] }, { label: "Against armor", items: [3036] },
        { label: "Against dive", items: [3026] },
      ],
    },
    {
      id: "survival", label: "Survive the engage", championId: 222, role: "BOTTOM",
      page: { primary: 8000, secondary: 8400, perks: [8021, 9111, 9103, 8014, 8473, 8453], shards: [5005, 5008, 5011] },
      blocks: [
        { label: "Start", items: [1055, 2003] }, { label: "First recall options", items: [1038, 1036] },
        { label: "Core", items: [3031, 3006, 3046] }, { label: "Against dive", items: [3026] },
        { label: "Against magic burst", items: [3156] }, { label: "Against armor", items: [3036] },
      ],
    },
  ],
};
