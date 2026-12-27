"use strict";
const data = JSON.parse(document.getElementById("data").textContent);
const nav = document.querySelector("nav"), main = document.querySelector("main");
const SVG = "http://www.w3.org/2000/svg";

function make(tag, text, parent, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
function draw(tag, attrs, parent, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  parent.append(node);
  return node;
}
function table(parent, heads, rows) {
  const node = make("table", null, make("div", null, parent, "scroll"));
  const head = make("tr", null, make("thead", null, node));
  for (const [name, cls] of heads) make("th", name, head, cls).scope = "col";
  const body = make("tbody", null, node);
  for (const row of rows) {
    const line = make("tr", null, body);
    row.forEach(([value, cls], i) => make("td", value, line, [heads[i][1], cls].filter(Boolean).join(" ")));
  }
}
const gold = value => value === null ? "Not available" : (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toLocaleString();
const minute = ms => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
const when = iso => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const W = 800, LEFT = 52, RIGHT = 12, TOP = 26;
/** One lead over time. Each measure has its own chart because their scales differ. */
function chart(parent, game, key, name, height) {
  const points = game.curve.filter(point => point[key] !== null);
  if (points.length < 2) return null;
  const end = game.curve[game.curve.length - 1].at;
  const reach = Math.max(500, ...points.map(point => Math.abs(point[key])));
  const step = [500, 1000, 2000, 5000, 10000, 20000].find(size => reach / size <= 2) || 50000;
  const low = Math.min(-step, Math.floor(Math.min(...points.map(p => p[key])) / step) * step);
  const high = Math.max(step, Math.ceil(Math.max(...points.map(p => p[key])) / step) * step);
  const bottom = height - 22;
  const x = at => LEFT + at / end * (W - LEFT - RIGHT);
  const y = value => TOP + (high - value) / (high - low) * (bottom - TOP);
  const svg = draw("svg", { viewBox: `0 0 ${W} ${height}`, role: "img", "aria-label": name + " over the game. The table below lists the values." }, parent);
  draw("text", { x: 0, y: 12, class: "name" }, svg, name);
  for (let value = low; value <= high; value += step) {
    draw("line", { x1: LEFT, x2: W - RIGHT, y1: y(value), y2: y(value), class: value ? "grid" : "zero" }, svg);
    draw("text", { x: LEFT - 8, y: y(value) + 4, "text-anchor": "end" }, svg,
      value ? (value > 0 ? "+" : "−") + Math.abs(value) / 1000 + "k" : "0");
  }
  for (let at = 0; at <= end; at += 300000)
    draw("text", { x: x(at), y: height - 4, "text-anchor": at ? "middle" : "start" }, svg, minute(at));
  draw("path", { class: "lead", d: points.map((p, i) => (i ? "L" : "M") + x(p.at).toFixed(1) + " " + y(p[key]).toFixed(1)).join("") }, svg);
  const lineAt = at => {
    const after = points.findIndex(point => point.at >= at);
    const b = points[after < 0 ? points.length - 1 : after], a = points[Math.max(0, after < 0 ? points.length - 1 : after - 1)];
    return y(a === b ? a[key] : a[key] + (b[key] - a[key]) * (at - a.at) / (b.at - a.at));
  };
  for (const { at } of game.kills ? game.kills.rows : []) {
    const cx = x(Math.min(at, end)), cy = lineAt(at);
    draw("path", { class: "kill", d: `M${cx} ${cy - 7}l6.5 11h-13z` }, svg);
  }
  for (const at of game.deaths) draw("circle", { class: "dead", cx: x(Math.min(at, end)), cy: lineAt(at), r: 5 }, svg);
  const cross = draw("line", { class: "cross", y1: TOP, y2: bottom, visibility: "hidden" }, svg);
  return { svg, cross, x, end };
}

function charts(parent, game) {
  const box = make("div", null, parent, "charts");
  const drawn = [chart(box, game, "team", "Your team's gold lead", 230), chart(box, game, "lane", game.leadName, 180)].filter(Boolean);
  if (!drawn.length) return box.remove();
  const tip = make("div", null, box, "tip");
  tip.hidden = true;
  let index = 0;
  const hide = () => { tip.hidden = true; for (const c of drawn) c.cross.setAttribute("visibility", "hidden"); };
  const point = i => {
    index = Math.max(0, Math.min(game.curve.length - 1, i));
    const p = game.curve[index];
    tip.replaceChildren();
    make("div", minute(p.at), tip, "quiet");
    for (const [label, value] of [["team", p.team], ["you", p.lane]]) {
      const row = make("div", null, tip);
      make("b", gold(value), row);
      row.append(" " + label);
    }
    for (const c of drawn) {
      for (const side of ["x1", "x2"]) c.cross.setAttribute(side, c.x(p.at));
      c.cross.setAttribute("visibility", "visible");
    }
    tip.hidden = false;
    const place = drawn[0].x(p.at) / W * box.clientWidth;
    tip.style.left = (place > box.clientWidth / 2 ? place - tip.offsetWidth - 12 : place + 12) + "px";
    tip.style.top = "30px";
  };
  for (const c of drawn) {
    c.svg.addEventListener("pointermove", event => {
      const area = c.svg.getBoundingClientRect();
      const at = ((event.clientX - area.left) / area.width * W - LEFT) / (W - LEFT - RIGHT) * c.end;
      point(game.curve.reduce((best, p, i) => Math.abs(p.at - at) < Math.abs(game.curve[best].at - at) ? i : best, 0));
    });
    c.svg.addEventListener("pointerleave", hide);
  }
  box.tabIndex = 0;
  box.setAttribute("aria-label", "Gold charts. Use the left and right arrow keys to read each minute.");
  box.addEventListener("focus", () => { if (box.matches(":focus-visible")) point(index); });
  box.addEventListener("blur", hide);
  box.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    point(index + (event.key === "ArrowLeft" ? -1 : 1));
  });
  const legend = make("p", null, parent, "legend quiet");
  if (game.kills && game.kills.rows.length) make("span", "Your kills", legend, "kills");
  if (game.deaths.length) make("span", "Your deaths", legend, "deaths");
  const more = make("details", null, parent);
  make("summary", "Gold leads as a table", more);
  table(more, [["Time"], ["Team", "num"], ["You", "num"]], game.curve.map(p => [[minute(p.at)], [gold(p.team)], [gold(p.lane)]]));
}

