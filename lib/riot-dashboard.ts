import { analyzeDashboard } from "./climb-analytics";
import { normalizeLoadoutEvidence } from "./loadout-evidence";
import type { DashboardViewModel } from "./dashboard-view";
import type { RiotSyncResult, RiotSyncedMatch } from "./riot-api";
import type {
  ChampionSample,
  DashboardInput,
  DeathContext,
  DeathEvent,
  MatchRecord,
  MatchupSample,
  Role,
  RoleSample,
  TrendDirection,
} from "./types";

type JsonRecord = Record<string, unknown>;
type Confidence = "low" | "medium" | "high";
type DeathKind = "gank" | "caught" | "rotation" | "teamfight" | "other";

type ParticipantEvidence = {
  raw: JsonRecord;
  participantId: number;
  puuid: string | null;
  teamId: number;
  champion: string;
  championSlug: string;
  role: Role | null;
  won: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  visionScore: number;
};

type TimelineFrame = {
  timestamp: number;
  participantFrames: JsonRecord;
  events: JsonRecord[];
};

type MapPosition = { x: number; y: number };

export type StoredDeathEvidence = {
  record: DeathEvent;
  kind: DeathKind;
  likelyGank: boolean;
  inferenceConfidence: Confidence;
  zoneId: string | null;
  zoneName: string | null;
  position: MapPosition | null;
};

export type StoredRiotMatch = {
  /** Legacy rows omit this. Read untrusted D1 JSON with readLoadoutEvidence. */
  loadout?: unknown;
  record: MatchRecord;
  playedAtMs: number;
  role: Role;
  champion: string;
  opponentChampion: string;
  goldDiffAt10: number | null;
  xpDiffAt10: number | null;
  playerDiedFirstBefore10: boolean;
  deaths: StoredDeathEvidence[];
  timelineAvailable: boolean;
};

type ZoneDefinition = {
  name: string;
  action: string;
};

const MAP_SIZE = 15_000;
const MAJOR_OBJECTIVES = new Set([
  "ATAKHAN",
  "BARON_NASHOR",
  "DRAGON",
  "HORDE",
  "RIFTHERALD",
]);

export const ZONES: Record<string, ZoneDefinition> = {
  "top-river": {
    name: "Top-side river",
    action: "Track the enemy jungler and establish river vision before crossing.",
  },
  "bot-river": {
    name: "Bot-side river",
    action: "Rotate through vision or move with a teammate before entering river.",
  },
  "mid-lane": {
    name: "Mid lane",
    action: "Respect missing opponents and keep an escape side selected before trading.",
  },
  "top-lane": {
    name: "Top lane",
    action: "Check the next wave and enemy positions before extending past safety.",
  },
  "bot-lane": {
    name: "Bot lane",
    action: "Match your lane partner's spacing and leave when river information disappears.",
  },
  "own-jungle": {
    name: "Your jungle",
    action: "Do not face-check your own fog alone; enter behind vision or a teammate.",
  },
  "enemy-jungle": {
    name: "Enemy jungle",
    action: "Treat the invade as closed unless nearby enemies are accounted for.",
  },
};

const GANK_BUCKETS = [
  { label: "0–3", start: 0, end: 3 },
  { label: "3–6", start: 3, end: 6 },
  { label: "6–9", start: 6, end: 9 },
  { label: "9–12", start: 9, end: 12 },
  { label: "12–15", start: 12, end: 15 },
  { label: "15+", start: 15, end: Number.POSITIVE_INFINITY },
] as const;

const CHAMPION_COLORS = [
  "#ca8cff",
  "#7bb9ff",
  "#f2c86f",
  "#62d5c7",
  "#f08b8b",
  "#91d27a",
];

export const RIOT_ANALYSIS_MATCH_LIMIT = 100;

export function normalizeRiotMatches(result: RiotSyncResult): StoredRiotMatch[] {
  return result.matches
    .map((match) => normalizeMatch(match, result.account.puuid))
    .filter((match): match is StoredRiotMatch => match !== null)
    .sort((left, right) => right.playedAtMs - left.playedAtMs);
}

export function isStoredRiotMatch(value: unknown): value is StoredRiotMatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<StoredRiotMatch>;
  return (
    typeof candidate.playedAtMs === "number" &&
    typeof candidate.role === "string" &&
    typeof candidate.champion === "string" &&
    typeof candidate.opponentChampion === "string" &&
    typeof candidate.timelineAvailable === "boolean" &&
    Array.isArray(candidate.deaths) &&
    Boolean(
      candidate.record &&
        typeof candidate.record === "object" &&
        typeof candidate.record.id === "string" &&
        typeof candidate.record.playedAt === "string",
    )
  );
}

