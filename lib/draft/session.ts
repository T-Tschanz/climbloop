import type { DraftEvent, DraftInput, DraftPick, DraftSnapshot } from './contracts';

// Slot order is cosmetic. Hovers must not influence scoring or cross the boundary.
function projectTeam(team: DraftPick[]): DraftPick[] {
  return team.map(({ slot, championId, locked }) => {
    const confirmed = locked === true && Number.isSafeInteger(championId) && championId > 0;
    return { slot, championId: confirmed ? championId : 0, locked: confirmed };
  }).sort((a, b) => a.slot - b.slot);
}

function complete(input: DraftInput): boolean {
  const picks = [...input.allies, ...input.enemies];
  return input.phase === 'finalization' && input.queue === 420 && input.map === 11 &&
    input.patch.length > 0 && input.role !== null &&
    input.allies.length === 5 && input.enemies.length === 5 &&
    input.allies.some(p => p.slot === input.localSlot) &&
    picks.every(p => p.locked && Number.isSafeInteger(p.slot) && p.slot >= 0) &&
    new Set(picks.map(p => p.slot)).size === 10 &&
    new Set(picks.map(p => p.championId)).size === 10;
}

/** Supply monotonic milliseconds from one clock for both update and current. */
export class DraftSession {
  private generation = 0;
  private revision = 0;
  private key = '';
  private now = 0;
  private input: DraftInput | null = null;
  private cap: number | null = null;

  private advance(nowMs: number) {
    if (!Number.isFinite(nowMs) || nowMs < 0) throw new RangeError('Invalid draft clock');
    this.now = Math.max(this.now, nowMs);
  }

  update(event: DraftEvent, nowMs: number): DraftSnapshot | null {
    this.advance(nowMs);
    if (event.type !== 'session') {
      this.input = null;
      this.cap = null;
      return null;
    }
    const { version, phase, queue, map, patch, localSlot, role, remainingMs } = event.input;
    const state = {
      version, phase, queue, map, patch, localSlot, role,
      allies: projectTeam(event.input.allies), enemies: projectTeam(event.input.enemies),
    };
    const key = JSON.stringify(state);
    if (!this.input || (this.input.phase === 'finalization' && phase === 'drafting')) {
      this.generation++;
      this.revision = 1;
    } else if (this.key !== key) {
      this.revision++;
    }
    this.key = key;
    // A drafting timer belongs to one turn. Only finalization has a single deadline.
    // Retain the earliest known deadline even across trades or missing timer reports.
    if (phase !== 'finalization' || this.input?.phase !== 'finalization') this.cap = null;
    const duration = remainingMs !== null && Number.isFinite(remainingMs) && remainingMs >= 0
      ? remainingMs : null;
    if (duration !== null) {
      this.cap = Math.min(this.cap ?? Infinity, nowMs + duration);
    }
    this.input = { ...state, remainingMs: duration };
    return this.current(this.now);
  }

  current(nowMs: number): DraftSnapshot | null {
    this.advance(nowMs);
    if (!this.input) return null;
    const deadlineMs = this.input.remainingMs === null ? null : this.cap;
    const remainingMs = deadlineMs === null ? null : Math.max(0, deadlineMs - this.now);
    return {
      ...this.input,
      allies: this.input.allies.map(pick => ({ ...pick })),
      enemies: this.input.enemies.map(pick => ({ ...pick })),
      generation: this.generation, revision: this.revision, deadlineMs, remainingMs,
      ready: remainingMs !== null && remainingMs > 0 && complete(this.input),
    };
  }
}