function findings(parent, title, list, tag) {
  const box = make("section", null, parent);
  make("h2", title, box);
  const items = make(tag, null, box);
  for (const { title: name, detail } of list) {
    const item = make("li", null, items);
    make("h3", name, item);
    make("p", detail, item, "quiet");
  }
}

const WORDS = { better: "Better", worse: "Worse", usual: "Usual", close: "Close to usual" };
function show(game) {
  main.replaceChildren();
  const top = make("div", null, main, "top");
  make("h2", game.champion + (game.opponent ? " against " + game.opponent : ""), top);
  make("span", game.won ? "Win" : "Loss", top, game.won ? "win" : "loss");
  make("span", game.score, top);
  make("span", [game.role, game.length, when(game.playedAt), "patch " + game.patch].join(", "), top, "quiet");

  const box = make("div", null, main, "findings");
  if (game.improve.length) findings(box, "Look at first", game.improve, "ol");
  if (game.good.length) findings(box, "What went well", game.good, "ul");
  if (!box.childNodes.length) make("p", "Nothing in this game stood out from the rest.", box);

  const gold = make("section", null, main);
  make("h2", "How the gold moved", gold);
  if (game.hasTimeline) charts(gold, game);
  else make("p", "Riot has no minute-by-minute record of this game.", gold, "quiet");

  const compare = make("section", null, main);
  make("h2", "Compared with your usual", compare);
  table(compare, [["Measure"], ["This game", "num"], ["Your usual", "num"], ["Compared"]],
    game.metrics.map(m => [[m.name], [m.value], [m.usual], [WORDS[m.verdict] || "", m.verdict]]));
  make("p", game.basis, compare, "quiet").style.marginTop = "8px";

  if (game.kills) {
    const kills = make("section", null, main);
    make("h2", "Kills", kills);
    make("p", game.kills.summary, kills);
    if (game.kills.rows.length) table(kills, [["Time", "num"], ["Killed"], ["Where"], ["Help"], ["What followed"]],
      game.kills.rows.map(k => [[k.time], [k.victim], [k.zone, "quiet"], [k.help], [k.after, "quiet"]]));
  }
  if (game.moments.length) {
    const events = make("section", null, main);
    make("h2", "Deaths and objectives", events);
    table(events, [["Time", "num"], ["Event"], ["Detail"]],
      game.moments.map(m => [[m.time], [m.what, m.tone === "death" ? "event worse" : "event"], [m.detail, "quiet"]]));
  }
  if (game.build.length || game.keystone) {
    const items = make("section", null, main);
    make("h2", "Your build", items);
    const list = make("ul", null, items, "build");
    const add = (name, note) => { const item = make("li", name, list); make("small", note, item); };
    if (game.keystone) add(game.keystone, "Keystone");
    for (const { name, time } of game.build) add(name, time);
  }
}

