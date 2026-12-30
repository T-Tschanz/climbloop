import { join } from "node:path";
import { parseArgs } from "node:util";
import { isRiotPlatform } from "../lib/riot-api";
import { clientFrom } from "./client";
import { LADDER_TIERS, type Options } from "./collect";
import { assertNoPlayers, ladderPlayers, savePlayers } from "./players";

const { values } = parseArgs({ options: {
  platform: { type: "string", default: "na1" },
  tiers: { type: "string", default: "EMERALD,DIAMOND" },
  env: { type: "string", default: ".env.local" },
} });

async function main() {
  const tiers = values.tiers.toUpperCase().split(",") as Options["tiers"];
  if (!isRiotPlatform(values.platform)) throw new Error(`Unknown platform ${values.platform}.`);
  if (tiers.some(tier => !LADDER_TIERS.includes(tier))) throw new Error(`--tiers accepts ${LADDER_TIERS.join(",")}.`);
  const folder = join("outputs", "population", `${values.platform}-${[...tiers].sort().join("-").toLowerCase()}`);
  assertNoPlayers(folder);
  let pages = 0;
  const players = await ladderPlayers(values.platform, tiers, clientFrom(values.env), found => {
    if (++pages % 25 === 0) console.log(`${pages} ladder pages, ${found} players`);
  });
  savePlayers(folder, players);
  console.log(`Saved ${players.length} players to ${folder}.`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Saving players failed.");
  process.exitCode = 1;
});
