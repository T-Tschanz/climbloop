"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { demoDashboardData } from "@/lib/demo-data";
import type {
  DashboardViewModel,
  RiotSyncResponseData,
} from "@/lib/dashboard-view";

import PerformanceExplorer from "./performance-explorer";
import analysisDemo from "@/analysis/demo-matches.json";
import { parsePlanProgress, explorerIdentity, displayEvidence } from "@/lib/device-state";
import { isAnalysisMatch } from "@/lib/performance-analysis";

type ModalName = "connect" | "reflect" | null;

const LIVE_CACHE_KEY = "climbloop-live-dashboard-v1";

const demoChampions: DashboardViewModel["champions"] = [
  {
    name: "Ahri",
    lane: "Mid",
    fit: "Main",
    games: 22,
    winRate: 55,
    gold10: 120,
    earlyDeath: 18,
    confidence: "High",
    confidenceTone: "high",
    color: "#ca8cff",
  },
  {
    name: "Orianna",
    lane: "Mid",
    fit: "Main",
    games: 14,
    winRate: 57,
    gold10: 84,
    earlyDeath: 21,
    confidence: "Medium",
    confidenceTone: "medium",
    color: "#7bb9ff",
  },
  {
    name: "Galio",
    lane: "Mid",
    fit: "Test",
    games: 7,
    winRate: 57,
    gold10: -42,
    earlyDeath: 14,
    confidence: "Learning",
    confidenceTone: "low",
    color: "#f2c86f",
  },
  {
    name: "Yasuo",
    lane: "Mid",
    fit: "Bench",
    games: 18,
    winRate: 39,
    gold10: -410,
    earlyDeath: 44,
    confidence: "High",
    confidenceTone: "high",
    color: "#62d5c7",
  },
];

const demoFocusOptions: DashboardViewModel["focusOptions"] = [
  {
    title: "Survive the first 10",
    target: "No more than 1 early death across the next 5 games",
    reason: "Early deaths appear in 63% of your losses and just 22% of wins.",
    metric: "-41%",
    metricLabel: "target reduction",
  },
  {
    title: "Protect the river turn",
    target: "Ward or leave lane before the 3:15–5:30 pressure window",
    reason: "Five of your last eight likely gank deaths began from a river entrance.",
    metric: "5 / 8",
    metricLabel: "ganks from river",
  },
  {
    title: "Keep your 10-minute CS floor",
    target: "Reach at least 68 CS at 10 minutes in 4 of 5 games",
    reason: "Below-floor games average a 540 gold deficit by 15 minutes.",
    metric: "68",
    metricLabel: "CS floor",
  },
];

const demoDeathZones: DashboardViewModel["deathZones"] = [
  {
    id: "top-river",
    name: "Top-side river entrance",
    count: 6,
    share: 32,
    note: "Most common between 3:15 and 6:00 while your ward is still available.",
    action: "Ward pixel brush by 2:55 or lean toward your jungler.",
    confidence: "High confidence",
    confidenceTone: "high",
  },
  {
    id: "raptors",
    name: "Enemy-side raptor ramp",
    count: 4,
    share: 21,
    note: "Three deaths happened after your team lost vision of two opponents.",
    action: "Treat the ramp as closed unless two enemies are visible.",
    confidence: "Medium confidence",
    confidenceTone: "medium",
  },
  {
    id: "bot-river",
    name: "Bot-side river brush",
    count: 3,
    share: 16,
    note: "Usually tied to late dragon rotations rather than lane ganks.",
    action: "Enter with your support or use the safer lane path.",
    confidence: "Medium confidence",
    confidenceTone: "medium",
  },
];

const demoDeathPoints: DashboardViewModel["deathPoints"] = [
  { id: "demo-1", x: 47, y: 37, time: "04:18", zone: "top-river", kind: "gank" },
  { id: "demo-2", x: 43, y: 34, time: "05:42", zone: "top-river", kind: "gank" },
  { id: "demo-3", x: 51, y: 41, time: "03:56", zone: "top-river", kind: "caught" },
  { id: "demo-4", x: 58, y: 36, time: "11:22", zone: "raptors", kind: "caught" },
  { id: "demo-5", x: 62, y: 32, time: "18:04", zone: "raptors", kind: "caught" },
  { id: "demo-6", x: 39, y: 63, time: "14:36", zone: "bot-river", kind: "rotation" },
  { id: "demo-7", x: 44, y: 67, time: "22:11", zone: "bot-river", kind: "rotation" },
];

const demoGankWindows: DashboardViewModel["gankWindows"] = [
  { label: "0–3", deaths: 0, pressure: 16 },
  { label: "3–6", deaths: 5, pressure: 92 },
  { label: "6–9", deaths: 2, pressure: 48 },
  { label: "9–12", deaths: 1, pressure: 28 },
  { label: "12–15", deaths: 2, pressure: 38 },
  { label: "15+", deaths: 1, pressure: 22 },
];

