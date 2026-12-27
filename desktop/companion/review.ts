import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { dirname } from 'node:path';

const RANKED_SOLO = 420;
const LIVE = ['ChampSelect', 'GameStart', 'InProgress', 'Reconnect'];
const OVER = ['WaitForStats', 'WaitingForStats', 'PreEndOfGame', 'EndOfGame'];
// Reaching any of these after a game means it is over, even if its end screens were missed.
const NEXT = ['Lobby', 'Matchmaking', 'ReadyCheck', 'ChampSelect'];

/** Calls ended once when a Ranked Solo/Duo game that was in progress finishes. It outlives one
 * League connection, so a client restart mid-game does not lose the game. */
export class GameWatch {
  private game: { queue: number; played: boolean } | null = null;

  constructor(private readonly ended: () => void, private readonly record: (entry: Record<string, unknown>) => void = () => {},
    private readonly retry = 2000) {}

  phase(phase: unknown, readQueue: () => Promise<number>) {
    const name = typeof phase === 'string' && /^[A-Za-z]{1,40}$/.test(phase) ? phase : 'unreadable';
    this.record({ type: 'phase', phase: name, game: this.game && { ...this.game } });
    if ((OVER.includes(name) || NEXT.includes(name)) && (this.game?.played || !LIVE.includes(name))) {
      const game = this.game;
      this.game = null;
      if (game?.played && game.queue === RANKED_SOLO) this.ended();
    }
    // Any other name, such as None while a client restarts, says nothing about the game.
    if (!LIVE.includes(name)) return;
    const game = this.game ??= { queue: 0, played: false };
    if (name === 'InProgress' || name === 'Reconnect') game.played = true;
    void this.read(game, readQueue);
  }

  /** The queue may be gone once the game ends, so it is read while the draft or game is live. */
  private async read(game: { queue: number }, readQueue: () => Promise<number>) {
    for (let attempt = 0; attempt < 5 && this.game === game; attempt++) {
      const queue = await readQueue().catch(() => 0);
      if (queue > 0) {
        game.queue = queue;
        return;
      }
      await new Promise(resolve => setTimeout(resolve, this.retry));
    }
  }
}

/** Starts the post-game review as its own hidden program, which keeps running if this window closes. */
export function startReview(folder: string, log: string): boolean {
  if (!existsSync(folder)) return false;
  mkdirSync(dirname(log), { recursive: true });
  const output = openSync(log, 'a');
  try {
    const child = spawn(process.execPath, ['--import', 'tsx', 'postgame/cli.ts', '--after-game',
      '--env', '.env.local', '--env', '../ClimbLoop/.env.local'],
    { cwd: folder, detached: true, windowsHide: true, stdio: ['ignore', output, output] });
    child.on('error', () => console.log('Could not start the post-game review.'));
    child.unref();
  } finally { closeSync(output); }
  return true;
}
