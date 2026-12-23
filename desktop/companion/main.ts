import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertPublicV1 } from '../../lib/draft/contracts';
import { LocalClient, parseLock } from '../client/local';
import { verifyLeague } from '../client/owner';
import { loadChampions, type Champions } from './champions';
import { DemoSource } from './demo';
import { Companion } from './follow';
import { serve } from './server';

const { values } = parseArgs({ options: {
  league: { type: 'string', default: 'C:\\Riot Games\\League of Legends' },
  demo: { type: 'boolean', default: false },
  'no-window': { type: 'boolean', default: false },
} });
const outputs = fileURLToPath(new URL('../../outputs/', import.meta.url));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Edge ships with Windows. A separate profile keeps the window apart from normal browsing. */
function openWindow(address: string) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(r => r !== undefined);
  const browser = roots.flatMap(r => [join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')]).find(existsSync);
  if (!browser) return false;
  const child = spawn(browser, ['--app=' + address, '--user-data-dir=' + join(outputs, 'companion-window'),
    '--window-size=620,860', '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
    // Edge otherwise signs in with the Windows account and syncs extensions, which open their own pages.
    '--disable-extensions', '--disable-sync', '--disable-features=msImplicitSignin'],
  { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log('Could not open the window. Open this address instead: ' + address));
  child.unref();
  return true;
}

let champions: Champions = {};
let writes = Promise.resolve();
const folder = join(outputs, 'draft-sessions');
const file = join(folder, new Date().toISOString().replace(/[:.]/g, '-') + '.jsonl');
function record(entry: Record<string, unknown>) {
  if (values.demo) return;
  const line = { version: 1, at: Math.round(performance.now()), ...entry };
  assertPublicV1(line);
  writes = writes.then(() => appendFile(file, JSON.stringify(line) + '\n'))
    .catch(error => { console.error('Could not write the session record:', error.code); });
}

const companion = new Companion(() => {
  const view = companion.view();
  assertPublicV1(view);
  server.push('view', view);
}, record, values.demo);
const server = await serve(() => ({ champions, view: companion.view() }), async () => {
  console.log('Window closed.');
  await writes;
  process.exit();
});

console.log('ClimbLoop draft companion. It only reads from League. Close the window to stop.');
if (values['no-window'] || !openWindow(server.address)) console.log('Open ' + server.address);

void (async () => {
  for (;;) {
    try {
      champions = await loadChampions();
      return server.push('champions', champions);
    } catch { await pause(30_000); }
  }
})();

if (values.demo) {
  const demo = new DemoSource();
  void demo.play();
  await companion.follow(demo);
}
await mkdir(folder, { recursive: true });
for (;;) {
  const text = await readFile(join(values.league, 'lockfile'), 'utf8').catch(() => null);
  if (text === null) companion.show('league');
  else {
    try {
      await companion.follow(await LocalClient.connect(parseLock(text), lock => verifyLeague(lock, values.league)));
      companion.show('league');
    } catch (error) {
      companion.show('problem', (error as Error).message);
    }
  }
  await pause(2000);
}