const demoMatchups: DashboardViewModel["matchups"] = [
  { name: "Fizz", games: 8, laneGold: -438, earlyDeath: 50, threat: 86, label: "Review first" },
  { name: "Akali", games: 6, laneGold: -264, earlyDeath: 33, threat: 64, label: "Watch" },
  { name: "Viktor", games: 5, laneGold: -118, earlyDeath: 20, threat: 42, label: "Developing" },
  { name: "Syndra", games: 3, laneGold: 92, earlyDeath: 0, threat: 18, label: "Low evidence" },
];

const demoRoles: DashboardViewModel["roles"] = [
  { name: "Mid", games: 61, winRate: 57, score: 92, note: "Primary", confidence: "High" },
  { name: "Support", games: 17, winRate: 53, score: 68, note: "Secondary", confidence: "Medium" },
  { name: "Top", games: 9, winRate: 44, score: 39, note: "Autofill", confidence: "Learning" },
];

const demoRecentMatches: DashboardViewModel["recentMatches"] = [
  { id: "demo-match-1", champion: "Ahri", result: "Win", score: "7 / 2 / 9", duration: "28:14", lane: "+214g @10", evidenceLabel: "Lane stable", evidenceTone: "hit" },
  { id: "demo-match-2", champion: "Orianna", result: "Loss", score: "3 / 5 / 7", duration: "31:02", lane: "-86g @10", evidenceLabel: "Early death", evidenceTone: "miss" },
  { id: "demo-match-3", champion: "Ahri", result: "Win", score: "5 / 1 / 11", duration: "24:48", lane: "+328g @10", evidenceLabel: "Lane stable", evidenceTone: "hit" },
];

const demoPrimaryRole = demoDashboardData.analysis.climbPlan.primaryRole;
const demoPrimaryThreat = demoDashboardData.analysis.climbPlan.matchupWatchlist[0];
const demoDashboardView: DashboardViewModel = {
  schemaVersion: 1,
  source: "demo",
  analysisMatches: analysisDemo.matches,
  generatedAt: demoDashboardData.generatedAt,
  analysisWindow: demoDashboardData.analysisWindow,
  matchCount: demoDashboardData.matches.length,
  warningCount: 0,
  evidence: {
    analyzedMatches: demoDashboardData.matches.length,
    timelinesAvailable: 8,
    laneCheckpoints: demoDashboardData.matches.length,
    recordedDeaths: demoDashboardData.deathEvents.length,
    positionedDeaths: demoDeathPoints.length,
    likelyGankDeaths: 8,
  },
  player: {
    riotId: demoDashboardData.player.riotId,
    displayName: demoDashboardData.player.riotId.split("#")[0],
    region: demoDashboardData.player.region,
    rank: {
      label: demoDashboardData.player.rank,
      emblem: "E2",
      leaguePoints: demoDashboardData.player.leaguePoints,
      wins: demoDashboardData.player.rankedWins,
      losses: demoDashboardData.player.rankedLosses,
    },
  },
  primaryRole: {
    name: "Mid",
    shortCode: "M",
    games: demoPrimaryRole.games,
    winRate: Math.round(demoPrimaryRole.posteriorWinRate * 100),
    confidence: "High",
    confidenceTone: "high",
  },
  champions: demoChampions,
  focusOptions: demoFocusOptions,
  primaryThreat: {
    name: demoPrimaryThreat?.opponentChampion ?? "Fizz",
    games: demoPrimaryThreat?.games ?? 8,
    laneGold: -438,
    earlyDeath: 50,
    threat: demoPrimaryThreat?.threatScore ?? 86,
    dangerPeak: "3:15",
    context: demoPrimaryThreat?.evidence ?? "Demo matchup evidence",
  },
  patternCallout: {
    title: "You are most vulnerable on the first river turn.",
    description: "Five of eight likely gank deaths occurred from 3:15–5:30, usually while positioned top-side of mid.",
    metric: "63%",
    metricLabel: "of likely gank deaths",
  },
  deathZones: demoDeathZones,
  deathPoints: demoDeathPoints,
  gankWindows: demoGankWindows,
  timingInsight: {
    clock: "3:15",
    title: "Your highest-risk window opens before first recall.",
    detail: "In four of five cases, the enemy jungler appeared from fog shortly before the death event.",
  },
  roles: demoRoles,
  roleRecommendation: {
    title: "Mid primary · Support secondary",
    detail: "Enough depth to learn consistently without overfitting to one champion.",
  },
  matchups: demoMatchups,
  recentMatches: demoRecentMatches,
};