export function buildRiotDashboard(
  result: RiotSyncResult,
  storedMatches?: StoredRiotMatch[],
): DashboardViewModel {
  const normalized = [...(storedMatches ?? normalizeRiotMatches(result))]
    .sort((left, right) => right.playedAtMs - left.playedAtMs)
    .slice(0, RIOT_ANALYSIS_MATCH_LIMIT);
  const deathEvidence = normalized.flatMap((match) => match.deaths);
  const roleSamples = aggregateRoles(normalized);
  const championSamples = aggregateChampions(normalized);
  const matchupSamples = aggregateMatchups(normalized);
  const laneCheckpoints = normalized.filter(
    (match) => match.goldDiffAt10 !== null,
  ).length;
  const positionedDeaths = deathEvidence.filter(
    (death) => death.position !== null,
  ).length;
  const likelyGankDeaths = deathEvidence.filter(
    (death) => death.likelyGank,
  ).length;
  const evidence = {
    analyzedMatches: normalized.length,
    timelinesAvailable: normalized.filter((match) => match.timelineAvailable)
      .length,
    laneCheckpoints,
    recordedDeaths: deathEvidence.length,
    positionedDeaths,
    likelyGankDeaths,
  };
  const player = buildPlayer(result);
  const base = {
    schemaVersion: 1 as const,
    source: "riot" as const,
    generatedAt: new Date().toISOString(),
    syncedAt: result.syncedAt,
    analysisWindow: `${normalized.length} ranked Solo/Duo matches analyzed; ${evidence.timelinesAvailable} timelines; ${laneCheckpoints} lane checkpoints at 10:00`,
    matchCount: normalized.length,
    warningCount: result.warnings.length,
    analysisMatches: normalized.map((match) => ({
      playedAt: match.record.playedAt,
      champion: match.champion,
      role: match.role,
      patch: match.record.patch,
      won: match.record.won,
      goldDiffAt10: match.goldDiffAt10,
      deathsBefore10: match.timelineAvailable ? match.record.deathsBefore10 : null,
    })),
    evidence,
    player,
  };

  if (roleSamples.length === 0) {
    return {
      ...base,
      primaryRole: null,
      champions: [],
      focusOptions: [
        {
          title: "Build a ranked sample",
          target: "Complete five Ranked Solo games, then sync again.",
          reason: "No usable role-assigned matches were available in this sync.",
          metric: "0",
          metricLabel: "usable matches",
        },
      ],
      primaryThreat: null,
      patternCallout: null,
      deathZones: [],
      deathPoints: [],
      gankWindows: emptyGankWindows(),
      timingInsight: null,
      roles: [],
      roleRecommendation: null,
      matchups: [],
      recentMatches: [],
    };
  }

  const input: DashboardInput = {
    generatedAt: base.generatedAt,
    analysisWindow: base.analysisWindow,
    player: {
      riotId: player.riotId,
      region: player.region,
      rank: player.rank?.label ?? "Unranked",
      leaguePoints: player.rank?.leaguePoints ?? 0,
      rankedWins: player.rank?.wins ?? 0,
      rankedLosses: player.rank?.losses ?? 0,
      avatarSeed: player.displayName.slice(0, 2).toUpperCase(),
    },
    matches: normalized.map((match) => match.record),
    championSamples,
    roleSamples,
    matchupSamples,
    deathEvents: deathEvidence.map((death) => death.record),
  };
  const analysis = analyzeDashboard(input);
  const spatial = buildSpatialEvidence(deathEvidence);
  const championEarlyDeath = earlyDeathRateByChampion(normalized);
  const championEvidence = new Map(championSamples.map((sample) => [
    championKey(sample.role, sample.champion), sample,
  ]));
  const matchupEvidence = new Map(
    matchupSamples.map((sample) => [
      matchupKey(sample.role, sample.playerChampion, sample.opponentChampion),
      sample,
    ]),
  );
  const primaryRole = analysis.roles[0];
  const orderedChampions = [...analysis.champions].sort(
    (left, right) =>
      Number(right.role === primaryRole?.role) -
        Number(left.role === primaryRole?.role) ||
      right.recommendationScore - left.recommendationScore,
  );
  const orderedMatchups = [...analysis.matchups].sort(
    (left, right) =>
      Number(right.role === primaryRole?.role) -
        Number(left.role === primaryRole?.role) ||
      right.threatScore - left.threatScore,
  );
  const primaryThreat = orderedMatchups[0];
  const primaryThreatSample = primaryThreat
    ? matchupEvidence.get(
        matchupKey(
          primaryThreat.role,
          primaryThreat.playerChampion,
          primaryThreat.opponentChampion,
        ),
      )
    : undefined;

  return {
    ...base,
    primaryRole: primaryRole
      ? {
          name: roleName(primaryRole.role),
          shortCode: roleShortCode(primaryRole.role),
          games: primaryRole.games,
          winRate: Math.round(primaryRole.posteriorWinRate * 100),
          confidence: confidenceLabel(primaryRole.confidenceTier),
          confidenceTone: primaryRole.confidenceTier,
        }
      : null,
    champions: orderedChampions.slice(0, 8).map((champion, index) => ({
      name: champion.champion,
      lane: roleName(champion.role),
      fit: index === 0 ? "Main" : index < 3 ? "Test" : "Bench",
      games: champion.games,
      winRate: Math.round(champion.rawWinRate * 100),
      gold10: roundNullable(championEvidence.get(championKey(champion.role, champion.champion))?.averageGoldDiffAt10 ?? null),
      earlyDeath: roundNullable(championEarlyDeath.get(championKey(champion.role, champion.champion)) ?? null, 100),
      confidence: confidenceLabel(champion.confidenceTier),
      confidenceTone: champion.confidenceTier,
      color: championColor(champion.champion),
    })),
    focusOptions: buildFocusOptions(analysis, spatial, normalized),
    primaryThreat: primaryThreat
      ? {
          name: primaryThreat.opponentChampion,
          games: primaryThreat.games,
          laneGold: roundNullable(primaryThreatSample?.averageGoldDiffAt10 ?? null),
          earlyDeath: roundNullable(primaryThreatSample?.firstDeathRate ?? null, 100),
          threat: primaryThreat.threatScore,
          dangerPeak: spatial.peakGankWindow?.startLabel,
          context: primaryThreat.evidence,
        }
      : null,
    patternCallout: buildPatternCallout(spatial, analysis.deathPatterns[0]),
    deathZones: spatial.zones,
    deathPoints: spatial.points,
    gankWindows: spatial.gankWindows,
    timingInsight: spatial.peakGankWindow
      ? {
          clock: spatial.peakGankWindow.startLabel,
          title: "Your highest-risk likely-gank window starts here.",
          detail: `${spatial.peakGankWindow.deaths} of ${likelyGankDeaths} likely gank deaths occurred in the ${spatial.peakGankWindow.label}-minute window.`,
        }
      : null,
    roles: analysis.roles.map((role) => ({
      name: roleName(role.role),
      games: role.games,
      winRate: Math.round(role.rawWinRate * 100),
      score: role.recommendationScore,
      note: role.designation,
      confidence: confidenceLabel(role.confidenceTier),
    })),
    roleRecommendation: primaryRole
      ? {
          title: `${roleName(primaryRole.role)} primary${analysis.roles[1] ? ` · ${roleName(analysis.roles[1].role)} secondary` : ""}`,
          detail: analysis.climbPlan.evidenceNote,
        }
      : null,
    matchups: orderedMatchups.slice(0, 8).map((matchup) => {
      const sample = matchupEvidence.get(
        matchupKey(
          matchup.role,
          matchup.playerChampion,
          matchup.opponentChampion,
        ),
      );
      return {
        name: matchup.opponentChampion,
        games: matchup.games,
        laneGold: roundNullable(sample?.averageGoldDiffAt10 ?? null),
        earlyDeath: roundNullable(sample?.firstDeathRate ?? null, 100),
        threat: matchup.threatScore,
        label: threatLabel(matchup.threatLevel, matchup.sampleConfidence),
      };
    }),
    recentMatches: normalized.slice(0, 5).map((match) => ({
      id: match.record.id,
      champion: match.record.champion,
      result: match.record.won ? "Win" : "Loss",
      score: `${match.record.kills} / ${match.record.deaths} / ${match.record.assists}`,
      duration: formatDuration(match.record.durationMinutes),
      lane:
        match.goldDiffAt10 === null
          ? "No @10 checkpoint"
          : `${formatSigned(match.goldDiffAt10)}g @10`,
      evidenceLabel:
        match.record.deathsBefore10 > 0
          ? "Early death"
          : match.goldDiffAt10 !== null && match.goldDiffAt10 >= 0
            ? "Lane stable"
            : "Review lane",
      evidenceTone:
        match.record.deathsBefore10 > 0
          ? "miss"
          : match.goldDiffAt10 !== null && match.goldDiffAt10 >= 0
            ? "hit"
            : "neutral",
    })),
  };
}

