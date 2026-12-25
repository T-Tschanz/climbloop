import type { Named, Names } from '../names';
import type { Advice, Change, Choice, CounterAdvice, CounterPick, DraftView, Seat, Used, View } from '../view';

const el = (id: string) => document.getElementById(id)!;
const ROLE = { TOP: 'Top', JUNGLE: 'Jungle', MID: 'Mid', BOTTOM: 'Bottom', SUPPORT: 'Support' };
const STAGE = { planning: 'Planning', bans: 'Bans', picks: 'Picks', final: 'Final countdown' };
const EMPTY: Record<Exclude<View['status'], 'draft'>, [string, string]> = {
  league: ['Waiting for League', 'Open the League client and ClimbLoop will connect by itself.'],
  idle: ['Connected to League', 'Your draft will appear here when champion select starts.'],
  ended: ['Draft ended', 'Champion select closed before the game started. The next draft will appear here.'],
  loading: ['Draft complete', 'Good luck. The next draft will appear here.'],
  unsupported: ['Queue not supported', 'ClimbLoop follows Ranked Solo/Duo drafts only for now.'],
  problem: ['Connection problem', ''],
};
// Data Dragon does not list stat shards.
const SHARD: Record<number, string> = { 5001: 'Scaling health', 5005: 'Attack speed', 5007: 'Ability haste', 5008: 'Adaptive force',
  5010: 'Move speed', 5011: 'Health', 5013: 'Tenacity and slow resist' };
let names: Names = { champions: {}, runes: {}, items: {} };
let view: View | null = null;
let deadline: number | null = null;
let online = false;

function node(tag: string, className = '', text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}
const nameOf = (id: number) => names.champions[id]?.name ?? 'Champion ' + id;

function picture(kind: Named, id: number, className: string) {
  const frame = node('span', className);
  if (kind[id]) {
    const image = document.createElement('img');
    image.src = kind[id].icon;
    image.alt = '';
    image.onerror = () => image.remove();
    frame.append(image);
  }
  return frame;
}

const portrait = (id: number) => picture(names.champions, id, 'portrait');

function seat(s: Seat) {
  const row = node('li', `seat${s.you ? ' you' : ''}${s.turn ? ' turn' : ''}${s.championId ? '' : ' open'}`);
  const text = node('span', 'text');
  const waiting = s.turn === 'pick' ? 'Picking' : s.turn === 'ban' ? 'Banning' : 'Not picked';
  text.append(node('strong', '', s.championId ? nameOf(s.championId) : waiting));
  const label = [s.you ? 'You' : '', s.role ? ROLE[s.role] : ''].filter(Boolean).join(' · ');
  if (label) text.append(node('small', '', label));
  row.append(portrait(s.championId), text);
  return row;
}

function bans(id: string, ids: number[]) {
  el(id).replaceChildren(...ids.map(champion => {
    const item = portrait(champion);
    item.title = nameOf(champion);
    item.setAttribute('role', 'img');
    item.setAttribute('aria-label', nameOf(champion));
    return item;
  }));
  if (!ids.length) el(id).textContent = 'None yet';
}

function describe(change: Change | null, draft: DraftView) {
  if (!change) return '';
  if (change.kind === 'role') return `Your role is now ${ROLE[change.role]}.`;
  const moved = draft[change.team].filter(s => change.slots.includes(s.slot));
  if (change.team === 'enemies') return `The enemy team traded ${moved.map(s => nameOf(s.championId)).join(' and ')}.`;
  return 'Champion trade: ' + moved.map(s =>
    `${s.you ? 'you now have' : 'your ' + (s.role ? ROLE[s.role].toLowerCase() : 'teammate') + ' now has'} ${nameOf(s.championId)}`).join(', ') + '.';
}

function entry(kind: Named, id: number, detail = '') {
  const row = node('li', 'entry');
  const label = node('span', 'text');
  label.append(node('span', '', kind[id]?.name ?? 'Unknown ' + id));
  if (detail) label.append(node('small', '', detail));
  row.append(picture(kind, id, 'icon'), label);
  return row;
}

function column(title: string, rows: HTMLElement[]) {
  const block = node('div', 'column');
  const list = node('ul');
  list.append(...rows);
  block.append(node('h3', '', title), list);
  return block;
}

// Riot's match data never lists the support starting item as a purchase, so it cannot be counted.
const WORLD_ATLAS = 3865;

