import type { Champions } from '../champions';
import type { Change, DraftView, Seat, View } from '../view';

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
let champions: Champions = {};
let view: View | null = null;
let deadline: number | null = null;
let online = false;

function node(tag: string, className = '', text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}
const nameOf = (id: number) => champions[id]?.name ?? 'Champion ' + id;

function portrait(id: number) {
  const frame = node('span', 'portrait');
  if (champions[id]) {
    const image = document.createElement('img');
    image.src = champions[id].icon;
    image.alt = '';
    image.onerror = () => image.remove();
    frame.append(image);
  }
  return frame;
}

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
  tick();
}

const events = new EventSource('/events' + location.search);
events.addEventListener('champions', event => { champions = JSON.parse(event.data); render(); });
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
