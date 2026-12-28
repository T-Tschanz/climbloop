import { demoGame, LENGTH, PATH, SPEED } from '../demo';
import type { Items } from '../items';
import { drawPanel } from '../panel';
import { sceneOf } from '../scene';
import { overlayView } from '../view';

const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const { patch, items } = JSON.parse($('#data').textContent!) as { patch: string; items: Items };
const WIDTH = 1920, HEIGHT = 1080, EDGE = 12;
const MOMENTS: [string, number][] = [['Saving for a first part', 300], ['Enough for one part', 490], ['Almost a full item', 700],
  ['Boots next', 850], ['Third item half built', 1140], ['Build finished', 1960]];

const stage = $('#stage'), overlay = $('#overlay'), slider = $<HTMLInputElement>('#at'), play = $('#play');
let compact = false, playing = false, at = MOMENTS[1][1];
// Top right, just under League's own score and time.
let place = { x: WIDTH, y: 56 };
const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function shape(name: string, values: Record<string, string | number>) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(values)) node.setAttribute(key, String(value));
  return node;
}

/** Keeps the overlay on the screen and scales it with the sketch. */
function position() {
  const scale = stage.clientWidth / WIDTH;
  place = { x: Math.max(0, Math.min(place.x, WIDTH - overlay.offsetWidth - EDGE)), y: Math.max(0, Math.min(place.y, HEIGHT - overlay.offsetHeight)) };
  overlay.style.transform = `translate(${place.x * scale}px,${place.y * scale}px) scale(${scale})`;
}

/** Resizing keeps the right edge where it was. */
function resize(value: boolean) {
  const right = place.x + overlay.offsetWidth;
  compact = value;
  draw();
  place.x = right - overlay.offsetWidth;
  position();
}

function draw() {
  const game = demoGame(at, items);
  const view = overlayView(game, PATH, items);
  if (!view) return;
  for (const panel of [overlay, $('#actual')]) drawPanel(panel, sceneOf(view, items, compact), items);
  slider.value = String(at);
  slider.setAttribute('aria-valuetext', time(at));
  $('#clock').textContent = time(at);
  $('#time').textContent = `${game.allPlayers[0].scores.kills} / 0 / 0\u2003${time(at)}`;
  $('#purse').textContent = String(view.gold);
  $('#bag').replaceChildren(...Array.from({ length: 6 }, (_, slot) => {
    const cell = { x: 1064 + slot % 3 * 62, y: 936 + Math.floor(slot / 3) * 52, width: 48, height: 48 };
    const owned = game.allPlayers[0].items.filter(item => items[item.itemID])[slot];
    return owned ? shape('image', { ...cell, href: items[owned.itemID].icon }) : shape('rect', cell);
  }));
  for (const button of document.querySelectorAll<HTMLElement>('#moments button')) button.setAttribute('aria-pressed', String(Number(button.dataset.at) === at));
  for (const button of document.querySelectorAll<HTMLElement>('#sizes button')) button.setAttribute('aria-pressed', String((button.dataset.size === 'compact') === compact));
  position();
}

function setPlaying(value: boolean) {
  playing = value;
  play.textContent = playing ? 'Pause' : 'Play';
  let last = performance.now();
  const step = (now: number) => {
    if (!playing) return;
    if (now - last >= 1000 / SPEED) {
      at = Math.min(LENGTH, at + Math.floor((now - last) * SPEED / 1000));
      last = now;
      draw();
      if (at === LENGTH) return setPlaying(false);
    }
    requestAnimationFrame(step);
  };
  if (playing) requestAnimationFrame(step);
}

$('#patch').textContent = patch;
slider.max = String(LENGTH);
$('#moments').append(...MOMENTS.map(([label, seconds]) => {
  const button = document.createElement('button');
  Object.assign(button, { type: 'button', textContent: label });
  button.dataset.at = String(seconds);
  button.addEventListener('click', () => { setPlaying(false); at = seconds; draw(); });
  return button;
}));
for (const button of document.querySelectorAll<HTMLElement>('#sizes button')) button.addEventListener('click', () => resize(button.dataset.size === 'compact'));
slider.addEventListener('input', () => { setPlaying(false); at = Number(slider.value); draw(); });
play.addEventListener('click', () => { if (!playing && at >= LENGTH) at = 0; setPlaying(!playing); });

overlay.addEventListener('pointerdown', event => {
  overlay.setPointerCapture(event.pointerId);
  const scale = stage.clientWidth / WIDTH, from = { x: event.clientX / scale - place.x, y: event.clientY / scale - place.y };
  const move = (e: PointerEvent) => { place = { x: e.clientX / scale - from.x, y: e.clientY / scale - from.y }; position(); };
  overlay.addEventListener('pointermove', move);
  overlay.addEventListener('lostpointercapture', () => overlay.removeEventListener('pointermove', move), { once: true });
});
overlay.addEventListener('keydown', event => {
  const by = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
  if (!by) return;
  event.preventDefault();
  place = { x: place.x + by[0], y: place.y + by[1] };
  position();
});

const unit = (x: number, y: number, r: number, fill: string) => {
  const group = shape('g', {});
  group.append(shape('ellipse', { cx: x, cy: y + r, rx: r * 1.1, ry: r * .4, fill: '#0b1a16', 'fill-opacity': .5 }), shape('circle', { cx: x, cy: y, r, fill }),
    shape('rect', { x: x - r, y: y - r - 14, width: r * 2, height: 7, fill: '#091013' }), shape('rect', { x: x - r, y: y - r - 14, width: r * 1.4, height: 7, fill }));
  return group;
};
$('#units').append(...[[800, 800], [860, 760], [900, 815], [960, 765]].map(([x, y]) => unit(x, y, 17, '#5b9fd6')),
  ...[[1130, 650], [1190, 690], [1220, 625], [1290, 650]].map(([x, y]) => unit(x, y, 17, '#d0695c')),
  unit(690, 850, 34, '#6cc0ea'), unit(590, 905, 34, '#6cc0ea'), unit(1410, 560, 34, '#e07a68'), unit(1500, 610, 34, '#e07a68'));
new ResizeObserver(position).observe(stage);
draw();
