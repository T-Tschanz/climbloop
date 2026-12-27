import { purchases } from "../collector/normalize";
import { readLoadoutEvidence } from "../lib/loadout-evidence";
import type { RiotMatchDto, RiotTimelineDto } from "../lib/riot-api";
import { canonicalizePosition, classifyZone, normalizeMatch, ZONES } from "../lib/riot-dashboard";
import type { GoldState, Role } from "../lib/types";

type Json = Record<string, unknown>;

/** Null always means Riot did not supply the evidence. It never means zero. */
export type Metrics = {
  csPerMinute: number | null;
  gold10: number | null;
  gold15: number | null;
  earlyDeaths: number | null;
  deaths: number;
  killParticipation: number | null;
  damageShare: number | null;
  visionPerMinute: number | null;
};
/** Gold leads from the player's side: against the lane opponent, and team against team. */
export type Point = { at: number; lane: number | null; team: number | null };
export type Objective = { at: number; name: string; ours: boolean };
export type Death = {
  at: number;
  zone: string | null;
  kind: "gank" | "caught" | "rotation" | "teamfight" | "other";
  goldState: GoldState;
  bounty: number;
  /** The first major objective the enemy took within 75 seconds. */
  objective: { name: string; seconds: number } | null;
};

export type Kill = {
  at: number;
  victim: string;
  zone: string | null;
  helpers: number;
  bounty: number;
  /** The first major objective the player's team took within 75 seconds. */
  objective: { name: string; seconds: number } | null;
};

/** One game from the player's side. Holds no other player's identity and no PUUID. */
export type Game = {
  version: 1;
  id: string;
  playedAt: string;
  patch: string;
  champion: string;
  opponent: string | null;
  role: Role;
  won: boolean;
  minutes: number;
  score: { kills: number; deaths: number; assists: number };
  metrics: Metrics;
  hasTimeline: boolean;
  curve: Point[];
  objectives: Objective[];
  deaths: Death[];
  /** Absent in games saved before kills were recorded. Absent means unknown, not none. */
  kills?: Kill[];
  keystone: number | null;
  bought: { itemId: number; timestamp: number }[];
};

const OBJECTIVES: Record<string, string> = {
  DRAGON: "Dragon", BARON_NASHOR: "Baron", RIFTHERALD: "Rift Herald", HORDE: "Voidgrub", ATAKHAN: "Atakhan",
};
const OBJECTIVE_WINDOW_MS = 75_000;
const CHECKPOINT_TOLERANCE_MS = 45_000;

function record(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
}
function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(record) : [];
}
function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function sum(values: (number | null)[]): number | null {
  return values.reduce<number | null>((total, value) => total === null || value === null ? null : total + value, 0);
}

function leadAt(curve: Point[], at: number): number | null {
  const near = curve.filter(point => Math.abs(point.at - at) <= CHECKPOINT_TOLERANCE_MS)
    .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at));
  return near[0]?.lane ?? null;
}

