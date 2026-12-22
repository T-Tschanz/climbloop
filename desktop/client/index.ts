import type { DraftInput, DraftEvent, DraftPick } from '../../lib/draft/contracts';

const SESSION = '/lol-champ-select/v1/session';

/** Local-only dependency. The desktop transport owns TLS verification, timeouts and
 * authentication. Subscribe must register the listener before returning. */
export interface LocalReader {
  host: string;
  verified: boolean;
  get(path: typeof SESSION): Promise<unknown>;
  subscribe(path: typeof SESSION, receive: (message: unknown) => void, closed: () => void): () => void;
}

// Read separately from trusted local gameflow metadata. Never infer queue from the teams.
type Context = Pick<DraftInput, 'queue' | 'map' | 'patch'>;
type Status = 'disconnected' | 'syncing' | 'unsupported-queue' | 'unsupported-map' |
  'untrusted' | 'unavailable' | 'waiting' | 'active';

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function position(value: unknown): DraftInput['role'] {
  switch (typeof value === 'string' && value.toUpperCase()) {
    case 'TOP': return 'TOP';
    case 'JUNGLE': return 'JUNGLE';
    case 'MID': case 'MIDDLE': return 'MID';
    case 'BOTTOM': return 'BOTTOM';
    case 'SUPPORT': case 'UTILITY': return 'SUPPORT';
    default: return null;
  }
}

/** Project by allowlist. No lobby identities, intents or opponent positions leave here. */
export function parseSession(context: Context, raw: unknown): DraftInput | null {
  if (!record(raw) || !record(raw.timer) || !id(raw.localPlayerCellId) ||
      !Array.isArray(raw.actions) || !Array.isArray(raw.myTeam) || !Array.isArray(raw.theirTeam)) {
    return null;
  }
  const { queue, map, patch } = context;
  const { phase, adjustedTimeLeftInPhase, isInfinite } = raw.timer;
  if (phase !== 'FINALIZATION' && phase !== 'BAN_PICK' && phase !== 'PLANNING') return null;

  const completed = new Map<number, number>();
  for (const turn of raw.actions) {
    if (!Array.isArray(turn)) return null;
    for (const action of turn) {
      if (!record(action)) return null;
      if (action.type !== 'pick' || action.completed !== true) continue;
      if (!id(action.actorCellId) || !id(action.championId) || action.championId === 0 ||
          completed.has(action.actorCellId)) return null;
      completed.set(action.actorCellId, action.championId);
    }
  }

  const seen = new Set<number>();
  let role: DraftInput['role'] = null;
  function project(team: unknown[], allied: boolean): DraftPick[] | null {
    if (team.length > 5) return null;
    const picks: DraftPick[] = [];
    // Trades transfer the champion, not the original pick action. Verify both
    // the actor's lock and membership of the visible champion in this team's locks.
    const lockedIds = new Set(team.map(p => record(p) && id(p.cellId) ? completed.get(p.cellId) : undefined));
    for (const member of team) {
      if (!record(member) || !id(member.cellId) || seen.has(member.cellId)) return null;
      seen.add(member.cellId);
      const slot = member.cellId;
      const championId = id(member.championId) ? member.championId : 0;
      const locked = completed.has(slot) && championId > 0 && lockedIds.has(championId);
      if (allied && slot === localSlot) role = position(member.assignedPosition);
      picks.push({ slot, championId: locked ? championId : 0, locked });
    }
    return picks;
  }
  const localSlot = raw.localPlayerCellId;
  const allies = project(raw.myTeam, true);
  const enemies = project(raw.theirTeam, false);
  if (!allies || !enemies || !allies.some(p => p.slot === localSlot)) return null;
  return {
    version: 1, phase: phase === 'FINALIZATION' ? 'finalization' : 'drafting',
    queue, map, patch, localSlot, role, allies, enemies,
    remainingMs: isInfinite === false && id(adjustedTimeLeftInPhase) ? adjustedTimeLeftInPhase : null,
  };
}

export class DraftClient {
  private epoch = 0;
  private stop?: () => void;
  status: Status = 'disconnected';

  constructor(
    private readonly reader: LocalReader,
    private readonly emit: (event: DraftEvent) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  private clear(status: Status) {
    this.epoch++;
    const stop = this.stop;
    this.stop = undefined;
    this.status = status;
    this.emit({ type: status === 'syncing' ? 'reconnect' : 'disconnect' });
    try { stop?.(); } catch { /* A closed transport may have disposed its subscription. */ }
  }

  disconnect() {
    this.clear('disconnected');
  }

  /** Owner reconnects with fresh metadata on account, lobby or connection change. */
  async connect({ queue, map, patch }: Context): Promise<void> {
    this.clear('syncing');
    if (queue !== 420) return this.clear('unsupported-queue');
    if (map !== 11) return this.clear('unsupported-map');
    if (this.reader.host !== '127.0.0.1' || this.reader.verified !== true) {
      return this.clear('untrusted');
    }
    const epoch = this.epoch;
    let changes = 0;
    const publish = (raw: unknown, elapsed = 0) => {
      // A completed draft passes through this phase before the session is deleted.
      if (record(raw) && record(raw.timer) && raw.timer.phase === 'GAME_STARTING') {
        this.status = 'waiting';
        this.emit({ type: 'loading' });
        return;
      }
      const input = parseSession({ queue, map, patch }, raw);
      if (!input) {
        this.status = raw === null ? 'waiting' : 'unavailable';
        this.emit({ type: 'dodge' });
        return;
      }
      if (input.remainingMs !== null) {
        input.remainingMs = Math.max(0, input.remainingMs - Math.ceil(elapsed));
      }
      this.status = 'active';
      this.emit({ type: 'session', input });
    };
    try {
      const stop = this.reader.subscribe(SESSION, message => {
        if (epoch !== this.epoch || !record(message) || message.uri !== SESSION) return;
        changes++;
        if (this.status === 'syncing') return;
        if (message.eventType === 'Create') this.emit({ type: 'reconnect' });
        if (message.eventType === 'Delete') publish(null);
        else if (message.eventType === 'Update' || message.eventType === 'Create') publish(message.data);
        else publish(undefined);
      }, () => {
        if (epoch === this.epoch) this.disconnect();
      });
      if (epoch !== this.epoch) return stop();
      this.stop = stop;
      // No shared sequence number between GET and WS. If they overlap, drop
      // both and reconcile again. Never trust a stale result or retry forever.
      for (let attempt = 0; attempt < 3; attempt++) {
        const before = changes;
        const start = this.now();
        const raw = await this.reader.get(SESSION);
        if (epoch !== this.epoch) return;
        if (before === changes) return publish(raw, Math.max(0, this.now() - start));
      }
    } catch {
      // Do not expose transport errors, URLs or credentials.
    }
    if (epoch === this.epoch) this.clear('unavailable');
  }
}
