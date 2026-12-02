import type {
  ChampionConfidence,
  ChampionSample,
  ConfidenceTier,
  DashboardAnalysis,
  DashboardInput,
  DeathEvent,
  DeathPatternKey,
  DeathPatternSummary,
  MatchupSample,
  MatchupThreat,
  RoleAnalysis,
  RoleSample,
  ThreatLevel,
} from "./types";

const CHAMPION_PRIOR_GAMES = 10;
const ROLE_PRIOR_GAMES = 12;
const MATCHUP_PRIOR_GAMES = 8;
const CREDIBLE_Z_80 = 1.2816;

const clamp = (value: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, value));

const round = (value: number, digits = 0) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

const rate = (wins: number, games: number) =>
  games > 0 ? clamp(wins / games) : 0;

const percent = (value: number) => `${round(value * 100, 1)}%`;

/** Renormalize weights over observed evidence only. */
const weightedEvidence = (parts: Array<[number, number | null]>): number | null => {
  let weighted = 0;
  let weight = 0;
  for (const [componentWeight, value] of parts) {
    if (value === null) continue;
    weighted += componentWeight * value;
    weight += componentWeight;
  }
  return weight ? weighted / weight : null;
};

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

const posteriorRate = (
  wins: number,
  games: number,
  priorRate: number,
  priorGames: number,
) =>
  (clamp(wins, 0, games) + clamp(priorRate) * priorGames) /
  Math.max(1, games + priorGames);

const sampleConfidence = (games: number, scale: number) =>
  round(100 * (1 - Math.exp(-Math.max(0, games) / scale)));

const confidenceTier = (confidence: number): ConfidenceTier => {
  if (confidence >= 82) return "high";
  if (confidence >= 55) return "medium";
  return "low";
};

const credibleInterval80 = (mean: number, effectiveGames: number) => {
  const standardError = Math.sqrt(
    (mean * (1 - mean)) / Math.max(2, effectiveGames + 1),
  );

  return {
    low: clamp(mean - CREDIBLE_Z_80 * standardError),
    high: clamp(mean + CREDIBLE_Z_80 * standardError),
  };
};

/**
 * Scores a champion without overreacting to a hot three-game streak.
 * The result is centered on the player's role win rate with a ten-game prior.
 */
export function calculateChampionConfidence(
  sample: ChampionSample,
  roleBaselineWinRate = 0.5,
): ChampionConfidence {
  const rawWinRate = rate(sample.wins, sample.games);
  const posteriorWinRate = posteriorRate(
    sample.wins,
    sample.games,
    roleBaselineWinRate,
    CHAMPION_PRIOR_GAMES,
  );
  const recentPosteriorWinRate = posteriorRate(
    sample.recentWins,
    sample.recentGames,
    posteriorWinRate,
    6,
  );
  const interval = credibleInterval80(
    posteriorWinRate,
    sample.games + CHAMPION_PRIOR_GAMES,
  );
  const confidence = sampleConfidence(sample.games, 12);
  const laneScore = sample.averageGoldDiffAt10 === null ? null : sigmoid(sample.averageGoldDiffAt10 / 240);
  const stabilityScore = sample.laneCollapseRate === null ? null : 1 - clamp(sample.laneCollapseRate);
  const uncertaintyPenalty = (1 - confidence / 100) * 7;
  const recommendationScore = clamp(
    weightedEvidence([[0.5, posteriorWinRate], [0.2, recentPosteriorWinRate],
      [0.18, laneScore], [0.12, stabilityScore]])! *
      100 -
      uncertaintyPenalty,
    0,
    100,
  );

  const lanePhrase = sample.averageGoldDiffAt10 === null
    ? "lane checkpoint unavailable"
    : sample.averageGoldDiffAt10 >= 0
      ? `+${round(sample.averageGoldDiffAt10)}g at 10`
      : `${round(sample.averageGoldDiffAt10)}g at 10`;
  const caveat = confidence < 55 ? "; sample is still provisional" : "";

  return {
    champion: sample.champion,
    championSlug: sample.championSlug,
    role: sample.role,
    games: sample.games,
    rawWinRate,
    posteriorWinRate,
    credibleLow: interval.low,
    credibleHigh: interval.high,
    sampleConfidence: confidence,
    confidenceTier: confidenceTier(confidence),
    laneScore: laneScore === null ? null : round(laneScore * 100),
    stabilityScore: stabilityScore === null ? null : round(stabilityScore * 100),
    recommendationScore: round(recommendationScore),
    trend: sample.trend,
    reason: `${percent(rawWinRate)} over ${sample.games} games, ${lanePhrase}${caveat}`,
  };
}

