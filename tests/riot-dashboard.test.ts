import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRiotDashboard,
  canonicalizePosition,
  classifyZone,
  normalizeRiotMatches,
  RIOT_ANALYSIS_MATCH_LIMIT,
  toRole,
} from "../lib/riot-dashboard";
import {
  selectNewMatchIds,
  type RiotMatchDto,
  type RiotSyncResult,
  type RiotTimelineDto,
} from "../lib/riot-api";

const PLAYER_PUUID = "test-player-puuid";

test("maps Riot position names into the coaching role domain", () => {
  assert.equal(toRole("MIDDLE"), "MID");
  assert.equal(toRole("UTILITY"), "SUPPORT");
  assert.equal(toRole("ADC"), "BOTTOM");
  assert.equal(toRole("JUNGLE"), "JUNGLE");
  assert.equal(toRole("INVALID"), null);
});

test("classifies broad map zones deterministically", () => {
  assert.equal(classifyZone({ x: 7_000, y: 7_200 }), "mid-lane");
  assert.equal(classifyZone({ x: 4_500, y: 9_500 }), "top-river");
  assert.equal(classifyZone({ x: 11_500, y: 2_500 }), "bot-lane");
  assert.equal(classifyZone({ x: 2_000, y: 4_000 }), "own-jungle");
  const redTopLane = canonicalizePosition({ x: 3_000, y: 13_000 }, 200);
  assert.deepEqual(redTopLane, { x: 2_000, y: 12_000 });
  assert.equal(classifyZone(redTopLane), "top-lane");
  assert.deepEqual(canonicalizePosition({ x: 14_500, y: 14_500 }, 200), {
    x: 500,
    y: 500,
  });
});

test("does not count a missing timeline as a clean early game", () => {
  const result = fixtureSyncResult();
  const source = result.matches[0];
  result.matches.push({
    ...source,
    matchId: "NA1_TEST_NO_TIMELINE",
    timeline: null,
  });
  result.request.returnedMatches = 3;
  const dashboard = buildRiotDashboard(result);

  assert.equal(dashboard.matchCount, 3);
  assert.equal(dashboard.evidence.timelinesAvailable, 2);
  assert.equal(dashboard.evidence.laneCheckpoints, 2);
  assert.equal(dashboard.champions[0].games, 3);
  assert.equal(dashboard.champions[0].gold10, -100);
  assert.equal(dashboard.champions[0].earlyDeath, 50);
  assert.equal(dashboard.primaryThreat?.earlyDeath, 50);
});

test("turns details and timelines into compact live coaching evidence", () => {
  const result = fixtureSyncResult();
  const dashboard = buildRiotDashboard(result);

  assert.equal(dashboard.source, "riot");
  assert.equal(dashboard.matchCount, 2);
  assert.equal(dashboard.player.rank?.label, "Silver III");
  assert.deepEqual(dashboard.evidence, {
    analyzedMatches: 2,
    timelinesAvailable: 2,
    laneCheckpoints: 2,
    recordedDeaths: 2,
    positionedDeaths: 2,
    likelyGankDeaths: 1,
  });

  const ahri = dashboard.champions.find((champion) => champion.name === "Ahri");
  assert.ok(ahri);
  assert.equal(ahri.games, 2);
  assert.equal(ahri.winRate, 50);
  assert.equal(ahri.gold10, -100);
  assert.equal(ahri.earlyDeath, 50);

  assert.equal(dashboard.primaryRole?.name, "Mid");
  assert.equal(dashboard.primaryThreat?.name, "Fizz");
  assert.equal(dashboard.primaryThreat?.laneGold, -100);
  assert.equal(dashboard.primaryThreat?.earlyDeath, 50);
  assert.equal(dashboard.primaryThreat?.dangerPeak, "6:00");
  assert.equal(
    dashboard.gankWindows.find((window) => window.label === "6–9")?.deaths,
    1,
  );
  assert.equal(dashboard.deathPoints.length, 2);
  assert.ok(dashboard.focusOptions.length > 0);

  const serialized = JSON.stringify(dashboard);
  assert.doesNotMatch(
    serialized,
    /test-player-puuid|participantFrames|"matches"|"matchIds"|"puuid"|"timeline":/i,
  );
});

