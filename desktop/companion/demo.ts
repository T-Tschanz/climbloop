import { PHASE, SESSION } from '../client/local';
import type { Source } from './follow';

export type DemoRole = 'middle' | 'bottom';
export type Step = { wait: number; phase?: string; session?: unknown };
type Listener = { path: string; receive: (message: unknown) => void };
type Player = { cellId: number; championId: number; assignedPosition: string };

const POSITIONS = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const ALLIES = [516, 113, 61, 222, 117];
const ENEMIES = [54, 254, 134, 145, 111];
const BANS = [238, 157, 555, 64, 350, 119, 84, 11, 53, 777];
// Ranked pick order. Seats 0 to 4 are the player's team.
const ORDER = [[0], [5, 6], [1, 2], [7, 8], [3, 4], [9]];
/** Long enough to read the counterpicks before the invented player locks in. */
const YOUR_PICK_MS = 20_000;

/** An invented draft in the League client's own format, ending with a trade and a role swap. */
export function demoSteps(you: DemoRole = 'bottom'): Step[] {
  const YOU = POSITIONS.indexOf(you);
  // A mid player picks early, so their opponent has to be the first enemy shown.
  const enemies = you === 'middle' ? [ENEMIES[2], ENEMIES[1], ENEMIES[0], ...ENEMIES.slice(3)] : ENEMIES;
  const players: Player[] = [...ALLIES, ...enemies].map((_, cellId) =>
    ({ cellId, championId: 0, assignedPosition: cellId < 5 ? POSITIONS[cellId] : '' }));
  const banned = new Set<number>(), locked = new Set<number>();
  const champion = (cell: number) => [...ALLIES, ...enemies][cell];
  const frame = (phase: string, seconds: number, turn: number[] = []) => ({
    localPlayerCellId: YOU, myTeam: players.slice(0, 5).map(p => ({ ...p })), theirTeam: players.slice(5).map(p => ({ ...p })),
    actions: [
      players.map(({ cellId }) => ({ type: 'ban', actorCellId: cellId, championId: banned.has(cellId) ? BANS[cellId] : 0,
        completed: banned.has(cellId), isInProgress: !banned.has(cellId) })),
      ...ORDER.map(group => group.map(cellId => ({ type: 'pick', actorCellId: cellId,
        championId: locked.has(cellId) ? champion(cellId) : 0, completed: locked.has(cellId), isInProgress: turn.includes(cellId) }))),
    ],
    timer: { phase, adjustedTimeLeftInPhase: seconds * 1000, isInfinite: false },
  });
  const steps: Step[] = [{ wait: 1500, session: frame('PLANNING', 15), phase: 'ChampSelect' }, { wait: 2500, session: frame('BAN_PICK', 27) }];
  for (const cell of [1, 7, 3, 5]) { banned.add(cell); steps.push({ wait: 900, session: frame('BAN_PICK', 20) }); }
  for (let cell = 0; cell < 10; cell++) banned.add(cell);
  for (const group of ORDER) {
    steps.push({ wait: 1200, session: frame('BAN_PICK', 27, group) });
    for (const cell of group) {
      locked.add(cell);
      players[cell].championId = champion(cell);
      steps.push({ wait: cell === YOU ? YOUR_PICK_MS : 1500, session: frame('BAN_PICK', 20, group.filter(c => !locked.has(c))) });
    }
  }
  steps.push({ wait: 1000, session: frame('FINALIZATION', 30) });
  [players[3].championId, players[4].championId] = [players[4].championId, players[3].championId];
  steps.push({ wait: 6000, session: frame('FINALIZATION', 24) });
  [players[3].assignedPosition, players[4].assignedPosition] = ['utility', 'bottom'];
  steps.push({ wait: 6000, session: frame('FINALIZATION', 18) });
  steps.push({ wait: 12000, session: frame('GAME_STARTING', 0) }, { wait: 1000, phase: 'InProgress', session: null });
  return steps;
}

export class DemoSource implements Source {
  readonly host = '127.0.0.1';
  readonly verified = true;
  private readonly listeners = new Set<Listener>();
  private phase = 'Lobby';
  constructor(private readonly role: DemoRole = 'bottom') {}

  private session: unknown = null;

  async get(path: typeof PHASE | typeof SESSION) { return path === PHASE ? this.phase : this.session; }
  async context() { return { queue: 420, map: 11, patch: 'example' }; }
  subscribe(path: string, receive: (message: unknown) => void) {
    const listener = { path, receive };
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  apply(step: Step) {
    if (step.session !== undefined) {
      this.session = step.session;
      this.send(SESSION, step.session === null ? 'Delete' : 'Update', step.session);
    }
    if (step.phase !== undefined) {
      this.phase = step.phase;
      this.send(PHASE, 'Update', step.phase);
    }
  }

  private send(uri: string, eventType: string, data: unknown) {
    for (const l of [...this.listeners]) if (l.path === uri) l.receive({ uri, eventType, data });
  }

  async play() {
    for (;;) {
      for (const step of demoSteps(this.role)) {
        await new Promise(resolve => setTimeout(resolve, step.wait));
        this.apply(step);
      }
      await new Promise(resolve => setTimeout(resolve, 6000));
      this.apply({ wait: 0, phase: 'Lobby' });
    }
  }
}