export function calculateRoleConfidence(
  sample: RoleSample,
  overallBaselineWinRate = 0.5,
): RoleAnalysis {
  const rawWinRate = rate(sample.wins, sample.games);
  const posteriorWinRate = posteriorRate(
    sample.wins,
    sample.games,
    overallBaselineWinRate,
    ROLE_PRIOR_GAMES,
  );
  const recentPosteriorWinRate = posteriorRate(
    sample.recentWins,
    sample.recentGames,
    posteriorWinRate,
    8,
  );
  const confidence = sampleConfidence(sample.games, 16);
  const normalizedProcess = sample.processScore === null ? null : clamp(sample.processScore / 100);
  const uncertaintyPenalty = (1 - confidence / 100) * 8;
  const recommendationScore = clamp(
    weightedEvidence([[0.55, posteriorWinRate], [0.2, recentPosteriorWinRate],
      [0.25, normalizedProcess]])! *
      100 -
      uncertaintyPenalty,
    0,
    100,
  );

  return {
    role: sample.role,
    games: sample.games,
    rawWinRate,
    posteriorWinRate,
    sampleConfidence: confidence,
    confidenceTier: confidenceTier(confidence),
    processScore: sample.processScore === null ? null : round(sample.processScore),
    recommendationScore: round(recommendationScore),
    trend: sample.trend,
    designation: "Off-role",
  };
}

const threatLevel = (score: number): ThreatLevel => {
  if (score >= 72) return "severe";
  if (score >= 58) return "high";
  if (score >= 42) return "moderate";
  return "low";
};

/**
 * Measures a player's personal difficulty into an opponent. It deliberately
 * avoids presenting the output as a universal counter-pick statistic.
 */
export function calculateMatchupThreat(
  sample: MatchupSample,
  championBaselineWinRate = 0.5,
): MatchupThreat {
  const rawWinRate = rate(sample.wins, sample.games);
  const posteriorWinRate = posteriorRate(
    sample.wins,
    sample.games,
    championBaselineWinRate,
    MATCHUP_PRIOR_GAMES,
  );
  const confidence = sampleConfidence(sample.games, 7);
  const goldPressure = sample.averageGoldDiffAt10 === null ? null : sigmoid(-sample.averageGoldDiffAt10 / 220);
  const firstDeathPressure = sample.firstDeathRate === null ? null : clamp(sample.firstDeathRate / 0.55);
  const lanePressure =
    weightedEvidence([[0.65, goldPressure], [0.35, firstDeathPressure]]);
  const lossRisk = 1 - posteriorWinRate;
  const rawThreat =
    weightedEvidence([[0.5, lossRisk], [0.2275, goldPressure], [0.2725, firstDeathPressure]])!;
  const evidenceDiscount = 0.75 + 0.25 * (confidence / 100);
  const score = clamp(rawThreat * evidenceDiscount) * 100;

  const diagnosis =
    (sample.averageGoldDiffAt10 !== null && sample.averageGoldDiffAt10 <= -200) ||
    (sample.firstDeathRate !== null && sample.firstDeathRate >= 0.4)
      ? "early-lane pressure"
      : sample.averageGoldDiffAt10 !== null && sample.averageGoldDiffAt10 >= 0 &&
          posteriorWinRate < championBaselineWinRate - 0.05
        ? "post-lane conversion"
        : "mixed evidence";
  const goldText = sample.averageGoldDiffAt10 === null
    ? "unavailable lane gold"
    : sample.averageGoldDiffAt10 >= 0
      ? `+${round(sample.averageGoldDiffAt10)}g`
      : `${round(sample.averageGoldDiffAt10)}g`;

  return {
    playerChampion: sample.playerChampion,
    playerChampionSlug: sample.playerChampionSlug,
    opponentChampion: sample.opponentChampion,
    opponentChampionSlug: sample.opponentChampionSlug,
    role: sample.role,
    games: sample.games,
    rawWinRate,
    posteriorWinRate,
    sampleConfidence: confidence,
    threatScore: round(score),
    threatLevel: threatLevel(score),
    lanePressureScore: lanePressure === null ? null : round(lanePressure * 100),
    diagnosis,
    evidence: `${sample.wins}-${sample.games - sample.wins} record and ${goldText} average at 10 across ${sample.games} games`,
  };
}

