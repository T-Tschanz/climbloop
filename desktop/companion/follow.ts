import { DraftSession } from '../../lib/draft/session';
import { DraftClient } from '../client/index';
import { PHASE, SESSION } from '../client/local';
import { countersFor, type CountersFile, type Played } from './counters';
import { adviceFor, type Options } from './options';
import type { Named } from './names';
import type { GameWatch } from './review';
import { changeBetween, draftView, type Change, type DraftView, type Status, type View } from './view';

type Path = typeof PHASE | typeof SESSION;
/** The read-only part of LocalClient. The demo supplies the same shape. */
export interface Source {
  host: string;
  verified: boolean;
  get(path: Path): Promise<unknown>;
  context(): Promise<{ queue: number; map: number; patch: string }>;
  subscribe(path: Path, receive: (message: unknown) => void, closed: () => void): () => void;
}

const RETRY = 1500;
/** League's own time left and the moment it was measured. */
function timerOf(raw: unknown) {
  const timer = (raw as { timer?: Record<string, unknown> } | null)?.timer;
  const number = (value: unknown) => typeof value === 'number' ? value : null;
  return { left: number(timer?.adjustedTimeLeftInPhase), stamp: number(timer?.internalNowInEpochMs) };
}
const data = (message: unknown) => (message as { data?: unknown } | null)?.data;

export type CounterData = { file: CountersFile | null; played: Played[]; champions: Named };

export class Companion {
  private session = new DraftSession();
  private raw: unknown = null;
  private draft: DraftView | null = null;
  private change: Change | null = null;
  private timer = timerOf(null);
  private deadline: number | null = null;
  private status: Status = 'league';
  private detail = '';

  constructor(
    private readonly changed: () => void,
    private readonly record: (entry: Record<string, unknown>) => void = () => {},
    private readonly simulated = false,
    private readonly options: Options | null = null,
    private readonly games: GameWatch | null = null,
    private readonly counters: CounterData = { file: null, played: [], champions: {} },
  ) {}

  /** The countdown is recalculated on every read, so a window opened late still agrees. */
  view(): View {
    const { file, played, champions } = this.counters;
    const remainingMs = this.deadline === null ? null : Math.max(0, this.deadline - performance.now());
    return { version: 1, simulated: this.simulated, status: this.status, detail: this.detail,
      draft: this.draft && { ...this.draft, remainingMs }, change: this.change,
      advice: adviceFor(this.options, this.draft, this.simulated),
      counters: countersFor(file, this.draft, this.simulated, played, champions) };
  }

  show(status: Status, detail = '') {
    if (status === this.status && detail === this.detail) return;
    this.status = status;
    this.detail = detail;
    this.changed();
  }

  /** Follows one League connection. Resolves when the client closes. */
  async follow(source: Source): Promise<void> {
    this.session = new DraftSession();
    this.show('idle');
    // Keep the exact payload the adapter publishes, so both describe the same moment.
    const client = new DraftClient({
      host: source.host, verified: source.verified,
      get: async path => this.raw = await source.get(path),
      subscribe: (path, receive, closed) => source.subscribe(path, message => {
        this.raw = data(message);
        receive(message);
      }, closed),
    }, event => {
      const snapshot = this.session.update(event, performance.now());
      const next = snapshot && draftView(this.raw, snapshot);
      const timer = timerOf(this.raw);
      // League can resend an old timer when a turn opens. Restarting it would add time back.
      // New turns can start from the same value, so only an identical timestamp proves a resend.
      const resent = this.draft && next && timer.stamp !== null &&
        timer.left === this.timer.left && timer.stamp === this.timer.stamp;
      if (!resent) this.deadline = snapshot?.deadlineMs ?? null;
      this.timer = timer;
      if (next) next.remainingMs = this.deadline === null ? null : Math.max(0, this.deadline - performance.now());
      this.record({ type: event.type, status: client.status, state: snapshot, view: next, timer });
      if (next) {
        this.change = this.draft ? changeBetween(this.draft, next) ?? this.change : null;
        this.draft = next;
        this.status = 'draft';
        this.detail = '';
      } else {
        // The session is deleted after loading starts, which must not read as a dodge.
        if (event.type === 'loading') this.status = 'loading';
        else if (event.type === 'dodge' && this.draft) this.status = 'ended';
        this.draft = null;
        this.change = null;
      }
      this.changed();
    });

    let entry = 0;
    let active = false;
    const enter = async (phase: unknown) => {
      this.games?.phase(phase, async () => (await source.context()).queue);
      if (phase !== 'ChampSelect') {
        entry++;
        const was = active;
        active = false;
        if (was) client.disconnect();
        if (phase === 'GameStart' || phase === 'InProgress') this.show('loading');
        // A dodge returns to the queue or lobby. Leave its message up until the next draft.
        else if (this.status !== 'ended') this.show('idle');
        return;
      }
      if (active) return;
      active = true;
      const mine = ++entry;
      while (mine === entry) {
        try {
          const context = await source.context();
          if (mine !== entry) return;
          this.record({ type: 'context', context });
          await client.connect(context);
          if (mine !== entry) return;
          if (client.status === 'unsupported-queue' || client.status === 'unsupported-map') return this.show('unsupported');
          if (client.status !== 'unavailable') return;
        } catch { /* Shown below, then tried again. */ }
        if (mine !== entry) return;
        this.show('problem', 'ClimbLoop could not read this draft. Trying again.');
        await new Promise(resolve => setTimeout(resolve, RETRY));
      }
    };
    await new Promise<void>(resolve => {
      let heard = false;
      source.subscribe(PHASE, message => { heard = true; void enter(data(message)); }, () => {
        entry++;
        client.disconnect();
        resolve();
      });
      // An event that arrives during this read is newer than its answer.
      source.get(PHASE).then(phase => { if (!heard) void enter(phase); }, () => {});
    });
  }
}