export function normalizeMatch(
  synced: RiotSyncedMatch,
  playerPuuid: string,
): StoredRiotMatch | null {
  const info = asRecord(synced.detail.info);
  const participants = recordArray(info?.participants)
    .map(toParticipant)
    .filter(
      (participant): participant is ParticipantEvidence => participant !== null,
    );
  const player = participants.find(
    (participant) => participant.puuid === playerPuuid,
  );
  if (!player?.role || !player.participantId || !player.teamId) return null;

  const durationSeconds = normalizeDurationSeconds(info?.gameDuration);
  if (durationSeconds < 600) return null;

  const opponent = participants.find(
    (participant) =>
      participant.teamId !== player.teamId && participant.role === player.role,
  );
  const playedAtMs =
    finiteNumber(info?.gameStartTimestamp) ??
    finiteNumber(info?.gameCreation) ??
    Date.now();
  const timelineInfo = asRecord(synced.timeline?.info);
  const frames = recordArray(timelineInfo?.frames)
    .map(toTimelineFrame)
    .filter((frame): frame is TimelineFrame => frame !== null)
    .sort((left, right) => left.timestamp - right.timestamp);
  const events = frames
    .flatMap((frame) => frame.events)
    .sort((left, right) => eventTimestamp(left) - eventTimestamp(right));
  const participantById = new Map(
    participants.map((participant) => [participant.participantId, participant]),
  );
  const checkpoint = checkpointFrame(frames, 600_000);
  const playerAt10 = checkpoint
    ? participantFrame(checkpoint, player.participantId)
    : null;
  const opponentAt10 =
    checkpoint && opponent
      ? participantFrame(checkpoint, opponent.participantId)
      : null;
  const goldDiffAt10 = statDifference(playerAt10, opponentAt10, "totalGold");
  const xpDiffAt10 = statDifference(playerAt10, opponentAt10, "xp");
  const teamKills = participants
    .filter((participant) => participant.teamId === player.teamId)
    .reduce((sum, participant) => sum + participant.kills, 0);
  const teamObjectives = events.filter(
    (event) =>
      isMajorObjective(event) &&
      eventTeamId(event, participantById) === player.teamId,
  );
  const objectiveParticipation = teamObjectives.length
    ? teamObjectives.filter((event) => eventIncludesPlayer(event, player.participantId))
        .length / teamObjectives.length
    : 0;
  const deaths = buildDeaths({
    synced,
    player,
    opponent,
    participantById,
    frames,
    events,
    playedAtMs,
  });
  const playerFirstDeath = firstVictimTimestamp(events, player.participantId);
  const opponentFirstDeath = opponent
    ? firstVictimTimestamp(events, opponent.participantId)
    : null;
  const deathsBefore10 = deaths.filter((death) => death.record.minute < 10).length;
  const version = nonEmptyString(info?.gameVersion) ?? "unknown";
  const patch = version.split(".").slice(0, 2).join(".");

  return {
    loadout: normalizeLoadoutEvidence(participants, player.raw, player.role, timelineInfo?.frames),
    record: {
      id: synced.matchId,
      playedAt: new Date(playedAtMs).toISOString(),
      patch,
      queue: "RANKED_SOLO_5x5",
      champion: player.champion,
      championSlug: player.championSlug,
      opponentChampion: opponent?.champion ?? "Unknown",
      role: player.role,
      won: player.won,
      durationMinutes: round(durationSeconds / 60, 1),
      kills: player.kills,
      deaths: player.deaths,
      assists: player.assists,
      csPerMinute: round(player.cs / Math.max(1, durationSeconds / 60), 1),
      goldDiffAt10: goldDiffAt10 ?? 0,
      xpDiffAt10: xpDiffAt10 ?? 0,
      deathsBefore10,
      killParticipation: teamKills
        ? clamp((player.kills + player.assists) / teamKills)
        : 0,
      objectiveParticipation: clamp(objectiveParticipation),
      visionScore: player.visionScore,
    },
    playedAtMs,
    role: player.role,
    champion: player.champion,
    opponentChampion: opponent?.champion ?? "Unknown",
    goldDiffAt10,
    xpDiffAt10,
    playerDiedFirstBefore10:
      playerFirstDeath !== null &&
      playerFirstDeath < 600_000 &&
      (opponentFirstDeath === null || playerFirstDeath < opponentFirstDeath),
    deaths,
    timelineAvailable: frames.length > 0,
  };
}

