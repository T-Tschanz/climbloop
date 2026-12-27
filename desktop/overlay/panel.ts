import type { Items } from './items';
import type { Line, Scene } from './scene';

function element(tag: string, className = '', text = '', ...children: Node[]): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  node.append(...children);
  return node;
}

/** Draws the overlay into `panel`. It changes only numbers and states: no pop-ups, sounds or flashing. */
export function drawPanel(panel: HTMLElement, scene: Scene, items: Items) {
  const icon = (id: number, label = '') => {
    const image = document.createElement('img');
    Object.assign(image, { className: 'icon', src: items[id].icon, alt: label, title: items[id].name, draggable: false });
    return image;
  };
  const line = (part: Line) => element('li', `part ${part.tone}${part.nested ? ' nested' : ''}`, '',
    icon(part.id), element('span', 'name', part.name), element('span', 'gap', part.gap));

  const cs = element('p', 'cs', '', element('strong', '', scene.cs), element('span', '', 'CS'), element('span', 'rate', scene.rate));
  const path = element('ol', 'path', '', ...scene.path.map(({ id, name, state }) =>
    element('li', state, '', icon(id, `${name}, ${{ done: 'finished', next: 'building', later: 'later' }[state]}`))));
  const body = element('div', 'next', '', element('p', 'title ' + scene.tone, '',
    element('span', 'name', scene.title), element('span', 'gap', scene.gap)));
  if (scene.bar) {
    const fill = (className: string, share: number) => {
      const node = element('i', className);
      node.style.width = share * 100 + '%';
      return node;
    };
    body.append(element('div', 'bar', '', fill('spent', scene.bar.spent), fill('held', scene.bar.held)));
  }
  if (scene.parts.length) body.append(element('ul', 'parts', '', ...scene.parts.map(line)));
  panel.className = scene.compact ? 'panel compact' : 'panel';
  panel.replaceChildren(cs, path, body);
}
