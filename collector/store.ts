import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { matchKey, type PopulationRow } from "./normalize";

type Entry = { match: string; rows: PopulationRow[] };

/** Append-only file with one line per inspected match. Rejected matches are kept as empty
 * entries so they are not downloaded again. No player identifiers or match IDs are written. */
export class MatchStore {
  readonly salt: string;
  private readonly file: string;
  private readonly seen = new Set<string>();
  matches = 0;

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true });
    const saltFile = join(folder, "salt.txt");
    if (!existsSync(saltFile)) writeFileSync(saltFile, randomBytes(32).toString("hex"), { mode: 0o600 });
    this.salt = readFileSync(saltFile, "utf8").trim();
    this.file = join(folder, "matches.jsonl");
    if (!existsSync(this.file)) return;
    const text = readFileSync(this.file, "utf8");
    // A closed window can leave half a line. Drop it; that match is simply fetched again.
    const complete = text.slice(0, text.lastIndexOf("\n") + 1);
    if (complete.length !== text.length) truncateSync(this.file, Buffer.byteLength(complete));
    for (const line of complete.split("\n")) if (line) this.remember(JSON.parse(line) as Entry);
  }

  private remember(entry: Entry) {
    this.seen.add(entry.match);
    if (entry.rows.length) this.matches++;
  }

  has(matchId: string) {
    return this.seen.has(matchKey(matchId, this.salt));
  }

  add(matchId: string, rows: PopulationRow[]) {
    const entry = { match: matchKey(matchId, this.salt), rows };
    appendFileSync(this.file, JSON.stringify(entry) + "\n");
    this.remember(entry);
  }
}
