import {
  ensureMatchHistorySchema,
  listStoredMatchIds,
  readStoredMatches,
  saveStoredMatches,
} from "../../../../db/match-history";
import {
  DEFAULT_PLATFORM_BY_REGION,
  DEFAULT_RIOT_MATCH_COUNT,
  isRiotPlatform,
  isRiotRegion,
  MAX_RIOT_MATCH_COUNT,
  RIOT_MATCH_HISTORY_COUNT,
  RiotApiError,
  RiotConfigurationError,
  RIOT_PLATFORM_TO_REGION,
  syncRankedSoloMatches,
  type RiotPlatform,
  type RiotRegion,
} from "../../../../lib/riot-api";
import {
  buildRiotDashboard,
  normalizeRiotMatches,
} from "../../../../lib/riot-dashboard";

type RequestBody = {
  gameName?: unknown;
  tagLine?: unknown;
  platform?: unknown;
  region?: unknown;
  count?: unknown;
};

type ValidationFailure = {
  code: "INVALID_REQUEST";
  message: string;
  field?: string;
};

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

export async function POST(request: Request) {
  let body: RequestBody;
  try {
    const parsed = (await request.json()) as unknown;
    if (!isRecord(parsed)) {
      return errorResponse(
        { code: "INVALID_REQUEST", message: "Request body must be a JSON object." },
        400,
      );
    }
    body = parsed;
  } catch {
    return errorResponse(
      { code: "INVALID_REQUEST", message: "Request body must be valid JSON." },
      400,
    );
  }

  const gameNameResult = requiredRiotIdPart(
    body.gameName,
    "gameName",
    3,
    16,
  );
  if ("error" in gameNameResult) {
    return errorResponse(gameNameResult.error, 400);
  }

  const tagLineResult = requiredRiotIdPart(body.tagLine, "tagLine", 3, 5);
  if ("error" in tagLineResult) {
    return errorResponse(tagLineResult.error, 400);
  }

  const routingResult = parseRouting(body.platform, body.region);
  if ("error" in routingResult) {
    return errorResponse(routingResult.error, 400);
  }

  const countResult = parseCount(body.count);
  if ("error" in countResult) {
    return errorResponse(countResult.error, 400);
  }

  try {
    await ensureMatchHistorySchema();
    const result = await syncRankedSoloMatches(
      {
        gameName: gameNameResult.value,
        tagLine: tagLineResult.value,
        platform: routingResult.platform,
        region: routingResult.region,
        count: countResult.value,
      },
      {
        historyCount: RIOT_MATCH_HISTORY_COUNT,
        loadKnownMatchIds: (account) => listStoredMatchIds(account.puuid),
      },
    );
    const normalizedMatches = normalizeRiotMatches(result);
    await saveStoredMatches({
      puuid: result.account.puuid,
      platform: result.routing.platform,
      region: result.routing.region,
      syncedAt: result.syncedAt,
      matches: normalizedMatches,
    });
    const history = await readStoredMatches(result.account.puuid);
    const dashboard = buildRiotDashboard(result, history);

    return Response.json(
      {
        ok: true,
        data: {
          provider: result.provider,
          syncedAt: result.syncedAt,
          routing: result.routing,
          request: result.request,
          account: {
            gameName: result.account.gameName,
            tagLine: result.account.tagLine,
          },
          warnings: result.warnings,
          dashboard,
        },
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof RiotConfigurationError) {
      return errorResponse(
        {
          code: error.code,
          message: "Riot sync is not configured on this server.",
        },
        503,
      );
    }

    if (error instanceof RiotApiError) {
      return riotErrorResponse(error);
    }

    return errorResponse(
      {
        code: "INTERNAL_ERROR",
        message: "Riot sync failed unexpectedly.",
      },
      500,
    );
  }
}

function requiredRiotIdPart(
  value: unknown,
  field: "gameName" | "tagLine",
  minLength: number,
  maxLength: number,
): { value: string } | { error: ValidationFailure } {
  if (typeof value !== "string") {
    return {
      error: {
        code: "INVALID_REQUEST",
        message: `${field} is required and must be a string.`,
        field,
      },
    };
  }

  const normalized = value.trim();
  if (
    normalized.length < minLength ||
    normalized.length > maxLength ||
    normalized.includes("#")
  ) {
    return {
      error: {
        code: "INVALID_REQUEST",
        message: `${field} must be ${minLength}-${maxLength} characters and cannot contain #.`,
        field,
      },
    };
  }

  return { value: normalized };
}

function parseRouting(
  platformValue: unknown,
  regionValue: unknown,
):
  | { platform: RiotPlatform; region: RiotRegion }
  | { error: ValidationFailure } {
  const platformResult = optionalLowercaseString(platformValue, "platform");
  if ("error" in platformResult) return platformResult;

  const regionResult = optionalLowercaseString(regionValue, "region");
  if ("error" in regionResult) return regionResult;

  const requestedPlatform = platformResult.value;
  const requestedRegion = regionResult.value;
  let platform: RiotPlatform | undefined;
  let region: RiotRegion | undefined;

  if (requestedPlatform) {
    if (!isRiotPlatform(requestedPlatform)) {
      return {
        error: {
          code: "INVALID_REQUEST",
          message: "platform is not a supported League platform routing value.",
          field: "platform",
        },
      };
    }
    platform = requestedPlatform;
  }

  if (requestedRegion) {
    if (!isRiotRegion(requestedRegion)) {
      return {
        error: {
          code: "INVALID_REQUEST",
          message: "region must be americas, asia, europe, or sea.",
          field: "region",
        },
      };
    }
    region = requestedRegion;
  }

  if (platform && region) {
    const expectedRegion = RIOT_PLATFORM_TO_REGION[platform];
    if (expectedRegion !== region) {
      return {
        error: {
          code: "INVALID_REQUEST",
          message: `region ${region} does not match platform ${platform}; expected ${expectedRegion}.`,
          field: "region",
        },
      };
    }
    return { platform, region };
  }

  if (platform) {
    return {
      platform,
      region: RIOT_PLATFORM_TO_REGION[platform],
    };
  }

  if (region) {
    return {
      platform: DEFAULT_PLATFORM_BY_REGION[region],
      region,
    };
  }

  return { platform: "na1", region: "americas" };
}

function optionalLowercaseString(
  value: unknown,
  field: "platform" | "region",
): { value?: string } | { error: ValidationFailure } {
  if (value === undefined || value === null || value === "") return {};
  if (typeof value !== "string") {
    return {
      error: {
        code: "INVALID_REQUEST",
        message: `${field} must be a string when provided.`,
        field,
      },
    };
  }
  return { value: value.trim().toLowerCase() };
}

function parseCount(
  value: unknown,
): { value: number } | { error: ValidationFailure } {
  if (value === undefined || value === null) {
    return { value: DEFAULT_RIOT_MATCH_COUNT };
  }
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_RIOT_MATCH_COUNT) {
    return {
      error: {
        code: "INVALID_REQUEST",
        message: `count must be an integer between 1 and ${MAX_RIOT_MATCH_COUNT}.`,
        field: "count",
      },
    };
  }
  return { value: value as number };
}