document.getElementById("label").textContent = data.label;
if (data.note) { const note = document.getElementById("note"); note.textContent = data.note; note.hidden = false; }

const CARD = 340, CARD_HEIGHT = 130;
/** One dot per game, oldest on the left, with the average of up to five games as a line. */
function history(parent, metric) {
  const points = metric.points, values = points.map(point => point.value);
  let low = Math.min(...values), high = Math.max(...values);
  if (low === high) { low -= 1; high += 1; }
  const left = 44, right = 6, top = 8, bottom = CARD_HEIGHT - 20;
  const x = i => left + i / Math.max(1, points.length - 1) * (CARD - left - right);
  const y = value => bottom - (value - low) / (high - low) * (bottom - top);
  const svg = draw("svg", { viewBox: `0 0 ${CARD} ${CARD_HEIGHT}`, role: "img", tabindex: 0,
    "aria-label": `${metric.name} by game, oldest first. Use the left and right arrow keys to read each game.` }, parent);
  const lowest = points.find(p => p.value === low), highest = points.find(p => p.value === high);
  for (const p of [lowest, highest]) if (p) {
    draw("line", { class: "grid", x1: left, x2: CARD, y1: y(p.value), y2: y(p.value) }, svg);
    draw("text", { x: left - 10, y: y(p.value) + 4, "text-anchor": "end" }, svg, p.shown);
  }
  if (low < 0 && high > 0) draw("line", { class: "zero", x1: left, x2: CARD, y1: y(0), y2: y(0) }, svg);
  draw("path", { class: "lead", d: points.map((p, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(p.average).toFixed(1)).join("") }, svg);
  points.forEach((p, i) => draw("circle", { class: "dot " + (p.won ? "won" : "lost"), cx: x(i), cy: y(p.value), r: 4 }, svg));
  const day = iso => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
  draw("text", { x: left, y: CARD_HEIGHT - 3 }, svg, day(points[0].at));
  draw("text", { x: CARD, y: CARD_HEIGHT - 3, "text-anchor": "end" }, svg, day(points[points.length - 1].at));
  const cross = draw("line", { class: "cross", y1: top, y2: bottom, visibility: "hidden" }, svg);
  const tip = make("div", null, parent, "tip");
  tip.hidden = true;
  let index = points.length - 1;
  const hide = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
  const point = i => {
    index = Math.max(0, Math.min(points.length - 1, i));
    const p = points[index];
    tip.replaceChildren();
    make("b", p.shown, tip);
    make("div", `${p.champion}, ${p.won ? "win" : "loss"}, ${when(p.at)}`, tip, "quiet");
    for (const side of ["x1", "x2"]) cross.setAttribute(side, x(index));
    cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    const at = x(index) / CARD * parent.clientWidth;
    tip.style.left = Math.max(8, Math.min(parent.clientWidth - tip.offsetWidth - 8, at - tip.offsetWidth / 2)) + "px";
    // Below the plot, so it never covers the dots or the averages above them.
    tip.style.top = svg.getBoundingClientRect().bottom - parent.getBoundingClientRect().top - 12 + "px";
  };
  svg.addEventListener("pointermove", event => {
    const area = svg.getBoundingClientRect();
    point(Math.round(((event.clientX - area.left) / area.width * CARD - left) / (CARD - left - right) * (points.length - 1)));
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("focus", () => { if (svg.matches(":focus-visible")) point(index); });
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    point(index + (event.key === "ArrowLeft" ? -1 : 1));
  });
}

/** A table whose last column is a bar, so the value is always readable as text. */
function bars(parent, heads, rows) {
  const most = Math.max(...rows.map(row => row.size));
  table(parent, [...heads, ["", "track"]], rows.map(row => [...row.cells.map(cell => [cell]), [""]]));
  parent.querySelectorAll("tbody tr").forEach((line, i) => {
    make("span", null, line.lastElementChild, "bar").style.width = (most ? rows[i].size / most * 100 : 0) + "%";
  });
}

const CHANGE = { better: "Better lately", worse: "Worse lately" };
const trendsBox = document.getElementById("trends");
function showTrend(trend, body) {
  body.replaceChildren();
  if (trend.habits.length) {
    const section = make("section", null, body);
    make("h2", "What keeps coming up", section);
    const list = make("ul", null, section, "habits");
    for (const habit of trend.habits) {
      const item = make("li", null, list);
      make("strong", habit.count, item);
      make("p", habit.title, item);
      if (habit.detail) make("p", habit.detail, item, "quiet");
    }
  }
  const numbers = make("section", null, body);
  make("h2", "Your numbers over time", numbers);
  if (trend.metrics.length) {
    const legend = make("p", null, numbers, "legend dots quiet");
    make("span", "Win", legend, "won");
    make("span", "Loss", legend, "lost");
    make("span", "Average of the last five games", legend, "line");
    const cards = make("div", null, numbers, "cards");
    cards.style.marginTop = "10px";
    for (const metric of trend.metrics) {
      const card = make("div", null, cards, "card");
      make("h3", metric.name, card);
      const line = make("p", metric.then === null ? `Average ${metric.now}` : `${metric.now} in the last 10 games, ${metric.then} before`, card);
      if (metric.change) { line.append(". "); make("span", CHANGE[metric.change], line, "nowrap " + metric.change); }
      make("p", `${metric.wins} in wins, ${metric.losses} in losses${metric.split ? ", a clear gap" : ""}.`, card, metric.split ? "" : "quiet");
      history(card, metric);
    }
  } else make("p", "Pick a role above. These numbers mean different things in different roles.", numbers, "quiet");
  if (trend.deaths) {
    const section = make("section", null, body);
    make("h2", "Where and when you die", section);
    const places = make("div", null, section, "places");
    bars(make("div", null, places, "panel"), [["Area"], ["Deaths", "num"], ["Games", "num"]],
      trend.zones.map(zone => ({ cells: [zone.name, zone.deaths, zone.games], size: zone.deaths })));
    bars(make("div", null, places, "panel"), [["Time"], ["Deaths per game", "num"], ["Games", "num"]],
      trend.phases.map(phase => ({ cells: [phase.name, phase.perGame.toFixed(1), phase.games], size: phase.perGame })));
  }
  make("p", "\u201cLately\u201d and \u201ca clear gap\u201d appear only when two groups of games differ by more than your games usually vary. That can still be chance, a new patch or different opponents, and it does not show what caused a result.", body, "quiet");
}
if (data.trends.length) {
  const pick = make("div", null, trendsBox, "pick");
  const label = make("label", "Show ", pick);
  const select = make("select", null, label);
  data.trends.forEach((trend, i) => { make("option", `${trend.label} (${trend.games} games)`, select).value = i; });
  const record = make("span", null, pick, "quiet");
  const body = make("div", null, trendsBox);
  body.style.cssText = "display:grid;gap:30px";
  const update = () => { const trend = data.trends[select.value]; record.textContent = trend.record; showTrend(trend, body); };
  select.addEventListener("change", update);
  update();
} else make("p", "Trends need at least five games.", trendsBox, "quiet");

const views = document.querySelectorAll("[data-view]");
function open(view) {
  for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.view === view));
  trendsBox.hidden = view !== "trends";
  document.querySelector(".layout").hidden = view === "trends";
}
for (const button of views) button.addEventListener("click", () => open(button.dataset.view));
open(location.hash === "#trends" ? "trends" : "games");

const buttons = data.games.map(game => {
  const button = make("button", null, nav);
  button.type = "button";
  make("span", game.champion, button);
  make("span", game.won ? "Win" : "Loss", button, game.won ? "win" : "loss");
  make("small", when(game.playedAt), button);
  make("small", game.score, button);
  button.addEventListener("click", () => select(game, button));
  return button;
});
function select(game, button) {
  for (const other of buttons) other.setAttribute("aria-current", String(other === button));
  show(game);
}
if (data.games.length) select(data.games[0], buttons[0]);
