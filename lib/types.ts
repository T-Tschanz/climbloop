export type Role = "TOP" | "JUNGLE" | "MID" | "BOTTOM" | "SUPPORT";

export type TrendDirection = "improving" | "steady" | "declining";

export type ConfidenceTier = "low" | "medium" | "high";

export type ThreatLevel = "low" | "moderate" | "high" | "severe";

export type GoldState = "ahead" | "even" | "behind" | "unknown";

export type DeathContext =
  | "early-lane"
  | "pre-objective"
  | "untraded"
  | "isolated"
  | "teamfight"
  | "tower-dive";

export interface PlayerProfile {
  riotId: string;
  region: string;
  rank: string;
  leaguePoints: number;
  rankedWins: number;
  rankedLosses: number;
  avatarSeed: string;
}

export interface MatchRecord {
  id: string;
  playedAt: string;
  patch: string;
  queue: "RANKED_SOLO_5x5";
  champion: string;
  championSlug: string;
  opponentChampion: string;
  role: Role;
  won: boolean;
  durationMinutes: number;
  kills: number;
  deaths: number;
  assists: number;
  csPerMinute: number;
  goldDiffAt10: number;
  xpDiffAt10: number;
  deathsBefore10: number;
  killParticipation: number;
  objectiveParticipation: number;
  visionScore: number;
}

/** Aggregated over one champion in one role. */
export interface ChampionSample {
  champion: string;
  championSlug: string;
  role: Role;
  games: number;
  wins: number;
  recentGames: number;
  recentWins: number;
  averageKda: number;
  csPerMinute: number;
  averageGoldDiffAt10: number | null;
  averageXpDiffAt10: number | null;
  laneCollapseRate: number | null;
  trend: TrendDirection;
  signature: string;
}

/** Aggregated over all champions played in a role. */
export interface RoleSample {
  role: Role;
  games: number;
  wins: number;
  recentGames: number;
  recentWins: number;
  averageGoldDiffAt10: number | null;
  averageDeathsBefore10: number | null;
  processScore: number | null;
  trend: TrendDirection;
}

/** A personal matchup sample, not a global champion matchup claim. */
export interface MatchupSample {
  playerChampion: string;
  playerChampionSlug: string;
  opponentChampion: string;
  opponentChampionSlug: string;
  role: Role;
  games: number;
  wins: number;
  averageGoldDiffAt10: number | null;
  averageXpDiffAt10: number | null;
  firstDeathRate: number | null;
  deathsBefore10PerGame: number | null;
  recentGames: number;
  recentWins: number;
}

export interface DeathEvent {
  id: string;
  matchId: string;
  occurredAt: string;
  champion: string;
  role: Role;
  minute: number;
  contexts: DeathContext[];
  goldState: GoldState;
  goldDifference: number;
  secondsBeforeEnemyObjective?: number;
  tradedWithin10Seconds: boolean;
  nearbyAllies: number;
  bountyGold: number;
}

export interface ChampionConfidence {
  champion: string;
  championSlug: string;
  role: Role;
  games: number;
  rawWinRate: number;
  posteriorWinRate: number;
  credibleLow: number;
  credibleHigh: number;
  sampleConfidence: number;
  confidenceTier: ConfidenceTier;
  laneScore: number | null;
  stabilityScore: number | null;
  recommendationScore: number;
  trend: TrendDirection;
  reason: string;
}

export interface RoleAnalysis {
  role: Role;
  games: number;
  rawWinRate: number;
  posteriorWinRate: number;
  sampleConfidence: number;
  confidenceTier: ConfidenceTier;
  processScore: number | null;
  recommendationScore: number;
  trend: TrendDirection;
  designation: "Primary" | "Secondary" | "Off-role";
}

export interface MatchupThreat {
  playerChampion: string;
  playerChampionSlug: string;
  opponentChampion: string;
  opponentChampionSlug: string;
  role: Role;
  games: number;
  rawWinRate: number;
  posteriorWinRate: number;
  sampleConfidence: number;
  threatScore: number;
  threatLevel: ThreatLevel;
  lanePressureScore: number | null;
  diagnosis: "early-lane pressure" | "post-lane conversion" | "mixed evidence";
  evidence: string;
}

export type DeathPatternKey =
  | "early-lane"
  | "pre-objective"
  | "untraded"
  | "isolated"
  | "shutdown";

export interface DeathPatternSummary {
  key: DeathPatternKey;
  label: string;
  count: number;
  gamesAffected: number;
  shareOfDeaths: number;
  recentWeightedCount: number;
  priorityScore: number;
  severity: "watch" | "focus" | "urgent";
  evidence: string;
  nextGameGoal: string;
}

export interface DashboardInput {
  generatedAt: string;
  analysisWindow: string;
  player: PlayerProfile;
  matches: MatchRecord[];
  championSamples: ChampionSample[];
  roleSamples: RoleSample[];
  matchupSamples: MatchupSample[];
  deathEvents: DeathEvent[];
}

export interface ClimbPlan {
  primaryRole: RoleAnalysis;
  secondaryRole?: RoleAnalysis;
  championPool: ChampionConfidence[];
  matchupWatchlist: MatchupThreat[];
  primaryDeathPattern?: DeathPatternSummary;
  headline: string;
  nextBlockGoal: string;
  evidenceNote: string;
}

export interface DashboardAnalysis {
  champions: ChampionConfidence[];
  roles: RoleAnalysis[];
  matchups: MatchupThreat[];
  deathPatterns: DeathPatternSummary[];
  climbPlan: ClimbPlan;
}

export interface DashboardData extends DashboardInput {
  analysis: DashboardAnalysis;
}
