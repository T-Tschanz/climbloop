const RIOT_API_TIMEOUT_MS = 10_000;

export const RANKED_SOLO_QUEUE_ID = 420;
export const DEFAULT_RIOT_MATCH_COUNT = 10;
export const MAX_RIOT_MATCH_COUNT = 20;
export const RIOT_MATCH_HISTORY_COUNT = 100;

export const RIOT_PLATFORM_TO_REGION = {
  br1: "americas",
  eun1: "europe",
  euw1: "europe",
  jp1: "asia",
  kr: "asia",
  la1: "americas",
  la2: "americas",
  na1: "americas",
  oc1: "sea",
  ph2: "sea",
  ru: "europe",
  sg2: "sea",
  th2: "sea",
  tr1: "europe",
  tw2: "sea",
  vn2: "sea",
} as const;

export type RiotPlatform = keyof typeof RIOT_PLATFORM_TO_REGION;
export type RiotRegion = (typeof RIOT_PLATFORM_TO_REGION)[RiotPlatform];

export const RIOT_PLATFORMS = Object.keys(
  RIOT_PLATFORM_TO_REGION,
) as RiotPlatform[];
export const RIOT_REGIONS = ["americas", "asia", "europe", "sea"] as const;

export const DEFAULT_PLATFORM_BY_REGION: Record<RiotRegion, RiotPlatform> = {
  americas: "na1",
  asia: "kr",
  europe: "euw1",
  sea: "sg2",
};

type JsonRecord = Record<string, unknown>;

type RiotAccountDto = JsonRecord & {
  puuid?: string;
  gameName?: string;
  tagLine?: string;
};

type RiotParticipantDto = JsonRecord & {
  participantId?: number;
  puuid?: string;
  teamId?: number;
  championId?: number;
  championName?: string;
  teamPosition?: string;
  individualPosition?: string;
  win?: boolean;
  kills?: number;
  deaths?: number;
  assists?: number;
  totalMinionsKilled?: number;
  neutralMinionsKilled?: number;
  goldEarned?: number;
  visionScore?: number;
  totalDamageDealtToChampions?: number;
};

export type RiotMatchDto = JsonRecord & {
  metadata?: JsonRecord & {
    matchId?: string;
    participants?: string[];
  };
  info?: JsonRecord & {
    gameCreation?: number;
    gameStartTimestamp?: number;
    gameEndTimestamp?: number;
    gameDuration?: number;
    gameVersion?: string;
    queueId?: number;
    participants?: RiotParticipantDto[];
  };
};

export type RiotTimelineDto = JsonRecord;

export type RiotRankedSoloEntry = {
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
};

export type RiotMatchSummary = {
  matchId: string;
  queueId: number | null;
  gameVersion: string | null;
  gameStartTimestamp: number | null;
  gameEndTimestamp: number | null;
  gameDurationSeconds: number | null;
  championId: number | null;
  championName: string | null;
  role: string | null;
  win: boolean | null;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  creepScore: number | null;
  goldEarned: number | null;
  visionScore: number | null;
  damageToChampions: number | null;
  opponentChampionId: number | null;
  opponentChampionName: string | null;
};

export type RiotSyncWarning = {
  code: string;
  message: string;
  matchId?: string;
  stage: "detail" | "normalize" | "profile" | "timeline";
  upstreamStatus?: number;
};

export type RiotSyncedMatch = {
  matchId: string;
  summary: RiotMatchSummary | null;
  detail: RiotMatchDto;
  timeline: RiotTimelineDto | null;
};

export type RiotSyncResult = {
  provider: "riot-games";
  syncedAt: string;
  routing: {
    platform: RiotPlatform;
    region: RiotRegion;
  };
  request: {
    queueId: typeof RANKED_SOLO_QUEUE_ID;
    requestedCount: number;
    returnedMatchIds: number;
    returnedMatches: number;
    knownMatches: number;
    newMatchIds: number;
  };
  account: {
    puuid: string;
    gameName: string;
    tagLine: string;
    rankedSolo: RiotRankedSoloEntry | null;
  };
  matchIds: string[];
  matches: RiotSyncedMatch[];
  warnings: RiotSyncWarning[];
};

