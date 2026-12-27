import { quote, type Items } from './items';

/** An example build for the preview. It is not taken from the collected statistics. */
export const PATH = [3032, 3006, 3085, 3031];
export const LENGTH = 33 * 60;
/** Seconds of the invented game per real second. */
export const SPEED = 20;
const YOU = 'Example#DEMO';
const TRINKET = 3363;

/** Shop visits in the invented game. */
export const VISITS: { at: number; buy: number[] }[] = [
  { at: 10, buy: [1055, 2003] },
  { at: 385, buy: [1038] },
  { at: 520, buy: [3144, 1001] },
  { at: 745, buy: [3032] },
  { at: 920, buy: [3006, 1018] },
  { at: 1040, buy: [3086] },
  { at: 1280, buy: [3085] },
  { at: 1610, buy: [1038, 1018] },
  { at: 1945, buy: [3031] },
];
const KILLS = [410, 735, 905, 1180, 1400];

const minions = (at: number) => Math.floor(Math.max(0, at - 95) / 60 * 7.9);
const income = (at: number) => 500 + Math.max(0, at - 110) * 2.04 + minions(at) * 21 + KILLS.filter(k => k <= at).length * 300;

/** The invented game at one moment, in the format of the game's Live Client Data. */
export function demoGame(at: number, items: Items) {
  let inventory: number[] = [TRINKET], spent = 0;
  for (const visit of VISITS) {
    if (visit.at > at) break;
    for (const id of visit.buy) {
      spent += quote(id, inventory, items).left; // Also takes the used parts out of the inventory.
      inventory = [...inventory, id];
    }
    if (visit.at > 10) inventory = inventory.filter(id => id !== 2003);
  }
  return {
    activePlayer: { riotId: YOU, currentGold: income(at) - spent },
    allPlayers: [{
      riotId: YOU, championName: 'Jinx', items: inventory.map((itemID, slot) => ({ itemID, slot, count: 1 })),
      scores: { creepScore: Math.floor(minions(at) / 10) * 10, kills: KILLS.filter(k => k <= at).length, deaths: 0, assists: 0 },
    }],
    gameData: { gameTime: at, gameMode: 'CLASSIC', mapNumber: 11 },
  };
}
