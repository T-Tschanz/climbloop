import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const riotMatches = sqliteTable(
  "riot_matches",
  {
    id: text("id").primaryKey(),
    puuid: text("puuid").notNull(),
    matchId: text("match_id").notNull(),
    platform: text("platform").notNull(),
    region: text("region").notNull(),
    playedAt: integer("played_at").notNull(),
    normalizedJson: text("normalized_json").notNull(),
    syncedAt: integer("synced_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_riot_matches_puuid_match_id").on(
      table.puuid,
      table.matchId,
    ),
    index("idx_riot_matches_puuid_played_at").on(
      table.puuid,
      table.playedAt,
    ),
  ],
);
