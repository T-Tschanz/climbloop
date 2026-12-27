import type { RiotMatchDto, RiotTimelineDto } from "../lib/riot-api";

/** Invented games in Riot's response shape, for the demo page and the tests. */
export type DemoGame = { id: string; detail: RiotMatchDto; timeline: RiotTimelineDto };
export type DemoPlan = {
  index: number; won: boolean; champion?: string; opponent?: string; position?: string; minutes?: number;
  /** Team lead per minute from the player's side. The lane lead is a fifth of it, plus laneGold at 10. */
  team: (minute: number) => number;
  laneGold?: number; cs?: number;
  deaths?: { at: number; x?: number; y?: number; by?: number[]; bounty?: number }[];
  kills?: { at: number; victim?: number; x?: number; y?: number; help?: number[]; bounty?: number }[];
  objectives?: { at: number; type: string; ours: boolean; sub?: string }[];
};

export const DEMO_PUUID = "demo-player";
const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];
const NAMES = ["Garen", "Vi", "Ahri", "Jinx", "Lulu", "Darius", "LeeSin", "Syndra", "Caitlyn", "Nautilus"];

export function demoGame(plan: DemoPlan): DemoGame {
  const { index, won, position = "MIDDLE", minutes = 30, laneGold = 0, deaths = [], kills = [], objectives = [] } = plan;
  const seat = POSITIONS.indexOf(position) + 1;
  const start = Date.UTC(2026, 11, 20, 20) - index * 5_400_000;
  const participants = NAMES.map((name, slot) => {
    const me = slot + 1 === seat;
    return {
      participantId: slot + 1, teamId: slot < 5 ? 100 : 200, puuid: me ? DEMO_PUUID : `other-${slot}`,
      championId: slot + 1, teamPosition: POSITIONS[slot % 5], win: slot < 5 === won,
      championName: me ? plan.champion ?? name : slot + 1 === seat + 5 ? plan.opponent ?? name : name,
      kills: me ? kills.length : 4, deaths: me ? deaths.length : 4, assists: 7,
      totalMinionsKilled: me ? Math.round((plan.cs ?? 7) * minutes) : 180, neutralMinionsKilled: 0,
      visionScore: me ? 20 + index % 7 : 25, totalDamageDealtToChampions: me ? 24_000 + 700 * (index % 5) : 18_000,
      perks: me ? { statPerks: { offense: 5008, flex: 5008, defense: 5011 }, styles: [
        { description: "primaryStyle", style: 8100, selections: [8112, 8139, 8138, 8135].map(perk => ({ perk })) },
        { description: "subStyle", style: 8200, selections: [8226, 8210].map(perk => ({ perk })) }] } : undefined,
    };
  });
  const events = [
    ...deaths.map(({ at, x = 9800, y = 5200, by = [seat + 5], bounty = 0 }) => ({
      type: "CHAMPION_KILL", timestamp: at, victimId: seat, killerId: by[0], assistingParticipantIds: by.slice(1),
      position: { x, y }, shutdownBounty: bounty })),
    ...kills.map(({ at, victim = seat + 5, x = 7100, y = 7400, help = [], bounty = 0 }) => ({
      type: "CHAMPION_KILL", timestamp: at, victimId: victim, killerId: seat, assistingParticipantIds: help,
      position: { x, y }, shutdownBounty: bounty })),
    ...objectives.map(({ at, type, ours, sub }) => ({
      type: "ELITE_MONSTER_KILL", timestamp: at, killerId: ours ? 2 : 7, killerTeamId: ours ? 100 : 200,
      monsterType: type, monsterSubType: sub })),
    ...[[1056, 10], [6655, 690], [3020, 800], [4645, 1130], [3089, 1560]].map(([itemId, second]) => ({
      type: "ITEM_PURCHASED", timestamp: second * 1000, participantId: seat, itemId })),
  ].sort((a, b) => a.timestamp - b.timestamp);
  const frames = Array.from({ length: minutes + 1 }, (_, minute) => {
    const base = 500 + minute * 400;
    const team = Math.round(plan.team(minute));
    const lane = Math.round(minute <= 10 ? laneGold * minute / 10 : laneGold + (team - plan.team(10)) / 5);
    const gold = (id: number) => id === seat ? base + lane : id === (seat === 1 ? 2 : 1) ? base + team - lane : base;
    return {
      timestamp: minute * 60_000 + minute * 9,
      participantFrames: Object.fromEntries(participants.map(({ participantId: id }) =>
        [id, { participantId: id, totalGold: gold(id), xp: base, position: { x: 2000 + id * 300, y: 2000 } }])),
      events: events.filter(event => Math.min(minutes, Math.ceil(event.timestamp / 60_000)) === minute),
    };
  });
  return {
    id: `DEMO_${index}`,
    detail: { metadata: { matchId: `DEMO_${index}` }, info: {
      gameStartTimestamp: start, gameEndTimestamp: start + minutes * 60_000, gameDuration: minutes * 60,
      gameVersion: "16.24.1.1", queueId: 420, mapId: 11, participants } } as RiotMatchDto,
    timeline: { info: { frames } },
  };
}