function buildDeaths(options: {
  synced: RiotSyncedMatch;
  player: ParticipantEvidence;
  opponent?: ParticipantEvidence;
  participantById: Map<number, ParticipantEvidence>;
  frames: TimelineFrame[];
  events: JsonRecord[];
  playedAtMs: number;
}): StoredDeathEvidence[] {
  const {
    synced,
    player,
    opponent,
    participantById,
    frames,
    events,
    playedAtMs,
  } = options;
  return events
    .filter(
      (event) =>
        event.type === "CHAMPION_KILL" &&
        finiteNumber(event.victimId) === player.participantId,
    )
    .map((event, index) => {
      const timestamp = eventTimestamp(event);
      const minute = timestamp / 60_000;
      const rawPosition = readPosition(event.position);
      const position = rawPosition
        ? canonicalizePosition(rawPosition, player.teamId)
        : null;
      const zoneId = position ? classifyZone(position) : null;
      const frame = frameAtOrBefore(frames, timestamp);
      const frameAge = frame ? timestamp - frame.timestamp : Number.POSITIVE_INFINITY;
      const hasAllyPositionEvidence = Boolean(
        frame && rawPosition && frameAge <= 45_000,
      );
      const nearbyAllies =
        frame && rawPosition && hasAllyPositionEvidence
          ? countNearbyAllies(
              frame,
              rawPosition,
              player,
              participantById,
              2_000,
            )
          : -1;
      const involvedIds = uniqueNumbers([
        finiteNumber(event.killerId),
        ...numberArray(event.assistingParticipantIds),
      ]);
      const involvedEnemies = involvedIds
        .map((id) => participantById.get(id))
        .filter(
          (participant): participant is ParticipantEvidence =>
            Boolean(participant && participant.teamId !== player.teamId),
        );
      const likelyGank = inferLikelyGank(player.role!, minute, involvedEnemies);
      const inferenceConfidence: Confidence = likelyGank
        ? involvedEnemies.some((participant) => participant.role === "JUNGLE")
          ? "high"
          : "medium"
        : hasAllyPositionEvidence
          ? "medium"
          : "low";
      const teamfight =
        involvedEnemies.length >= 3 ||
        (nearbyAllies >= 2 && involvedEnemies.length >= 2);
      const tradedWithin10Seconds = wasTraded({
        deathEvent: event,
        events,
        playerTeamId: player.teamId,
        participantById,
      });
      const enemyObjective = events.find((candidate) => {
        const delta = eventTimestamp(candidate) - timestamp;
        const objectiveTeamId = eventTeamId(candidate, participantById);
        return (
          delta > 0 &&
          delta <= 75_000 &&
          isMajorObjective(candidate) &&
          objectiveTeamId !== null &&
          objectiveTeamId !== player.teamId
        );
      });
      const secondsBeforeEnemyObjective = enemyObjective
        ? Math.round((eventTimestamp(enemyObjective) - timestamp) / 1_000)
        : undefined;
      const contexts: DeathContext[] = [];
      if (minute < 10) contexts.push("early-lane");
      if (secondsBeforeEnemyObjective !== undefined) contexts.push("pre-objective");
      if (!tradedWithin10Seconds) contexts.push("untraded");
      if (minute >= 15 && nearbyAllies === 0 && !teamfight) contexts.push("isolated");
      if (teamfight) contexts.push("teamfight");
      const playerFrame = frame
        ? participantFrame(frame, player.participantId)
        : null;
      const opponentFrame = frame && opponent
        ? participantFrame(frame, opponent.participantId)
        : null;
      const goldDifference = statDifference(
        playerFrame,
        opponentFrame,
        "totalGold",
      );
      const goldState =
        goldDifference === null
          ? "unknown"
          : goldDifference > 250
            ? "ahead"
            : goldDifference < -250
              ? "behind"
              : "even";
      const kind: DeathKind = likelyGank
        ? "gank"
        : teamfight
          ? "teamfight"
          : minute >= 15 &&
              (zoneId?.includes("river") || zoneId?.includes("jungle"))
            ? "rotation"
            : nearbyAllies >= 0 &&
                nearbyAllies <= 1 &&
                !tradedWithin10Seconds
              ? "caught"
              : "other";

      return {
        record: {
          id: `${synced.matchId}:${timestamp}:${index}`,
          matchId: synced.matchId,
          occurredAt: new Date(playedAtMs + timestamp).toISOString(),
          champion: player.champion,
          role: player.role!,
          minute: round(minute, 1),
          contexts,
          goldState,
          goldDifference: goldDifference ?? 0,
          secondsBeforeEnemyObjective,
          tradedWithin10Seconds,
          nearbyAllies,
          bountyGold: Math.max(0, finiteNumber(event.shutdownBounty) ?? 0),
        },
        kind,
        likelyGank,
        inferenceConfidence,
        zoneId,
        zoneName: zoneId ? ZONES[zoneId]?.name ?? null : null,
        position,
      };
    });
}

