import { describe, expect, test } from 'bun:test';
import { DAMIS_HALL, TREASURE, TREASURE_ITEM as I, blastCasts, bodyBetween, kiteMove, diamondsHeld, ingredientsLeft, nextLeg, potStep, readTreasure, runesFor, spellFor, FIRE_BLAST, FIRE_BOLT, type TreasureState } from '../src/quest/treasure';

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

    test('the casts and the runes for the four guardians', () => {
        expect(blastCasts(130, 14)).toBeGreaterThanOrEqual(20);
        expect(blastCasts(290, 16)).toBeGreaterThan(blastCasts(130, 16));
        const fresh = runesFor(hunt()), late = runesFor(hunt({ fareedDead: true, kamilDead: true, shadow: 3 }));
        expect(fresh.death).toBeGreaterThan(late.death);
        expect(fresh.air).toBe(4 * fresh.death);
        expect(runesFor(hunt({ fareedDead: true, kamilDead: true, shadow: 5 }))).toEqual({ death: 0, air: 0 });
        expect(runesFor(hunt({ fareedDead: true, shadow: 5, trolls: 5 })).death).toBeLessThan(runesFor(hunt({ fareedDead: true, shadow: 5, trolls: 0 })).death);
        // The cold drains Magic: the bolt goes on below 59, and nothing below 35.
        const spells = [FIRE_BLAST, FIRE_BOLT], all = () => 5;
        expect(spellFor(spells, 59, all)).toBe(FIRE_BLAST);
        expect(spellFor(spells, 58, all)).toBe(FIRE_BOLT);
        expect(spellFor(spells, 90, id => id === 562 ? 5 : 0)).toBe(FIRE_BOLT);
        expect(spellFor(spells, 34, all)).toBeUndefined();
    });

    test('the caster keeps Damis off his side over open floor for a whole fight, and the run energy lasts', () => {
        const step = (a: { x: number; z: number }, b: { x: number; z: number }, n: number) => {
            let { x, z } = a;
            for (let i = 0; i < n; i++) { x += Math.sign(b.x - x); z += Math.sign(b.z - z); }
            return { x, z };
        };
        const gap = () => Math.max(Math.abs(me.x - foe.x), Math.abs(me.z - foe.z));
        let me = { x: 2737, z: 5089 }, foe = { x: 2740, z: 5089 }, energy = 100, casts = 0, beside = 0, ready = 2, tick = 0;
        for (; tick < 400 && casts < 45; tick++) {
            if (gap() > 1) foe = step(foe, me, 1);
            if (Math.abs(me.x - foe.x) + Math.abs(me.z - foe.z) <= 1) beside++;
            if (tick >= ready && gap() >= 2 && gap() <= 9) { casts++; ready = tick + 5; energy += 0.24; continue; }
            const to = kiteMove(me, foe, DAMIS_HALL, Math.max(1, ready - tick), energy);
            expect(to.x >= DAMIS_HALL.x0 && to.x <= DAMIS_HALL.x1 && to.z >= DAMIS_HALL.z0 && to.z <= DAMIS_HALL.z1).toBe(true);
            energy += to.running ? -0.67 : 0.24;
            me = step(me, to, to.running ? 2 : 1);
        }
        expect(casts).toBe(45);
        expect(tick).toBeLessThan(260);
        expect(beside).toBeLessThan(15);
        expect(energy).toBeGreaterThan(0);
    });

    test('a body on the line stops a spell, one beside or behind it does not', () => {
        const me = { x: 10, z: 10 }, foe = { x: 10, z: 16 };
        expect(bodyBetween(me, foe, [{ x: 10, z: 13 }])).toBe(true);
        expect(bodyBetween(me, foe, [{ x: 12, z: 13 }, { x: 10, z: 17 }, { x: 10, z: 9 }])).toBe(false);
        expect(bodyBetween(me, { x: 14, z: 14 }, [{ x: 12, z: 12 }])).toBe(true);
    });
});
