import { expect, test } from 'bun:test';
import { ironmanOfSave, parsePracticeSave, parseSaveMeta, saveClock, withIronmanBlock } from '../../packages/core/src/player-save';
import { createSaveData } from '../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { parseStatusView } from '../ironman-live-run/plan-row-live';
import { decodeGoods, encodeGoods, goodsId, goodsOf, goodsOfSave, goodsStatusRow, goodsWithout, ownedOfSave, questsOfSave, withGoods, type GoodsStatus, type LiveGoods } from './live-goods';

const status = (): GoodsStatus => ({
  skills: Array.from({ length: 21 }, (_, i) => ({ currentLevel: i === 3 ? 10 : 1, xp: i === 3 ? 1154 : 0 })),
  inventory: [{ slot: 0, id: 1275, count: 1 }, { slot: 27, id: 1437, count: 27 }],
  equipment: [{ slot: 3, id: 1383, count: 1 }],
  bank: [{ id: 995, count: 203 }, { id: 554, count: 41_026 }, { id: 379, count: 254 }, { id: 385, count: 255 }],
  bankAt: 1,
});
const items = (raw: Uint8Array, id: number) => (parsePracticeSave(raw).inventories[id] ?? []).map(i => [i.slot, i.id, i.count]);

/** The save in the form of version 7: only the variables that are set, with an id and 7 bits in each byte. */
function version7(raw: Uint8Array): Uint8Array {
  const b = Buffer.from(raw), count = b.readUInt16BE(133), vars: number[] = [];
  let set = 0;
  for (let id = 0; id < count; id++) {
    const value = b.readInt32BE(135 + id * 4);
    if (!value) continue;
    set++;
    vars.push(id >> 8, id & 255, ...(value > 127 ? [value >> 7 | 128, value & 127] : [value]));
  }
  const out = Buffer.concat([b.subarray(0, 133), Buffer.from([set >> 8, set & 255, ...vars]), b.subarray(135 + count * 4)]);
  out.writeUInt16BE(7, 2);
  out.writeUInt32BE(Bun.hash.crc32(out.subarray(0, -4)) >>> 0, out.length - 4);
  return out;
}

const old = createSaveData({
  position: { x: 2524, z: 4834, level: 0 }, skills: { Slayer: 50 }, varps: { 101: 5, 300: 1000 },
  inventory: [{ id: 1351, count: 1 }], bank: [{ id: 995, count: 7271 }, { id: 1, count: 300 }],
});

test.each([['the old form', old], ['version 7', version7(old)]])('a save in %s takes the XP, the pack, the worn items and the bank of the live account, and keeps the rest', (_, form) => {
  const save = withIronmanBlock(form);
  expect(parsePracticeSave(save).vars).toMatchObject({ 101: 5, 300: 1000 });
  const next = withGoods(save, goodsOf(status()));
  expect(items(next, 93)).toEqual([[0, 1275, 1], [27, 1437, 27]]);
  expect(items(next, 94)).toEqual([[3, 1383, 1]]);
  expect(items(next, 95)).toEqual([[0, 995, 203], [1, 554, 41_026], [2, 379, 254], [3, 385, 255]]);
  const before = parsePracticeSave(save), after = parsePracticeSave(next);
  expect(after.skills[3]).toMatchObject({ level: 10, xp: 1154 });
  expect(after.skills[18]).toMatchObject({ level: 1, xp: 0 });
  expect([after.position, after.vars, saveClock(next), parseSaveMeta(next), ironmanOfSave(next)])
    .toEqual([before.position, before.vars, saveClock(save), parseSaveMeta(save), ironmanOfSave(save)]);
});

test('the goods travel as one word, and a changed word is refused', () => {
  const goods = goodsOf(status()), text = encodeGoods(goods);
  expect(text).toMatch(/^[\w-]+$/);
  expect(decodeGoods(text, goodsId(text))).toEqual(goods);
  expect(() => decodeGoods(text, '00000000')).toThrow('not those of 00000000');
});

