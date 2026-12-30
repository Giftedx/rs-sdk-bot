import { describe, expect, test } from 'bun:test';
import { attackGoalFromEnv, attackGoalMet, prayerGoalFromEnv, prayerGoalMet, rechargeGiantDeparture } from '../src/combat/melee-gather';

const at = (level: number) => ({ sdk: { getSkill: (n: string) => (n === 'Prayer' ? { baseLevel: level } : null) } });

test('ATTACK_TARGET ends a fight at the Attack level', () => {
    const at = (baseLevel: number) => ({ sdk: { getSkill: (name: string) => (name === 'Attack' ? { baseLevel } : { baseLevel: 99 }) } });
    expect(attackGoalFromEnv({})).toBeUndefined();
    expect(() => attackGoalFromEnv({ ATTACK_TARGET: '100' })).toThrow('ATTACK_TARGET must be 2..99');
    expect([attackGoalMet(at(98), 99), attackGoalMet(at(99), 99), attackGoalMet(at(99), undefined)]).toEqual([false, true, false]);
});

describe('PRAYER_TARGET', () => {
    test('reads a level and refuses one out of range', () => {
        expect(prayerGoalFromEnv({})).toBeUndefined();
        expect(prayerGoalFromEnv({ PRAYER_TARGET: '99' })).toBe(99);
        expect(() => prayerGoalFromEnv({ PRAYER_TARGET: '100' })).toThrow('PRAYER_TARGET must be 2..99');
        expect(() => prayerGoalFromEnv({ PRAYER_TARGET: 'x' })).toThrow('PRAYER_TARGET must be 2..99');
    });
    test('is met at or above the goal, never without one', () => {
        expect(prayerGoalMet(at(99), 99)).toBe(true);
        expect(prayerGoalMet(at(98), 99)).toBe(false);
        expect(prayerGoalMet(at(99), undefined)).toBe(false);
    });
});

describe('Prayer 99 departure from Ardougne', () => {
    function fixture(points: number, base = 98) {
        let tick = 200;
        const clicks: any[] = [];
        const state = {
            player: { worldX: 2618, worldZ: 3332, level: 0, isDead: false, combat: { inCombat: false } },
            prayers: { prayerPoints: points },
            nearbyLocs: [{ x: 2617, z: 3309, level: 0, id: 409, optionsWithIndex: [{ text: 'Pray-at', opIndex: 1 }] }],
        };
        const s = {
            sdk: { getState: () => state, getSkill: () => ({ baseLevel: base }) },
            tick: () => tick,
            direct: async (action: any) => { clicks.push(action); tick++; state.prayers.prayerPoints = base; },
        };
        const approach = async ({ x, z, tol }: { x: number; z: number; tol?: number }) => {
            expect([x, z]).toEqual([2617, 3308]);
            // Both rehearsal paths round the south entrance and reach 2617,3305 on the last budgeted tick.
            Object.assign(state.player, { worldX: 2617, worldZ: 3305 });
            tick += 32;
            return { ok: Math.max(Math.abs(x - 2617), Math.abs(z - 3305)) <= (tol ?? 0), detail: 'budget' };
        };
        const run = (stop = () => false) => rechargeGiantDeparture(s as any, stop, approach);
        return { s, state, run, clicks };
    }
    test('both depleted bank saves restore before departure once, without an inventory input or a return to the church', async () => {
        for (const points of [29, 30]) {
            const a = fixture(points);
            expect(await a.run()).toBe(33);
            expect(a.state.prayers.prayerPoints).toBe(98);
            a.state.prayers.prayerPoints = 0;
            Object.assign(a.state.player, { worldX: 3092, worldZ: 3496 });
            expect(await a.run()).toBe(0);
            expect(a.clicks).toHaveLength(1);
            expect(a.clicks[0]).toMatchObject({ type: 'interactLoc', x: 2617, z: 3309, locId: 409, optionIndex: 1 });
        }
    });
    test('completed, funded, unsafe, wrong plane or stopped departures send no input', async () => {
        for (const a of [fixture(29, 99), fixture(95), fixture(0, 30)]) expect(await a.run()).toBe(0);
        const a = fixture(29);
        a.state.player.level = 1;
        expect(await a.run()).toBe(0);
        a.state.player.level = 0;
        a.state.player.combat.inCombat = true;
        expect(await a.run()).toBe(0);
        a.state.player.combat.inCombat = false;
        expect(await a.run(() => true)).toBe(0);
        expect(a.s.tick()).toBe(200);
        expect(a.clicks).toHaveLength(0);
    });
    test('a missing altar or a stop on approach never submits a blind prayer input', async () => {
        const a = fixture(28);
        a.state.nearbyLocs = [];
        await expect(a.run()).rejects.toThrow('altar');
        expect(a.clicks).toHaveLength(0);
        const b = fixture(28);
        await b.run(() => b.s.tick() > 200);
        expect(b.clicks).toHaveLength(0);
    });
});
