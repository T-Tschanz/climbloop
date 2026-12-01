"use client";
import { useMemo, useState } from "react";
import { championComparisons, EMPTY_FILTERS, filterMatches, performanceBlocks, publicAnalysisMatch,
  summarizeMatches, type AnalysisMatch } from "@/lib/performance-analysis";
import "./performance-explorer.css";

const pct = (value: number | null) => value === null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
const gold = (value: number | null) => value === null ? "Unavailable" : `${value >= 0 ? "+" : ""}${Math.round(value)}g`;
const interval = (value: [number, number] | null) => value ? `${pct(value[0])}–${pct(value[1])}` : "Unavailable";
type Metric = "winRate" | "meanGold10" | "earlyDeathRate";

export default function PerformanceExplorer({ matches, source }: { matches: AnalysisMatch[]; source: "demo" | "riot" }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [metric, setMetric] = useState<Metric>("winRate");
  const filtered = useMemo(() => filterMatches(matches, filters), [matches, filters]);
  const summary = useMemo(() => summarizeMatches(filtered), [filtered]);
  const groups = useMemo(() => championComparisons(matches, filters), [matches, filters]);
  const blocks = useMemo(() => performanceBlocks(filtered), [filtered]);
  const options = (field: "champion" | "role" | "patch") => [...new Set(matches.map((match) => match[field]))].sort();
  const values = blocks.map((block) => block[metric]);
  const min = metric === "meanGold10" ? Math.min(0, ...values.filter((v): v is number => v !== null)) : 0;
  const max = metric === "meanGold10" ? Math.max(0, ...values.filter((v): v is number => v !== null)) : 1;
  const span = max - min || 1;
  const x = (index: number) => 80 + index * 580 / Math.max(1, blocks.length - 1);
  const y = (value: number) => 190 - (value - min) / span * 150;
  const display = metric === "meanGold10" ? gold : pct;
  const metricLabel = metric === "winRate" ? "Win rate" : metric === "meanGold10" ? "Gold difference at 10" : "Games with an early death";
  const invalidDates = Boolean(filters.from && filters.to && filters.from > filters.to);
  function download() {
    const payload = { schemaVersion: 1, source,
      description: source === "demo" ? "Illustrative ClimbLoop fixture; not observed player results." : "Derived personal match evidence. Review timestamps before sharing.",
      matches: filtered.map(publicAnalysisMatch) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2) + "\n"], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = `climbloop-${source}-analysis.json`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section id="analysis" className="section-block performance-explorer" aria-labelledby="analysis-title">
    <div className="section-heading wide-heading">
      <div><p className="eyebrow">EXPLORE THE EVIDENCE</p><h2 id="analysis-title">Performance explorer</h2></div>
      <button className="secondary-button" onClick={download} disabled={!filtered.length}>Export filtered JSON</button>
    </div>
    <div className="panel analysis-panel">
      <p className="analysis-note">{source === "demo"
        ? `Illustrative demo · ${matches.length} fixture matches. These rows are separate from the dashboard's illustrative aggregate cards.`
        : `${matches.length} retained matches · descriptive personal history, capped at 100 games. Older cached dashboards need a fresh sync to populate this explorer.`}</p>
      <div className="analysis-filters">
        {(["champion", "role", "patch"] as const).map((field) => <label key={field}>{field.charAt(0).toUpperCase() + field.slice(1)}
          <select value={filters[field]} onChange={(event) => setFilters({ ...filters, [field]: event.target.value })}>
            <option value="">All {field === "patch" ? "patches" : `${field}s`}</option>
            {options(field).map((option) => <option key={option}>{option}</option>)}
          </select></label>)}
        <label>From (UTC)<input type="date" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
        <label>To (UTC)<input type="date" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
        <button className="secondary-button" onClick={() => setFilters(EMPTY_FILTERS)}>Reset filters</button>
      </div>
      <div aria-live="polite" className="analysis-note">{invalidDates ? "The start date must be on or before the end date." : `${summary.games} matching game${summary.games === 1 ? "" : "s"} · ${summary.wins} win${summary.wins === 1 ? "" : "s"}`}{summary.games > 0 && summary.games < 20 ? " · Small sample: comparisons remain provisional." : ""}</div>
      {!filtered.length ? <p className="empty-evidence">No matches in this selection. Reset filters or sync your Riot history.</p> : <>
        <div className="analysis-stats">
          <div><span>Observed win rate</span><strong>{pct(summary.winRate)}</strong><small>95% Wilson interval: {interval(summary.interval)} · n={summary.games}</small></div>
          <div><span>Mean gold difference at 10</span><strong>{gold(summary.meanGold10)}</strong><small>{summary.goldGames}/{summary.games} games with a lane checkpoint</small></div>
          <div><span>Games with a death before 10</span><strong>{pct(summary.earlyDeathRate)}</strong><small>{summary.timingGames}/{summary.games} games with timeline evidence</small></div>
        </div>
        <div className="analysis-chart-heading"><h3>Chronological blocks</h3><label>Chart metric<select value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>
          <option value="winRate">Win rate</option><option value="meanGold10">Gold difference at 10</option><option value="earlyDeathRate">Early-death rate</option>
        </select></label></div>
        <p className="analysis-note">Non-overlapping blocks of up to 10 filtered games, oldest first. Whiskers show 95% Wilson intervals for rates; missing evidence leaves a gap. The last block may be smaller.</p>
        <svg className="analysis-chart" viewBox="0 0 720 235" role="img" aria-label={`${metricLabel} by chronological block; exact values in the block data table below`}>
          <title>{`${metricLabel} by chronological block`}</title>
          {[0, .5, 1].map((fraction) => <g key={fraction}><line x1="80" x2="660" y1={y(min + fraction * span)} y2={y(min + fraction * span)} className="analysis-grid" /><text x="70" y={y(min + fraction * span) + 4} textAnchor="end">{display(min + fraction * span)}</text></g>)}
          {blocks.map((block, index) => {
            const value = block[metric];
            const ci = metric === "winRate" ? block.interval : metric === "earlyDeathRate" ? block.earlyInterval : null;
            const prior = index > 0 ? blocks[index - 1][metric] : null;
            return <g key={block.label}>
              {value !== null && prior !== null && <line x1={x(index - 1)} y1={y(prior)} x2={x(index)} y2={y(value)} className="analysis-series" />}
              {ci && <line x1={x(index)} x2={x(index)} y1={y(ci[0])} y2={y(ci[1])} className="analysis-whisker" />}
              {value !== null && <circle cx={x(index)} cy={y(value)} r="5"><title>{`Games ${block.label}: ${display(value)}, n=${metric === "meanGold10" ? block.goldGames : metric === "earlyDeathRate" ? block.timingGames : block.games}`}</title></circle>}
              <text x={x(index)} y="218" textAnchor="middle">{block.label}</text>
            </g>;
          })}
        </svg>
        <details><summary>View block data</summary><div className="analysis-table-scroll"><table><caption>Chronological blocks within the current filters</caption><thead><tr><th>Games</th><th>Win rate (95% interval)</th><th>Gold at 10</th><th>Early-death rate</th></tr></thead><tbody>
          {blocks.map((block) => <tr key={block.label}><th>{block.label} (n={block.games})</th><td>{pct(block.winRate)} ({interval(block.interval)})</td><td>{gold(block.meanGold10)} (n={block.goldGames})</td><td>{pct(block.earlyDeathRate)} (n={block.timingGames})</td></tr>)}
        </tbody></table></div></details>
        <h3 className="analysis-comparison-title">Champion evidence by role</h3>
        <p className="analysis-note">Adjusted rate = (wins + 10 × role baseline) / (games + 10). The baseline uses all champions in the same role, date and patch selection. A role with very few games can have an extreme baseline. This is an exploratory estimate, not a forecast or a recommendation score.</p>
        <div className="analysis-table-scroll"><table><caption>Observed versus adjusted win rate, with sample sizes</caption><thead><tr><th>Champion / role</th><th>Games</th><th>Observed</th><th>95% Wilson interval</th><th>Role baseline</th><th>Adjusted</th></tr></thead><tbody>
          {groups.map((group) => <tr key={`${group.role}:${group.champion}`}><th>{group.champion}<small>{group.role}</small></th><td>{group.games}{group.games < 20 && <small>Small sample</small>}</td><td>{pct(group.winRate)}</td><td>{interval(group.interval)}</td><td>{pct(group.baseline)}</td><td>{pct(group.adjustedRate)}</td></tr>)}
        </tbody></table></div>
      </>}
      <details className="analysis-methods"><summary>Methods and limitations</summary><p>Intervals describe sampling uncertainty under a binomial model. Repeated games, patch changes and selection effects can violate that model. Filtering many groups can surface chance differences. Missing gold and timeline evidence is excluded from the relevant denominator, never filled with zero. These are descriptive associations; they do not establish causes or prove that following a recommendation improves rank.</p><p>Exports contain timestamps, champions, roles, patches, results and derived metrics. They omit Riot ID, PUUID, match IDs, raw timelines and credentials. Review your history before sharing an export.</p></details>
    </div>
  </section>;
}
