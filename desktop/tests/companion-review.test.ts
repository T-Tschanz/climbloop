import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DemoSource } from '../companion/demo';
import { Companion } from '../companion/follow';
import { GameWatch, startReview } from '../companion/review';

const settle = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));

/** Counts reviews after a list of phases, letting each queue read finish. */
async function count(phases: string[], queue: () => Promise<number> = async () => 420) {
  let reviews = 0;
  const watch = new GameWatch(() => { reviews++; }, () => {}, 1);
  for (const phase of phases) {
    watch.phase(phase, queue);
    await settle();
  }
  return reviews;
}

test('a finished ranked game starts one review, whichever end phase comes first', async () => {
  assert.equal(await count(['Lobby', 'ChampSelect', 'GameStart', 'InProgress', 'WaitForStats', 'PreEndOfGame', 'EndOfGame', 'Lobby']), 1);
  assert.equal(await count(['InProgress', 'EndOfGame']), 1);
  assert.equal(await count(['InProgress', 'Reconnect', 'InProgress', 'PreEndOfGame']), 1);
  assert.equal(await count(['InProgress', 'None', 'WaitForStats']), 1);
  // Names not seen before must not lose the game.
  assert.equal(await count(['InProgress', 'WaitingForStats', 'PreEndOfGame', 'EndOfGame']), 1);
  assert.equal(await count(['InProgress', 'SomethingNew', 'EndOfGame', 'Lobby']), 1);
  assert.equal(await count(['InProgress', 'SomethingNew', 'Lobby', 'Matchmaking']), 1);
  assert.equal(await count(['InProgress', 'None', 'ChampSelect', 'Lobby']), 1);
  assert.equal(await count(['InProgress', 'WaitForStats', 'Lobby', 'ChampSelect', 'InProgress', 'WaitForStats']), 2);
});

test('dodges, other queues and end screens without a watched game start nothing', async () => {
  assert.equal(await count(['ChampSelect', 'Matchmaking', 'ChampSelect', 'Lobby']), 0);
  assert.equal(await count(['ChampSelect', 'InProgress', 'WaitForStats'], async () => 450), 0);
  assert.equal(await count(['WaitForStats', 'EndOfGame']), 0);
  assert.equal(await count(['ChampSelect', 'GameStart', 'EndOfGame']), 0);
});

test('phase names are recorded for checking, without anything unexpected', () => {
  const entries: Record<string, unknown>[] = [];
  const watch = new GameWatch(() => {}, entry => entries.push(entry));
  for (const phase of ['Lobby', { puuid: 'private-fixture' }, 'private fixture']) watch.phase(phase, async () => 0);
  assert.deepEqual(entries.map(e => e.phase), ['Lobby', 'unreadable', 'unreadable']);
});

test('a failed queue read is tried again while the game is live', async () => {
  let failures = 2;
  assert.equal(await count(['InProgress', 'InProgress', 'EndOfGame'], async () => {
    if (failures-- > 0) throw new Error('unavailable');
    return 420;
  }), 1);
});

test('one game survives a League client restart', async () => {
  let reviews = 0;
  const companion = new Companion(() => {}, () => {}, false, null, new GameWatch(() => { reviews++; }));
  const connect = () => {
    const source = new DemoSource();
    let close = () => {};
    const subscribe = source.subscribe.bind(source);
    source.subscribe = (path: string, receive: (message: unknown) => void, closed?: () => void) => {
      if (closed) close = closed;
      return subscribe(path, receive);
    };
    return { source, close: () => close() };
  };
  const first = connect();
  first.source.apply({ wait: 0, phase: 'InProgress' });
  const following = companion.follow(first.source);
  await settle();
  first.close();
  await following;
  const second = connect();
  second.source.apply({ wait: 0, phase: 'WaitForStats' });
  void companion.follow(second.source);
  await settle();
  assert.equal(reviews, 1);
  second.source.apply({ wait: 0, phase: 'EndOfGame' });
  assert.equal(reviews, 1);
});

test('starts the review command in its own folder with a log, or nothing without the folder', async () => {
  const home = mkdtempSync(join(tmpdir(), 'climbloop-review-'));
  try {
    const folder = join(home, 'review'), log = join(home, 'outputs', 'review.log');
    assert.equal(startReview(folder, log), false);
    assert.ok(!existsSync(log));
    mkdirSync(join(folder, 'postgame'), { recursive: true });
    symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(folder, 'node_modules'), 'junction');
    writeFileSync(join(folder, 'postgame', 'cli.ts'), 'const args: string[] = process.argv.slice(2); console.log(JSON.stringify([args, process.cwd()]));');
    assert.equal(startReview(folder, log), true);
    for (let i = 0; i < 400 && !readFileSync(log, 'utf8').includes('\n'); i++) await settle(25);
    const [args, cwd] = JSON.parse(readFileSync(log, 'utf8'));
    assert.deepEqual(args, ['--after-game', '--env', '.env.local', '--env', '../ClimbLoop/.env.local']);
    assert.ok(cwd.endsWith('review'));
  } finally {
    await settle(200);
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