function aggregateChampions(matches: StoredRiotMatch[]): ChampionSample[] {
  return grouped(matches, (match) => championKey(match.role, match.champion)).map(
    (group) => {
      const newest = group.slice(0, 10);
      const laneMatches = group.filter((match) => match.goldDiffAt10 !== null);
      const timingMatches = group.filter((match) => match.timelineAvailable);
      return {
        champion: group[0].champion,
        championSlug: group[0].record.championSlug,
        role: group[0].role,
        games: group.length,
        wins: group.filter((match) => match.record.won).length,
        recentGames: newest.length,
        recentWins: newest.filter((match) => match.record.won).length,
        averageKda: average(
          group.map(
            (match) =>
              (match.record.kills + match.record.assists) /
              Math.max(1, match.record.deaths),
          ),
        ),
        csPerMinute: average(group.map((match) => match.record.csPerMinute)),
        averageGoldDiffAt10: averageEvidence(
          laneMatches.map((match) => match.goldDiffAt10!),
        ),
        averageXpDiffAt10: averageEvidence(
          laneMatches
            .filter((match) => match.xpDiffAt10 !== null)
            .map((match) => match.xpDiffAt10!),
        ),
        laneCollapseRate:
          timingMatches.length > 0
            ? timingMatches.filter(
                (match) =>
                  match.record.deathsBefore10 >= 2 ||
                  (match.goldDiffAt10 !== null && match.goldDiffAt10 <= -500),
              ).length / timingMatches.length
            : null,
        trend: trendFor(group),
        signature: signatureForRole(group[0].role),
      };
    },
  );
}

function aggregateRoles(matches: StoredRiotMatch[]): RoleSample[] {
  return grouped(matches, (match) => match.role).map((group) => {
    const newest = group.slice(0, 10);
    const laneMatches = group.filter((match) => match.goldDiffAt10 !== null);
    const timingMatches = group.filter((match) => match.timelineAvailable);
    const processScores = timingMatches.map((match) => {
      const survival = Math.exp(-0.7 * match.record.deathsBefore10) * 100;
      if (match.goldDiffAt10 === null) return survival;
      const lane = sigmoid(match.goldDiffAt10 / 300) * 100;
      return 0.55 * lane + 0.45 * survival;
    });
    return {
      role: group[0].role,
      games: group.length,
      wins: group.filter((match) => match.record.won).length,
      recentGames: newest.length,
      recentWins: newest.filter((match) => match.record.won).length,
      averageGoldDiffAt10: averageEvidence(
        laneMatches.map((match) => match.goldDiffAt10!),
      ),
      averageDeathsBefore10: averageEvidence(
        timingMatches.map((match) => match.record.deathsBefore10),
      ),
      processScore: processScores.length
        ? clamp(average(processScores), 0, 100)
        : null,
      trend: trendFor(group),
    };
  });
}

function aggregateMatchups(matches: StoredRiotMatch[]): MatchupSample[] {
  return grouped(
    matches.filter((match) => match.opponentChampion !== "Unknown"),
    (match) =>
      matchupKey(match.role, match.champion, match.opponentChampion),
  ).map((group) => {
    const newest = group.slice(0, 5);
    const laneMatches = group.filter((match) => match.goldDiffAt10 !== null);
    const timingMatches = group.filter((match) => match.timelineAvailable);
    return {
      playerChampion: group[0].champion,
      playerChampionSlug: group[0].record.championSlug,
      opponentChampion: group[0].opponentChampion,
      opponentChampionSlug: championSlug(group[0].opponentChampion),
      role: group[0].role,
      games: group.length,
      wins: group.filter((match) => match.record.won).length,
      averageGoldDiffAt10: averageEvidence(
        laneMatches.map((match) => match.goldDiffAt10!),
      ),
      averageXpDiffAt10: averageEvidence(
        laneMatches
          .filter((match) => match.xpDiffAt10 !== null)
          .map((match) => match.xpDiffAt10!),
      ),
      firstDeathRate:
        timingMatches.length > 0
          ? timingMatches.filter((match) => match.playerDiedFirstBefore10)
              .length / timingMatches.length
          : null,
      deathsBefore10PerGame: averageEvidence(
        timingMatches.map((match) => match.record.deathsBefore10),
      ),
      recentGames: newest.length,
      recentWins: newest.filter((match) => match.record.won).length,
    };
  });
}

function buildSpatialEvidence(deaths: StoredDeathEvidence[]) {
  const positioned = deaths.filter(
    (death): death is StoredDeathEvidence & {
      position: MapPosition;
      zoneId: string;
      zoneName: string;
    } => Boolean(death.position && death.zoneId && death.zoneName),
  );
  const zoneGroups = grouped(positioned, (death) => death.zoneId);
  const zones = zoneGroups
    .map((group) => {
      const gamesAffected = new Set(group.map((death) => death.record.matchId))
        .size;
      const peak = peakThreeMinuteWindow(group.map((death) => death.record.minute));
      const confidence: Confidence =
        group.length >= 4 && gamesAffected >= 3
          ? "high"
          : group.length >= 2 && gamesAffected >= 2
            ? "medium"
            : "low";
      const definition = ZONES[group[0].zoneId];
      const likelyGanks = group.filter((death) => death.likelyGank).length;
      const caught = group.filter((death) => death.kind === "caught").length;
      return {
        id: group[0].zoneId,
        name: definition.name,
        count: group.length,
        share: Math.round((group.length / Math.max(1, positioned.length)) * 100),
        note: `${group.length} positioned deaths across ${gamesAffected} games; ${likelyGanks} likely ganks and ${caught} caught deaths. Peak: ${peak}.`,
        action: definition.action,
        confidence: `${confidenceLabel(confidence)} confidence`,
        confidenceTone: confidence,
      };
    })
    .sort((left, right) => right.count - left.count)
    .slice(0, 6);
  const visibleZoneIds = new Set(zones.map((zone) => zone.id));
  const points = positioned
    .filter((death) => visibleZoneIds.has(death.zoneId))
    .slice(0, 80)
    .map((death) => ({
      id: death.record.id,
      x: round(clamp((death.position.x / MAP_SIZE) * 100, 2, 98), 1),
      y: round(
        clamp((1 - death.position.y / MAP_SIZE) * 100, 2, 98),
        1,
      ),
      time: formatClock(death.record.minute),
      zone: death.zoneId,
      kind: death.kind,
    }));
  const likelyGanks = deaths.filter((death) => death.likelyGank);
  const bucketCounts = GANK_BUCKETS.map((bucket) => ({
    ...bucket,
    deaths: likelyGanks.filter(
      (death) =>
        death.record.minute >= bucket.start && death.record.minute < bucket.end,
    ).length,
  }));
  const maxDeaths = Math.max(0, ...bucketCounts.map((bucket) => bucket.deaths));
  const gankWindows = bucketCounts.map((bucket) => ({
    label: bucket.label,
    deaths: bucket.deaths,
    pressure: maxDeaths ? Math.round((bucket.deaths / maxDeaths) * 100) : 0,
  }));
  const peakBucket = maxDeaths
    ? bucketCounts.find((bucket) => bucket.deaths === maxDeaths)
    : undefined;
  const peakGankWindow = peakBucket
    ? {
        label: peakBucket.label,
        deaths: peakBucket.deaths,
        startLabel: `${peakBucket.start}:00`,
      }
    : null;

  return { zones, points, gankWindows, peakGankWindow };
}

