import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { verifyGame, verifyLeague } from '../client/owner';
import { LocalClient, parseLock, patchOf } from '../client/local';
import { loadNames } from '../companion/names';
import { APPROVED, loadOptions } from '../companion/options';
import { loadAll, loadItems } from './data';
import { demoGame, LENGTH, PATH, SPEED, VISITS } from './demo';
import { PORT, readGame } from './live';
import { allowed, planFor, practice, supported, WITHOUT, type Plan } from './plan';
import { sceneOf } from './scene';
import { overlayView } from './view';
import { openOverlay } from './window';

const { values } = parseArgs({ options: {
  /** Follow real games. Without it, the overlay plays an invented one and never contacts League. */
  live: { type: 'boolean', default: false },
  compact: { type: 'boolean', default: false },
  /** Hold one moment of the invented game, in seconds, instead of playing it. */
  at: { type: 'string' },
  league: { type: 'string', default: 'C:\\Riot Games\\League of Legends' },
} });
if (process.platform !== 'win32') throw new Error('The overlay window needs Windows');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const log = (text: string) => console.log(new Date().toISOString() + ' ' + text);
// The draft window starts this program with a channel. Without that window there is nothing to follow.
if (process.channel) process.on('disconnect', () => process.exit());

async function invented() {
  const at = values.at === undefined ? null : Number(values.at);
  if (at !== null && !(at >= 0 && at <= LENGTH)) throw new Error(`--at takes seconds from 0 to ${LENGTH}`);
  const { version, items } = await loadItems([...PATH, ...VISITS.flatMap(visit => visit.buy)]);
  const overlay = await openOverlay(version, items);
  void overlay.closed.then(code => process.exit(code));
  console.log('Overlay open with an invented game. It does not contact League. Close this window to stop.');
  for (const began = performance.now(); ; await pause(250)) {
    const now = at ?? Math.min(LENGTH, Math.floor((performance.now() - began) / 1000 * SPEED));
    await overlay.draw(sceneOf(overlayView(demoGame(now, items), PATH, items)!, items, values.compact));
    if (at === null && now === LENGTH) break;
  }
  await pause(8000);
  overlay.close();
}

/** The current queue from the League client, checked the same way as for drafts. */
async function readQueue(): Promise<number> {
  const lock = parseLock(await readFile(join(values.league, 'lockfile'), 'utf8'));
  const client = await LocalClient.connect(lock, found => verifyLeague(found, values.league));
  try { return (await client.context()).queue; } finally { client.close(); }
}

/** Follows one real game from its first readable moment until it stops answering. */
async function follow() {
  const build = await verifyGame(PORT, values.league), patch = patchOf(build);
  const [{ version, items }, { champions }, options] = await Promise.all([loadAll(patch), loadNames(), loadOptions(APPROVED).catch(() => null)]);
  const overlay = await openOverlay(version, items);
  let open = true, missed = 0, minute = -1, last = '';
  void overlay.closed.then(code => { open = false; if (code) log('The window stopped with an error.'); });
  log(`Game found on patch ${patch}.`);
  try {
    while (missed < 6) {
      const live = await readGame();
      const plan: Plan | null = live === null ? null : planFor(live, options, patch, champions, items);
      const view = plan && overlayView(live, plan.path, items);
      if (!plan || !view) missed++;
      else {
        missed = 0;
        if (open) await overlay.draw(sceneOf(view, items, values.compact, WITHOUT[plan.why]));
        const now = `champion ${plan.championId}, ${plan.role ?? 'no role'}, ${plan.why}, path ${plan.path.join(' ')}`;
        if (now !== last) log(last = now);
        // One line a minute, so a finished game can be compared with Riot's own record of it.
        if (Math.floor(view.seconds / 60) > minute) {
          minute = Math.floor(view.seconds / 60);
          log(`at ${view.seconds}s: ${view.cs}+ CS, ${view.gold} gold, building ${view.next?.id ?? 'nothing'}, ${view.next?.short ?? 0} short`);
        }
      }
      await pause(1000);
    }
    log('Game over.');
  } finally { overlay.close(); }
}

if (!values.live) await invented();
else {
  log('Waiting for a game.');
  for (;;) {
    const live = await readGame();
    // Loading screens answer without a player, and other modes stay closed.
    if (live !== null && supported(live) && overlayView(live, [], {})) {
      const queue = practice(live) ? null : await readQueue().catch(() => null);
      if (!allowed(live, queue)) {
        log(queue === null ? 'Overlay closed: the queue could not be read.' : `Overlay closed: it is off in queue ${queue}.`);
        await pause(20_000);
        continue;
      }
      await follow().catch(async error => {
        log('Overlay off: ' + (error as Error).message);
        await pause(20_000);
      });
    }
    await pause(3000);
  }
}
