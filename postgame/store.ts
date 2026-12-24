import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Game } from "./game";

/** Games already read, so a later run only downloads new ones. Unusable matches are kept as null. */
export class GameStore {
  private readonly file: string;
  private readonly saved: Record<string, Game | null> = {};

  constructor(readonly folder: string) {
    mkdirSync(folder, { recursive: true });
    this.file = join(folder, "games.json");
    if (!existsSync(this.file)) return;
    const raw = JSON.parse(readFileSync(this.file, "utf8")) as { version?: number; games?: Record<string, Game | null> };
    if (raw.version === 1 && raw.games) Object.assign(this.saved, raw.games);
  }
  /** False when a new download can add something: a timeline that arrived late, or kills. */
  has(id: string) {
    const game = this.saved[id];
    return Object.hasOwn(this.saved, id) && (game === null || (game.hasTimeline && game.kills !== undefined));
  }
  /** Null when Riot will never supply a usable game under this ID. */
  add(id: string, game: Game | null) {
    this.saved[id] = game;
    writeFileSync(this.file + ".tmp", JSON.stringify({ version: 1, games: this.saved }));
    renameSync(this.file + ".tmp", this.file);
  }
  games(): Game[] {
    return Object.values(this.saved).filter(game => game !== null).sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  }
}
