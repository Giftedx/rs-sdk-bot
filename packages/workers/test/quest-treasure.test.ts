import { describe, expect, test } from 'bun:test';
import { BLOOD, DAMIS_HALL, SHADOW, TREASURE, TREASURE_ITEM as I, banked, blastCasts, boltsFor, damisHp, deathsKept, firePower, buyRunesForDamis, runesLast, kiteStep, diamondsHeld, ingredientsLeft, nextLeg, potStep, readTreasure, runesFor, spellFor, FIRE_BLAST, FIRE_BOLT, type TreasureState } from '../src/quest/treasure';

const pack = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const hunt = (o: Partial<TreasureState> = {}): TreasureState => ({ ...readTreasure(TREASURE.hunting, 0, 0), ...o });

describe('Desert Treasure state', () => {
    test('the three transmitted words give the stage, the columns and the four hunts', () => {
        expect(readTreasure(0, 0, 0)).toMatchObject({ stage: 0, blood: 0, ice: 0, shadow: 0, trolls: 0, fareedDead: false });
        const s = readTreasure(11 | (1 << 15) | (1 << 18), (1 << 1) | (1 << 4) | (1 << 5) | (12 << 6) | (4 << 18) | (6 << 24) | (1 << 30) | (1 << 31),
            1 | (2 << 3) | (1 << 9) | (1 << 10) | (5 << 11) | (1 << 17) | (3 << 19) | (4 << 24) | (1 << 29) | (1 << 31));
        expect(s.stage).toBe(11);
        expect(s.placed).toEqual({ smoke: true, shadow: false, ice: false, blood: true });
        expect(s.torches).toEqual([true, false, false, true]);
        expect(s).toMatchObject({ chestKey: true, gateOpen: true, fareedDead: true, blood: 2, ice: 3, shadow: 4, trolls: 5, dadFree: true, mumFree: false, crossChestOpen: true, kamilDead: true });
        expect(ingredientsLeft(s)).toEqual([{ id: I.steel, cert: I.steelNote, count: 2 }, { id: I.bloodRune, cert: I.bloodRune, count: 1 }]);
    });

    test('Eblis wants 28 items at the start', () => {
        const left = ingredientsLeft(readTreasure(9, 0, 0));
        expect(left.map(n => n.count).reduce((a, b) => a + b)).toBe(28);
        expect(left.find(n => n.id === I.magicLogs)?.count).toBe(12);
    });

    test('the hunts follow one way round, and a won diamond is placed only with the last trips to the desert', () => {
        expect(nextLeg(readTreasure(3, 0, 0), pack())).toBe('start');
        expect(nextLeg(readTreasure(9, 0, 0), pack())).toBe('start');
        expect(nextLeg(hunt(), pack())).toBe('smoke');
        expect(nextLeg(hunt({ fareedDead: true }), pack(I.smokeDiamond))).toBe('place');
        const smoked = { fareedDead: true, placed: { smoke: true, shadow: false, ice: false, blood: false } };
        expect(nextLeg(hunt(smoked), pack())).toBe('rasool');
        expect(nextLeg(hunt({ ...smoked, shadow: 2 }), pack())).toBe('ice');
        expect(nextLeg(hunt({ ...smoked, shadow: 2, ice: 5 }), pack(I.iceDiamond))).toBe('blood');
        expect(nextLeg(hunt({ ...smoked, shadow: 2, ice: 5, blood: 4 }), pack(I.iceDiamond, I.bloodDiamond))).toBe('chest');
        expect(nextLeg(hunt({ ...smoked, shadow: 2, ice: 5, blood: 4 }), pack(I.iceDiamond, I.bloodDiamond, I.cross))).toBe('place');
        const three = { fareedDead: true, ice: 5, blood: 4, placed: { smoke: true, shadow: false, ice: true, blood: true } };
        expect(nextLeg(hunt({ ...three, shadow: 2 }), pack(I.cross))).toBe('ring');
        expect(nextLeg(hunt({ ...three, shadow: 3 }), pack(I.ring))).toBe('damis');
        expect(nextLeg(hunt({ ...three, shadow: 3 }), pack())).toBe('ring');
        expect(nextLeg(hunt({ ...three, shadow: 5 }), pack(I.shadowDiamond))).toBe('place');
        expect(nextLeg(readTreasure(TREASURE.pyramidOpen, 0, 0), pack())).toBe('pyramid');
        expect(nextLeg(readTreasure(TREASURE.complete, 0, 0), pack())).toBe('done');
    });

    test('a diamond that is neither placed nor owned is fetched again where the server gives it back', () => {
        const all = { fareedDead: true, ice: 5, blood: 4, shadow: 5 };
        expect(nextLeg(hunt(all), pack(I.iceDiamond, I.bloodDiamond, I.shadowDiamond))).toBe('smoke');
        expect(nextLeg(hunt(all), pack(I.smokeDiamond, I.bloodDiamond, I.shadowDiamond))).toBe('ice');
        expect(nextLeg(hunt(all), pack(I.smokeDiamond, I.iceDiamond, I.shadowDiamond))).toBe('blood');
        expect(nextLeg(hunt(all), pack(I.smokeDiamond, I.iceDiamond, I.bloodDiamond))).toBe('damis');
        expect(nextLeg({ ...hunt(all), stage: TREASURE.allDiamonds }, pack(I.smokeDiamond, I.iceDiamond, I.bloodDiamond, I.shadowDiamond))).toBe('place');
        expect(diamondsHeld(pack(I.smokeDiamond, I.iceDiamond))).toEqual(['smoke', 'ice']);
    });

    test('the pot for Dessous needs the blessing, the blood, the garlic and the spice, from any mix of them', () => {
        expect(potStep(pack(I.silverBar))).toBe('make');
        expect(potStep(pack())).toBe('bar');
        expect(potStep(pack(4658))).toBe('bless');
        expect(potStep(pack(4660))).toBe('bless');
        expect(potStep(pack(4659))).toBe('blood');
        expect(potStep(pack(4661))).toBe('garlic');
        expect(potStep(pack(4663))).toBe('spice');
        expect(potStep(pack(4667))).toBe('garlic');
        expect(potStep(pack(4665))).toBe('pour');
        expect(potStep(pack(4658, 4665))).toBe('pour');
    });

    test('a bank visit takes the quest items that the stage still needs, and one pot', () => {
        const all = [4654, 4655, 4656, 4657, 4674, 4658, 4661], some = (...ids: number[]) => (id: number) => (ids.includes(id) ? 1 : 0);
        const none = some(), stock = some(...all);
        expect(banked(hunt(), none, stock)).toEqual([4656]);
        expect(banked(hunt({ stage: TREASURE.translation }), none, stock)).toEqual([4654, 4655, 4656]);
        expect(banked(hunt({ fareedDead: true, shadow: SHADOW.agreed }), none, stock)).toEqual([4674]);
        expect(banked(hunt({ fareedDead: true, shadow: SHADOW.agreed }), some(4674), stock)).toEqual([]);
        expect(banked(hunt({ fareedDead: true, shadow: SHADOW.changed, blood: BLOOD.told }), none, stock)).toEqual([4657, 4661]);
        expect(banked(hunt({ fareedDead: true, shadow: SHADOW.complete, blood: BLOOD.told }), some(4658), stock)).toEqual([]);
    });
    test('the casts and the runes for the four guardians', () => {
        expect(blastCasts(130, 14)).toBeGreaterThanOrEqual(20);
        expect(blastCasts(290, 16)).toBeGreaterThan(blastCasts(130, 16));
        const fresh = runesFor(hunt()), late = runesFor(hunt({ fareedDead: true, kamilDead: true, shadow: 3 }));
        expect(fresh.death).toBeGreaterThan(late.death);
        expect(fresh.air).toBe(4 * fresh.death);
        expect(runesFor(hunt({ fareedDead: true, kamilDead: true, shadow: 5 }))).toEqual({ death: 0, air: 0 });
        expect(runesFor(hunt({ fareedDead: true, shadow: 5, trolls: 5 })).death).toBeLessThan(runesFor(hunt({ fareedDead: true, shadow: 5, trolls: 0 })).death);
        // Without death runes the bolts do the same damage. A short stock goes to Damis first, then to Kamil.
        const kept = deathsKept(hunt(), 'trolls');
        expect(boltsFor(hunt(), kept)).toEqual({ fareed: 0, kamil: 0, damis: 0, trolls: 100 });
        expect(boltsFor(hunt(), 80)).toEqual({ fareed: 40, kamil: 0, damis: 0, trolls: 100 });
        expect(boltsFor(hunt(), 0)).toEqual({ fareed: 40, kamil: 34, damis: 74, trolls: 100 });
        expect([deathsKept(hunt(), 'damis'), deathsKept(hunt(), 'kamil'), deathsKept(hunt(), 'fareed'), kept]).toEqual([0, 55, 80, 108]);
        expect([runesLast(hunt(), 0, 280), runesLast(hunt(), 170, 30), runesLast(hunt(), 91, 30)]).toEqual([true, true, false]);
        // The cold drains Magic: the bolt goes on below 59, and nothing below 35.
        const spells = [FIRE_BLAST, FIRE_BOLT], all = () => 5;
        expect(spellFor(spells, 59, all)).toBe(FIRE_BLAST);
        expect(spellFor(spells, 58, all)).toBe(FIRE_BOLT);
        expect(spellFor(spells, 90, id => id === 562 ? 5 : 0)).toBe(FIRE_BOLT);
        expect(spellFor(spells, 34, all)).toBeUndefined();
    });

    test('the caster keeps Damis off his side for a whole fight, and never leaves the open floor', () => {
        let me = { x: 2737, z: 5089 }, foe = { x: 2740, z: 5089 }, casts = 0, beside = 0, ready = 1, tick = 0, energy = 100;
        for (; tick < 300 && casts < 43; tick++) {
            const order = kiteStep(me, foe, DAMIS_HALL, ready - tick, energy);
            const dx = Math.abs(me.x - foe.x), dz = Math.abs(me.z - foe.z);
            if (Math.max(dx, dz) > 1) foe = { x: foe.x + Math.sign(me.x - foe.x), z: foe.z + Math.sign(me.z - foe.z) };
            else if (dx + dz > 1) foe = { x: me.x, z: foe.z };
            if (order.cast) { casts++; ready = tick + 5; }
            else {
                expect(order.x >= DAMIS_HALL.x0 && order.x <= DAMIS_HALL.x1 && order.z >= DAMIS_HALL.z0 && order.z <= DAMIS_HALL.z1).toBe(true);
                for (let i = 0; i < (order.running ? 2 : 1); i++) me = { x: me.x + Math.sign(order.x - me.x), z: me.z + Math.sign(order.z - me.z) };
                energy += order.running ? -0.67 : 0.24;
            }
            if (Math.abs(me.x - foe.x) + Math.abs(me.z - foe.z) <= 1) beside++;
        }
        expect(casts).toBe(43);
        expect(tick).toBeLessThan(230);
        expect(beside).toBeLessThan(4);
        expect(energy).toBeGreaterThan(20);
    });

    test('without run energy the caster still casts, and no order asks for a run', () => {
        const order = kiteStep({ x: 2737, z: 5089 }, { x: 2740, z: 5089 }, DAMIS_HALL, 3, 0);
        expect(order.cast || !order.running).toBe(true);
        expect(kiteStep({ x: 2737, z: 5080 }, { x: 2737, z: 5087 }, DAMIS_HALL, 0, 0).cast).toBe(true);
    });

    test('the runes that are left tell whether Damis can fall', () => {
        const fresh = damisHp(hunt({ shadow: SHADOW.ring }));
        expect([fresh, damisHp(hunt({ shadow: SHADOW.changed })), damisHp(hunt({ shadow: SHADOW.complete }))]).toEqual([290, 200, 0]);
        expect(firePower(63, 6, 280)).toBeGreaterThan(1.15 * fresh);
        // Two bench accounts called him with 41 death runes and 22 air runes, or with none left, and died.
        expect(firePower(41, 19, 22)).toBeLessThan(fresh);
        expect(firePower(0, 0, 900)).toBe(0);
        // A blast takes the air first, and the bolts get what is left.
        expect(firePower(2, 10, 11)).toBeCloseTo(0.9 * (2 * 8 + 1 * 6));
    });

    test('a store visit without the coins names the price of the blasts, and an empty shelf turns to bolts, then to a wait', async () => {
        const hp = damisHp(readTreasure(0, 0, 0)), casts = blastCasts(hp, 16);
        const visit = async (stock: { deaths: number; chaos: number }, coins: boolean) => {
            const have = { deaths: 32, chaos: 0, airs: 900 }, orders: number[][] = [];
            const lack = await buyRunesForDamis({
                hp, spareAirs: 20, have: () => have,
                buy: async held => {
                    orders.push(Object.keys(held).map(Number));
                    if (!coins) return { missing: 1_500 };
                    if (held[560]) have.deaths = Math.min(held[560], have.deaths + stock.deaths);
                    if (held[562]) have.chaos = Math.min(held[562], stock.chaos);
                    return {};
                },
                wait: deaths => `wait_restock=${deaths}`,
            });
            return { lack, orders };
        };
        // A lost fight with Dessous takes death runes that Damis needs, and the purse can be empty by then.
        expect(await visit({ deaths: 100, chaos: 0 }, false)).toEqual({ lack: 'the runes do not last for Damis: 32 death, 0 chaos, 900 air, missing 995:1500', orders: [[556, 560]] });
        expect(await visit({ deaths: 100, chaos: 0 }, true)).toEqual({ lack: null, orders: [[556, 560]] });
        expect(await visit({ deaths: 0, chaos: 200 }, true)).toEqual({ lack: null, orders: [[556, 560], [556, 562]] });
        expect((await visit({ deaths: 0, chaos: 0 }, true)).lack).toEndWith(`wait_restock=${casts - 32}`);
    });
});