/** Null when the player is missing, has no role, or the game ended before ten minutes. */
export function readGame(matchId: string, detail: RiotMatchDto, timeline: RiotTimelineDto | null, puuid: string): Game | null {
  const stored = normalizeMatch({ matchId, summary: null, detail, timeline }, puuid);
  if (!stored) return null;
  const players = list(record(detail.info).participants);
  const me = players.find(player => player.puuid === puuid)!;
  const mine = players.filter(player => player.teamId === me.teamId).map(player => player.participantId);
  const theirs = players.filter(player => player.teamId !== me.teamId).map(player => player.participantId);
  const opponent = players.find(player => player.teamId !== me.teamId && player.teamPosition === me.teamPosition);

  const frames = list(record(record(timeline).info).frames);
  const curve = frames.flatMap((frame): Point[] => {
    const at = number(frame.timestamp);
    if (at === null) return [];
    const gold = (id: unknown) => number(record(record(frame.participantFrames)[String(id)]).totalGold);
    const lead = (ours: number | null, enemy: number | null) => ours === null || enemy === null ? null : ours - enemy;
    return [{
      at,
      lane: opponent ? lead(gold(me.participantId), gold(opponent.participantId)) : null,
      team: lead(sum(mine.map(gold)), sum(theirs.map(gold))),
    }];
  }).sort((a, b) => a.at - b.at);

  const objectives = frames.flatMap(frame => list(frame.events)).flatMap((event): Objective[] => {
    const at = number(event.timestamp);
    const name = OBJECTIVES[String(event.monsterType)];
    const team = number(event.killerTeamId) ?? players.find(player => player.participantId === event.killerId)?.teamId;
    if (event.type !== "ELITE_MONSTER_KILL" || at === null || !name || (team !== 100 && team !== 200)) return [];
    return [{ at, name: event.monsterSubType === "ELDER_DRAGON" ? "Elder Dragon" : name, ours: team === me.teamId }];
  }).sort((a, b) => a.at - b.at);

  const started = stored.playedAtMs;
  const deaths = stored.deaths.map((death): Death => {
    const at = Date.parse(death.record.occurredAt) - started;
    const next = objectives.find(o => !o.ours && o.at > at && o.at - at <= OBJECTIVE_WINDOW_MS);
    return {
      at, zone: death.zoneName, kind: death.kind, goldState: death.record.goldState, bounty: death.record.bountyGold,
      objective: next ? { name: next.name, seconds: Math.round((next.at - at) / 1000) } : null,
    };
  });

  const kills = frames.flatMap(frame => list(frame.events)).flatMap((event): Kill[] => {
    const at = number(event.timestamp);
    if (event.type !== "CHAMPION_KILL" || event.killerId !== me.participantId || at === null) return [];
    const { x, y } = record(event.position);
    const place = number(x) === null || number(y) === null ? null
      : canonicalizePosition({ x: x as number, y: y as number }, me.teamId as number);
    const victim = players.find(player => player.participantId === event.victimId)?.championName;
    const next = objectives.find(o => o.ours && o.at > at && o.at - at <= OBJECTIVE_WINDOW_MS);
    return [{
      at, victim: victim === "MonkeyKing" ? "Wukong" : typeof victim === "string" ? victim : "Unknown champion",
      zone: place ? ZONES[classifyZone(place)]?.name ?? null : null,
      helpers: Array.isArray(event.assistingParticipantIds) ? event.assistingParticipantIds.length : 0,
      bounty: Math.max(0, number(event.shutdownBounty) ?? 0),
      objective: next ? { name: next.name, seconds: Math.round((next.at - at) / 1000) } : null,
    }];
  }).sort((a, b) => a.at - b.at);

  const { record: match } = stored;
  const team = players.filter(player => player.teamId === me.teamId);
  const teamKills = sum(team.map(player => number(player.kills)));
  const teamDamage = sum(team.map(player => number(player.totalDamageDealtToChampions)));
  const damage = number(me.totalDamageDealtToChampions);
  const vision = number(me.visionScore);
  return {
    version: 1, id: matchId, playedAt: match.playedAt, patch: match.patch, champion: match.champion,
    opponent: opponent ? match.opponentChampion : null, role: match.role, won: match.won, minutes: match.durationMinutes,
    score: { kills: match.kills, deaths: match.deaths, assists: match.assists },
    metrics: {
      // Supports share a lane's income, so farm says nothing useful about them.
      csPerMinute: match.role === "SUPPORT" ? null : match.csPerMinute,
      gold10: leadAt(curve, 600_000), gold15: leadAt(curve, 900_000),
      earlyDeaths: stored.timelineAvailable ? match.deathsBefore10 : null,
      deaths: match.deaths,
      killParticipation: teamKills ? (match.kills + match.assists) / teamKills : null,
      damageShare: damage !== null && teamDamage ? damage / teamDamage : null,
      visionPerMinute: vision === null ? null : vision / match.durationMinutes,
    },
    hasTimeline: stored.timelineAvailable, curve, objectives, deaths, ...(stored.timelineAvailable ? { kills } : {}),
    keystone: readLoadoutEvidence(stored.loadout)?.runes?.perks[0] ?? null,
    bought: timeline ? purchases(timeline, me.participantId as number) : [],
  };
}
