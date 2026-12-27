import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertPublicV1 } from '../../lib/draft/contracts';
import { LocalClient, parseLock } from '../client/local';
import { verifyLeague } from '../client/owner';
import { loadCounters, loadPlayed } from './counters';
import { DemoSource } from './demo';
import { Companion, type CounterData } from './follow';
import { loadNames, type Names } from './names';
import { loadOptions } from './options';
import { GameWatch, startReview } from './review';
import { serve } from './server';
import { startOverlay } from '../overlay/start';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { values } = parseArgs({ options: {
  league: { type: 'string', default: 'C:\\Riot Games\\League of Legends' },
  options: { type: 'string' },
  counters: { type: 'string' },
  demo: { type: 'boolean', default: false },
  mid: { type: 'boolean', default: false },
  'no-overlay': { type: 'boolean', default: false },
  'no-window': { type: 'boolean', default: false },
} });
const outputs = join(root, 'outputs');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Edge ships with Windows. A separate profile keeps the window apart from normal browsing. */
function openWindow(address: string) {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(r => r !== undefined);
  const browser = roots.flatMap(r => [join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')]).find(existsSync);
  if (!browser) return false;
  const child = spawn(browser, ['--app=' + address, '--user-data-dir=' + join(outputs, 'companion-window'),
    '--window-size=620,1000', '--no-first-run', '--no-default-browser-check', '--disable-background-mode',
    // Edge otherwise signs in with the Windows account and syncs extensions, which open their own pages.
    '--disable-extensions', '--disable-sync', '--disable-features=msImplicitSignin'],
  { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log('Could not open the window. Open this address instead: ' + address));
  child.unref();
  return true;
}

let names: Names = { champions: {}, runes: {}, items: {} };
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

const options = await loadOptions(values.options).catch(error => {
  console.log('Rune and item options could not be read: ' + (error as Error).message);
  return null;
});
const counters: CounterData = {
  file: await loadCounters(values.counters).catch(error => {
    console.log('Counterpicks could not be read: ' + (error as Error).message);
    return null;
  }),
  played: await loadPlayed(), champions: {},
};
const games = values.demo ? null : new GameWatch(() => {
  // The review program sits in its own folder beside this one.
  const started = startReview(join(root, '..', 'ClimbLoop-review'), join(outputs, 'post-game-review.log'));
  record({ type: 'game-over', review: started });
  console.log(started ? 'Game over. The review opens once Riot publishes the game.' : 'Game over. No ClimbLoop-review folder, so no review.');
}, record);
const companion = new Companion(() => {
  const view = companion.view();
  assertPublicV1(view);
  server.push('view', view);
}, record, values.demo, options, games, counters);
const server = await serve(() => ({ names, view: companion.view() }), async () => {
  console.log('Window closed.');
  await writes;
  process.exit();
});

console.log('ClimbLoop draft companion. It only reads from League. Close the window to stop.');
if (values['no-window'] || !openWindow(server.address)) console.log('Open ' + server.address);

void (async () => {
  for (;;) {
    try {
      names = await loadNames();
      counters.champions = names.champions;
      server.push('names', names);
      return server.push('view', companion.view());
    } catch { await pause(30_000); }
  }
})();

if (values.demo) {
  const demo = new DemoSource(values.mid ? 'middle' : 'bottom');
  void demo.play();
  await companion.follow(demo);
}
await mkdir(folder, { recursive: true });
if (!values['no-overlay']) startOverlay(root, join(outputs, 'overlay.log'), values.league);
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