function details(choice: Choice, support: boolean) {
  const box = node('div', 'details');
  const rune = (id: number) => entry(names.runes, id);
  const item = (used: Used) => entry(names.items, used.item, used.games + ' games');
  const tree = (id: number) => names.runes[id]?.name ?? 'Runes';
  box.append(
    column(tree(choice.primary), choice.perks.slice(1, 4).map(rune)),
    column(tree(choice.secondary), choice.perks.slice(4).map(rune)),
    column('First item', choice.firstItems.length
      ? choice.firstItems.map(item) : [node('li', 'quiet', 'Too few games')]),
  );
  box.append(node('p', 'quiet', `Shards: ${choice.shards.map(id => SHARD[id] ?? id).join(', ')}. ` +
    `Exact page used in ${choice.pageGames} of ${choice.games} games.`));
  const { starters, boots, laterItems } = choice;
  // Older data has none of these, so the row appears only when there is something to show.
  if (starters || boots || laterItems.length) box.append(
    column(starters ? `Start (${starters.games} games)` : 'Start', starters ? [
      ...(support && !starters.items.includes(WORLD_ATLAS) ? [entry(names.items, WORLD_ATLAS, 'Not in the match data')] : []),
      ...[...new Set(starters.items)].map(id => {
        const count = starters.items.filter(other => other === id).length;
        return entry(names.items, id, count > 1 ? count + ' of these' : '');
      }),
    ] : [node('li', 'quiet', 'Too few games')]),
    column('Boots', boots ? [item(boots)] : [node('li', 'quiet', 'Too few games')]),
    column('After the top first item', laterItems.length ? laterItems.map(item) : [node('li', 'quiet', 'Too few games')]),
  );
  return box;
}

function adviceNote(advice: Advice): string {
  switch (advice.state) {
    case 'off': return 'Off in real drafts until you approve the options from real matches.';
    case 'missing': return 'No options file was found on this PC.';
    case 'patch': return `The options are for patch ${advice.patch}, so they are hidden in this draft.`;
    case 'waiting': return 'Options appear here once you lock in a champion.';
    case 'none': return `Too few games with ${nameOf(advice.championId)} ${ROLE[advice.role].toLowerCase()} to show options.`;
    case 'ready': return `${nameOf(advice.championId)} ${ROLE[advice.role].toLowerCase()}, ${advice.games} games on patch ${advice.patch}. Most used first.` +
      (advice.reviewed ? '' : ' Not approved yet.');
  }
}

let shown = '';
let selected = { key: '', index: 0 };
/** Redrawn only when it changes, so timer updates do not steal keyboard focus. */
function renderAdvice(advice: Advice) {
  text('advice-note', adviceNote(advice));
  const key = advice.state === 'ready' ? advice.championId + advice.role : '';
  if (selected.key !== key) selected = { key, index: 0 };
  const state = JSON.stringify([advice, selected.index]);
  if (state === shown) return;
  shown = state;
  if (advice.state !== 'ready') return el('choices').replaceChildren();
  const tabs = node('div', 'tabs');
  tabs.append(...advice.choices.map((choice, index) => {
    const button = node('button', 'tab');
    button.setAttribute('aria-pressed', String(index === selected.index));
    const label = node('span', 'text');
    label.append(node('strong', '', names.runes[choice.perks[0]]?.name ?? 'Unknown ' + choice.perks[0]),
      node('small', '', `${choice.games} of ${advice.games} games`));
    button.append(picture(names.runes, choice.perks[0], 'icon'), label);
    button.onclick = () => {
      selected.index = index;
      renderAdvice(advice);
      el('choices').querySelectorAll('button')[index].focus();
    };
    return button;
  }));
  el('choices').replaceChildren(tabs, details(advice.choices[selected.index], advice.role === 'SUPPORT'));
}

function counterNote(counters: CounterAdvice): string {
  switch (counters.state) {
    case 'missing': return 'No counterpicks file was found on this PC.';
    case 'patch': return `The counterpicks are for patch ${counters.patch}, so they are hidden in this draft.`;
    case 'waiting': return 'Options appear here when an enemy who may be in your role is picked.';
    case 'none': return `Lane matchups made no measurable difference for ${ROLE[counters.role].toLowerCase()} in the collected games.`;
    case 'ready': return 'Estimated gold lead over the lane opponent at 15 minutes, not the chance to win. ' +
      `The opponent is a guess. Patch ${counters.patch}.` + (counters.reviewed ? '' : ' Not approved yet.');
    default: return '';
  }
}

/** Rounded to 50, because the estimate is not finer than that. */
function goldLead(lead: number) {
  const gold = Math.round(Math.abs(lead) / 50) * 50;
  return gold ? `${gold} gold ${lead > 0 ? 'ahead' : 'behind'}` : 'About even';
}