function buildFocusOptions(
  analysis: ReturnType<typeof analyzeDashboard>,
  spatial: ReturnType<typeof buildSpatialEvidence>,
  matches: StoredRiotMatch[],
) {
  const options: DashboardViewModel["focusOptions"] = [];
  const deathPattern = analysis.deathPatterns[0];
  if (deathPattern) {
    options.push({
      title: deathPattern.label,
      target: deathPattern.nextGameGoal,
      reason: deathPattern.evidence,
      metric: `${Math.round(deathPattern.shareOfDeaths * 100)}%`,
      metricLabel: "of recorded deaths",
    });
  }
  if (spatial.peakGankWindow) {
    options.push({
      title: `Respect the ${spatial.peakGankWindow.label} minute window`,
      target: "Track the enemy jungler and choose your safe side before the window opens.",
      reason: `${spatial.peakGankWindow.deaths} likely gank deaths clustered in this window.`,
      metric: String(spatial.peakGankWindow.deaths),
      metricLabel: "likely gank deaths",
    });
  }
  const primaryRole = analysis.roles[0]?.role;
  const primaryMatches = matches.filter((match) => match.role === primaryRole);
  if (primaryMatches.length) {
    const csFloor = Math.max(
      1,
      Math.round(
        average(primaryMatches.map((match) => match.record.csPerMinute)) * 9,
      ),
    );
    options.push({
      title: "Protect your 10-minute CS floor",
      target: `Reach at least ${csFloor} CS at 10 minutes in four of the next five games.`,
      reason: "A stable farm floor keeps the review focused on repeatable lane process.",
      metric: String(csFloor),
      metricLabel: "10-minute CS floor",
    });
  }
  if (options.length === 0) {
    options.push({
      title: "Hold one five-game plan",
      target: analysis.climbPlan.nextBlockGoal,
      reason: analysis.climbPlan.evidenceNote,
      metric: "5",
      metricLabel: "games before review",
    });
  }
  return options.slice(0, 3);
}

function buildPatternCallout(
  spatial: ReturnType<typeof buildSpatialEvidence>,
  deathPattern: ReturnType<typeof analyzeDashboard>["deathPatterns"][number] | undefined,
) {
  const zone = spatial.zones[0];
  if (zone) {
    return {
      title: `${zone.name} is your most repeated positioned-death zone.`,
      description: zone.note,
      metric: `${zone.share}%`,
      metricLabel: "of positioned deaths",
    };
  }
  if (deathPattern) {
    return {
      title: deathPattern.label,
      description: deathPattern.evidence,
      metric: `${Math.round(deathPattern.shareOfDeaths * 100)}%`,
      metricLabel: "of recorded deaths",
    };
  }
  return null;
}

function buildPlayer(result: RiotSyncResult): DashboardViewModel["player"] {
  const ranked = result.account.rankedSolo;
  return {
    riotId: `${result.account.gameName}#${result.account.tagLine}`,
    displayName: result.account.gameName,
    region: result.routing.platform.toUpperCase(),
    rank: ranked
      ? {
          label: `${titleCase(ranked.tier)} ${ranked.rank}`,
          emblem: `${ranked.tier.charAt(0).toUpperCase()}${romanToNumber(ranked.rank)}`,
          leaguePoints: ranked.leaguePoints,
          wins: ranked.wins,
          losses: ranked.losses,
        }
      : undefined,
  };
}

function toParticipant(raw: JsonRecord): ParticipantEvidence | null {
  const participantId = finiteNumber(raw.participantId);
  const teamId = finiteNumber(raw.teamId);
  if (participantId === null || teamId === null) return null;
  const champion = championDisplayName(nonEmptyString(raw.championName) ?? "Unknown");
  return {
    raw,
    participantId,
    puuid: nonEmptyString(raw.puuid),
    teamId,
    champion,
    championSlug: championSlug(champion),
    role: toRole(raw.teamPosition) ?? toRole(raw.individualPosition),
    won: raw.win === true,
    kills: finiteNumber(raw.kills) ?? 0,
    deaths: finiteNumber(raw.deaths) ?? 0,
    assists: finiteNumber(raw.assists) ?? 0,
    cs:
      (finiteNumber(raw.totalMinionsKilled) ?? 0) +
      (finiteNumber(raw.neutralMinionsKilled) ?? 0),
    visionScore: finiteNumber(raw.visionScore) ?? 0,
  };
}

export function toRole(value: unknown): Role | null {
  const role = typeof value === "string" ? value.toUpperCase() : "";
  if (role === "TOP") return "TOP";
  if (role === "JUNGLE") return "JUNGLE";
  if (role === "MIDDLE" || role === "MID") return "MID";
  if (role === "BOTTOM" || role === "BOT" || role === "ADC") return "BOTTOM";
  if (role === "UTILITY" || role === "SUPPORT") return "SUPPORT";
  return null;
}

