import { expect, test } from 'bun:test';
import { prayerWanted } from '../src/quest/sweep-plan';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FEUD_ITEM as I, FEUD_MULTI_VARP, FEUD_VARP, feudArmed, feudNeeds, feudState, feudStep, feudWords, quietVillagers, villagerLook, wantsDung, wantsSnake, type FeudState, urchinToHire, feudWeak, openBandit, BANDIT_STREET } from '../src/quest/feud';

const at = (stage: number, over: Partial<FeudState> = {}): FeudState => ({ ...feudState(stage, 0), ...over });
const holds = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const pack = (file: string) => readFileSync(resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content/pack', file), 'utf8');

test('the varp numbers and the item ids are those of the pack files', () => {
    expect(pack('varp.pack')).toMatch(new RegExp(`^${FEUD_VARP}=main_feud_var\r?$`, 'm'));
    expect(pack('varp.pack')).toMatch(new RegExp(`^${FEUD_MULTI_VARP}=feud_var_multi\r?$`, 'm'));
    const objs = pack('obj.pack');
    for (const [id, name] of [[I.beer, 'beer'], [I.bucket, 'bucket_empty'], [I.keys, 'feud_mayors_house_keys'], [I.jewels, 'feud_mayors_jewels'], [I.headpiece, 'feud_karidian_turban'],
        [I.beard, 'feud_karidian_fakebeard'], [I.oakBlackjack, 'blackjack_oak'], [I.willowBlackjack, 'blackjack_willow'], [I.dung, 'feud_camel_pooh_bucket'], [I.receipt, 'feud_camel_receipt'],
        [I.poison, 'poison_from_hag'], [I.flute, 'snake_flute'], [I.basket, 'basket_for_snake'], [I.snake, 'basket_with_snake'], [I.sauce, 'superhot_kebab_sauce'], [I.disguise, 'feud_desert_disguise']] as const) {
        expect(objs).toMatch(new RegExp(`^${id}=${name}\r?$`, 'm'));
    }
});

test('the bits of both words are read where feud.varbit has them', () => {
    const s = feudState(16 | (1 << 10) | (1 << 15) | (2 << 16), 3 | (1 << 2) | (2 << 7) | (1 << 12) | (1 << 14) | (1 << 23) | (3 << 25));
    expect(s).toEqual({ stage: 16, asked: 3, paid: 1, drinks: 2, doorOpen: true, leaderMet: true, banditMet: false, hagList: 1, look: 3, traitorKnown: true, jewelsGiven: true, villager: 2 });
    expect(feudState(...feudWords(s))).toEqual(s);
});

test('each stage has its step', () => {
    const none = holds();
    const steps = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 22, 23, 24, 25, 26, 27, 28].map(n => feudStep(at(n), none));
    expect(steps).toEqual(['start', 'drinks', 'ask menaphite', 'camels', 'lost receipt', 'join', 'first pocket', 'urchin', 'second pocket', 'knock out', 'knock out', 'knock out',
        'keys', 'keys', 'keys', 'safe', 'thug', 'hag snake', 'hag dung', 'hag again', 'report', 'leader', 'villager', 'villager thanks', 'finish', 'done']);
});

test('the talk for a lost receipt never sends the clicks that bought the camels', () => {
    const script = readFileSync(resolve(import.meta.dir, '../../../scripts/generated/quest-feud.ts'), 'utf8');
    const plans = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../scripts/generated/talk-plans.json'), 'utf8'))['quest-feud'];
    const label = (step: string) => new RegExp(`^ +'?${step}'?: \\(\\) => talk\\('([^']+)', NPC\\.camel`, 'm').exec(script)?.[1];
    expect(plans[label('camels')!]).toContain(2497);
    expect(label('lost receipt')).toBeDefined();
    expect(plans[label('lost receipt')!]).toBeUndefined();
});