test('the plan reads the bank, the coins and the XP of the live account before the first bank visit', () => {
  const view = parseStatusView(goodsStatusRow({ ...goodsOf(status()), quests: ['Waterfall Quest'] }, 'aiobx1', '127.0.0.1:8890', 1_000, id => id === 995 ? 'Coins' : undefined), 'aiobx1');
  expect(view).toMatchObject({ bankObserved: true, coins: 203, hp: { now: 10, max: 11 }, completeQuests: new Set(['waterfall quest']) });
  expect(view!.skills).toMatchObject({ Hitpoints: 1154, Runecraft: 0 });
  const hurt = goodsStatusRow({ ...goodsOf(status()), skills: goodsOf(status()).skills.map(([level, xp], i) => [i === 3 ? 4 : level, xp]) }, 'aiobx1', '127.0.0.1:8890', 1_000, () => undefined);
  expect(parseStatusView(hurt, 'aiobx1')).toMatchObject({ hp: { now: 4, max: 11 } });
  expect([view!.ownedCounts!.get(554), view!.ownedCounts!.get(1383), view!.ownedCounts!.get(1437)]).toEqual([41_026, 1, 27]);
});

test('a save gives the goods that its account owns, also before its first bank', () => {
  const goods = goodsOf(status());
  expect(goodsOfSave(withGoods(withIronmanBlock(old), goods))).toEqual(goods);
  // cut-sweep.ts --without takes an item out of the pack of an account that has nothing in the bank.
  const early = createSaveData({ inventory: [{ id: 995, count: 25 }, { id: 590, count: 1 }] }), less = goodsWithout(goodsOfSave(early), new Set([590]))!;
  expect(less).toMatchObject({ pack: [[0, 995, 25]], worn: [], bank: [] });
  expect(ownedOfSave(withGoods(early, less))).toEqual(new Map([[995, 25]]));
});

test('goods that no account can hold are refused', () => {
  expect(() => goodsOf({ ...status(), bank: null })).toThrow('no bank');
  expect(() => goodsOf({ ...status(), skills: [] })).toThrow('21 skills');
  expect(() => goodsOf({ ...status(), inventory: [{ slot: 0, id: 995, count: 0 }] })).toThrow('invalid pack');
  expect(() => goodsOf({ ...status(), inventory: [{ slot: 1, id: 995, count: 1 }, { slot: 1, id: 556, count: 1 }] })).toThrow('invalid pack');
  expect(() => withGoods(createSaveData({ bank: [{ id: 995, count: 1 }] }), goodsOf({ ...status(), inventory: [{ slot: 28, id: 995, count: 1 }] }))).toThrow('28 slots');
});

test('the complete quests of a save come from a varp, from the bits of one, and from a value after the completion', () => {
  // Plague City ends at 29 and its scroll makes 30, The Golem has 5 bits and other state above them, Horror from the Deep 11.
  expect(questsOfSave(createSaveData({ varps: { 165: 30, 437: 10 | 1 << 18, 351: 10 | 3 << 11 } })).sort()).toEqual(['Horror from the Deep', 'Plague City', 'The Golem']);
  expect(questsOfSave(createSaveData({ varps: { 165: 28, 437: 9 | 1 << 18, 351: 9 | 3 << 11 } }))).toEqual([]);
});

test('goods without some items keep the slots of the pack and close the gaps of the bank', () => {
  const goods: LiveGoods = { skills: [], pack: [[0, 995, 10], [3, 2963, 1]], worn: [[3, 1291, 1]], bank: [[0, 1458, 1], [1, 379, 9]] };
  expect(goodsWithout(goods, new Set([2963, 1458]))).toEqual({ ...goods, pack: [[0, 995, 10]], bank: [[0, 379, 9]] });
  expect(goodsWithout(goods, new Set([1]))).toBeNull();
});
