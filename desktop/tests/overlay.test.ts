import assert from 'node:assert/strict';
import test from 'node:test';
import { demoGame, LENGTH, PATH, VISITS } from '../overlay/demo';
import { progress, quote, type Items } from '../overlay/items';
import { sceneOf } from '../overlay/scene';
import { overlayView } from '../overlay/view';

const make = (name: string, base: number, from: number[] = [], special?: number) => ({ name, base, from, total: 0, icon: '', special });
// Patch 16.24 prices.
const items: Items = {
  1001: make('Boots', 300), 1018: make('Cloak of Agility', 600), 1036: make('Long Sword', 350), 1037: make('Pickaxe', 875),
  1038: make('B. F. Sword', 1300), 1042: make('Dagger', 250), 1055: make("Doran's Blade", 450), 2003: make('Health Potion', 50),
  3006: make("Berserker's Greaves", 300, [1001, 1042, 1042]), 3031: make('Infinity Edge', 725, [1038, 1037, 1018]),
  3032: make('Yun Tal Wildarrows', 750, [1038, 3144, 1036]), 3085: make("Runaan's Hurricane", 850, [3086, 3144]),
  3086: make('Zeal', 350, [1018, 1042]), 3144: make("Scout's Slingshot", 100, [1042, 1042]),
  3172: make('Gunmetal Greaves', 0, [3006]), 3004: make('Manamune', 2900), 3042: make('Muramana', 2900, [], 3004), 3363: make('Farsight', 0),
};
const total = (id: number): number => items[id].from.reduce((sum, from) => sum + total(from), items[id].base);
for (const id of Object.keys(items)) items[Number(id)].total = total(Number(id));

const live = (currentGold: number, owned: number[], creepScore = 80, gameTime = 600) => ({
  activePlayer: { riotId: 'Me#1', currentGold },
  allPlayers: [{ riotId: 'Other#2', scores: { creepScore: 200 }, items: [{ itemID: 3031, count: 1 }] },
    { riotId: 'Me#1', scores: { creepScore }, items: owned.map(itemID => ({ itemID, count: 1 })) }],
  gameData: { gameTime },
});

test('owned parts lower the price once each', () => {
  assert.equal(quote(3032, [], items).left, 3000);
  assert.equal(quote(3032, [1038, 1042], items).left, 1450);
  assert.equal(quote(3006, [1042], items).left, 850);
  assert.equal(quote(3085, [3144, 1042], items).left, 1800);
});

test('the item being built is the next one unless more went into a later one', () => {
  assert.equal(progress(PATH, [], items).target, 0);
  assert.equal(progress(PATH, [1001], items).target, 0, 'plain boots do not change the order');
  assert.equal(progress(PATH, [1038], items).target, 0, 'a shared part stays with the earlier item');
  assert.equal(progress(PATH, [1037, 1018], items).target, 3);
  assert.equal(progress(PATH, [3032, 1001], items).target, 1);
  assert.equal(progress(PATH, [3032, 1001], items).quote?.left, 800, 'plain boots still count toward the price');
});

test('upgraded and transformed items count as finished', () => {
  assert.deepEqual(progress([3006, 3042], [3172, 3042], items).done, [true, true]);
  assert.deepEqual(progress([3042], [3004], items).done, [true]);
  assert.equal(progress([3042], [], items).quote?.id, 3004);
  assert.equal(progress(PATH, PATH, items).quote, null);
});

test('shows the gold missing for each part, and smaller parts only while the larger one is out of reach', () => {
  const view = overlayView(live(500.9, [1038]), PATH, items);
  assert.deepEqual(view?.next, { id: 3032, left: 1700, short: 1200, rows: [
    { id: 1038, left: 0, short: 0, owned: true, nested: false },
    { id: 3144, left: 600, short: 100, owned: false, nested: false },
    { id: 1042, left: 250, short: 0, owned: false, nested: true },
    { id: 1036, left: 350, short: 0, owned: false, nested: false },
  ] });
  assert.deepEqual(overlayView(live(600, [1038]), PATH, items)?.next?.rows.map(row => row.id), [1038, 3144, 1036]);
});

test('CS is a minimum in tens, with no rate in the first three minutes', () => {
  const view = overlayView(live(0, [], 87, 660), PATH, items);
  assert.equal(view?.cs, 80);
  assert.equal(view?.perMinute, 7.2);
  assert.equal(overlayView(live(0, [], 10, 150), PATH, items)?.perMinute, null);
});

test('no names or other players reach the overlay, and unreadable data shows nothing', () => {
  assert.doesNotMatch(JSON.stringify(overlayView(live(0, []), PATH, items)), /Me#1|Other|200/);
  for (const bad of [null, {}, { ...live(0, []), activePlayer: { riotId: 'Gone#3', currentGold: 1 } }, live(NaN, []), live(-1, [])])
    assert.equal(overlayView(bad, PATH, items), null);
  assert.equal(overlayView(live(0, []), [999], items), null);
});

test('the invented game can always pay for what it buys and finishes its build', () => {
  for (const { at } of VISITS) assert.ok(demoGame(at, items).activePlayer.currentGold >= 0, `overspent at ${at}`);
  for (let at = 0; at <= LENGTH; at++) assert.ok(overlayView(demoGame(at, items), PATH, items), `nothing shown at ${at}`);
  assert.equal(overlayView(demoGame(LENGTH, items), PATH, items)?.next, null);
});

test('compact keeps the closest part still out of reach, and a finished build asks for nothing', () => {
  const scene = sceneOf(overlayView(live(300, [1038]), PATH, items)!, items, true);
  assert.deepEqual(scene.parts.map(part => [part.name, part.gap, part.tone]), [['Long Sword', '50 short', 'short']]);
  assert.equal(scene.gap, '1,400 short');
  assert.ok(scene.bar && Math.abs(scene.bar.spent - 1300 / 3000) < 1e-9 && Math.abs(scene.bar.held - 0.1) < 1e-9);
  const finished = sceneOf(overlayView(live(300, PATH), PATH, items)!, items, false);
  assert.deepEqual([finished.title, finished.gap, finished.bar, finished.parts], ['Build finished', '', null, []]);
});
