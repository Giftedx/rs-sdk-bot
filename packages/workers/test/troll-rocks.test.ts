import { expect, test } from 'bun:test';
import { trollAttackDelay } from '../src/quest/helpers';
import { TROLL_DAD_ARENA, trollLocationStep, trollMeleeWeaponId, trollMissingTargetAction, unlockTrollCell } from '../src/quest/troll-rocks';
import { wornKitPlan } from '../src/quest/sweep-plan';

test('Godric unlock cannot finish Eadgar while the second key is still in the pack', async () => {
    const keys = new Set([3136, 3137]);
    const q = { has: (key: number) => keys.has(key), st: () => ({ gameMessages: [{ type: 0, tick: 710, text: 'You unlock the cell door.' }] }) };
    const clicked: number[] = [];
    const op: ReturnType<typeof trollLocationStep> = async (_, door, done) => {
        if (done()) return;
        clicked.push(door.id);
        keys.delete(door.id === 3767 ? 3136 : 3137);
        expect(done()).toBe(true);
    };
    const eadgar = { id: 3765, x: 2832, z: 10082 };
    await unlockTrollCell(op, q, 'godric cell', { id: 3767, x: 2832, z: 10078 }, 3136);
    await unlockTrollCell(op, q, 'eadgar cell', eadgar, 3137);
    expect(clicked).toEqual([3767, 3765]);
    await expect(unlockTrollCell(op, q, 'eadgar cell', eadgar, 3137)).rejects.toThrow('Missing key');
});

test('attack on the first free tick after Dad throws the player without doubling a guard attack', () => {
    const combat = { inCombat: true, targetType: 'npc', targetIndex: 12 };
    expect(trollAttackDelay(true, { animId: 1157 }, 12, false)).toBe(2);
    expect(trollAttackDelay(true, { animId: -1 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { animId: 1157 }, 12, false)).toBe(0);
    expect(trollAttackDelay(false, { combat }, 12, false)).toBe(1);
    expect(trollAttackDelay(true, { combat }, 13, false)).toBe(0);
    expect(trollAttackDelay(true, {}, 12, true)).toBe(1);
});

async function crossing(id: number, arrival: number, sends = [10], option = 1) {
    const waits: number[] = [];
    let tick = 0;
    const op = trollLocationStep({
        T: () => tick,
        step: async (_label, send) => {
            for (tick of sends) await send();
            tick = arrival;
        },
        opLoc: () => {},
        waitTicks: async n => { waits.push(n); },
    }, l => l, async () => {});
    await op('cross', { id, x: 2856, z: 3612 }, () => true, 15, 5, option);
    return waits;
}

test('rock landing leaves only the remaining locked ticks before the next input', async () => {
    for (const id of [3748, 3790, 3722]) {
        expect(await crossing(id, 12)).toEqual([3]);
        expect(await crossing(id, 14)).toEqual([1]);
        expect(await crossing(id, 15)).toEqual([]);
        expect(await crossing(id, 17)).toEqual([]);
    }
    expect(await crossing(3791, 14)).toEqual([1]);
});

test('use the latest actual send and never wait on resume, another option or an unrelated door', async () => {
    expect(await crossing(3748, 22, [10, 20])).toEqual([3]);
    expect(await crossing(3748, 12, [])).toEqual([]);
    expect(await crossing(3748, 12, [10], 2)).toEqual([]);
    expect(await crossing(3723, 12)).toEqual([]);
    expect(await crossing(3789, 12)).toEqual([]);
});

test('trollMeleeWeaponId and wornKitPlan equip best owned melee weapon for Troll Stronghold and Troll Romance', () => {
    expect(trollMeleeWeaponId((id) => (id === 1329 || id === 35 || id === 1287 ? 1 : 0), 99)).toBe(1329);
    expect(trollMeleeWeaponId((id) => (id === 1333 || id === 1329 ? 1 : 0), 30)).toBe(1329);
    expect(trollMeleeWeaponId((id) => (id === 1287 ? 1 : 0), 30)).toBe(1287);
    expect(trollMeleeWeaponId((id) => (id === 1329 ? 1 : 0), 10)).toBeUndefined();

    const bank = [{ id: 3105, count: 1 }, { id: 1329, count: 1 }, { id: 35, count: 1 }];
    for (const quest of ['troll', 'trolllove']) {
        const plan = wornKitPlan(quest, new Map([[3105, 1]]), [], bank, []);
        expect(plan.wear).toEqual([{ id: 3105, required: true }, { id: 1329, required: false }]);
        expect(plan.need.get(1329)).toBe(1);
    }
    const bare = wornKitPlan('troll', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }], []);
    expect(bare.wear).toEqual([{ id: 3105, required: true }]);

    // Attack-gated: Attack 30 picks Mithril scimitar (1329) over banked Rune scimitar (1333); Attack 10 adds no weapon.
    const atk30 = wornKitPlan('troll', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }, { id: 1333, count: 1 }, { id: 1329, count: 1 }], [], undefined, 30);
    expect(atk30.wear).toEqual([{ id: 3105, required: true }, { id: 1329, required: false }]);
    expect(atk30.need.get(1329)).toBe(1);
    expect(atk30.need.has(1333)).toBe(false);

    const atk10 = wornKitPlan('trolllove', new Map([[3105, 1]]), [], [{ id: 3105, count: 1 }, { id: 1333, count: 1 }, { id: 1329, count: 1 }], [], undefined, 10);
    expect(atk10.wear).toEqual([{ id: 3105, required: true }]);
    expect(atk10.need.has(1333)).toBe(false);
    expect(atk10.need.has(1329)).toBe(false);
});

test('trollMissingTargetAction walks into Dad arena from ARENA_IN when Dad wanders out of 15-tile viewport, and waits once at home', async () => {
    // At ARENA_IN (2897,3618), Dad's spawn (2912,3613) is 15 tiles away (viewport edge); stepping 1 tile east hides him.
    expect(trollMissingTargetAction({ worldX: 2897, worldZ: 3618 }, TROLL_DAD_ARENA)).toBe('walk');
    // Already within tol=4 of TROLL_DAD_ARENA: wait a tick instead of 0-tick spin.
    expect(trollMissingTargetAction({ worldX: 2909, worldZ: 3615 }, TROLL_DAD_ARENA)).toBe('wait');
    expect(trollMissingTargetAction({ worldX: 2897, worldZ: 3618 }, undefined)).toBe('wait');

    const src = await Bun.file(new URL('../../../scripts/generated/quest-troll.ts', import.meta.url)).text();
    expect(src).toContain("fight('dad', /^dad$/i, () => q.sawText(/stop! you win/i), 400, TROLL_DAD_ARENA)");
});
