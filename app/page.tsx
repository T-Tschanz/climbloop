"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { demoDashboardData } from "@/lib/demo-data";

type ModalName = "connect" | "reflect" | null;

type Champion = {
  name: string;
  role: "Main" | "Test" | "Bench";
  games: number;
  winRate: number;
  gold15: number;
  earlyDeaths: number;
  confidence: "High" | "Medium" | "Learning";
  color: string;
};

const champions: Champion[] = [
  {
    name: "Ahri",
    role: "Main",
    games: 22,
    winRate: 55,
    gold15: 120,
    earlyDeaths: 18,
    confidence: "High",
    color: "#ca8cff",
  },
  {
    name: "Orianna",
    role: "Main",
    games: 14,
    winRate: 57,
    gold15: 84,
    earlyDeaths: 21,
    confidence: "Medium",
    color: "#7bb9ff",
  },
  {
    name: "Galio",
    role: "Test",
    games: 7,
    winRate: 57,
    gold15: -42,
    earlyDeaths: 14,
    confidence: "Learning",
    color: "#f2c86f",
  },
  {
    name: "Yasuo",
    role: "Bench",
    games: 18,
    winRate: 39,
    gold15: -410,
    earlyDeaths: 44,
    confidence: "High",
    color: "#62d5c7",
  },
];

