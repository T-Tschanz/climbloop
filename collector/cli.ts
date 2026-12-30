import { join } from "node:path";
import { parseArgs } from "node:util";
import { isRiotPlatform } from "../lib/riot-api";
import { clientFrom } from "./client";
import { collect, LADDER_TIERS, type Options } from "./collect";
import { staticData } from "./data-dragon";
import { loadPlayers } from "./players";
import { MatchStore } from "./store";

const { values } = parseArgs({ options: {
  platform: { type: "string", default: "na1" },
  tiers: { type: "string", default: "EMERALD,DIAMOND" },
  matches: { type: "string", default: "5000" },
  days: { type: "string", default: "14" },
  "per-player": { type: "string", default: "10" },
  patch: { type: "string" },
  // Use the players saved by `npm run stats:players` instead of today's ladder.
  "saved-players": { type: "boolean", default: false },
  "no-timelines": { type: "boolean", default: false },
  env: { type: "string", default: ".env.local" },
} });

function whole(name: string, value: string, max: number) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} must be a whole number from 1 to ${max}.`);
  return n;
}

async function main() {
  const tiers = values.tiers.toUpperCase().split(",") as Options["tiers"];
  if (!isRiotPlatform(values.platform)) throw new Error(`Unknown platform ${values.platform}.`);
  if (tiers.some(tier => !LADDER_TIERS.includes(tier))) throw new Error(`--tiers accepts ${LADDER_TIERS.join(",")}.`);
  const folder = join("outputs", "population", `${values.platform}-${[...tiers].sort().join("-").toLowerCase()}`);
  const options: Options = {
    patch: values.patch, players: values["saved-players"] ? loadPlayers(folder) : undefined,
    platform: values.platform, tiers, timelines: !values["no-timelines"],
    matches: whole("matches", values.matches, 1_000_000), days: whole("days", values.days, 90),
    perPlayer: whole("per-player", values["per-player"], 100),
  };
  const client = clientFrom(values.env);
  const store = new MatchStore(folder);
  let stop = false;
  process.once("SIGINT", () => { stop = true; console.log("Finishing the current match. Press Ctrl+C again to quit now."); });
  console.log(`Saving to ${folder}, which already holds ${store.matches} matches. Ctrl+C stops safely.`);
  const started = Date.now();
  const report = (n: number) => {
    if (n % 25 === 0) console.log(`${n}/${options.matches} new matches, ${store.matches} in total, ` +
      `${client.requests} requests, ${Math.round((Date.now() - started) / 60_000)} min`);
  };
  try {
    const added = await collect(options, { client, store, staticData, progress: report,
      started: patch => console.log(`Collecting patch ${patch} only.`), stopped: () => stop });
    console.log(`Added ${added} matches. ${store.matches} in total.`);
  } catch (error) {
    console.error(`Stopped with ${store.matches} matches saved.`);
    throw error;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Collection failed.");
  process.exitCode = 1;
});