interface PatternDefinition {
  key: DeathPatternKey;
  label: string;
  impact: number;
  matches: (event: DeathEvent) => boolean;
  goal: string;
}

const deathPatternDefinitions: PatternDefinition[] = [
  {
    key: "early-lane",
    label: "Early lane deaths",
    impact: 1.05,
    matches: (event) =>
      event.minute < 10 || event.contexts.includes("early-lane"),
    goal: "Finish the next five lane phases with no more than one death before 10:00 total.",
  },
  {
    key: "pre-objective",
    label: "Deaths before objectives",
    impact: 1.25,
    matches: (event) =>
      event.contexts.includes("pre-objective") ||
      (event.secondsBeforeEnemyObjective !== undefined &&
        event.secondsBeforeEnemyObjective <= 75),
    goal: "Take zero deaths in the 75-second setup window before the next five neutral objectives.",
  },
  {
    key: "untraded",
    label: "Untraded deaths",
    impact: 0.95,
    matches: (event) =>
      event.contexts.includes("untraded") || !event.tradedWithin10Seconds,
    goal: "Keep untraded deaths to one or fewer per game for the next five games.",
  },
  {
    key: "isolated",
    label: "Isolated mid-game deaths",
    impact: 0.9,
    matches: (event) =>
      event.minute >= 15 &&
      (event.contexts.includes("isolated") || event.nearbyAllies === 0),
    goal: "After 15:00, avoid crossing river alone without a visible teammate or a known escape route.",
  },
  {
    key: "shutdown",
    label: "Lead-giving deaths",
    impact: 1.15,
    matches: (event) =>
      event.goldState === "ahead" && event.bountyGold >= 300,
    goal: "When carrying a bounty, take no isolated fight before your team establishes vision.",
  },
];

const patternEvidence = (
  definition: PatternDefinition,
  events: DeathEvent[],
  totalDeaths: number,
) => {
  const games = new Set(events.map((event) => event.matchId)).size;

  if (definition.key === "pre-objective") {
    const timedEvents = events.filter(
      (event) => event.secondsBeforeEnemyObjective !== undefined,
    );
    const averageSeconds = timedEvents.length
      ? round(
          timedEvents.reduce(
            (sum, event) => sum + (event.secondsBeforeEnemyObjective ?? 0),
            0,
          ) / timedEvents.length,
        )
      : undefined;
    return `${events.length} deaths across ${games} games landed in objective setup${averageSeconds ? `, ${averageSeconds}s before the enemy objective on average` : ""}.`;
  }

  if (definition.key === "shutdown") {
    const bounty = events.reduce((sum, event) => sum + event.bountyGold, 0);
    return `${events.length} deaths while ahead handed over ${bounty}g in recorded bounties.`;
  }

  return `${events.length} of ${totalDeaths} recorded deaths (${percent(events.length / totalDeaths)}) appeared across ${games} games.`;
};

/** Builds recurring, measurable coaching themes from timeline-derived deaths. */
export function summarizeDeathPatterns(
  deathEvents: DeathEvent[],
): DeathPatternSummary[] {
  const uniqueEvents = Array.from(
    new Map(deathEvents.map((event) => [event.id, event])).values(),
  );
  if (uniqueEvents.length === 0) return [];

  const latestTimestamp = Math.max(
    ...uniqueEvents.map((event) => Date.parse(event.occurredAt)),
  );

  return deathPatternDefinitions
    .map((definition): DeathPatternSummary | undefined => {
      const matchingEvents = uniqueEvents.filter(definition.matches);
      if (matchingEvents.length === 0) return undefined;

      const gamesAffected = new Set(
        matchingEvents.map((event) => event.matchId),
      ).size;
      const recentWeightedCount = matchingEvents.reduce((sum, event) => {
        const daysOld = Math.max(
          0,
          (latestTimestamp - Date.parse(event.occurredAt)) / 86_400_000,
        );
        return sum + 2 ** (-daysOld / 14);
      }, 0);
      const recurrence = 1 - Math.exp(-recentWeightedCount / 3.25);
      const breadth = 0.65 + 0.35 * (1 - Math.exp(-gamesAffected / 3));
      const priorityScore = clamp(
        recurrence * breadth * definition.impact,
      ) * 100;
      const severity =
        priorityScore >= 70
          ? "urgent"
          : priorityScore >= 42
            ? "focus"
            : "watch";

      return {
        key: definition.key,
        label: definition.label,
        count: matchingEvents.length,
        gamesAffected,
        shareOfDeaths: matchingEvents.length / uniqueEvents.length,
        recentWeightedCount: round(recentWeightedCount, 1),
        priorityScore: round(priorityScore),
        severity,
        evidence: patternEvidence(
          definition,
          matchingEvents,
          uniqueEvents.length,
        ),
        nextGameGoal: definition.goal,
      };
    })
    .filter((pattern): pattern is DeathPatternSummary => pattern !== undefined)
    .sort((left, right) => right.priorityScore - left.priorityScore);
}