test("selects only missing match IDs within the per-sync fetch budget", () => {
  assert.deepEqual(
    selectNewMatchIds(
      ["NA1_5", "NA1_4", "NA1_3", "NA1_2", "NA1_1"],
      new Set(["NA1_4", "NA1_2"]),
      2,
    ),
    ["NA1_5", "NA1_3"],
  );
});

test("caps retained coaching context at the newest 100 matches", () => {
  const result = fixtureSyncResult();
  const template = normalizeRiotMatches(result)[0];
  const history = Array.from(
    { length: RIOT_ANALYSIS_MATCH_LIMIT + 5 },
    (_, index) => {
      const matchId = `NA1_HISTORY_${index}`;
      const playedAtMs = template.playedAtMs - index * 60_000;
      return {
        ...template,
        playedAtMs,
        record: {
          ...template.record,
          id: matchId,
          playedAt: new Date(playedAtMs).toISOString(),
        },
        deaths: template.deaths.map((death, deathIndex) => ({
          ...death,
          record: {
            ...death.record,
            id: `${matchId}:death:${deathIndex}`,
            matchId,
          },
        })),
      };
    },
  );

  const dashboard = buildRiotDashboard(result, history);
  assert.equal(dashboard.matchCount, RIOT_ANALYSIS_MATCH_LIMIT);
  assert.equal(dashboard.analysisMatches?.length, RIOT_ANALYSIS_MATCH_LIMIT);
  assert.equal(dashboard.evidence.analyzedMatches, RIOT_ANALYSIS_MATCH_LIMIT);
});

function fixtureSyncResult(): RiotSyncResult {
  const firstStart = Date.parse("2026-08-09T20:00:00Z");
  const secondStart = Date.parse("2026-08-10T20:00:00Z");
  return {
    provider: "riot-games",
    syncedAt: "2026-08-11T12:00:00Z",
    routing: { platform: "na1", region: "americas" },
    request: {
      queueId: 420,
      requestedCount: 2,
      returnedMatchIds: 2,
      returnedMatches: 2,
      knownMatches: 0,
      newMatchIds: 2,
    },
    account: {
      puuid: PLAYER_PUUID,
      gameName: "Vael014",
      tagLine: "NA1",
      rankedSolo: {
        tier: "SILVER",
        rank: "III",
        leaguePoints: 43,
        wins: 26,
        losses: 31,
      },
    },
    matchIds: ["NA1_TEST_2", "NA1_TEST_1"],
    matches: [
      syncedMatch({
        matchId: "NA1_TEST_2",
        start: secondStart,
        won: true,
        playerGold10: 3_600,
        opponentGold10: 3_400,
        playerXp10: 3_500,
        opponentXp10: 3_400,
        deathTimestamp: 1_020_000,
        lateTrade: true,
      }),
      syncedMatch({
        matchId: "NA1_TEST_1",
        start: firstStart,
        won: false,
        playerGold10: 3_000,
        opponentGold10: 3_400,
        playerXp10: 3_000,
        opponentXp10: 3_300,
        deathTimestamp: 450_000,
        enemyObjectiveTimestamp: 500_000,
      }),
    ],
    warnings: [],
  };
}