export function demoGames(): DemoGame[] {
  const thrown = demoGame({
    index: 0, won: false, minutes: 34, laneGold: 420, cs: 7.9, opponent: "Zed",
    team: m => m <= 20 ? m * 215 : m <= 24 ? 4300 - (m - 20) * 1050 : 100 - (m - 24) * 480,
    deaths: [{ at: 512_000, x: 7100, y: 7300, by: [8, 7] }, { at: 1_265_000, bounty: 450 },
      { at: 1_398_000, by: [7, 8, 9] }, { at: 1_890_000, x: 10_400, y: 4700, by: [9, 10] }],
    kills: [{ at: 395_000 }, { at: 806_000, victim: 7, x: 9800, y: 5200, help: [2] },
      { at: 1_020_000, victim: 9, x: 12_500, y: 2600, help: [2, 4, 5], bounty: 300 }, { at: 1_150_000 }],
    objectives: [{ at: 480_000, type: "HORDE", ours: true }, { at: 840_000, type: "DRAGON", ours: true },
      { at: 1_290_000, type: "DRAGON", ours: false }, { at: 1_441_000, type: "BARON_NASHOR", ours: false },
      { at: 1_930_000, type: "DRAGON", ours: false, sub: "ELDER_DRAGON" }],
  });
  const rest = Array.from({ length: 23 }, (_, i) => {
    const index = i + 1;
    const won = index % 2 === 0;
    const wave = ((index * 37) % 11 - 5) * 60;
    const deaths = Array.from({ length: 2 + index % 4 }, (_, n) => ({
      at: 400_000 + n * 390_000 + index * 9000, x: n % 2 ? 9800 : 7200, y: n % 2 ? 5200 : 7000,
      by: n === 0 ? [8, 7] : [8] }));
    const kills = Array.from({ length: 3 + index % 5 }, (_, n) => ({ at: 330_000 + n * 240_000, help: n % 2 ? [2] : [] }));
    return demoGame({
      index, won, kills, minutes: 25 + index % 8, laneGold: wave, cs: (index < 10 ? 6.8 : 6.2) + index % 5 * 0.2,
      opponent: ["Syndra", "Yasuo", "Viktor", "Zed"][index % 4], champion: index % 5 === 4 ? "Orianna" : "Ahri",
      team: m => (won ? 230 : -210) * m + Math.sin(m / 3 + index) * 700, deaths,
      objectives: [{ at: 850_000, type: "DRAGON", ours: won },
        ...(index % 3 === 0 ? [{ at: deaths[1].at + 38_000, type: "DRAGON", ours: false }] : [])],
    });
  });
  return [thrown, ...rest];
}
