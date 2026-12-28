import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { RIOT_NOTICE } from '../../lib/notice';
import { loadItems, picture } from './data';
import { PATH, VISITS } from './demo';

const file = (name: string) => new URL('./' + name, import.meta.url);

// The page carries only the items the invented game can show, so it opens without a connection.
const { version, items } = await loadItems([...PATH, ...VISITS.flatMap(visit => visit.buy)]);
await Promise.all(Object.values(items).map(async item => {
  item.icon = 'data:image/png;base64,' + (await picture(item.icon)).toString('base64');
}));

const script = (await build({ entryPoints: [file('preview/index.ts').pathname.replace(/^\/([A-Z]:)/, '$1')], bundle: true,
  write: false, platform: 'browser', target: 'es2022', charset: 'utf8' })).outputFiles[0].text;
if (/<\/script/i.test(script)) throw new Error('Unexpected end tag');
const [html, page, panel] = await Promise.all(['preview/index.html', 'preview/style.css', 'panel.css'].map(name => readFile(file(name), 'utf8')));
const facts = JSON.stringify({ patch: version.split('.').slice(0, 2).join('.'), items }).replaceAll('<', '\\u003c');
const output = html.replace('/*NOTICE*/', () => RIOT_NOTICE).replace('/*STYLES*/', () => page + panel).replace('/*DATA*/', () => facts).replace('/*SCRIPT*/', () => script);
await mkdir(file('../dist/'), { recursive: true });
await writeFile(file('../dist/ClimbLoop-Overlay.html'), output);
console.log('Built desktop/dist/ClimbLoop-Overlay.html (invented game only)');
