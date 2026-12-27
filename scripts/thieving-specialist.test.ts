import { describe, expect, test } from 'bun:test';
import type { Session } from '../packages/core/src/inprocess';
import {
    emergencyStallDone,
    canTakeStallLoot,
    pickNearestStallTile,
    runArdougneStunRelogThieving,
} from './thieving-specialist';
import { OBJ_PINEAPPLE_PIZZA } from './gathering-specialist-lib';

describe('thieving-specialist residual optimizations', () => {
    test('a full pizza pack can still add coins without trying a full stall', () => {
        const pack = [...Array.from({ length: 27 }, () => ({id: OBJ_PINEAPPLE_PIZZA})), { id: 995 }];
        expect(canTakeStallLoot(pack)).toBe(false);
        expect(canTakeStallLoot(pack.slice(1))).toBe(true);
        expect(canTakeStallLoot(pack.slice(0, 27))).toBe(false);
        expect(canTakeStallLoot(pack.slice(0, 26))).toBe(true);
    });

    test.each([
        { startHp: 3, maxHp: 99, startLevel: 55, npc: 'Knight of Ardougne' },
        { startHp: 4, maxHp: 10, startLevel: 1, npc: 'Man' },
    ])('eat before a stun reaches the flee line and pick on the same tick against $npc', async ({ startHp, maxHp, startLevel, npc }) => {
        let tick = 0;
        let hp: number = startHp;
        let lvl: number = startLevel;
        let xp = 170_000;
        let pendingHeal = false;
        const inv: { id: number; name: string; count: number; slot: number }[] = [
            { id: OBJ_PINEAPPLE_PIZZA, name: 'Pineapple pizza', count: 1, slot: 0 },
        ];
        const actions: { tick: number; type: string }[] = [];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            if (pendingHeal) {
                hp = Math.min(maxHp, hp + 11);
                pendingHeal = false;
            }
            for (const fn of [...listeners]) fn();
        }, 1);

        const session = {
            name: 'ThieveEatTest',
            tick: () => tick,
            onTick: (fn: () => void) => {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                actions.push({ tick, type: a.type });
                if (a.type === 'useInventoryItem') {
                    // Server applies heal on the next state publication, so state.player.hp stays stale (<= minSafeHp) on this tick.
                    inv.splice(0, 1);
                    pendingHeal = true;
                } else if (a.type === 'interactNpc') {
                    xp += 2100;
                    lvl = 99;
                }
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 2661, worldZ: 3306, level: 0, hp, maxHp },
                    inventory: inv,
                    gameMessages: [],
                    nearbyLocs: [],
                    nearbyNpcs: [
                        {
                            index: 10,
                            id: 23,
                            name: npc,
                            x: 2661,
                            z: 3307,
                            distance: 1,
                            reachable: true,
                            optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }],
                        },
                    ],
                }),
                getInventory: () => inv,
                getSkill: (name: string) => ({ level: name === 'Thieving' ? lvl : hp, baseLevel: name === 'Thieving' ? lvl : maxHp }),
                getSkillXp: () => xp,
            },
            bot: {
                walkTo: async () => ({ success: true }),
            },
        } as unknown as Session;

        try {
            const res = await runArdougneStunRelogThieving({
                main: session,
                cap: 20,
                goalLevel: 99,
                relogSession: async cur => cur,
                isStopped: () => false,
            });
            expect(res.ok).toBe(true);
            const eatAct = actions.find(a => a.type === 'useInventoryItem');
            const pickAct = actions.find(a => a.type === 'interactNpc');
            expect(eatAct).toBeDefined();
            expect(pickAct).toBeDefined();
            // Same-tick eat + pickpocket: zero post-eat 1-tick stall.
            expect(pickAct!.tick).toBe(eatAct!.tick);
        } finally {
            clearInterval(timer);
        }
    });

    test('out of food at low HP falls back to safe wait without dispatching pickpocket', async () => {
        let tick = 0;
        const actions: { tick: number; type: string }[] = [];
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            for (const fn of [...listeners]) fn();
        }, 1);

        const session = {
            name: 'ThieveNoFoodTest',
            tick: () => tick,
            onTick: (fn: () => void) => {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            ended: new Promise(() => {}),
            direct: async (a: any) => {
                actions.push({ tick, type: a.type });
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: { worldX: 2661, worldZ: 3306, level: 0, hp: 3, maxHp: 99 },
                    inventory: [],
                    gameMessages: [],
                    nearbyLocs: [],
                    nearbyNpcs: [
                        {
                            index: 10,
                            id: 23,
                            name: 'Knight of Ardougne',
                            x: 2661,
                            z: 3307,
                            distance: 1,
                            reachable: true,
                            optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }],
                        },
                    ],
                }),
                getInventory: () => [],
                getSkill: (name: string) => ({ level: name === 'Thieving' ? 55 : 3, baseLevel: name === 'Thieving' ? 55 : 99 }),
                getSkillXp: () => 170_000,
            },
            bot: {
                walkTo: async () => ({ success: true }),
            },
        } as unknown as Session;

        try {
            const res = await runArdougneStunRelogThieving({
                main: session,
                cap: 4,
                goalLevel: 99,
                relogSession: async cur => cur,
                isStopped: () => tick >= 3,
            });
            expect(res.ok).toBe(false);
            expect(actions.filter(a => a.type === 'interactNpc')).toHaveLength(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('pickNearestStallTile sorts unwatched tiles by Chebyshev distance and keeps current tile when valid', () => {
        const choices = [
            { x: 2670, z: 3315, id: 'far' },
            { x: 2663, z: 3314, id: 'near' },
            { x: 2665, z: 3314, id: 'mid' },
        ];
        expect(pickNearestStallTile(choices, 2662, 3314)?.id).toBe('near');
        expect(pickNearestStallTile(choices, 2665, 3314)?.id).toBe('mid');
        expect(pickNearestStallTile([], 2662, 3314)).toBeUndefined();
    });

    test('the emergency stall steal ends at a stop, the steal limit or the bites wanted', () => {
        const v = { stopped: false, steals: 1, maxSteals: 4, bites: 2, targetBites: 6 };
        expect(emergencyStallDone(v)).toBe(false);
        expect(emergencyStallDone({ ...v, stopped: true })).toBe(true);
        expect(emergencyStallDone({ ...v, steals: 4 })).toBe(true);
        expect(emergencyStallDone({ ...v, bites: 6 })).toBe(true);
    });
});
