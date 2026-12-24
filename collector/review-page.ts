import type { Role } from "../lib/types";
import type { BuildOption, OptionsFile, Picked } from "../lib/draft/catalog-build/options";
import { SHARD_NAMES, type StaticData } from "../lib/draft/catalog-build/static-data";

const percent = (part: number, whole: number) => `${Math.round(100 * part / whole)}%`;

const WORLD_ATLAS = 3865;

/** Self-contained page. Names are plain JSON, inserted only with textContent. */
export function reviewPage(file: OptionsFile, data: StaticData): string {
  const item = (id: number) => data.items[id]?.name ?? `Item ${id}`;
  const rune = (id: number) => data.runes[id] ?? SHARD_NAMES[id] ?? `Rune ${id}`;
  const step = ({ value, counts }: Picked<number>) => `${item(value)} (${counts.games} games)`;
  const start = (option: BuildOption, role: Role) => {
    if (!option.starters) return "No data yet";
    const bought = option.starters.value.map(item).join(" + ");
    // Collected matches never list it, so silence would look like supports skip it.
    return role === "SUPPORT" && !option.starters.value.includes(WORLD_ATLAS)
      ? `${bought}. World Atlas is not in the match data, so it is missing here.` : bought;
  };
  const describe = (option: BuildOption, games: number, role: Role) => ({
    name: rune(option.keystone),
    use: `Picked in ${percent(option.counts.games, games)} of games. Won ${option.counts.wins} of ${option.counts.games}.`,
    lines: [
      [rune(option.page.primary), option.page.perks.slice(1, 4).map(rune).join(", ")],
      [rune(option.page.secondary), option.page.perks.slice(4).map(rune).join(", ")],
      ["Shards", option.page.shards.map(rune).join(", ")],
      ["Exact page", `${option.pageCounts.games} of ${option.counts.games} games`],
      ["Start", start(option, role)],
      ["First item", option.firstItems.map(step).join(", ") || "Too few games"],
      ["Then", option.path.slice(1).map(step).join(" → ") || "No data yet"],
      ["Boots", option.boots ? step(option.boots) : "No data yet"],
    ],
  });
  const view = file.groups.map(group => ({
    name: data.champions[group.championId], role: group.role, games: group.counts.games,
    options: group.options.map(option => describe(option, group.counts.games, group.role)),
  })).sort((a, b) => b.games - a.games);
  const json = JSON.stringify(view).replace(/</g, "\\u003c");
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ClimbLoop options, patch ${file.patch}</title><style>
:root{color-scheme:light dark;--line:color-mix(in srgb,currentColor 18%,transparent)}
body{font:15px/1.5 system-ui,sans-serif;max-width:1100px;margin:0 auto;padding:32px 20px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px}p{margin:0 0 8px;max-width:75ch}
.quiet{opacity:.7}form{display:flex;gap:8px;margin:20px 0}input,select{font:inherit;padding:6px 10px}
.options{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.option{border:1px solid var(--line);border-radius:8px;padding:14px}h3{font-size:16px;margin:0}
dl{display:grid;grid-template-columns:90px 1fr;gap:4px 10px;margin:10px 0 0}dt{opacity:.7}dd{margin:0}
</style></head><body>
<h1>Rune and item options to review</h1>
<p>Patch ${file.patch}, from ${file.matches.toLocaleString("en-US")} ranked games played ${day(file.from)} to ${day(file.to)}. ${file.groups.length} champion and role pairs have enough games. ${file.uncovered} do not and are left out.</p>
<p class="quiet">Options are ordered by how often players pick them, not by win rate. Wins show what happened, not that a choice caused it.</p>
<form><input id="search" type="search" placeholder="Champion" aria-label="Champion"><select id="role" aria-label="Role"><option value="">All roles</option><option>TOP</option><option>JUNGLE</option><option>MID</option><option>BOTTOM</option><option>SUPPORT</option></select></form>
<main id="list"></main>
<script type="application/json" id="data">${json}</script>
<script>
const groups=JSON.parse(document.getElementById("data").textContent),list=document.getElementById("list");
const search=document.getElementById("search"),role=document.getElementById("role");
function make(tag,text,parent,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n}
function draw(){
  list.replaceChildren();
  const q=search.value.trim().toLowerCase();
  const found=groups.filter(g=>g.name.toLowerCase().includes(q)&&(!role.value||g.role===role.value));
  if(!found.length)make("p","No champion with enough games matches.",list);
  for(const g of found){
    const h=make("h2",g.name+" ",list);make("span",g.role.toLowerCase()+", "+g.games+" games",h,"quiet");
    const row=make("div",null,list,"options");
    for(const o of g.options){
      const box=make("section",null,row,"option");make("h3",o.name,box);make("span",o.use,box,"quiet");
      const dl=make("dl",null,box);for(const [k,v] of o.lines){make("dt",k,dl);make("dd",v,dl)}
    }
  }
}
document.querySelector("form").addEventListener("submit",e=>e.preventDefault());
search.addEventListener("input",draw);role.addEventListener("change",draw);draw();
</script></body></html>
`;
}