test('the blackjack counts from the stage that shows Lure and Knock-Out, and only in the hand', () => {
    const wears = (...ids: number[]) => (id: number) => ids.includes(id);
    expect([8, 9, 28].map(n => feudArmed(at(n), wears(I.oakBlackjack)))).toEqual([false, true, true]);
    expect([feudArmed(at(9), wears(I.willowBlackjack)), feudArmed(at(9), wears())]).toEqual([true, false]);
    // feud_npc_multi (main_feud_var bits 11 and 12) is 2 at that stage and 1 before it.
    expect([8, 9].map(n => (feudWords({ stage: n })[0] >> 11) & 3)).toEqual([1, 2]);
});

test('the bits and the pack pick the step inside a stage', () => {
    expect(feudStep(at(2, { asked: 2 }), holds())).toBe('ask bandit');
    expect(feudStep(at(4), holds(I.receipt, I.receipt))).toBe('receipt bandit');
    expect(feudStep(at(4, { paid: 1 }), holds(I.receipt))).toBe('receipt menaphite');
    expect(feudStep(at(13), holds(I.keys))).toBe('stake out');
    expect(feudStep(at(14, { doorOpen: true }), holds())).toBe('safe');
    expect(feudStep(at(15), holds(I.jewels))).toBe('jewels');
    expect(feudStep(at(15, { jewelsGiven: true }), holds())).toBe('jewels');
    expect(feudStep(at(16, { traitorKnown: true }), holds())).toBe('traitor');
    expect(feudStep(at(22), holds(I.poison))).toBe('poison');
    expect(feudStep(at(25, { villager: 1 }), holds())).toBe('champion');
    expect(feudStep(at(26, { villager: 2 }), holds())).toBe('mayor');
});

test('the snake and the dung are collected once, before the hag asks', () => {
    expect([wantsSnake(at(5), holds()), wantsSnake(at(5), holds(I.snake)), wantsSnake(at(18), holds())]).toEqual([true, false, false]);
    expect([wantsDung(at(5), holds()), wantsDung(at(18), holds(I.dung)), wantsDung(at(18), holds()), wantsDung(at(22), holds())]).toEqual([true, false, true, false]);
});

test('a resumed quest buys nothing twice', () => {
    expect(feudNeeds(at(0), holds(), false, false)).toEqual({ coins: 600, disguise: true, bucket: true, pass: true });
    expect(feudNeeds(at(5), holds(I.beard, I.headpiece, I.bucket), false, true)).toEqual({ coins: 35, disguise: false, bucket: false, pass: false });
    expect(feudNeeds(at(13), holds(I.dung), true, true)).toMatchObject({ disguise: false, bucket: false });
    expect(feudNeeds(at(23), holds(), false, false)).toEqual({ coins: 20, disguise: false, bucket: false, pass: true });
    expect(feudNeeds(at(27), holds(), false, true)).toEqual({ coins: 0, disguise: false, bucket: false, pass: false });
});

test('the goods of Ali Morrisane come out of the coins of the start', () => {
    // A farm of exactly the coins that the start names. The goods cost 4 and his junk 10 for each of up to three talks.
    const farmed = feudNeeds(at(0), holds(), false, false).coins, bought = holds(I.beard, I.headpiece, I.bucket);
    for (const paid of [24, 34]) expect(feudNeeds(at(1), bought, false, false).coins).toBeLessThanOrEqual(farmed - paid);
    // The camels, the beers, the pass, the snake charmer, the sauce and the urchin are still to pay.
    expect(feudNeeds(at(1), bought, false, false).coins).toBeGreaterThanOrEqual(500 + 12 + 5 + 1 + 5 + 20);
});

test('the villager with the fewest witnesses comes first', () => {
    const villager = (index: number, x: number, z: number) => ({ index, x, z, name: 'Villager' });
    const a = villager(1, 3355, 2957), b = villager(2, 3365, 2991), c = villager(3, 3357, 2958);
    const all = [a, b, c, { index: 4, x: 3364, z: 2990, name: 'Ali the Camel' }];
    expect(quietVillagers([a, b, c], all, { x: 3355, z: 2956 }).map(v => [v.npc.index, v.crowd])).toEqual([[2, 0], [1, 1], [3, 1]]);
});

