import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { IMAGES } from '../companion/names';
import { PATH, VISITS } from './demo';
import { parseItems, type Items } from './items';

const file = (name: string) => new URL('./' + name, import.meta.url);
async function get(address: string) {
  const response = await fetch(address, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Item data unavailable (${response.status})`);
  return response;
}

const [version] = await (await get(IMAGES + '/api/versions.json')).json() as string[];
const { data } = await (await get(`${IMAGES}/cdn/${version}/data/en_US/item.json`)).json() as { data: Parameters<typeof parseItems>[0] };
const all = parseItems(data, `${IMAGES}/cdn/${version}/img/item/`);

// The page carries only the items the invented game can show, so it opens without a connection.
const items: Items = {};
async function add(id: number) {
  if (items[id]) return;
  if (!all[id]) throw new Error(`Item ${id} is not in patch ${version}. Choose another example build in demo.ts.`);
  items[id] = { ...all[id] };
  const image = Buffer.from(await (await get(all[id].icon)).arrayBuffer());
  items[id].icon = 'data:image/png;base64,' + image.toString('base64');
  for (const part of all[id].from) await add(part);
}
for (const id of [...PATH, ...VISITS.flatMap(visit => visit.buy)]) await add(id);

const script = (await build({ entryPoints: [file('preview/index.ts').pathname.replace(/^\/([A-Z]:)/, '$1')], bundle: true,
  write: false, platform: 'browser', target: 'es2022', charset: 'utf8' })).outputFiles[0].text;
if (/<\/script/i.test(script)) throw new Error('Unexpected end tag');
const [html, page, panel] = await Promise.all(['preview/index.html', 'preview/style.css', 'panel.css'].map(name => readFile(file(name), 'utf8')));
const facts = JSON.stringify({ patch: version.split('.').slice(0, 2).join('.'), items }).replaceAll('<', '\\u003c');
const output = html.replace('/*STYLES*/', () => page + panel).replace('/*DATA*/', () => facts).replace('/*SCRIPT*/', () => script);
await mkdir(file('../dist/'), { recursive: true });
await writeFile(file('../dist/ClimbLoop-Overlay.html'), output);
console.log('Built desktop/dist/ClimbLoop-Overlay.html (invented game only)');