function toTimelineFrame(raw: JsonRecord): TimelineFrame | null {
  const timestamp = finiteNumber(raw.timestamp);
  const participantFrames = asRecord(raw.participantFrames);
  if (timestamp === null || !participantFrames) return null;
  return {
    timestamp,
    participantFrames,
    events: recordArray(raw.events),
  };
}

function checkpointFrame(frames: TimelineFrame[], target: number) {
  const frame = frames.reduce<TimelineFrame | null>((closest, candidate) => {
    if (!closest) return candidate;
    const candidateDistance = Math.abs(candidate.timestamp - target);
    const closestDistance = Math.abs(closest.timestamp - target);
    if (candidateDistance < closestDistance) return candidate;
    if (
      candidateDistance === closestDistance &&
      candidate.timestamp <= target &&
      closest.timestamp > target
    ) {
      return candidate;
    }
    return closest;
  }, null);
  return frame && Math.abs(target - frame.timestamp) <= 90_000
    ? frame
    : null;
}

function frameAtOrBefore(frames: TimelineFrame[], timestamp: number) {
  let found: TimelineFrame | null = null;
  for (const frame of frames) {
    if (frame.timestamp > timestamp) break;
    found = frame;
  }
  return found;
}

function participantFrame(frame: TimelineFrame, participantId: number) {
  return asRecord(frame.participantFrames[String(participantId)]);
}

function statDifference(
  playerFrame: JsonRecord | null | undefined,
  opponentFrame: JsonRecord | null | undefined,
  key: "totalGold" | "xp",
) {
  const playerValue = finiteNumber(playerFrame?.[key]);
  const opponentValue = finiteNumber(opponentFrame?.[key]);
  return playerValue === null || opponentValue === null
    ? null
    : playerValue - opponentValue;
}

function countNearbyAllies(
  frame: TimelineFrame,
  deathPosition: MapPosition,
  player: ParticipantEvidence,
  participantById: Map<number, ParticipantEvidence>,
  radius: number,
) {
  let count = 0;
  for (const [participantId, participant] of participantById) {
    if (
      participantId === player.participantId ||
      participant.teamId !== player.teamId
    ) {
      continue;
    }
    const allyFrame = participantFrame(frame, participantId);
    const allyPosition = readPosition(allyFrame?.position);
    if (allyPosition && distance(allyPosition, deathPosition) <= radius) count += 1;
  }
  return count;
}

function inferLikelyGank(
  playerRole: Role,
  minute: number,
  involvedEnemies: ParticipantEvidence[],
) {
  if (playerRole === "JUNGLE" || minute >= 15) return false;
  if (involvedEnemies.some((participant) => participant.role === "JUNGLE")) {
    return true;
  }
  const expectedRoles =
    playerRole === "BOTTOM" || playerRole === "SUPPORT"
      ? new Set<Role>(["BOTTOM", "SUPPORT"])
      : new Set<Role>([playerRole]);
  return (
    involvedEnemies.length >= 2 &&
    involvedEnemies.some(
      (participant) =>
        participant.role !== null && !expectedRoles.has(participant.role),
    )
  );
}

function wasTraded(options: {
  deathEvent: JsonRecord;
  events: JsonRecord[];
  playerTeamId: number;
  participantById: Map<number, ParticipantEvidence>;
}) {
  const { deathEvent, events, playerTeamId, participantById } = options;
  const timestamp = eventTimestamp(deathEvent);
  const deathPosition = readPosition(deathEvent.position);
  return events.some((event) => {
    const delta = eventTimestamp(event) - timestamp;
    if (delta <= 0 || delta > 10_000 || event.type !== "CHAMPION_KILL") {
      return false;
    }
    const victim = participantById.get(finiteNumber(event.victimId) ?? -1);
    const killerTeam = eventTeamId(event, participantById);
    if (!victim || victim.teamId === playerTeamId || killerTeam !== playerTeamId) {
      return false;
    }
    const tradePosition = readPosition(event.position);
    return (
      !deathPosition ||
      !tradePosition ||
      distance(deathPosition, tradePosition) <= 2_500
    );
  });
}

function isMajorObjective(event: JsonRecord) {
  return (
    event.type === "ELITE_MONSTER_KILL" &&
    MAJOR_OBJECTIVES.has(nonEmptyString(event.monsterType) ?? "")
  );
}

function eventTeamId(
  event: JsonRecord,
  participantById: Map<number, ParticipantEvidence>,
) {
  const direct = finiteNumber(event.killerTeamId);
  if (direct !== null) return direct;
  return participantById.get(finiteNumber(event.killerId) ?? -1)?.teamId ?? null;
}

function eventIncludesPlayer(event: JsonRecord, participantId: number) {
  return (
    finiteNumber(event.killerId) === participantId ||
    numberArray(event.assistingParticipantIds).includes(participantId)
  );
}

function firstVictimTimestamp(events: JsonRecord[], participantId: number) {
  const event = events.find(
    (candidate) =>
      candidate.type === "CHAMPION_KILL" &&
      finiteNumber(candidate.victimId) === participantId,
  );
  return event ? eventTimestamp(event) : null;
}

function readPosition(value: unknown): MapPosition | null {
  const record = asRecord(value);
  const x = finiteNumber(record?.x);
  const y = finiteNumber(record?.y);
  if (
    x === null ||
    y === null ||
    (x === 0 && y === 0) ||
    x < 0 ||
    y < 0 ||
    x > 16_000 ||
    y > 16_000
  ) {
    return null;
  }
  return { x, y };
}

export function canonicalizePosition(position: MapPosition, teamId: number) {
  return teamId === 200
    ? { x: MAP_SIZE - position.y, y: MAP_SIZE - position.x }
    : position;
}