test('the three looks of a villager are the npc ids of the pack file', () => {
    const npcs = pack('npc.pack');
    for (const [id, name, look] of [[1887, 'feud_villager_multi_1', 1], [1893, 'feud_villager_2_2', 2], [1895, 'feud_villager_multi_3', 3], [1898, 'feud_villager_3_3', 3]] as const) {
        expect(npcs).toMatch(new RegExp(`^${id}=${name}\r?$`, 'm'));
        expect(villagerLook(id)).toBe(look);
    }
    expect(villagerLook(1899)).toBe(0);
});

test('the urchin for the job sees a villager, has a way to him and did not refuse yet', () => {
    const urchin = (index: number, x: number, distance: number, reachable = true) => ({ index, x, z: 2960, name: 'Street urchin', distance, reachable });
    const villagers = [{ index: 50, x: 3360, z: 2965, name: 'Villager' }];
    const far = urchin(1, 3340, 2), shut = urchin(2, 3358, 4, false), near = urchin(3, 3352, 6), next = urchin(4, 3365, 9);
    // `near` is 8 tiles from the villager, who can be out of his sight at the end of the talk. `next` is 5 tiles from him.
    expect(urchinToHire([far, shut, near, next], villagers, new Set())).toBe(next);
    expect(urchinToHire([far, shut, near, next], villagers, new Set([4]))).toBe(near);
    const close = urchin(5, 3356, 6);
    expect(urchinToHire([near, next, close], villagers, new Set())).toBe(close);
    expect(urchinToHire([far, shut], villagers, new Set())).toBeUndefined();
});

test('a witness behind a wall does not count, and of two quiet villagers the nearest comes first', () => {
    const at = (index: number, x: number, z: number, name = 'Villager') => ({ index, x, z, name });
    const a = at(1, 3360, 2960), b = at(2, 3370, 2960), guard = at(3, 3362, 2960, 'Menaphite Thug');
    const wall = (p: { x: number }, q: { x: number }) => (p.x < 3361) === (q.x < 3361);
    const order = (sees?: typeof wall) => quietVillagers([a, b], [a, b, guard], { x: 3361, z: 2960 }, sees).map(v => [v.npc.index, v.crowd]);
    expect(order()).toEqual([[2, 0], [1, 1]]);
    expect(order(wall)).toEqual([[1, 0], [2, 0]]);
});

test('the two fights wait for prayer points or for the hitpoints that they cost without prayer', () => {
    const me = { points: 94, level: 99, hp: 99, maxHp: 99, heal: 0 };
    expect(feudWeak(me)).toBe(false);
    // The second fight starts with what the first left, and a trip to an altar costs more than it gives.
    expect(feudWeak({ ...me, points: 36 })).toBe(false);
    expect(feudWeak({ ...me, points: 0 })).toBe(false);
    expect(feudWeak({ ...me, points: 0, hp: 47 })).toBe(true);
    expect(feudWeak({ ...me, points: 0, hp: 47, heal: 54 })).toBe(false);
    expect(feudWeak({ ...me, hp: 47 })).toBe(true);
    expect(feudWeak({ ...me, hp: 60 })).toBe(false);
});

test('the sweep fills the prayer points for the two fights', () => {
    expect(prayerWanted('feud', 99, false, true)).toBeGreaterThanOrEqual(50);
});

test('the talk with a bandit goes past the two in the closed house', () => {
    const shut = [{ x: 3358, z: 2984, reachable: false }, { x: 3360, z: 2985 }];
    expect(openBandit([...shut, { x: 3355, z: 2997, reachable: true }, { x: 3350, z: 3001 }])).toEqual({ x: 3355, z: 2997, tol: 1 });
    // One behind another curtain does not count, and the tile of a walking npc comes before its place on the screen.
    expect(openBandit([...shut, { x: 3357, z: 3002, reachable: false }, { x: 3354.5, z: 2998.5, tileX: 3354, tileZ: 2998 }])).toEqual({ x: 3354, z: 2998, tol: 1 });
    expect(openBandit(shut)).toEqual(BANDIT_STREET);
    expect(openBandit([])).toEqual(BANDIT_STREET);
});
