import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertPublicV1 } from '../../lib/draft/contracts';
import { DraftSession } from '../../lib/draft/session';
import { DraftClient } from './index';
import { LocalClient, parseLock, PHASE, SESSION, sessionShape } from './local';
import { verifyLeague } from './owner';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { values } = parseArgs({ options: {
  league: { type: 'string', default: 'C:\\Riot Games\\League of Legends' },
} });

const folder = join(root, 'outputs', 'draft-sessions');
const file = join(folder, new Date().toISOString().replace(/[:.]/g, '-') + '.jsonl');
await mkdir(folder, { recursive: true });

let writes = Promise.resolve();
function record(entry: Record<string, unknown>) {
  const line = { version: 1, at: Math.round(performance.now()), ...entry };
  assertPublicV1(line);
  writes = writes.then(() => appendFile(file, JSON.stringify(line) + '\n'))
    .catch(error => { console.error('Could not write the session record:', error.code); });
}

async function follow(local: LocalClient): Promise<void> {
  const session = new DraftSession();
  let last = '';
  const draft = new DraftClient(local, event => {
    const state = session.update(event, performance.now());
    record({ type: event.type, status: draft.status, state });
    const line = state
      ? `${state.phase}  locked ${[...state.allies, ...state.enemies].filter(p => p.locked).length}/10  ` +
        `role ${state.role ?? 'unknown'}  revision ${state.generation}.${state.revision}  ${state.ready ? 'READY' : 'not ready'}`
      : `no draft (${event.type})`;
    if (line !== last) console.log(line);
    last = line;
  });
  const closed = new Promise<void>(resolve => {
    local.subscribe(SESSION, message => {
      record({ type: 'shape', shape: sessionShape((message as { data?: unknown }).data) });
    }, () => {});
    let active = false;
    const enter = async (phase: unknown) => {
      if (phase !== 'ChampSelect') {
        if (active) draft.disconnect();
        active = false;
        return;
      }
      if (active) return;
      active = true;
      try {
        const context = await local.context();
        if (!active) return;
        record({ type: 'context', context });
        console.log(`Champion select: queue ${context.queue}, map ${context.map}, patch ${context.patch || 'unknown'}`);
        await draft.connect(context);
        console.log('Adapter status: ' + draft.status);
      } catch (error) {
        active = false;
        console.error((error as Error).message);
      }
    };
    local.subscribe(PHASE, message => void enter((message as { data?: unknown }).data), () => {
      if (active) draft.disconnect();
      resolve();
    });
    local.get(PHASE).then(enter, error => console.error((error as Error).message));
  });
  await closed;
}

console.log('ClimbLoop read-only draft watch. Nothing is written to League. Ctrl+C to stop.');
console.log('Recording to ' + file);
let waiting = '';
for (;;) {
  let reason = 'Waiting for the League client';
  const text = await readFile(join(values.league, 'lockfile'), 'utf8').catch(() => null);
  if (text !== null) {
    try {
      const local = await LocalClient.connect(parseLock(text), lock => verifyLeague(lock, values.league));
      console.log('Connected to the League client');
      await follow(local);
      reason = 'League client closed';
    } catch (error) {
      reason = (error as Error).message;
    }
  }
  if (reason !== waiting) console.log(reason);
  waiting = reason;
  await new Promise(resolve => setTimeout(resolve, 2000));
}
