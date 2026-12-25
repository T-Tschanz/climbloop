import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { buildOptions, type OptionsFile } from "../lib/draft/catalog-build/options";
import { buildStatic, releaseFor } from "../lib/draft/catalog-build/static-data";
import { staticData } from "./data-dragon";
import type { PopulationRow } from "./normalize";
import { reviewPage } from "./review-page";

async function load(version: string) {
  const [champions, runes, items] = await Promise.all(["champion", "runesReforged", "item"]
    .map(name => staticData(`/cdn/${version}/data/en_US/${name}.json`)));
  return buildStatic(version, champions, runes, items);
}

async function main() {
  const { values } = parseArgs({ options: {
    folder: { type: "string", default: join("outputs", "population", "na1-diamond-emerald") },
    patch: { type: "string" },
    // Redraw the review page for the existing options.json without touching that file.
    "page-only": { type: "boolean", default: false },
  } });
  const page = join(values.folder, "options-review.html");
  if (values["page-only"]) {
    const file = JSON.parse(readFileSync(join(values.folder, "options.json"), "utf8")) as OptionsFile;
    writeFileSync(page, reviewPage(file, await load(file.staticVersion)));
    console.log(`Review page: ${page}`);
    return;
  }
  const rows = readFileSync(join(values.folder, "matches.jsonl"), "utf8").split("\n").filter(Boolean)
    .flatMap(line => (JSON.parse(line) as { rows: PopulationRow[] }).rows);
  const games = new Map<string, number>();
  for (const { patch } of rows) games.set(patch, (games.get(patch) ?? 0) + 1);
  const patch = values.patch ?? [...games].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!patch) throw new Error("No collected matches in that folder.");
  const version = releaseFor(patch, await staticData("/api/versions.json"));
  if (!version) throw new Error(`Riot has no static data for patch ${patch}.`);
  const data = await load(version);
  const file = buildOptions(rows, patch, data);
  writeFileSync(join(values.folder, "options.json"), JSON.stringify(file, null, 1));
  writeFileSync(page, reviewPage(file, data));
  const options = file.groups.flatMap(group => group.options);
  console.log(`Patch ${patch} with static data ${version}: ${options.length} options for ${file.groups.length} champion and role pairs.`);
  console.log(`${options.filter(option => option.path.length === 3).length} options have a three-item path. ${file.rejectedPages} pages were rejected as illegal.`);
  console.log(`Review page: ${page}`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Building options failed.");
  process.exitCode = 1;
});
