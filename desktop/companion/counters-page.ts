import { doesWell, MIN_GAMES, recordsAgainst, type CountersFile } from './counters';
import type { Named } from './names';

const TITLE = { TOP: 'Top', MID: 'Mid' };
const safe = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** One local page listing every counterpick the window could show, for the owner's review. */
export function countersPage(file: CountersFile, champions: Named): string {
  const name = (id: number) => safe(champions[id]?.name ?? 'Champion ' + id);
  const sections = (['TOP', 'MID'] as const).map(role => {
    const met = file.roles[role];
    const rows = [...met].sort((a, b) => b[1] - a[1]).flatMap(([id, games]) => {
      const picks = recordsAgainst(id, file.lanes[role]).filter(doesWell).slice(0, 4);
      return picks.length ? [`<tr><th scope="row">${name(id)}</th><td>${games}</td><td>${picks.map(p =>
        `<span>${name(p.championId)} <small>+${Math.round(p.lead / 50) * 50} gold, ${p.games} games</small></span>`).join('')}</td></tr>`] : [];
    });
    return `<h2>${TITLE[role]}</h2>` + (rows.length
      ? `<p>${rows.length} of ${met.length} opponents have a counterpick to show.</p><table><thead><tr><th>Opponent</th><th>Games</th><th>Usually ahead of them at 15 minutes</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '<p>No matchup has enough games yet.</p>');
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ClimbLoop counterpicks</title>
<style>:root{color-scheme:dark}body{margin:0 auto;max-width:900px;padding:32px 20px;background:#090e11;color:#eef6f4;font:15px/1.5 "Segoe UI",system-ui,sans-serif}p,small{color:#a5b7b3}h2{margin:36px 0 4px;color:#85ebbb}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:7px 10px 7px 0;border-bottom:1px solid #29363a;vertical-align:top}td span{display:inline-block;margin-right:20px;white-space:nowrap}</style>
<h1>Counterpicks to review</h1>
<p>Patch ${safe(file.patch)}, ${file.matches} matches with lane gold. A matchup needs at least ${MIN_GAMES} games. The gold lead is an estimate that starts from how far ahead each champion usually is and moves toward the matchup's own games as they add up. It describes the lane at 15 minutes, not the chance to win. Jungle, bottom and support are left out, because matchups made no measurable difference there.</p>
${sections.join('\n')}</html>`;
}
