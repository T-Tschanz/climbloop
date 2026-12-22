import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { isRiotPlatform } from "../lib/riot-api";
import { PacedClient } from "./client";
import { collect, LADDER_TIERS, type Options } from "./collect";
import { MatchStore } from "./store";

const { values } = parseArgs({ options: {
  platform: { type: "string", default: "na1" },
  tiers: { type: "string", default: "EMERALD,DIAMOND" },
  matches: { type: "string", default: "5000" },
  days: { type: "string", default: "14" },
  "per-player": { type: "string", default: "10" },
  "no-timelines": { type: "boolean", default: false },
  env: { type: "string", default: ".env.local" },
} });

function whole(name: string, value: string, max: number) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} must be a whole number from 1 to ${max}.`);
  return n;
}

async function staticData(path: string): Promise<unknown> {
  const response = await fetch(`https://ddragon.leagueoflegends.com${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Data Dragon returned ${response.status}.`);
  return response.json();
}

async function main() {
  const tiers = values.tiers.toUpperCase().split(",") as Options["tiers"];
  if (!isRiotPlatform(values.platform)) throw new Error(`Unknown platform ${values.platform}.`);
  if (tiers.some(tier => !LADDER_TIERS.includes(tier))) throw new Error(`--tiers accepts ${LADDER_TIERS.join(",")}.`);
  const options: Options = {
    platform: values.platform, tiers, timelines: !values["no-timelines"],
    matches: whole("matches", values.matches, 1_000_000), days: whole("days", values.days, 90),
    perPlayer: whole("per-player", values["per-player"], 100),
  };
  if (existsSync(values.env)) process.loadEnvFile(values.env);
  const key = process.env.RIOT_API_KEY?.trim();
  if (!key || key.includes("your-key")) throw new Error(`Add RIOT_API_KEY to ${values.env} first.`);

  const folder = join("outputs", "population", `${options.platform}-${[...tiers].sort().join("-").toLowerCase()}`);
  const store = new MatchStore(folder);
  const client = new PacedClient(key);
  let stop = false;
  process.once("SIGINT", () => { stop = true; console.log("Finishing the current match. Press Ctrl+C again to quit now."); });
  console.log(`Saving to ${folder}, which already holds ${store.matches} matches. Ctrl+C stops safely.`);
  const started = Date.now();
  const report = (n: number) => {
    if (n % 25 === 0) console.log(`${n}/${options.matches} new matches, ${store.matches} in total, ` +
      `${client.requests} requests, ${Math.round((Date.now() - started) / 60_000)} min`);
  };
  try {
    const added = await collect(options, { client, store, staticData, progress: report, stopped: () => stop });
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
