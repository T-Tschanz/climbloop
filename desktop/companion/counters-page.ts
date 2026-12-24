import { doesWell, MIN_GAMES, recordsAgainst, ROLES, type CountersFile } from './counters';
import type { Named } from './names';

const TITLE = { TOP: 'Top', JUNGLE: 'Jungle', MID: 'Mid', BOTTOM: 'Bottom', SUPPORT: 'Support' };
const safe = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** One local page listing every counterpick the window could show, for Tyler's review. */
export function countersPage(file: CountersFile, champions: Named): string {
  const name = (id: number) => safe(champions[id]?.name ?? 'Champion ' + id);
  const sections = ROLES.map(role => {
    const data = file.roles[role];
    const rows = [...data.champions].sort((a, b) => b[2] - a[2]).flatMap(([id, , games]) => {
      const picks = recordsAgainst(id, data).filter(doesWell).slice(0, 4);
      return picks.length ? [`<tr><th scope="row">${name(id)}</th><td>${games}</td><td>${picks.map(p =>
        `<span>${name(p.championId)} <small>${p.wins} of ${p.games}</small></span>`).join('')}</td></tr>`] : [];
    });
    return `<h2>${TITLE[role]}</h2>` + (rows.length
      ? `<p>${rows.length} of ${data.champions.length} opponents have a counterpick to show.</p><table><thead><tr><th>Opponent</th><th>Games</th><th>Winning record into them (games won)</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
      : '<p>No matchup has enough games yet.</p>');
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ClimbLoop counterpicks</title>
<style>:root{color-scheme:dark}body{margin:0 auto;max-width:900px;padding:32px 20px;background:#090e11;color:#eef6f4;font:15px/1.5 "Segoe UI",system-ui,sans-serif}p,small{color:#a5b7b3}h2{margin:36px 0 4px;color:#85ebbb}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:7px 10px 7px 0;border-bottom:1px solid #29363a;vertical-align:top}td span{display:inline-block;margin-right:20px;white-space:nowrap}</style>
<h1>Counterpicks to review</h1>
<p>Patch ${safe(file.patch)}, ${file.matches} matches. A matchup needs at least ${MIN_GAMES} games. The order uses a cautious estimate that leans on how each champion does overall, so a lucky run counts for less. So far, results between lane opponents vary about as much as luck would, so treat these as weak hints.</p>
${sections.join('\n')}</html>`;
}