const focusOptions = [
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

const deathZones = [
  {
    id: "top-river",
    name: "Top-side river entrance",
    count: 6,
    share: 32,
    note: "Most common between 3:15 and 6:00 while your ward is still available.",
    action: "Ward pixel brush by 2:55 or lean toward your jungler.",
    confidence: "High confidence",
  },
  {
    id: "raptors",
    name: "Enemy-side raptor ramp",
    count: 4,
    share: 21,
    note: "Three deaths happened after your team lost vision of two opponents.",
    action: "Treat the ramp as closed unless two enemies are visible.",
    confidence: "Medium confidence",
  },
  {
    id: "bot-river",
    name: "Bot-side river brush",
    count: 3,
    share: 16,
    note: "Usually tied to late dragon rotations rather than lane ganks.",
    action: "Enter with your support or use the safer lane path.",
    confidence: "Medium confidence",
  },
];

const deathPoints = [
  { x: 47, y: 37, time: "04:18", zone: "top-river", kind: "gank" },
  { x: 43, y: 34, time: "05:42", zone: "top-river", kind: "gank" },
  { x: 51, y: 41, time: "03:56", zone: "top-river", kind: "caught" },
  { x: 58, y: 36, time: "11:22", zone: "raptors", kind: "caught" },
  { x: 62, y: 32, time: "18:04", zone: "raptors", kind: "caught" },
  { x: 39, y: 63, time: "14:36", zone: "bot-river", kind: "rotation" },
  { x: 44, y: 67, time: "22:11", zone: "bot-river", kind: "rotation" },
];

const gankWindows = [
  { label: "0–3", deaths: 0, pressure: 16 },
  { label: "3–6", deaths: 5, pressure: 92 },
  { label: "6–9", deaths: 2, pressure: 48 },
  { label: "9–12", deaths: 1, pressure: 28 },
  { label: "12–15", deaths: 2, pressure: 38 },
  { label: "15+", deaths: 1, pressure: 22 },
];

const matchups = [
  { name: "Fizz", games: 8, laneGold: -438, earlyDeath: 50, threat: 86, label: "Review first" },
  { name: "Akali", games: 6, laneGold: -264, earlyDeath: 33, threat: 64, label: "Watch" },
  { name: "Viktor", games: 5, laneGold: -118, earlyDeath: 20, threat: 42, label: "Developing" },
  { name: "Syndra", games: 3, laneGold: 92, earlyDeath: 0, threat: 18, label: "Low evidence" },
];

const roles = [
  { name: "Mid", games: 61, winRate: 57, score: 92, note: "Primary", confidence: "High" },
  { name: "Support", games: 17, winRate: 53, score: 68, note: "Secondary", confidence: "Medium" },
  { name: "Top", games: 9, winRate: 44, score: 39, note: "Autofill", confidence: "Learning" },
];

const recentMatches = [
  { champion: "Ahri", result: "Win", score: "7 / 2 / 9", duration: "28:14", lane: "+214g @15", focus: true },
  { champion: "Orianna", result: "Loss", score: "3 / 5 / 7", duration: "31:02", lane: "-86g @15", focus: false },
  { champion: "Ahri", result: "Win", score: "5 / 1 / 11", duration: "24:48", lane: "+328g @15", focus: true },
];

function initials(name: string) {
  return name.slice(0, 2).toUpperCase();
}

export default function Home() {
  const [activeNav, setActiveNav] = useState("plan");
  const [selectedChampion, setSelectedChampion] = useState("Ahri");
  const [selectedZoneId, setSelectedZoneId] = useState(deathZones[0].id);
  const [focusIndex, setFocusIndex] = useState(0);
  const [planProgress, setPlanProgress] = useState(2);
  const [modal, setModal] = useState<ModalName>(null);
  const [toast, setToast] = useState("");
  const [syncState, setSyncState] = useState<"idle" | "syncing" | "error">("idle");
  const [syncError, setSyncError] = useState("");
  const [reflectionType, setReflectionType] = useState("Lane knowledge");
  const [reflectionNote, setReflectionNote] = useState("");

  const selectedZone = useMemo(
    () => deathZones.find((zone) => zone.id === selectedZoneId) ?? deathZones[0],
    [selectedZoneId],
  );
  const focus = focusOptions[focusIndex];
  const demoPlayer = demoDashboardData.player;
  const climbPlan = demoDashboardData.analysis.climbPlan;
  const primaryRole = climbPlan.primaryRole;
  const primaryThreat = climbPlan.matchupWatchlist[0];
  const playerName = demoPlayer.riotId.split("#")[0];
  const primaryRoleName =
    primaryRole.role === "BOTTOM"
      ? "Bot lane"
      : `${primaryRole.role.charAt(0)}${primaryRole.role.slice(1).toLowerCase()}${primaryRole.role === "MID" || primaryRole.role === "TOP" ? " lane" : ""}`;

  useEffect(() => {
    const savedProgress = window.localStorage.getItem("climbloop-plan-progress");
    if (!savedProgress) return;
    const frame = window.requestAnimationFrame(() => {
      setPlanProgress(Math.min(5, Number(savedProgress) || 2));
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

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
      const result = await response.json();
      if (!response.ok) {
        const message =
          typeof result.error === "string"
            ? result.error
            : result.error?.message;
        throw new Error(message ?? "Riot sync is not configured yet.");
      }
      setModal(null);
      setToast(`Synced ${result.data?.request?.returnedMatches ?? 0} ranked matches.`);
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
            <span className="status-dot" />
            <div>
              <strong>Demo dataset</strong>
              <span>{demoDashboardData.analysisWindow.split(";")[0]}</span>
            </div>
          </div>
          <button className="sidebar-connect" onClick={() => setModal("connect")}>Connect Riot ID</button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <p className="overline">PERSONAL RANKED COACH</p>
            <h1>Good afternoon, {playerName}.</h1>
          </div>
          <div className="player-summary">
            <div className="rank-emblem" aria-hidden="true">G2</div>
            <div>
              <strong>{demoPlayer.rank} · {demoPlayer.leaguePoints} LP</strong>
              <span>{demoPlayer.rankedWins}W · {demoPlayer.rankedLosses}L</span>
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
                <span className="confidence high">High confidence</span>
              </div>
              <div className="role-line">
                <span className="role-icon" aria-hidden="true">M</span>
                <div>
                  <span>Suggested primary</span>
                  <strong>{primaryRoleName}</strong>
                </div>
                <div className="role-proof">
                  <strong>{Math.round(primaryRole.posteriorWinRate * 100)}%</strong>
                  <span>{primaryRole.games} games</span>
                </div>
              </div>

              <p className="muted-copy">Choose one of these options before queueing. The plan narrows the practice space without dictating your pick.</p>
              <div className="champion-choices" aria-label="Suggested champion options">
                {champions.slice(0, 3).map((champion) => (
                  <button
                    key={champion.name}
                    className={`champion-choice ${selectedChampion === champion.name ? "selected" : ""}`}
                    onClick={() => setSelectedChampion(champion.name)}
                    aria-pressed={selectedChampion === champion.name}
                  >
                    <span className="champion-avatar" style={{ "--champion-color": champion.color } as React.CSSProperties}>
                      {initials(champion.name)}
                    </span>
                    <span>
                      <strong>{champion.name}</strong>
                      <small>{champion.role === "Main" ? "Comfort" : "Coverage"}</small>
                    </span>
                    <span className="choice-check" aria-hidden="true">✓</span>
                  </button>
                ))}
              </div>
            </article>

            <article className="panel focus-card">
              <div className="plan-card-top">
                <span className="card-label">ONE FOCUS</span>
                <button className="text-button" onClick={rotateFocus}>Swap focus</button>
              </div>
              <div className="focus-number">0{focusIndex + 1}</div>
              <h3>{focus.title}</h3>
              <p className="focus-target">{focus.target}</p>
              <div className="focus-evidence">
                <strong>{focus.metric}</strong>
                <span>{focus.metricLabel}</span>
              </div>
              <p className="evidence-reason">Why this: {focus.reason}</p>
            </article>

            <article className="panel threat-card">
              <div className="plan-card-top">
                <span className="card-label">MATCHUP TO REVIEW</span>
                <span className="confidence medium">{primaryThreat?.games ?? 8} games</span>
              </div>
              <div className="threat-matchup">
                <span className="champion-avatar danger">FI</span>
                <div>
                  <strong>{primaryThreat?.opponentChampion ?? "Fizz"}</strong>
                  <span>vs. your mid pool</span>
                </div>
                <span className="threat-score">{primaryThreat?.threatScore ?? 86}</span>
              </div>
              <div className="mini-metrics">
                <div><strong>-438</strong><span>gold @15</span></div>
                <div><strong>50%</strong><span>early death</span></div>
                <div><strong>6:12</strong><span>danger peak</span></div>
              </div>
              <p className="muted-copy">The evidence supports a review—not an automatic ban.</p>
            </article>
          </div>

          <div className="plan-actions">
            <button className="primary-button" onClick={advancePlan}>
              {planProgress >= 5 ? "Review this cycle" : "Add completed game"}
            </button>
            <button className="secondary-button" onClick={() => setModal("reflect")}>Log a reflection</button>
            <span>Updated from demo matches · Ranked Solo only</span>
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
            <div className="callout-index">01</div>
            <div>
              <span className="card-label">STRONGEST REPEATABLE PATTERN</span>
              <h3>You are most vulnerable on the first river turn.</h3>
              <p>Five of eight likely gank deaths occurred from <strong>3:15–5:30</strong>, usually while your trinket was available and you were positioned top-side of mid.</p>
            </div>
            <div className="callout-stat"><strong>63%</strong><span>of likely gank deaths</span></div>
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

              <div className="rift-map" aria-label="Stylized map showing seven recurring death locations">
                <div className="map-grid-lines" />
                <div className="river-band" />
                <div className="lane lane-top" />
                <div className="lane lane-mid" />
                <div className="lane lane-bot" />
                <span className="base base-blue" aria-hidden="true">B</span>
                <span className="base base-red" aria-hidden="true">R</span>
                {deathPoints.map((point, index) => (
                  <button
                    key={`${point.time}-${index}`}
                    className={`death-point ${point.kind} ${selectedZoneId === point.zone ? "selected" : ""}`}
                    style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    onClick={() => setSelectedZoneId(point.zone)}
                    aria-label={`${point.kind} death at ${point.time}; select ${deathZones.find((zone) => zone.id === point.zone)?.name}`}
                  >
                    <span>{index + 1}</span>
                  </button>
                ))}
              </div>

              <div className="zone-detail" aria-live="polite">
                <div>
                  <span className="confidence high">{selectedZone.confidence}</span>
                  <h4>{selectedZone.name}</h4>
                  <p>{selectedZone.note}</p>
                </div>
                <div className="zone-action">
                  <span>Next-game cue</span>
                  <strong>{selectedZone.action}</strong>
                </div>
              </div>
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
              <div className="timing-insight">
                <span className="timing-clock">3:15</span>
                <div>
                  <strong>Your highest-risk window opens before first recall.</strong>
                  <p>In 4 of 5 cases, the enemy jungler appeared from fog within 12 seconds of the death event.</p>
                </div>
              </div>
              <p className="model-note">“Likely gank” means a non-lane opponent was nearby or credited in the kill. It is evidence, not a claim about intent.</p>
            </article>
          </div>

          <div className="zone-list" aria-label="Ranked danger zones">
            {deathZones.map((zone, index) => (
              <button key={zone.id} onClick={() => setSelectedZoneId(zone.id)} className={selectedZoneId === zone.id ? "active" : ""}>
                <span className="zone-rank">0{index + 1}</span>
                <span><strong>{zone.name}</strong><small>{zone.count} deaths · {zone.confidence}</small></span>
                <span className="zone-share">{zone.share}%</span>
              </button>
            ))}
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
                <span>Champion</span><span>Evidence</span><span>Win rate</span><span>Gold @15</span><span>Early deaths</span><span>Fit</span>
              </div>
              {champions.map((champion) => (
                <div className="champion-row" key={champion.name}>
                  <div className="champion-name-cell">
                    <span className="champion-avatar small" style={{ "--champion-color": champion.color } as React.CSSProperties}>{initials(champion.name)}</span>
                    <span><strong>{champion.name}</strong><small>Mid · {champion.games} games</small></span>
                  </div>
                  <span data-label="Evidence" className={`confidence ${champion.confidence === "High" ? "high" : "medium"}`}>{champion.confidence}</span>
                  <strong data-label="Win rate">{champion.winRate}%</strong>
                  <strong data-label="Gold @15" className={champion.gold15 >= 0 ? "positive" : "negative"}>{champion.gold15 >= 0 ? "+" : ""}{champion.gold15}</strong>
                  <strong data-label="Early deaths">{champion.earlyDeaths}%</strong>
                  <span data-label="Fit" className={`fit-label ${champion.role.toLowerCase()}`}>{champion.role}</span>
                </div>
              ))}
            </article>

            <article className="panel role-fit-card">
              <div className="card-header">
                <div><span className="card-label">ROLE FIT</span><h3>Keep the queue narrow</h3></div>
              </div>
              <div className="role-bars">
                {roles.map((role) => (
                  <div className="role-bar-row" key={role.name}>
                    <div><strong>{role.name}</strong><small>{role.note} · {role.games} games</small></div>
                    <div className="role-track"><span style={{ width: `${role.score}%` }} /></div>
                    <div><strong>{role.winRate}%</strong><small>{role.confidence}</small></div>
                  </div>
                ))}
              </div>
              <div className="role-recommendation">
                <span>Pool recommendation</span>
                <strong>Mid primary · Support secondary</strong>
                <p>Enough depth to learn consistently without overfitting to one champion.</p>
              </div>
            </article>
          </div>

          <article className="panel matchup-card">
            <div className="card-header">
              <div><span className="card-label">MATCHUP RADAR</span><h3>Personal lane threats</h3></div>
              <span className="muted-inline">Frequency × severity × confidence</span>
            </div>
            <div className="matchup-list">
              {matchups.map((matchup) => (
                <div className="matchup-row" key={matchup.name}>
                  <span className="champion-avatar tiny">{initials(matchup.name)}</span>
                  <div className="matchup-name"><strong>{matchup.name}</strong><small>{matchup.games} games</small></div>
                  <div className="threat-track"><span style={{ width: `${matchup.threat}%` }} /></div>
                  <div><strong className={matchup.laneGold < 0 ? "negative" : "positive"}>{matchup.laneGold > 0 ? "+" : ""}{matchup.laneGold}g</strong><small>at 15</small></div>
                  <div><strong>{matchup.earlyDeath}%</strong><small>early death</small></div>
                  <span className="matchup-label">{matchup.label}</span>
                </div>
              ))}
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
            {recentMatches.map((match, index) => (
              <article className={`recent-match ${match.result.toLowerCase()}`} key={`${match.champion}-${index}`}>
                <span className="result-edge" />
                <span className="champion-avatar small">{initials(match.champion)}</span>
                <div><strong>{match.champion}</strong><small>{match.result} · {match.duration}</small></div>
                <div><strong>{match.score}</strong><small>K / D / A</small></div>
                <div><strong>{match.lane}</strong><small>lane checkpoint</small></div>
                <span className={`focus-result ${match.focus ? "hit" : "miss"}`}>{match.focus ? "Focus hit" : "Focus missed"}</span>
                <button onClick={() => setModal("reflect")}>Review</button>
              </article>
            ))}
          </div>
        </section>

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
            <p>Your ID finds your public ranked history. The API key stays on the server and is never sent to this browser.</p>
            <form onSubmit={syncRiotAccount}>
              <div className="field-row">
                <label><span>Game name</span><input name="gameName" defaultValue="Vael014" placeholder="Hide on bush" required /></label>
                <label><span>Tag line</span><input name="tagLine" defaultValue="NA1" placeholder="NA1" required /></label>
              </div>
              <div className="field-row">
                <label><span>Platform</span><select name="platform" defaultValue="na1"><option value="na1">North America</option><option value="euw1">EU West</option><option value="eun1">EU Nordic & East</option><option value="kr">Korea</option><option value="br1">Brazil</option></select></label>
                <label><span>Routing region</span><select name="region" defaultValue="americas"><option value="americas">Americas</option><option value="europe">Europe</option><option value="asia">Asia</option><option value="sea">SEA</option></select></label>
              </div>
              {syncError && <p className="form-error" role="alert">{syncError}</p>}
              <button className="primary-button full" disabled={syncState === "syncing"}>{syncState === "syncing" ? "Syncing matches…" : "Sync ranked history"}</button>
            </form>
            <button className="demo-link" onClick={() => setModal(null)}>Keep exploring with demo data</button>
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
