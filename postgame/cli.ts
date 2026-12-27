import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { KeyRejected, PacedClient } from "../collector/client";
import { staticData } from "../collector/data-dragon";
import { isRiotPlatform } from "../lib/riot-api";
import { DEMO_PUUID, demoGames } from "./demo";
import { readGame, type Game } from "./game";
import { namesFor, type Names } from "./names";
import { reviewPage } from "./page";
import { GameStore } from "./store";
import { parseRiotId, sync, waitForGame } from "./sync";

/** Older games describe a different player and patch. */
const HISTORY = 100;

const { values } = parseArgs({ options: {
  "riot-id": { type: "string" },
  platform: { type: "string", default: "na1" },
  games: { type: "string", default: "30" },
  env: { type: "string", multiple: true, default: [".env.local"] },
  demo: { type: "boolean", default: false },
  open: { type: "boolean", default: false },
  // Rebuild the page from the saved games without asking Riot for anything.
  offline: { type: "boolean", default: false },
  // For the draft window: wait for the game that just ended, then open the page.
  "after-game": { type: "boolean", default: false },
} });

async function save(folder: string, games: Game[], options: { label: string; note?: string }, history = games) {
  let names = new Map<string, Names>();
  try { names = await namesFor(history.map(game => game.patch), staticData); }
  catch { console.warn("Item and rune names are unavailable right now, so builds are left out."); }
  const file = resolve(folder, "review.html");
  writeFileSync(file, reviewPage(games, names, options, history));
  console.log(`Review of ${games.length} games saved to ${file}`);
  if ((values.open || values["after-game"]) && process.platform === "win32") spawn("explorer.exe", [file], { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  const root = join("outputs", "postgame");
  if (values.demo) {
    const folder = join(root, "demo");
    mkdirSync(folder, { recursive: true });
    const games = demoGames().flatMap(({ id, detail, timeline }) => readGame(id, detail, timeline, DEMO_PUUID) ?? []);
    return save(folder, games, { label: "Invented games", note: "This is a demo. None of these games were played." });
  }
  // The first file that sets a value wins.
  for (const file of values.env) if (existsSync(file)) process.loadEnvFile(file);
  const { platform } = values;
  const count = Number(values.games);
  const riotId = values["riot-id"] ?? process.env.CLIMBLOOP_RIOT_ID;
  if (!riotId) throw new Error(`Pass --riot-id "Name#TAG", or add CLIMBLOOP_RIOT_ID="Name#TAG" to ${values.env[0]}.`);
  if (!isRiotPlatform(platform)) throw new Error(`Unknown platform ${platform}.`);
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error("--games must be a whole number from 1 to 100.");
  const { name, tag } = parseRiotId(riotId);
  const key = process.env.RIOT_API_KEY?.trim() ?? "";
  if (!values.offline && (!key || key.includes("your-key"))) throw new Error(`Add RIOT_API_KEY to ${values.env.at(-1)} first.`);

  const store = new GameStore(join(root, `${platform}-${encodeURIComponent(`${name}-${tag}`.toLowerCase())}`));
  let note: string | undefined;
  try {
    const tools = { client: new PacedClient(key), store, progress: (done: number, total: number) => {
      if (done % 5 === 0 || done === total) console.log(`${done}/${total} games read`);
    } };
    if (values.offline) console.log("Using saved games only.");
    else if (values["after-game"]) {
      if (!await waitForGame({ riotId, platform, count }, tools)) {
        note = "Riot has not published your last game. Remakes and games under 10 minutes are never listed here.";
        console.log(note);
      }
    } else {
      const added = await sync({ riotId, platform, count }, tools);
      console.log(added ? `${added} new games.` : "No new games.");
    }
  } catch (error) {
    if (!store.games().length) throw error;
    // Saved games are still worth showing, but never as if they were up to date.
    note = `Newer games may be missing. ${error instanceof Error ? error.message : "The update failed."}`;
    console.error(note);
    process.exitCode = error instanceof KeyRejected ? 2 : 1;
  }
  const games = store.games().slice(0, count);
  if (!games.length) throw new Error("Riot has no ranked solo games of 10 minutes or longer for this account.");
  const history = store.games().slice(0, HISTORY);
  const trendsFrom = history.length > games.length ? `, trends from the last ${history.length}` : "";
  await save(store.folder, games, { label: `${name}#${tag}, last ${games.length} ranked solo games${trendsFrom}`, note }, history);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "The review failed.");
  process.exitCode = 1;
});
