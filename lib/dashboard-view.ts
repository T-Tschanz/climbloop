import type { AnalysisMatch } from "./performance-analysis";

export type ConfidenceLabel = "High" | "Medium" | "Learning";
export type ConfidenceTone = "high" | "medium" | "low";
export type ChampionFit = "Main" | "Test" | "Bench";

export interface DashboardViewModel {
  schemaVersion: 1;
  /** Optional so dashboards cached before the explorer remain compatible. */
  analysisMatches?: AnalysisMatch[];
  source: "demo" | "riot";
  generatedAt: string;
  syncedAt?: string;
  analysisWindow: string;
  matchCount: number;
  warningCount: number;
  evidence: {
    analyzedMatches: number;
    timelinesAvailable: number;
    laneCheckpoints: number;
    recordedDeaths: number;
    positionedDeaths: number;
    likelyGankDeaths: number;
  };
  player: {
    riotId: string;
    displayName: string;
    region: string;
    rank?: {
      label: string;
      emblem: string;
      leaguePoints: number;
      wins: number;
      losses: number;
    };
  };
  primaryRole: {
    name: string;
    shortCode: string;
    games: number;
    winRate: number;
    confidence: ConfidenceLabel;
    confidenceTone: ConfidenceTone;
  } | null;
  champions: Array<{
    name: string;
    lane: string;
    fit: ChampionFit;
    games: number;
    winRate: number;
    gold10: number | null;
    earlyDeath: number | null;
    confidence: ConfidenceLabel;
    confidenceTone: ConfidenceTone;
    color: string;
  }>;
  focusOptions: Array<{
    title: string;
    target: string;
    reason: string;
    metric: string;
    metricLabel: string;
  }>;
  primaryThreat: {
    name: string;
    games: number;
    laneGold: number | null;
    earlyDeath: number | null;
    threat: number;
    dangerPeak?: string;
    context: string;
  } | null;
  patternCallout: {
    title: string;
    description: string;
    metric: string;
    metricLabel: string;
  } | null;
  deathZones: Array<{
    id: string;
    name: string;
    count: number;
    share: number;
    note: string;
    action: string;
    confidence: string;
    confidenceTone: ConfidenceTone;
  }>;
  deathPoints: Array<{
    id: string;
    x: number;
    y: number;
    time: string;
    zone: string;
    kind: "gank" | "caught" | "rotation" | "teamfight" | "other";
  }>;
  gankWindows: Array<{
    label: string;
    deaths: number;
    pressure: number;
  }>;
  timingInsight: {
    clock: string;
    title: string;
    detail: string;
  } | null;
  roles: Array<{
    name: string;
    games: number;
    winRate: number;
    score: number;
    note: string;
    confidence: ConfidenceLabel;
  }>;
  roleRecommendation: {
    title: string;
    detail: string;
  } | null;
  matchups: Array<{
    name: string;
    games: number;
    laneGold: number | null;
    earlyDeath: number | null;
    threat: number;
    label: string;
  }>;
  recentMatches: Array<{
    id: string;
    champion: string;
    result: "Win" | "Loss";
    score: string;
    duration: string;
    lane: string;
    evidenceLabel: string;
    evidenceTone: "hit" | "miss" | "neutral";
  }>;
}

export interface RiotSyncResponseData {
  provider: "riot-games";
  syncedAt: string;
  routing: {
    platform: string;
    region: string;
  };
  request: {
    queueId: number;
    requestedCount: number;
    returnedMatchIds: number;
    returnedMatches: number;
    knownMatches: number;
    newMatchIds: number;
  };
  account: {
    gameName: string;
    tagLine: string;
  };
  warnings: Array<{
    code: string;
    message: string;
    matchId?: string;
    stage: string;
    upstreamStatus?: number;
  }>;
  dashboard: DashboardViewModel;
}
