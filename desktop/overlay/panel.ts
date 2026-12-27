import type { Items } from './items';
import type { OverlayView, Row } from './view';

function element(tag: string, className = '', text = '', ...children: Node[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  node.append(...children);
  return node;
}

/** Draws the overlay into `panel`. It changes only numbers and states: no pop-ups, sounds or flashing. */
export function drawPanel(panel: HTMLElement, view: OverlayView, items: Items, compact: boolean) {
  const icon = (id: number, className: string, label = '') => {
    const image = document.createElement('img');
    Object.assign(image, { className, src: items[id].icon, alt: label, title: items[id].name, draggable: false });
    return image;
  };
  const gold = (short: number) => short ? `${short.toLocaleString('en-US')} short` : 'enough gold';
  const line = (row: Row) => {
    const node = element('li', ['part', row.nested && 'nested', row.owned && 'owned', !row.owned && !row.short && 'enough'].filter(Boolean).join(' '), '',
      icon(row.id, 'icon'), element('span', 'name', items[row.id].name), element('span', 'gap', row.owned ? 'owned' : gold(row.short)));
    return node;
  };

  const cs = element('p', 'cs', '', element('strong', '', view.cs + '+'), element('span', '', 'CS'));
  if (view.perMinute !== null) cs.append(element('span', 'rate', view.perMinute.toFixed(1) + '+ a minute'));
  const path = element('ol', 'path');
  path.append(...view.path.map(step => element('li', step.state, '', icon(step.id, 'icon',
    `${items[step.id].name}, ${{ done: 'finished', next: 'building', later: 'later' }[step.state]}`))));

  const { next } = view;
  const body = element('div', 'next');
  if (!next) body.append(element('p', 'title', 'Build finished'));
  else {
    const spent = items[next.id].total - next.left;
    const bar = element('div', 'bar', '', element('i', 'spent'), element('i', 'held'));
    const share = (value: number) => Math.min(100, value / items[next.id].total * 100) + '%';
    (bar.children[0] as HTMLElement).style.width = share(spent);
    (bar.children[1] as HTMLElement).style.width = share(Math.min(view.gold, next.left));
    body.append(element('p', 'title', '', element('span', 'name', items[next.id].name),
      element('span', next.short ? 'gap' : 'gap enough', gold(next.short))), bar);
    const missing = next.rows.filter(row => !row.owned);
    // Compact keeps one part: the closest one still out of reach, or the largest when all are affordable.
    const reach = missing.filter(row => row.short);
    const shown = !compact ? next.rows : reach.length ? [reach.reduce((a, b) => b.short < a.short ? b : a)]
      : missing.sort((a, b) => b.left - a.left).slice(0, 1);
    if (next.short && shown.length) body.append(element('ul', 'parts', '', ...shown.map(line)));
  }
  panel.className = compact ? 'panel compact' : 'panel';
  panel.replaceChildren(cs, path, body);
}