export function classifyZone(position: MapPosition) {
  const { x, y } = position;
  const central = x > 2_500 && x < 12_500 && y > 2_500 && y < 12_500;
  if (central && Math.abs(x - y) < 1_100) return "mid-lane";
  if (central && Math.abs(x + y - MAP_SIZE) < 1_700) {
    return y > x ? "top-river" : "bot-river";
  }
  if (y > 10_800 && x < 7_200) return "top-lane";
  if (x > 10_800 && y < 7_200) return "bot-lane";
  return x + y < MAP_SIZE ? "own-jungle" : "enemy-jungle";
}

function eventTimestamp(event: JsonRecord) {
  return finiteNumber(event.timestamp) ?? 0;
}

function earlyDeathRateByChampion(matches: StoredRiotMatch[]) {
  const result = new Map<string, number | null>();
  for (const group of grouped(matches, (match) => championKey(match.role, match.champion))) {
    const timingMatches = group.filter((match) => match.timelineAvailable);
    result.set(
      championKey(group[0].role, group[0].champion),
      timingMatches.length > 0
        ? timingMatches.filter((match) => match.record.deathsBefore10 > 0)
            .length / timingMatches.length
        : null,
    );
  }
  return result;
}

function grouped<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const itemKey = key(item);
    const group = groups.get(itemKey);
    if (group) group.push(item);
    else groups.set(itemKey, [item]);
  }
  return Array.from(groups.values());
}

function trendFor(matches: StoredRiotMatch[]): TrendDirection {
  if (matches.length < 6) return "steady";
  const split = Math.floor(matches.length / 2);
  const recent = matches.slice(0, split);
  const older = matches.slice(split);
  const useDeaths = matches.every((match) => match.timelineAvailable);
  const recentScore = average(
    recent.map(
      (match) =>
        (match.record.won ? 1 : 0) - (useDeaths ? match.record.deathsBefore10 * 0.12 : 0),
    ),
  );
  const olderScore = average(
    older.map(
      (match) =>
        (match.record.won ? 1 : 0) - (useDeaths ? match.record.deathsBefore10 * 0.12 : 0),
    ),
  );
  if (recentScore - olderScore >= 0.12) return "improving";
  if (olderScore - recentScore >= 0.12) return "declining";
  return "steady";
}

function championKey(role: Role, champion: string) {
  return `${role}:${champion}`;
}

function matchupKey(role: Role, champion: string, opponent: string) {
  return `${role}:${champion}:${opponent}`;
}

function signatureForRole(role: Role) {
  const labels: Record<Role, string> = {
    TOP: "side-lane sample",
    JUNGLE: "pathing and objective sample",
    MID: "lane-and-roam sample",
    BOTTOM: "farm-and-positioning sample",
    SUPPORT: "vision-and-roam sample",
  };
  return labels[role];
}

function roleName(role: Role) {
  if (role === "BOTTOM") return "Bot";
  return role.charAt(0) + role.slice(1).toLowerCase();
}

function roleShortCode(role: Role) {
  const codes: Record<Role, string> = {
    TOP: "T",
    JUNGLE: "J",
    MID: "M",
    BOTTOM: "B",
    SUPPORT: "S",
  };
  return codes[role];
}

function confidenceLabel(value: Confidence) {
  if (value === "high") return "High" as const;
  if (value === "medium") return "Medium" as const;
  return "Learning" as const;
}

function threatLabel(level: string, confidence: number) {
  if (confidence < 35) return "Low evidence";
  if (level === "severe") return "Review first";
  if (level === "high") return "Watch";
  if (level === "moderate") return "Developing";
  return "Stable";
}

function championDisplayName(value: string) {
  return value === "MonkeyKing" ? "Wukong" : value;
}

function championSlug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function championColor(champion: string) {
  let hash = 0;
  for (const character of champion) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return CHAMPION_COLORS[Math.abs(hash) % CHAMPION_COLORS.length];
}

function peakThreeMinuteWindow(minutes: number[]) {
  if (minutes.length === 0) return "no repeated window";
  const counts = new Map<number, number>();
  for (const minute of minutes) {
    const start = Math.floor(minute / 3) * 3;
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  const [start] = Array.from(counts.entries()).sort(
    (left, right) => right[1] - left[1] || left[0] - right[0],
  )[0];
  return `${start}:00–${start + 3}:00`;
}

function emptyGankWindows() {
  return GANK_BUCKETS.map((bucket) => ({
    label: bucket.label,
    deaths: 0,
    pressure: 0,
  }));
}

function formatClock(minute: number) {
  const totalSeconds = Math.max(0, Math.round(minute * 60));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatDuration(minutes: number) {
  return formatClock(minutes);
}

function formatSigned(value: number) {
  return value >= 0 ? `+${Math.round(value)}` : String(Math.round(value));
}

function normalizeDurationSeconds(value: unknown) {
  const duration = finiteNumber(value) ?? 0;
  return duration > 100_000 ? duration / 1_000 : duration;
}

function romanToNumber(value: string) {
  const ranks: Record<string, string> = {
    I: "1",
    II: "2",
    III: "3",
    IV: "4",
  };
  return ranks[value.toUpperCase()] ?? "";
}

function titleCase(value: string) {
  const lower = value.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function uniqueNumbers(values: Array<number | null>) {
  return Array.from(
    new Set(values.filter((value): value is number => value !== null)),
  );
}

function numberArray(value: unknown) {
  return Array.isArray(value)
    ? value
        .map(finiteNumber)
        .filter((item): item is number => item !== null)
    : [];
}

function recordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value)
    ? value.filter((item): item is JsonRecord => asRecord(item) !== null)
    : [];
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function nonEmptyString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function roundNullable(value: number | null, scale = 1) {
  return value === null ? null : Math.round(value * scale);
}

function averageEvidence(values: number[]) {
  return values.length ? average(values) : null;
}

function average(values: number[]) {
  return values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function distance(left: MapPosition, right: MapPosition) {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function sigmoid(value: number) {
  return 1 / (1 + Math.exp(-value));
}

function round(value: number, digits = 0) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}
