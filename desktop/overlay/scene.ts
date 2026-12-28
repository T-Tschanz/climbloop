import type { Items } from './items';
import type { OverlayView } from './view';

export type Tone = 'short' | 'enough' | 'owned';
export type Line = { id: number; name: string; gap: string; tone: Tone; nested: boolean };
/** Everything the overlay draws, as plain text and shares. The page and the window both use it. */
export type Scene = {
  compact: boolean; cs: string; rate: string;
  path: { id: number; name: string; state: 'done' | 'next' | 'later' }[];
  title: string; gap: string; tone: Tone;
  /** Shares of the item's price: gold already spent on parts, and gold in hand. */
  bar: { spent: number; held: number } | null;
  parts: Line[];
};

const gap = (short: number) => short ? `${short.toLocaleString('en-US')} short` : 'enough gold';

/** `title` stands in when there is nothing left to build, or no build to follow. */
export function sceneOf(view: OverlayView, items: Items, compact: boolean, title = 'Build finished'): Scene {
  const { next } = view;
  const scene: Scene = {
    compact, cs: view.cs + '+', rate: view.perMinute === null ? '' : view.perMinute.toFixed(1) + '+ a minute',
    path: view.path.map(({ id, state }) => ({ id, name: items[id].name, state })),
    title, gap: '', tone: 'enough', bar: null, parts: [],
  };
  if (!next) return scene;
  const { name, total } = items[next.id];
  const missing = next.rows.filter(row => !row.owned), reach = missing.filter(row => row.short);
  // Compact keeps one part: the closest one still out of reach, or the largest when all are affordable.
  const shown = !compact ? next.rows : reach.length ? [reach.reduce((a, b) => b.short < a.short ? b : a)]
    : missing.sort((a, b) => b.left - a.left).slice(0, 1);
  return {
    ...scene, title: name, gap: gap(next.short), tone: next.short ? 'short' : 'enough',
    bar: { spent: (total - next.left) / total, held: Math.min(view.gold, next.left) / total },
    parts: next.short ? shown.map(row => ({ id: row.id, name: items[row.id].name, nested: row.nested && !compact,
      gap: row.owned ? 'owned' : gap(row.short), tone: row.owned ? 'owned' : row.short ? 'short' : 'enough' })) : [],
  };
}