export type RiotSyncInput = {
  gameName: string;
  tagLine: string;
  platform: RiotPlatform;
  region: RiotRegion;
  count: number;
};

export type RiotSyncOptions = {
  historyCount?: number;
  loadKnownMatchIds?: (
    account: RiotSyncResult["account"],
  ) => Promise<ReadonlySet<string>>;
};

type RiotApiOperation =
  | "account"
  | "league-entries"
  | "match-detail"
  | "match-list"
  | "match-timeline";

export class RiotConfigurationError extends Error {
  readonly code = "RIOT_API_NOT_CONFIGURED";

  constructor() {
    super("RIOT_API_KEY is not configured on the server.");
    this.name = "RiotConfigurationError";
  }
}

export class RiotApiError extends Error {
  readonly code: string;
  readonly operation: RiotApiOperation;
  readonly upstreamStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(options: {
    code: string;
    message: string;
    operation: RiotApiOperation;
    upstreamStatus?: number;
    retryAfterSeconds?: number;
  }) {
    super(options.message);
    this.name = "RiotApiError";
    this.code = options.code;
    this.operation = options.operation;
    this.upstreamStatus = options.upstreamStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

class RiotApiClient {
  constructor(private readonly apiKey: string) {}

  async get<T>(
    host: RiotRegion | RiotPlatform,
    path: string,
    operation: RiotApiOperation,
    searchParams?: URLSearchParams,
  ): Promise<T> {
    const url = new URL(`https://${host}.api.riotgames.com${path}`);
    if (searchParams) url.search = searchParams.toString();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), RIOT_API_TIMEOUT_MS);

    let response: Response;
    let body: unknown;
    try {
      response = await fetch(url, {
        headers: {
          Accept: "application/json",
          "X-Riot-Token": this.apiKey,
        },
        signal: controller.signal,
      });
      // The deadline covers headers AND body consumption.
      body = await readJsonResponse(response);
    } catch (error) {
      if (isAbortError(error)) {
        throw new RiotApiError({
          code: "RIOT_API_TIMEOUT",
          message: "Riot API request timed out.",
          operation,
        });
      }

      throw new RiotApiError({
        code: "RIOT_API_NETWORK_ERROR",
        message: "Riot API could not be reached.",
        operation,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const retryAfterSeconds = parseRetryAfter(
        response.headers.get("retry-after"),
      );
      throw new RiotApiError({
        code: riotStatusCode(response.status),
        message: readRiotErrorMessage(body, response.status),
        operation,
        upstreamStatus: response.status,
        retryAfterSeconds,
      });
    }

    if (body === null) {
      throw new RiotApiError({
        code: "RIOT_API_INVALID_RESPONSE",
        message: "Riot API returned an invalid JSON response.",
        operation,
        upstreamStatus: response.status,
      });
    }

    return body as T;
  }
}

export function isRiotPlatform(value: string): value is RiotPlatform {
  return value in RIOT_PLATFORM_TO_REGION;
}

export function isRiotRegion(value: string): value is RiotRegion {
  return (RIOT_REGIONS as readonly string[]).includes(value);
}

export async function syncRankedSoloMatches(
  input: RiotSyncInput,
  options: RiotSyncOptions = {},
): Promise<RiotSyncResult> {
  const apiKey = process.env.RIOT_API_KEY?.trim();
  if (!apiKey) throw new RiotConfigurationError();

  const client = new RiotApiClient(apiKey);
  const account = await client.get<RiotAccountDto>(
    input.region,
    `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(input.gameName)}/${encodeURIComponent(input.tagLine)}`,
    "account",
  );
  const puuid = asNonEmptyString(account.puuid);

  if (!puuid) {
    throw new RiotApiError({
      code: "RIOT_API_INVALID_RESPONSE",
      message: "Riot API account response did not include a PUUID.",
      operation: "account",
      upstreamStatus: 200,
    });
  }

  const warnings: RiotSyncWarning[] = [];
  let rankedSolo: RiotRankedSoloEntry | null = null;
  try {
    const leagueEntries = await client.get<unknown>(
      input.platform,
      `/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`,
      "league-entries",
    );
    rankedSolo = readRankedSoloEntry(leagueEntries);
  } catch (error) {
    if (!(error instanceof RiotApiError)) throw error;
    warnings.push({
      code: error.code,
      message: "Rank details were unavailable; match analysis continued.",
      stage: "profile",
      upstreamStatus: error.upstreamStatus,
    });
  }

  const resolvedAccount: RiotSyncResult["account"] = {
    puuid,
    gameName: asNonEmptyString(account.gameName) ?? input.gameName,
    tagLine: asNonEmptyString(account.tagLine) ?? input.tagLine,
    rankedSolo,
  };
  const knownMatchIds = options.loadKnownMatchIds
    ? await options.loadKnownMatchIds(resolvedAccount)
    : new Set<string>();
  const historyCount = Math.min(
    RIOT_MATCH_HISTORY_COUNT,
    Math.max(input.count, options.historyCount ?? input.count),
  );

  const matchQuery = new URLSearchParams({
    start: "0",
    count: String(historyCount),
    queue: String(RANKED_SOLO_QUEUE_ID),
    type: "ranked",
  });
  const matchIdResponse = await client.get<unknown>(
    input.region,
    `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids`,
    "match-list",
    matchQuery,
  );

  if (!isStringArray(matchIdResponse)) {
    throw new RiotApiError({
      code: "RIOT_API_INVALID_RESPONSE",
      message: "Riot API match list response had an unexpected shape.",
      operation: "match-list",
      upstreamStatus: 200,
    });
  }

  const listedMatchIds = matchIdResponse.slice(0, historyCount);
  const matchIds = selectNewMatchIds(
    listedMatchIds,
    knownMatchIds,
    input.count,
  );
  const matches: RiotSyncedMatch[] = [];

  // Keep calls sequential: one detail and one timeline request per match. This
  // avoids bursting through the small per-region limit on personal API keys.
  for (const matchId of matchIds) {
    let detail: RiotMatchDto;
    try {
      detail = await client.get<RiotMatchDto>(
        input.region,
        `/lol/match/v5/matches/${encodeURIComponent(matchId)}`,
        "match-detail",
      );
    } catch (error) {
      if (!isSkippableMatchError(error)) throw error;
      warnings.push(toSyncWarning(error, matchId, "detail"));
      continue;
    }

    const summary = summarizeMatch(detail, puuid, matchId);
    if (!summary) {
      warnings.push({
        code: "PLAYER_NOT_FOUND_IN_MATCH",
        message: "The synced player was not present in the match participants.",
        matchId,
        stage: "normalize",
      });
    }

    let timeline: RiotTimelineDto | null = null;
    try {
      timeline = await client.get<RiotTimelineDto>(
        input.region,
        `/lol/match/v5/matches/${encodeURIComponent(matchId)}/timeline`,
        "match-timeline",
      );
    } catch (error) {
      if (!isSkippableMatchError(error)) throw error;
      warnings.push(toSyncWarning(error, matchId, "timeline"));
    }

    matches.push({ matchId, summary, detail, timeline });
  }

  return {
    provider: "riot-games",
    syncedAt: new Date().toISOString(),
    routing: {
      platform: input.platform,
      region: input.region,
    },
    request: {
      queueId: RANKED_SOLO_QUEUE_ID,
      requestedCount: input.count,
      returnedMatchIds: listedMatchIds.length,
      returnedMatches: matches.length,
      knownMatches: listedMatchIds.filter((matchId) => knownMatchIds.has(matchId))
        .length,
      newMatchIds: matchIds.length,
    },
    account: resolvedAccount,
    matchIds: listedMatchIds,
    matches,
    warnings,
  };
}

export function selectNewMatchIds(
  listedMatchIds: string[],
  knownMatchIds: ReadonlySet<string>,
  limit: number,
) {
  return listedMatchIds
    .filter((matchId) => !knownMatchIds.has(matchId))
    .slice(0, Math.max(0, limit));
}

function summarizeMatch(
  match: RiotMatchDto,
  puuid: string,
  fallbackMatchId: string,
): RiotMatchSummary | null {
  const participants = Array.isArray(match.info?.participants)
    ? match.info.participants
    : [];
  const player = participants.find((participant) => participant.puuid === puuid);
  if (!player) return null;

  const role = normalizedRole(player);
  const opponent = participants.find(
    (participant) =>
      participant.teamId !== player.teamId &&
      role !== null &&
      normalizedRole(participant) === role,
  );
  const laneMinions = asFiniteNumber(player.totalMinionsKilled);
  const jungleMinions = asFiniteNumber(player.neutralMinionsKilled);

  return {
    matchId:
      asNonEmptyString(match.metadata?.matchId) ?? fallbackMatchId,
    queueId: asFiniteNumber(match.info?.queueId),
    gameVersion: asNonEmptyString(match.info?.gameVersion),
    gameStartTimestamp:
      asFiniteNumber(match.info?.gameStartTimestamp) ??
      asFiniteNumber(match.info?.gameCreation),
    gameEndTimestamp: asFiniteNumber(match.info?.gameEndTimestamp),
    gameDurationSeconds: asFiniteNumber(match.info?.gameDuration),
    championId: asFiniteNumber(player.championId),
    championName: asNonEmptyString(player.championName),
    role,
    win: typeof player.win === "boolean" ? player.win : null,
    kills: asFiniteNumber(player.kills),
    deaths: asFiniteNumber(player.deaths),
    assists: asFiniteNumber(player.assists),
    creepScore:
      laneMinions === null && jungleMinions === null
        ? null
        : (laneMinions ?? 0) + (jungleMinions ?? 0),
    goldEarned: asFiniteNumber(player.goldEarned),
    visionScore: asFiniteNumber(player.visionScore),
    damageToChampions: asFiniteNumber(player.totalDamageDealtToChampions),
    opponentChampionId: asFiniteNumber(opponent?.championId),
    opponentChampionName: asNonEmptyString(opponent?.championName),
  };
}

function normalizedRole(participant: RiotParticipantDto): string | null {
  const rawRole = (
    asNonEmptyString(participant.teamPosition) ??
    asNonEmptyString(participant.individualPosition)
  )?.toUpperCase() ?? null;

  if (rawRole === "MIDDLE") return "MID";
  if (rawRole === "UTILITY") return "SUPPORT";
  return rawRole;
}

function readRankedSoloEntry(value: unknown): RiotRankedSoloEntry | null {
  if (!Array.isArray(value)) return null;
  const entry = value.find(
    (item) => isRecord(item) && item.queueType === "RANKED_SOLO_5x5",
  );
  if (!isRecord(entry)) return null;

  const tier = asNonEmptyString(entry.tier);
  const rank = asNonEmptyString(entry.rank);
  const leaguePoints = asFiniteNumber(entry.leaguePoints);
  const wins = asFiniteNumber(entry.wins);
  const losses = asFiniteNumber(entry.losses);
  if (
    !tier ||
    !rank ||
    leaguePoints === null ||
    wins === null ||
    losses === null
  ) {
    return null;
  }

  return { tier, rank, leaguePoints, wins, losses };
}

async function readJsonResponse(response: Response): Promise<unknown | null> {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function readRiotErrorMessage(body: unknown, status: number): string {
  if (isRecord(body) && isRecord(body.status)) {
    const message = asNonEmptyString(body.status.message);
    if (message) return message;
  }
  return `Riot API request failed with status ${status}.`;
}

function riotStatusCode(status: number): string {
  if (status === 404) return "RIOT_RESOURCE_NOT_FOUND";
  if (status === 429) return "RIOT_RATE_LIMITED";
  if (status === 401 || status === 403) return "RIOT_API_AUTH_ERROR";
  if (status >= 500) return "RIOT_API_UPSTREAM_ERROR";
  return "RIOT_API_REQUEST_ERROR";
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function toSyncWarning(
  error: RiotApiError,
  matchId: string,
  stage: RiotSyncWarning["stage"],
): RiotSyncWarning {
  return {
    code: error.code,
    message: error.message,
    matchId,
    stage,
    upstreamStatus: error.upstreamStatus,
  };
}

function isSkippableMatchError(error: unknown): error is RiotApiError {
  return error instanceof RiotApiError && error.upstreamStatus === 404;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