function syncedMatch(options: {
  matchId: string;
  start: number;
  won: boolean;
  playerGold10: number;
  opponentGold10: number;
  playerXp10: number;
  opponentXp10: number;
  deathTimestamp: number;
  enemyObjectiveTimestamp?: number;
  lateTrade?: boolean;
}) {
  const participants = fixtureParticipants(options.won);
  const detail: RiotMatchDto = {
    metadata: { matchId: options.matchId },
    info: {
      gameStartTimestamp: options.start,
      gameDuration: 1_800,
      gameVersion: "26.16.123.456",
      queueId: 420,
      participants,
    },
  };
  const deathEvent = {
    type: "CHAMPION_KILL",
    timestamp: options.deathTimestamp,
    killerId: options.deathTimestamp < 600_000 ? 7 : 6,
    victimId: 1,
    assistingParticipantIds: options.deathTimestamp < 600_000 ? [6] : [7],
    position: { x: 7_000, y: options.deathTimestamp < 600_000 ? 7_600 : 7_000 },
    bounty: 300,
    shutdownBounty: 0,
  };
  const events: Record<string, unknown>[] = [deathEvent];
  if (options.enemyObjectiveTimestamp) {
    events.push({
      type: "ELITE_MONSTER_KILL",
      timestamp: options.enemyObjectiveTimestamp,
      killerId: 7,
      killerTeamId: 200,
      monsterType: "DRAGON",
      position: { x: 9_800, y: 4_400 },
    });
  }
  if (options.lateTrade) {
    events.push({
      type: "CHAMPION_KILL",
      timestamp: options.deathTimestamp + 6_000,
      killerId: 2,
      victimId: 6,
      assistingParticipantIds: [3],
      position: { x: 7_100, y: 7_050 },
      bounty: 300,
      shutdownBounty: 0,
    });
  }
  const timeline: RiotTimelineDto = {
    info: {
      frames: [
        timelineFrame(0, 500, 500, 0, 0, []),
        timelineFrame(
          Math.min(options.deathTimestamp, 540_000),
          options.playerGold10 - 600,
          options.opponentGold10 - 300,
          options.playerXp10 - 500,
          options.opponentXp10 - 250,
          [],
        ),
        timelineFrame(
          600_018,
          options.playerGold10,
          options.opponentGold10,
          options.playerXp10,
          options.opponentXp10,
          events.filter((event) => Number(event.timestamp) <= 600_018),
        ),
        ...(options.deathTimestamp > 600_000
          ? [
              timelineFrame(
                options.deathTimestamp,
                7_800,
                7_600,
                8_000,
                7_900,
                events,
              ),
            ]
          : []),
      ],
    },
  };
  return { matchId: options.matchId, summary: null, detail, timeline };
}

function fixtureParticipants(won: boolean) {
  return [
    participant(1, 100, PLAYER_PUUID, "Ahri", "MIDDLE", won, 5, 1, 8),
    participant(2, 100, "ally-top", "Garen", "TOP", won, 3, 2, 4),
    participant(3, 100, "ally-jungle", "Vi", "JUNGLE", won, 4, 3, 7),
    participant(4, 100, "ally-bottom", "Jinx", "BOTTOM", won, 7, 2, 5),
    participant(5, 100, "ally-support", "Nautilus", "UTILITY", won, 1, 4, 12),
    participant(6, 200, "enemy-mid", "Fizz", "MIDDLE", !won, 6, 3, 4),
    participant(7, 200, "enemy-jungle", "LeeSin", "JUNGLE", !won, 5, 4, 6),
    participant(8, 200, "enemy-top", "Darius", "TOP", !won, 3, 4, 2),
    participant(9, 200, "enemy-bottom", "Caitlyn", "BOTTOM", !won, 5, 4, 3),
    participant(10, 200, "enemy-support", "Leona", "UTILITY", !won, 1, 5, 9),
  ];
}

function participant(
  participantId: number,
  teamId: number,
  puuid: string,
  championName: string,
  teamPosition: string,
  win: boolean,
  kills: number,
  deaths: number,
  assists: number,
) {
  return {
    participantId,
    teamId,
    puuid,
    championName,
    championId: participantId,
    teamPosition,
    win,
    kills,
    deaths,
    assists,
    totalMinionsKilled: teamPosition === "UTILITY" ? 20 : 180,
    neutralMinionsKilled: teamPosition === "JUNGLE" ? 120 : 0,
    goldEarned: 10_000,
    visionScore: teamPosition === "UTILITY" ? 40 : 18,
    totalDamageDealtToChampions: 18_000,
  };
}

function timelineFrame(
  timestamp: number,
  playerGold: number,
  opponentGold: number,
  playerXp: number,
  opponentXp: number,
  events: Record<string, unknown>[],
) {
  const participantFrames: Record<string, unknown> = {};
  for (let participantId = 1; participantId <= 10; participantId += 1) {
    participantFrames[String(participantId)] = {
      participantId,
      totalGold:
        participantId === 1
          ? playerGold
          : participantId === 6
            ? opponentGold
            : 3_200,
      xp:
        participantId === 1
          ? playerXp
          : participantId === 6
            ? opponentXp
            : 3_100,
      minionsKilled: participantId === 1 ? 70 : 60,
      jungleMinionsKilled: 0,
      position:
        participantId === 1
          ? { x: 7_000, y: 7_000 }
          : participantId === 2 || participantId === 3
            ? { x: 7_600 + participantId * 80, y: 7_100 }
            : participantId === 6 || participantId === 7
              ? { x: 7_100, y: 7_300 }
              : { x: 2_000 + participantId * 500, y: 2_000 },
    };
  }
  return { timestamp, participantFrames, events };
}