/** Produces the complete, UI-ready view model from raw aggregate evidence. */
export function analyzeDashboard(input: DashboardInput): DashboardAnalysis {
  if (input.roleSamples.length === 0) {
    throw new Error("analyzeDashboard requires at least one role sample");
  }

  const totalRoleGames = input.roleSamples.reduce(
    (sum, role) => sum + role.games,
    0,
  );
  const totalRoleWins = input.roleSamples.reduce(
    (sum, role) => sum + role.wins,
    0,
  );
  const overallBaseline = totalRoleGames > 0 ? rate(totalRoleWins, totalRoleGames) : 0.5;

  const roles = input.roleSamples
    .map((sample) => calculateRoleConfidence(sample, overallBaseline))
    .sort(
      (left, right) =>
        right.recommendationScore - left.recommendationScore,
    )
    .map((role, index): RoleAnalysis => ({
      ...role,
      designation:
        index === 0 ? "Primary" : index === 1 ? "Secondary" : "Off-role",
    }));

  const roleBaselineByRole = new Map(
    input.roleSamples.map((sample) => [
      sample.role,
      posteriorRate(
        sample.wins,
        sample.games,
        overallBaseline,
        ROLE_PRIOR_GAMES,
      ),
    ]),
  );
  const champions = input.championSamples
    .map((sample) =>
      calculateChampionConfidence(
        sample,
        roleBaselineByRole.get(sample.role) ?? overallBaseline,
      ),
    )
    .sort(
      (left, right) =>
        right.recommendationScore - left.recommendationScore,
    );

  const championBaselineByName = new Map(
    champions.map((champion) => [
      `${champion.role}:${champion.champion}`,
      champion.posteriorWinRate,
    ]),
  );
  const matchups = input.matchupSamples
    .map((sample) =>
      calculateMatchupThreat(
        sample,
        championBaselineByName.get(
          `${sample.role}:${sample.playerChampion}`,
        ) ??
          roleBaselineByRole.get(sample.role) ??
          overallBaseline,
      ),
    )
    .sort((left, right) => right.threatScore - left.threatScore);

  const deathPatterns = summarizeDeathPatterns(input.deathEvents);
  const primaryRole = roles[0];
  const secondaryRole = roles[1];
  const primaryRoleChampions = champions.filter(
    (champion) => champion.role === primaryRole.role,
  );
  const championPool = (
    primaryRoleChampions.length >= 2 ? primaryRoleChampions : champions
  ).slice(0, 3);
  const matchupWatchlist = matchups
    .filter((matchup) => matchup.threatLevel !== "low")
    .slice(0, 3);
  const primaryDeathPattern = deathPatterns[0];
  const primaryRoleName =
    primaryRole.role === "BOTTOM"
      ? "Bot"
      : primaryRole.role.charAt(0) + primaryRole.role.slice(1).toLowerCase();

  return {
    champions,
    roles,
    matchups,
    deathPatterns,
    climbPlan: {
      primaryRole,
      secondaryRole,
      championPool,
      matchupWatchlist,
      primaryDeathPattern,
      headline: `${primaryRoleName} is the clearest climb path: ${percent(primaryRole.posteriorWinRate)} confidence-adjusted win rate across ${primaryRole.games} games.`,
      nextBlockGoal:
        primaryDeathPattern?.nextGameGoal ??
        "Play a five-game block on the recommended pool before changing the plan.",
      evidenceNote:
        "Win rates are shrunk toward personal role baselines; matchup labels describe this player's history, not universal counters.",
    },
  };
}

export type * from "./types";