function initials(name: string) {
  return name.slice(0, 2).toUpperCase();
}

function EmptyEvidence({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty-evidence">
      <strong>Not enough evidence yet</strong>
      <p>{children}</p>
    </div>
  );
}

function isLiveDashboard(value: unknown): value is DashboardViewModel {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const dashboard = value as Partial<DashboardViewModel>;
  const player = dashboard.player as Partial<DashboardViewModel["player"]> | undefined;
  return (
    dashboard.schemaVersion === 1 &&
    dashboard.source === "riot" &&
    typeof dashboard.analysisWindow === "string" &&
    typeof dashboard.matchCount === "number" &&
    typeof player?.displayName === "string" &&
    Array.isArray(dashboard.champions) &&
    Array.isArray(dashboard.focusOptions) &&
    Array.isArray(dashboard.deathZones) &&
    Array.isArray(dashboard.deathPoints) &&
    Array.isArray(dashboard.gankWindows) &&
    Array.isArray(dashboard.roles) &&
    Array.isArray(dashboard.matchups) &&
    Array.isArray(dashboard.recentMatches)
  );
}

export default function Home() {
  const [activeNav, setActiveNav] = useState("plan");
  const [selectedChampion, setSelectedChampion] = useState("Ahri");
  const [selectedZoneId, setSelectedZoneId] = useState(demoDeathZones[0].id);
  const [focusIndex, setFocusIndex] = useState(0);
  const [planProgress, setPlanProgress] = useState(2);
  const [modal, setModal] = useState<ModalName>(null);
  const [toast, setToast] = useState("");
  const [syncState, setSyncState] = useState<"idle" | "syncing" | "error">("idle");
  const [syncError, setSyncError] = useState("");
  const [reflectionType, setReflectionType] = useState("Lane knowledge");
  const [reflectionNote, setReflectionNote] = useState("");
  const [liveDashboard, setLiveDashboard] =
    useState<DashboardViewModel | null>(null);
  const [isCachedDashboard, setIsCachedDashboard] = useState(false);
  const modalReturnFocus = useRef<HTMLElement | null>(null);

  const dashboard = liveDashboard ?? demoDashboardView;
  const analysisMatches = useMemo(
    () => (Array.isArray(dashboard.analysisMatches) ? dashboard.analysisMatches.filter(isAnalysisMatch) : []),
    [dashboard.analysisMatches],
  );
  const {
    champions,
    focusOptions,
    deathZones,
    deathPoints,
    gankWindows,
    matchups,
    roles,
    recentMatches,
  } = dashboard;

  const selectedZone = useMemo(
    () => deathZones.find((zone) => zone.id === selectedZoneId) ?? deathZones[0],
    [deathZones, selectedZoneId],
  );
  const activeZoneId = selectedZone?.id ?? "";
  const activeChampion =
    champions.find((champion) => champion.name === selectedChampion)?.name ??
    champions[0]?.name ??
    "";
  const focus = focusOptions.length
    ? focusOptions[focusIndex % focusOptions.length]
    : null;
  const primaryRole = dashboard.primaryRole;
  const primaryThreat = dashboard.primaryThreat;
  const playerName = dashboard.player.displayName;
  const primaryRoleName = primaryRole
    ? `${primaryRole.name}${primaryRole.name === "Mid" || primaryRole.name === "Top" ? " lane" : ""}`
    : "Not enough role evidence";

  useEffect(() => {
    const savedProgress = window.localStorage.getItem("climbloop-plan-progress");
    if (!savedProgress) return;
    const frame = window.requestAnimationFrame(() => {
      setPlanProgress(parsePlanProgress(savedProgress));
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const raw = window.localStorage.getItem(LIVE_CACHE_KEY);
        if (!raw) return;
        const cached = JSON.parse(raw) as {
          schemaVersion?: number;
          dashboard?: DashboardViewModel;
        };
        if (cached.schemaVersion === 1 && isLiveDashboard(cached.dashboard)) {
          setLiveDashboard(cached.dashboard);
          setIsCachedDashboard(true);
        }
      } catch {
        try {
          window.localStorage.removeItem(LIVE_CACHE_KEY);
        } catch {
          // Storage can be entirely unavailable in hardened browser modes.
        }
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!modal) return;
    modalReturnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const card = document.querySelector<HTMLElement>(".modal-card");
    const selector =
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
    const focusFirst = window.requestAnimationFrame(() => {
      card?.querySelector<HTMLElement>(selector)?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setModal(null);
        return;
      }
      if (event.key !== "Tab" || !card) return;
      const controls = Array.from(card.querySelectorAll<HTMLElement>(selector));
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFirst);
      document.removeEventListener("keydown", handleKeyDown);
      modalReturnFocus.current?.focus();
    };
  }, [modal]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function advancePlan() {
    const next = planProgress >= 5 ? 0 : planProgress + 1;
    setPlanProgress(next);
    window.localStorage.setItem("climbloop-plan-progress", String(next));
    setToast(next === 0 ? "A fresh five-game cycle is ready." : `Game ${next} added to this climb cycle.`);
  }

  function rotateFocus() {
    if (focusOptions.length === 0) return;
    setFocusIndex((current) => (current + 1) % focusOptions.length);
    setToast("Focus swapped. Your evidence is still visible below.");
  }

  async function syncRiotAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSyncState("syncing");
    setSyncError("");

    try {
      const response = await fetch("/api/riot/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameName: form.get("gameName"),
          tagLine: form.get("tagLine"),
          platform: form.get("platform"),
          region: form.get("region"),
          count: 20,
        }),
      });
      const result = (await response.json()) as {
        ok?: boolean;
        data?: RiotSyncResponseData;
        error?: { message?: string } | string;
      };
      if (!response.ok) {
        const message =
          typeof result.error === "string"
            ? result.error
            : result.error?.message;
        throw new Error(message ?? "Riot sync is not configured yet.");
      }
      const nextDashboard = result.data?.dashboard;
      if (!isLiveDashboard(nextDashboard)) {
        throw new Error("Riot sync completed, but analytics were unavailable.");
      }
      setLiveDashboard(nextDashboard);
      setIsCachedDashboard(false);
      setFocusIndex(0);
      try {
        window.localStorage.setItem(
          LIVE_CACHE_KEY,
          JSON.stringify({
            schemaVersion: 1,
            savedAt: new Date().toISOString(),
            dashboard: nextDashboard,
          }),
        );
      } catch {
        // The live dashboard remains usable when device storage is unavailable.
      }
      setModal(null);
      const fetchedMatches = result.data?.request.returnedMatches ?? 0;
      const historyMessage = fetchedMatches
        ? `Added ${fetchedMatches} new match${fetchedMatches === 1 ? "" : "es"}; analyzing ${nextDashboard.matchCount} retained.`
        : `History is current; analyzing ${nextDashboard.matchCount} retained matches.`;
      const warningMessage = nextDashboard.warningCount
        ? ` ${nextDashboard.warningCount} partial-data warning${nextDashboard.warningCount === 1 ? "" : "s"}.`
        : "";
      setToast(`${historyMessage}${warningMessage}`);
      setSyncState("idle");
    } catch (error) {
      setSyncState("error");
      setSyncError(error instanceof Error ? error.message : "Unable to sync this Riot ID.");
    }
  }

  function saveReflection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reflection = {
      type: reflectionType,
      note: reflectionNote,
      createdAt: new Date().toISOString(),
    };
    const prior = JSON.parse(window.localStorage.getItem("climbloop-reflections") ?? "[]");
    window.localStorage.setItem("climbloop-reflections", JSON.stringify([reflection, ...prior]));
    setReflectionNote("");
    setModal(null);
    setToast("Reflection saved. It will shape your next review.");
  }

  function jumpTo(id: string) {
    setActiveNav(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <button className="brand" onClick={() => jumpTo("plan")} aria-label="ClimbLoop home">
          <span className="brand-mark" aria-hidden="true">C</span>
          <span>ClimbLoop</span>
        </button>

        <nav className="nav-list">
          {[
            ["plan", "01", "Game plan"],
            ["patterns", "02", "Death patterns"],
            ["pool", "03", "Champion pool"],
            ["matches", "04", "Match review"],
            ["analysis", "05", "Performance explorer"],
          ].map(([id, number, label]) => (
            <button
              key={id}
              className={`nav-item ${activeNav === id ? "active" : ""}`}
              onClick={() => jumpTo(id)}
            >
              <span>{number}</span>
              {label}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="data-status">
            <span className={`status-dot ${syncState === "syncing" ? "syncing" : ""}`} />
            <div>
              <strong>
                {dashboard.source === "riot"
                  ? isCachedDashboard
                    ? "Cached Riot history"
                    : "Live Riot history"
                  : "Demo dataset"}
              </strong>
              <span>
                {dashboard.analysisWindow.split(";")[0]}
                {dashboard.source === "riot" && dashboard.syncedAt
                  ? ` · synced ${new Date(dashboard.syncedAt).toLocaleDateString()}`
                  : ""}
              </span>
            </div>
          </div>
          <button className="sidebar-connect" onClick={() => setModal("connect")}>
            {dashboard.source === "riot" ? "Refresh Riot history" : "Connect Riot ID"}
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="overline">PERSONAL RANKED COACH</p>
            <h1>Good afternoon, {playerName}.</h1>
          </div>
          <div className="player-summary">
            <div className="rank-emblem" aria-hidden="true">{dashboard.player.rank?.emblem ?? "RS"}</div>
            <div>
              <strong>
                {dashboard.player.rank
                  ? `${dashboard.player.rank.label} · ${dashboard.player.rank.leaguePoints} LP`
                  : "Ranked Solo history"}
              </strong>
              <span>
                {dashboard.player.rank
                  ? `${dashboard.player.rank.wins}W · ${dashboard.player.rank.losses}L`
                  : `${dashboard.matchCount} matches analyzed`}
              </span>
            </div>
            <button className="icon-button" onClick={() => setModal("connect")} aria-label="Connect or change Riot ID">•••</button>
          </div>
        </header>

        <section id="plan" className="section-block hero-section" aria-labelledby="plan-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">CURRENT CLIMB CYCLE</p>
              <h2 id="plan-title">Your next five games</h2>
            </div>
            <div className="cycle-progress" aria-label={`${planProgress} of 5 games complete`}>
              {[1, 2, 3, 4, 5].map((step) => (
                <span key={step} className={step <= planProgress ? "complete" : ""}>{step}</span>
              ))}
            </div>
          </div>

          <div className="plan-grid">
            <article className="panel plan-card">
              <div className="plan-card-top">
                <span className="card-label">ROLE + POOL</span>
                {primaryRole && (
                  <span className={`confidence ${primaryRole.confidenceTone}`}>
                    {primaryRole.confidence} confidence
                  </span>
                )}
              </div>
              <div className="role-line">
                <span className="role-icon" aria-hidden="true">{primaryRole?.shortCode ?? "?"}</span>
                <div>
                  <span>Suggested primary</span>
                  <strong>{primaryRoleName}</strong>
                </div>
                <div className="role-proof">
                  <strong>{primaryRole ? `${primaryRole.winRate}%` : "—"}</strong>
                  <span>{primaryRole ? `${primaryRole.games} games` : "sync more games"}</span>
                </div>
              </div>

              <p className="muted-copy">Choose one of these options before queueing. The plan narrows the practice space without dictating your pick.</p>
              <div className="champion-choices" aria-label="Suggested champion options">
                {champions.length ? (
                  champions.slice(0, 3).map((champion) => (
                    <button
                      key={`${champion.lane}-${champion.name}`}
                      className={`champion-choice ${activeChampion === champion.name ? "selected" : ""}`}
                      onClick={() => setSelectedChampion(champion.name)}
                      aria-pressed={activeChampion === champion.name}
                    >
                      <span className="champion-avatar" style={{ "--champion-color": champion.color } as React.CSSProperties}>
                        {initials(champion.name)}
                      </span>
                      <span>
                        <strong>{champion.name}</strong>
                        <small>{champion.fit === "Main" ? "Comfort" : "Coverage"}</small>
                      </span>
                      <span className="choice-check" aria-hidden="true">✓</span>
                    </button>
                  ))
                ) : (
                  <EmptyEvidence>Play more ranked games to identify a stable champion pool.</EmptyEvidence>
                )}
              </div>
            </article>

            <article className="panel focus-card">
              <div className="plan-card-top">
                <span className="card-label">ONE FOCUS</span>
                <button className="text-button" onClick={rotateFocus}>Swap focus</button>
              </div>
              {focus ? (
                <>
                  <div className="focus-number">0{(focusIndex % focusOptions.length) + 1}</div>
                  <h3>{focus.title}</h3>
                  <p className="focus-target">{focus.target}</p>
                  <div className="focus-evidence">
                    <strong>{focus.metric}</strong>
                    <span>{focus.metricLabel}</span>
                  </div>
                  <p className="evidence-reason">Why this: {focus.reason}</p>
                </>
              ) : (
                <EmptyEvidence>Sync more games to generate a measurable focus.</EmptyEvidence>
              )}
            </article>

            <article className="panel threat-card">
              <div className="plan-card-top">
                <span className="card-label">MATCHUP TO REVIEW</span>
                {primaryThreat && <span className="confidence medium">{primaryThreat.games} games</span>}
              </div>
              {primaryThreat ? (
                <>
                  <div className="threat-matchup">
                    <span className="champion-avatar danger">{initials(primaryThreat.name)}</span>
                    <div>
                      <strong>{primaryThreat.name}</strong>
                      <span>personal matchup history</span>
                    </div>
                    <span className="threat-score">{primaryThreat.threat}</span>
                  </div>
                  <div className="mini-metrics">
                    <div><strong>{displayEvidence(primaryThreat.laneGold, "", true)}</strong><span>gold @10</span></div>
                    <div><strong>{displayEvidence(primaryThreat.earlyDeath, "%")}</strong><span>early death</span></div>
                    <div><strong>{primaryThreat.dangerPeak ?? "—"}</strong><span>danger peak</span></div>
                  </div>
                  <p className="muted-copy">{primaryThreat.context}</p>
                </>
              ) : (
                <EmptyEvidence>No matchup has enough personal history to prioritize yet.</EmptyEvidence>
              )}
            </article>
          </div>

          <div className="plan-actions">
            <button className="primary-button" onClick={advancePlan}>
              {planProgress >= 5 ? "Review this cycle" : "Add completed game"}
            </button>
            <button className="secondary-button" onClick={() => setModal("reflect")}>Log a reflection</button>
            <span>Updated from {dashboard.source === "riot" ? "Riot sync" : "demo matches"} · Ranked Solo only</span>
          </div>
        </section>

        <section id="patterns" className="section-block" aria-labelledby="patterns-title">
          <div className="section-heading wide-heading">
            <div>
              <p className="eyebrow">BEYOND KDA</p>
              <h2 id="patterns-title">Where your deaths begin</h2>
            </div>
            <p className="section-description">We combine event locations, minute-level positions, nearby champions, vision events, and lane assignments. Inferences are labeled by confidence.</p>
          </div>

          <article className="pattern-callout">
            {dashboard.patternCallout ? (
              <>
                <div className="callout-index">01</div>
                <div>
                  <span className="card-label">STRONGEST REPEATABLE PATTERN</span>
                  <h3>{dashboard.patternCallout.title}</h3>
                  <p>{dashboard.patternCallout.description}</p>
                </div>
                <div className="callout-stat"><strong>{dashboard.patternCallout.metric}</strong><span>{dashboard.patternCallout.metricLabel}</span></div>
              </>
            ) : (
              <EmptyEvidence>Timeline deaths have not formed a repeatable pattern yet.</EmptyEvidence>
            )}
          </article>

          <div className="pattern-grid">
            <article className="panel map-card">
              <div className="card-header">
                <div>
                  <span className="card-label">DEATH LOCATION MAP</span>
                  <h3>Recurring danger zones</h3>
                </div>
                <div className="map-legend"><span className="gank-dot" />Likely gank <span className="caught-dot" />Caught</div>
              </div>

              <div className="rift-map" aria-label={`Stylized map showing ${deathPoints.length} death locations`}>
                <div className="map-grid-lines" />
                <div className="river-band" />
                <div className="lane lane-top" />
                <div className="lane lane-mid" />
                <div className="lane lane-bot" />
                <span className="base base-blue" aria-hidden="true">Y</span>
                <span className="base base-red" aria-hidden="true">E</span>
                {deathPoints.map((point, index) => (
                  <button
                    key={point.id}
                    className={`death-point ${point.kind} ${activeZoneId === point.zone ? "selected" : ""}`}
                    style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    onClick={() => setSelectedZoneId(point.zone)}
                    aria-label={`${point.kind} death at ${point.time}; select ${deathZones.find((zone) => zone.id === point.zone)?.name}`}
                  >
                    <span>{index + 1}</span>
                  </button>
                ))}
              </div>

              {selectedZone ? (
                <div className="zone-detail" aria-live="polite">
                  <div>
                    <span className={`confidence ${selectedZone.confidenceTone}`}>{selectedZone.confidence}</span>
                    <h4>{selectedZone.name}</h4>
                    <p>{selectedZone.note}</p>
                  </div>
                  <div className="zone-action">
                    <span>Next-game cue</span>
                    <strong>{selectedZone.action}</strong>
                  </div>
                </div>
              ) : (
                <EmptyEvidence>Riot did not provide enough positioned deaths to map a danger zone.</EmptyEvidence>
              )}
            </article>

            <article className="panel timing-card">
              <div className="card-header">
                <div>
                  <span className="card-label">GANK TIMING</span>
                  <h3>Pressure by game minute</h3>
                </div>
                <span className="confidence medium">Likely events</span>
              </div>
              <div className="bar-chart" aria-label="Likely gank pressure by time window">
                {gankWindows.map((window) => (
                  <div className="bar-column" key={window.label}>
                    <div className="bar-value">{window.deaths || ""}</div>
                    <div className="bar-track">
                      <span style={{ height: `${window.pressure}%` }} className={window.pressure > 70 ? "hot" : ""} />
                    </div>
                    <strong>{window.label}</strong>
                    <small>min</small>
                  </div>
                ))}
              </div>
              {dashboard.timingInsight ? (
                <div className="timing-insight">
                  <span className="timing-clock">{dashboard.timingInsight.clock}</span>
                  <div>
                    <strong>{dashboard.timingInsight.title}</strong>
                    <p>{dashboard.timingInsight.detail}</p>
                  </div>
                </div>
              ) : (
                <EmptyEvidence>No likely-gank timing cluster is strong enough to call out.</EmptyEvidence>
              )}
              <p className="model-note">“Likely gank” means a non-lane opponent was nearby or credited in the kill. It is evidence, not a claim about intent.</p>
            </article>
          </div>

          <div className="zone-list" aria-label="Ranked danger zones">
            {deathZones.length ? (
              deathZones.map((zone, index) => (
                <button key={zone.id} onClick={() => setSelectedZoneId(zone.id)} className={activeZoneId === zone.id ? "active" : ""}>
                  <span className="zone-rank">0{index + 1}</span>
                  <span><strong>{zone.name}</strong><small>{zone.count} deaths · {zone.confidence}</small></span>
                  <span className="zone-share">{zone.share}%</span>
                </button>
              ))
            ) : (
              <EmptyEvidence>More positioned deaths are needed before any area is ranked.</EmptyEvidence>
            )}
          </div>
        </section>

        <section id="pool" className="section-block" aria-labelledby="pool-title">
          <div className="section-heading wide-heading">
            <div>
              <p className="eyebrow">YOUR EVIDENCE</p>
              <h2 id="pool-title">Champion pool lab</h2>
            </div>
            <p className="section-description">Results are separated by role and weighted for sample size and recency. A promising seven-game run stays “Test,” not “Main.”</p>
          </div>

          <div className="pool-layout">
            <article className="panel champion-table-card">
              <div className="table-header">
                <span>Champion</span><span>Evidence</span><span>Win rate</span><span>Gold @10</span><span>Early deaths</span><span>Fit</span>
              </div>
              {champions.length ? (
                champions.map((champion) => (
                  <div className="champion-row" key={`${champion.lane}-${champion.name}`}>
                    <div className="champion-name-cell">
                      <span className="champion-avatar small" style={{ "--champion-color": champion.color } as React.CSSProperties}>{initials(champion.name)}</span>
                      <span><strong>{champion.name}</strong><small>{champion.lane} · {champion.games} games</small></span>
                    </div>
                    <span data-label="Evidence" className={`confidence ${champion.confidenceTone}`}>{champion.confidence}</span>
                    <strong data-label="Win rate">{champion.winRate}%</strong>
                    <strong data-label="Gold @10" className={champion.gold10 === null ? "" : champion.gold10 >= 0 ? "positive" : "negative"}>{displayEvidence(champion.gold10, "", true)}</strong>
                    <strong data-label="Early deaths">{displayEvidence(champion.earlyDeath, "%")}</strong>
                    <span data-label="Fit" className={`fit-label ${champion.fit.toLowerCase()}`}>{champion.fit}</span>
                  </div>
                ))
              ) : (
                <EmptyEvidence>No champion sample is available in this ranked window.</EmptyEvidence>
              )}
            </article>

            <article className="panel role-fit-card">
              <div className="card-header">
                <div><span className="card-label">ROLE FIT</span><h3>Keep the queue narrow</h3></div>
              </div>
              <div className="role-bars">
                {roles.length ? (
                  roles.map((role) => (
                    <div className="role-bar-row" key={role.name}>
                      <div><strong>{role.name}</strong><small>{role.note} · {role.games} games</small></div>
                      <div className="role-track"><span style={{ width: `${role.score}%` }} /></div>
                      <div><strong>{role.winRate}%</strong><small>{role.confidence}</small></div>
                    </div>
                  ))
                ) : (
                  <EmptyEvidence>No role-assigned ranked games were found.</EmptyEvidence>
                )}
              </div>
              {dashboard.roleRecommendation && (
                <div className="role-recommendation">
                  <span>Pool recommendation</span>
                  <strong>{dashboard.roleRecommendation.title}</strong>
                  <p>{dashboard.roleRecommendation.detail}</p>
                </div>
              )}
            </article>
          </div>

          <article className="panel matchup-card">
            <div className="card-header">
              <div><span className="card-label">MATCHUP RADAR</span><h3>Personal lane threats</h3></div>
              <span className="muted-inline">Frequency × severity × confidence</span>
            </div>
            <div className="matchup-list">
              {matchups.length ? (
                matchups.map((matchup, index) => (
                  <div className="matchup-row" key={`${matchup.name}-${index}`}>
                    <span className="champion-avatar tiny">{initials(matchup.name)}</span>
                    <div className="matchup-name"><strong>{matchup.name}</strong><small>{matchup.games} games</small></div>
                    <div className="threat-track"><span style={{ width: `${matchup.threat}%` }} /></div>
                    <div><strong className={matchup.laneGold === null ? "" : matchup.laneGold < 0 ? "negative" : "positive"}>{displayEvidence(matchup.laneGold, "g", true)}</strong><small>at 10</small></div>
                    <div><strong>{displayEvidence(matchup.earlyDeath, "%")}</strong><small>early death</small></div>
                    <span className="matchup-label">{matchup.label}</span>
                  </div>
                ))
              ) : (
                <EmptyEvidence>Matchup claims need repeated games against the same opponent.</EmptyEvidence>
              )}
            </div>
          </article>
        </section>

        <section id="matches" className="section-block" aria-labelledby="matches-title">
          <div className="section-heading wide-heading">
            <div>
              <p className="eyebrow">CLOSE THE LOOP</p>
              <h2 id="matches-title">Recent match review</h2>
            </div>
            <button className="secondary-button" onClick={() => setModal("reflect")}>Add reflection</button>
          </div>
          <div className="recent-list">
            {recentMatches.length ? (
              recentMatches.map((match) => (
                <article className={`recent-match ${match.result.toLowerCase()}`} key={match.id}>
                  <span className="result-edge" />
                  <span className="champion-avatar small">{initials(match.champion)}</span>
                  <div><strong>{match.champion}</strong><small>{match.result} · {match.duration}</small></div>
                  <div><strong>{match.score}</strong><small>K / D / A</small></div>
                  <div><strong>{match.lane}</strong><small>lane checkpoint</small></div>
                  <span className={`focus-result ${match.evidenceTone}`}>{match.evidenceLabel}</span>
                  <button onClick={() => setModal("reflect")}>Review</button>
                </article>
              ))
            ) : (
              <EmptyEvidence>No usable recent Ranked Solo games were found.</EmptyEvidence>
            )}
          </div>
        </section>

        <PerformanceExplorer key={explorerIdentity(dashboard.source, dashboard.player.riotId, dashboard.player.region)} matches={analysisMatches} source={dashboard.source} />

        <footer>
          <strong>ClimbLoop</strong>
          <p>ClimbLoop isn&apos;t endorsed by Riot Games and doesn&apos;t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>
        </footer>
      </main>

      {modal === "connect" && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setModal(null)}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="connect-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">×</button>
            <span className="eyebrow">BRING YOUR OWN HISTORY</span>
            <h2 id="connect-title">Connect a Riot ID</h2>
            <p>Your ID finds your public ranked history. Each sync adds up to 20 missing games to a rolling 100-match coaching history. The API key stays on the server.</p>
            <form onSubmit={syncRiotAccount} aria-busy={syncState === "syncing"}>
              <div className="field-row">
                <label><span>Game name</span><input name="gameName" defaultValue="Vael014" placeholder="Hide on bush" required /></label>
                <label><span>Tag line</span><input name="tagLine" defaultValue="NA1" placeholder="NA1" required /></label>
              </div>
              <div className="field-row">
                <label><span>Platform</span><select name="platform" defaultValue="na1"><option value="na1">North America</option><option value="euw1">EU West</option><option value="eun1">EU Nordic & East</option><option value="kr">Korea</option><option value="br1">Brazil</option></select></label>
                <label><span>Routing region</span><input value="Chosen from platform" disabled /></label>
              </div>
              {syncError && <p className="form-error" role="alert">{syncError}</p>}
              <button className="primary-button full" disabled={syncState === "syncing"}>{syncState === "syncing" ? "Syncing matches…" : "Sync ranked history"}</button>
            </form>
            <button className="demo-link" onClick={() => setModal(null)}>
              {dashboard.source === "riot" ? "Keep current live analysis" : "Keep exploring with demo data"}
            </button>
          </section>
        </div>
      )}

      {modal === "reflect" && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setModal(null)}>
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="reflect-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="modal-close" onClick={() => setModal(null)} aria-label="Close">×</button>
            <span className="eyebrow">20-SECOND REVIEW</span>
            <h2 id="reflect-title">What shaped that game?</h2>
            <p>Telemetry shows what happened. Your reflection adds the missing “why.”</p>
            <form onSubmit={saveReflection}>
              <fieldset>
                <legend>Primary factor</legend>
                <div className="reflection-choices">
                  {["Mechanics", "Lane knowledge", "Macro", "Mental", "Unavoidable"].map((type) => (
                    <button type="button" key={type} className={reflectionType === type ? "selected" : ""} onClick={() => setReflectionType(type)}>{type}</button>
                  ))}
                </div>
              </fieldset>
              <label className="note-field"><span>One useful note <small>optional</small></span><textarea value={reflectionNote} onChange={(event) => setReflectionNote(event.target.value)} placeholder="I followed the river fight without mid priority…" rows={3} /></label>
              <button className="primary-button full">Save reflection</button>
            </form>
          </section>
        </div>
      )}

      {toast && <div className="toast" role="status"><span>✓</span>{toast}</div>}
    </div>
  );
}