function riotErrorResponse(error: RiotApiError): Response {
  if (error.upstreamStatus === 404 && error.operation === "account") {
    return errorResponse(
      {
        code: "RIOT_ACCOUNT_NOT_FOUND",
        message: "No Riot account was found for that Riot ID in the selected region.",
      },
      404,
    );
  }

  if (error.upstreamStatus === 429) {
    const headers = error.retryAfterSeconds === undefined
      ? undefined
      : { "Retry-After": String(error.retryAfterSeconds) };
    return errorResponse(
      {
        code: "RIOT_RATE_LIMITED",
        message: "Riot API rate limit reached. Try the sync again later.",
        retryAfterSeconds: error.retryAfterSeconds,
      },
      429,
      headers,
    );
  }

  if (error.upstreamStatus === 401 || error.upstreamStatus === 403) {
    return errorResponse(
      {
        code: "RIOT_API_AUTH_ERROR",
        message: "Riot API credentials were rejected by the upstream service.",
      },
      503,
    );
  }

  if (error.code === "RIOT_API_TIMEOUT") {
    return errorResponse(
      {
        code: error.code,
        message: "Riot API timed out while syncing match data.",
      },
      504,
    );
  }

  return errorResponse(
    {
      code: error.code,
      message: "Riot API could not complete the sync.",
      upstreamStatus: error.upstreamStatus,
    },
    502,
  );
}

function errorResponse(
  error: Record<string, unknown>,
  status: number,
  headers?: Record<string, string>,
): Response {
  return Response.json(
    { ok: false, error },
    {
      status,
      headers: { ...NO_STORE_HEADERS, ...headers },
    },
  );
}

function isRecord(value: unknown): value is RequestBody {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