test("explorer rows preserve missing evidence and omit Riot identity fields", () => {
  const result = fixtureSyncResult();
  result.matches[0] = { ...result.matches[0], timeline: null };
  const dashboard = buildRiotDashboard(result);
  assert.equal(dashboard.analysisMatches?.length, 2);
  assert.ok(dashboard.analysisMatches?.some((row) => row.goldDiffAt10 === null && row.deathsBefore10 === null));
  assert.deepEqual(Object.keys(dashboard.analysisMatches![0]).sort(),
    ["playedAt", "champion", "role", "patch", "won", "goldDiffAt10", "deathsBefore10"].sort());
  assert.doesNotMatch(JSON.stringify(dashboard.analysisMatches), /test-player-puuid|puuid|participantFrames|matchId/);
});


import { analyzeDashboard, calculateChampionConfidence, calculateRoleConfidence, calculateMatchupThreat } from "../lib/climb-analytics";
import { demoDashboardInput, demoChampionSamples, demoRoleSamples, demoMatchupSamples } from "../lib/demo-data";

test("no timelines means unavailable card metrics rather than clean lane evidence", () => {
  const result = fixtureSyncResult();
  result.matches = result.matches.map((match) => ({ ...match, timeline: null }));
  const dashboard = buildRiotDashboard(result);
  assert.equal(dashboard.evidence.timelinesAvailable, 0);
  assert.ok(dashboard.champions.every((champion) => champion.gold10 === null && champion.earlyDeath === null));
  assert.equal(dashboard.primaryThreat?.laneGold, null);
  assert.equal(dashboard.primaryThreat?.earlyDeath, null);
  assert.ok(dashboard.matchups.every((matchup) => matchup.laneGold === null && matchup.earlyDeath === null));
  assert.doesNotMatch(JSON.stringify(dashboard), /NaN|Infinity/);
});

test("unavailable champion and role evidence is excluded from scoring weights", () => {
  const sample = { ...demoChampionSamples[0], games: 30, wins: 15, recentGames: 10, recentWins: 5,
    averageGoldDiffAt10: null, laneCollapseRate: null };
  const missing = calculateChampionConfidence(sample, .5);
  assert.equal(missing.laneScore, null);
  assert.equal(missing.stabilityScore, null);
  assert.equal(missing.recommendationScore, Math.round(50 - (1 - missing.sampleConfidence / 100) * 7));
  assert.match(missing.reason, /unavailable/);
  const observed = calculateChampionConfidence({ ...sample, averageGoldDiffAt10: 0, laneCollapseRate: 0 }, .5);
  assert.equal(observed.laneScore, 50);
  assert.equal(observed.stabilityScore, 100);
  assert.ok(observed.recommendationScore > missing.recommendationScore);
  const role = calculateRoleConfidence({ ...demoRoleSamples[0], games: 30, wins: 15, recentGames: 10, recentWins: 5, processScore: null }, .5);
  assert.equal(role.processScore, null);
  assert.equal(role.recommendationScore, Math.round(50 - (1 - role.sampleConfidence / 100) * 8));
  const threat = calculateMatchupThreat({ ...demoMatchupSamples[0], averageGoldDiffAt10: null, firstDeathRate: null }, .5);
  assert.equal(threat.lanePressureScore, null);
  assert.equal(threat.diagnosis, "mixed evidence");
  assert.ok(Number.isFinite(threat.threatScore));
});

test("a zero-win history keeps a zero empirical baseline", () => {
  const input = { ...demoDashboardInput,
    roleSamples: demoDashboardInput.roleSamples.map((sample) => ({ ...sample, wins: 0, recentWins: 0 })),
    championSamples: demoDashboardInput.championSamples.map((sample) => ({ ...sample, wins: 0, recentWins: 0 })),
    matchupSamples: [], deathEvents: [] };
  const dashboard = analyzeDashboard(input);
  assert.ok(dashboard.roles.every((role) => role.rawWinRate === 0 && role.posteriorWinRate === 0));
  assert.ok(dashboard.champions.every((champion) => champion.posteriorWinRate === 0));
});
