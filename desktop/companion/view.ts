import type { DraftSnapshot } from '../../lib/draft/contracts';
import type { Role } from '../../lib/types';

export type Turn = 'pick' | 'ban' | null;
export type Seat = { slot: number; championId: number; role: Role | null; you: boolean; turn: Turn };
export type Stage = 'planning' | 'bans' | 'picks' | 'final';
export type DraftView = {
  stage: Stage; patch: string; ready: boolean; remainingMs: number | null;
  allies: Seat[]; enemies: Seat[]; bans: { allies: number[]; enemies: number[] };
};
export type Change =
  | { kind: 'trade'; team: 'allies' | 'enemies'; slots: number[] }
  | { kind: 'role'; role: Role };
export type Status = 'league' | 'idle' | 'draft' | 'ended' | 'loading' | 'unsupported' | 'problem';
export type Used = { item: number; games: number };
export type Choice = {
  primary: number; secondary: number; perks: number[]; shards: number[];
  games: number; // Games with this keystone. Only pageGames used this exact page.
  pageGames: number;
  firstItems: Used[];
  starters: { items: number[]; games: number } | null;
  boots: Used | null;
  laterItems: Used[]; // Second and third item after the most used first item.
};
export type Advice =
  | { state: 'off' | 'missing' | 'waiting' }
  | { state: 'patch'; patch: string }
  | { state: 'none'; championId: number; role: Role }
  | { state: 'ready'; championId: number; role: Role; reviewed: boolean; patch: string; games: number; choices: Choice[] };
export type CounterPick = {
  championId: number; games: number; // Against this opponent in this role.
  lead: number | null; // Estimated gold lead at 15 minutes. Null with too few games.
  played: number; // The player's own recent games on it in this role.
};
/** An enemy who may be the lane opponent. League does not say, so this is a guess. */
export type Opponent = { championId: number; likely: boolean; yours: CounterPick[]; others: CounterPick[] };
export type CounterAdvice =
  | { state: 'off' | 'missing' | 'waiting' | 'locked' }
  | { state: 'patch'; patch: string }
  | { state: 'none'; role: Role } // Roles where matchups made no measurable difference.
  | { state: 'ready'; role: Role; reviewed: boolean; patch: string; matches: number; opponents: Opponent[] };
export type View = { version: 1; simulated: boolean; status: Status; detail: string; draft: DraftView | null; change: Change | null; advice: Advice; counters: CounterAdvice };

const ROLES: Record<string, Role> = { top: 'TOP', jungle: 'JUNGLE', middle: 'MID', bottom: 'BOTTOM', utility: 'SUPPORT' };

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(v => v !== null && typeof v === 'object') : [];
}

/** Adds display details to a validated snapshot. Fields are picked by allowlist, so player
 * identities, hovers and any opponent position stay out of the window. */
export function draftView(raw: unknown, snapshot: DraftSnapshot): DraftView {
  const session = (raw ?? {}) as Record<string, unknown>;
  const actions = Array.isArray(session.actions) ? session.actions.flatMap(list) : [];
  const roles = new Map(list(session.myTeam).map(m => [m.cellId, ROLES[String(m.assignedPosition).toLowerCase()] ?? null]));
  const planning = (session.timer as { phase?: unknown } | undefined)?.phase === 'PLANNING';
  // League already marks every ban as in progress during planning, before anyone can ban.
  const active = planning ? [] : actions.filter(a => a.isInProgress === true && a.completed !== true);
  const turn = (slot: number): Turn => {
    const type = active.find(a => a.actorCellId === slot)?.type;
    return type === 'pick' || type === 'ban' ? type : null;
  };
  const seats = (team: DraftSnapshot['allies'], allied: boolean): Seat[] => team.map(({ slot, championId }) => ({
    slot, championId, role: allied ? roles.get(slot) ?? null : null, you: slot === snapshot.localSlot, turn: turn(slot),
  }));
  const bans = (team: DraftSnapshot['allies']) => actions
    .filter(a => a.type === 'ban' && a.completed === true && team.some(p => p.slot === a.actorCellId))
    .map(a => a.championId).filter((id): id is number => Number.isSafeInteger(id) && Number(id) > 0);
  const picking = active.some(a => a.type === 'pick') || actions.some(a => a.type === 'pick' && a.completed === true);
  return {
    stage: snapshot.phase === 'finalization' ? 'final' : planning ? 'planning' : picking ? 'picks' : 'bans',
    patch: snapshot.patch, ready: snapshot.ready, remainingMs: snapshot.remainingMs,
    allies: seats(snapshot.allies, true), enemies: seats(snapshot.enemies, false),
    bans: { allies: bans(snapshot.allies), enemies: bans(snapshot.enemies) },
  };
}

/** A trade moves an already locked champion to another seat. Only the player's own role
 * change is reported, because a pick order swap can look the same on other seats. */
export function changeBetween(before: DraftView, after: DraftView): Change | null {
  for (const team of ['allies', 'enemies'] as const) {
    const held = new Map(before[team].map(s => [s.slot, s.championId]));
    const slots = after[team].filter(s => s.championId > 0 && (held.get(s.slot) ?? 0) > 0 && held.get(s.slot) !== s.championId)
      .map(s => s.slot);
    if (slots.length) return { kind: 'trade', team, slots };
  }
  const role = after.allies.find(s => s.you)?.role;
  const previous = before.allies.find(s => s.you)?.role;
  return role && previous && role !== previous ? { kind: 'role', role } : null;
}