function pick(p: CounterPick) {
  const row = node('li', 'entry');
  const label = node('span', 'text');
  label.append(node('span', '', nameOf(p.championId)),
    node('small', '', p.lead === null ? `Too few games (${p.games})` : `${goldLead(p.lead)}, ${p.games} games`));
  row.append(picture(names.champions, p.championId, 'icon'), label);
  return row;
}

let countersShown = '';
let opponent = 0;
/** Redrawn only when it changes, like the options below it. */
function renderCounters(counters: CounterAdvice) {
  text('counters-note', counterNote(counters));
  // A chosen enemy stays selected while they are still a possible opponent.
  const current = counters.state === 'ready' ? counters.opponents.find(o => o.championId === opponent) ?? counters.opponents[0] : null;
  const state = JSON.stringify([counters, current?.championId]);
  if (state === countersShown) return;
  countersShown = state;
  if (counters.state !== 'ready' || !current) return el('opponents').replaceChildren();
  const role = ROLE[counters.role].toLowerCase();
  const tabs = node('div', 'tabs');
  tabs.append(...counters.opponents.map((o, index) => {
    const button = node('button', 'tab');
    button.setAttribute('aria-pressed', String(o === current));
    const label = node('span', 'text');
    label.append(node('strong', '', nameOf(o.championId)), node('small', '', `${o.likely ? 'Likely' : 'Maybe'} ${role}`));
    button.append(portrait(o.championId), label);
    button.onclick = () => {
      opponent = o.championId;
      renderCounters(counters);
      el('opponents').querySelectorAll('button')[index].focus();
    };
    return button;
  }));
  const lists = node('div', 'matchups');
  lists.append(
    column('Champions you play', current.yours.length ? current.yours.map(pick)
      : [node('li', 'quiet', `None available from your recent ${role} games`)]),
    column('Others usually ahead', current.others.length ? current.others.map(pick)
      : [node('li', 'quiet', 'None with enough games')]),
  );
  el('opponents').replaceChildren(tabs, lists);
}

function text(id: string, value: string) {
  // Unchanged text is left alone so screen readers do not repeat it.
  if (el(id).textContent !== value) el(id).textContent = value;
}

function tick() {
  const seconds = deadline === null ? null : Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  text('clock', seconds === null ? '' : String(seconds));
  el('clock').classList.toggle('late', seconds !== null && seconds <= 10);
}

function render() {
  const draft = online ? view?.draft ?? null : null;
  el('draft').hidden = !draft;
  el('empty').hidden = !!draft;
  if (draft) {
    const you = draft.allies.find(s => s.you);
    text('stage', you?.turn === 'pick' ? 'Your pick' : you?.turn === 'ban' ? 'Your ban' : STAGE[draft.stage]);
    text('note', (view!.simulated ? 'Simulated draft' : 'Ranked Solo/Duo') + (view!.simulated || !draft.patch ? '' : ' · Patch ' + draft.patch));
    el('allies').replaceChildren(...draft.allies.map(seat));
    el('enemies').replaceChildren(...draft.enemies.map(seat));
    bans('ally-bans', draft.bans.allies);
    bans('enemy-bans', draft.bans.enemies);
    text('change', describe(view!.change, draft));
  } else {
    const [title, hint] = !online || !view || view.status === 'draft'
      ? ['ClimbLoop stopped', 'Close this window and start ClimbLoop again.'] : EMPTY[view.status];
    text('stage', title);
    text('note', view?.simulated ? 'Simulated draft' : '');
    text('hint', view?.status === 'problem' && online ? view.detail : hint);
    deadline = null;
  }
  el('advice').hidden = !online || !view;
  // Only useful before the player locks in. The options panel takes over from there.
  el('counters').hidden = !draft || view!.counters.state === 'off' || view!.counters.state === 'locked';
  if (draft) renderCounters(view!.counters);
  if (online && view) renderAdvice(view.advice);
  tick();
}

const events = new EventSource('/events' + location.search);
events.addEventListener('names', event => { names = JSON.parse(event.data); shown = ''; countersShown = ''; render(); });
events.addEventListener('view', event => {
  view = JSON.parse(event.data) as View;
  online = true;
  const left = view.draft?.remainingMs ?? null;
  deadline = left === null ? null : performance.now() + left;
  render();
});
// Never leave an old draft on screen after the companion stops.
events.onerror = () => { online = false; render(); };
setInterval(tick, 200);
