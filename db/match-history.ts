import {
  isStoredRiotMatch,
  RIOT_ANALYSIS_MATCH_LIMIT,
  type StoredRiotMatch,
} from "../lib/riot-dashboard";
import type { RiotPlatform, RiotRegion } from "../lib/riot-api";

type StoredMatchRow = {
  match_id: string;
  normalized_json: string;
};

const CREATE_MATCHES_TABLE = `
  CREATE TABLE IF NOT EXISTS riot_matches (
    id TEXT PRIMARY KEY NOT NULL,
    puuid TEXT NOT NULL,
    match_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    region TEXT NOT NULL,
    played_at INTEGER NOT NULL,
    normalized_json TEXT NOT NULL,
    synced_at INTEGER NOT NULL
  )
`;

const CREATE_MATCH_ID_INDEX = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_riot_matches_puuid_match_id
  ON riot_matches (puuid, match_id)
`;

const CREATE_HISTORY_INDEX = `
  CREATE INDEX IF NOT EXISTS idx_riot_matches_puuid_played_at
  ON riot_matches (puuid, played_at)
`;

async function getD1() {
  const { env } = await import("cloudflare:workers");
  if (!env.DB) {
    throw new Error("Cloudflare D1 binding `DB` is unavailable.");
  }
  return env.DB;
}

export async function ensureMatchHistorySchema() {
  const db = await getD1();
  await db.batch([
    db.prepare(CREATE_MATCHES_TABLE),
    db.prepare(CREATE_MATCH_ID_INDEX),
    db.prepare(CREATE_HISTORY_INDEX),
    db.prepare("PRAGMA optimize"),
  ]);
}

export async function listStoredMatchIds(puuid: string) {
  const result = await (await getD1())
    .prepare(
      `SELECT match_id
       FROM riot_matches
       WHERE puuid = ?
       ORDER BY played_at DESC
       LIMIT ?`,
    )
    .bind(puuid, RIOT_ANALYSIS_MATCH_LIMIT)
    .all<Pick<StoredMatchRow, "match_id">>();

  return new Set(result.results.map((row) => row.match_id));
}

export async function saveStoredMatches(options: {
  puuid: string;
  platform: RiotPlatform;
  region: RiotRegion;
  syncedAt: string;
  matches: StoredRiotMatch[];
}) {
  if (options.matches.length === 0) return;

  const db = await getD1();
  const syncedAt = Date.parse(options.syncedAt) || Date.now();
  const writes = options.matches.map((match) =>
    db
      .prepare(
        `INSERT INTO riot_matches (
           id, puuid, match_id, platform, region, played_at,
           normalized_json, synced_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(puuid, match_id) DO UPDATE SET
           platform = excluded.platform,
           region = excluded.region,
           played_at = excluded.played_at,
           normalized_json = excluded.normalized_json,
           synced_at = excluded.synced_at`,
      )
      .bind(
        `${options.puuid}:${match.record.id}`,
        options.puuid,
        match.record.id,
        options.platform,
        options.region,
        match.playedAtMs,
        JSON.stringify(match),
        syncedAt,
      ),
  );
  const prune = db
    .prepare(
      `DELETE FROM riot_matches
       WHERE puuid = ?
         AND match_id NOT IN (
           SELECT match_id
           FROM riot_matches
           WHERE puuid = ?
           ORDER BY played_at DESC
           LIMIT ?
         )`,
    )
    .bind(options.puuid, options.puuid, RIOT_ANALYSIS_MATCH_LIMIT);

  await db.batch([...writes, prune]);
}

export async function readStoredMatches(puuid: string) {
  const result = await (await getD1())
    .prepare(
      `SELECT match_id, normalized_json
       FROM riot_matches
       WHERE puuid = ?
       ORDER BY played_at DESC
       LIMIT ?`,
    )
    .bind(puuid, RIOT_ANALYSIS_MATCH_LIMIT)
    .all<StoredMatchRow>();

  return result.results.flatMap((row) => {
    try {
      const parsed = JSON.parse(row.normalized_json) as unknown;
      return isStoredRiotMatch(parsed) ? [parsed] : [];
    } catch {
      return [];
    }
  });
}
