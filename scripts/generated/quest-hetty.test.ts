// Focused unit regressions for Witch's Potion talk plans, rat tail pickup timing, and cauldron mesbox handoff.
import { expect, test } from 'bun:test';
import { questDefinitions } from '../../packages/core/src/quest-status';
import { executeHetty, HETTY_1_PLAN, HETTY_2_PLAN } from './quest-hetty';

test('executeHetty uses explicit talk plans, picks up tail on first tick, and exits cauldron step on mesbox', async () => {
    const hettyIfId = questDefinitions().find(q => q.name === "Witch's Potion")!.id;
    let tick = 0;
    let questVar = 0; // 0: not started, 1..2: started, 3: complete
    let tailCount = 0;
    let dialogOpen = false;
    let cauldronMesboxSeen = false;
    const invCounts: Record<number, number> = { 1957: 1, 221: 1, 2146: 1 };
    const groundItems: { id: number; x: number; z: number; count: number }[] = [];
    const pickupTicks: number[] = [];
    const talkCalls: { label: string; stopOpen?: boolean; plan?: readonly unknown[] }[] = [];
    let cauldronStepTicks = 0;
    const colourOf = () => (questVar === 0 ? 0xf80000 : questVar === 3 ? 0x00f800 : 0xf8f800);

    const fakeQ: any = {
        s: {
            tick: () => tick,
            client: {
                ingame: true,
                ifType: (id: number) => (id === hettyIfId ? { colour: colourOf() } : { colour: 0xf80000 }),
            },
            bankObservation: () => null,
            sdk: { getSkillXp: () => 0 },
            direct: async (action: any) => {
                if (action.type === 'pickupItem' && action.itemId === 300) {
                    pickupTicks.push(tick);
                    // Ignore first pickup at t=1 so we also verify the 3-tick retry spacing (t=1, t=4).
                    if (pickupTicks.length === 2) {
                        tailCount = 1;
                        groundItems.length = 0;
                    }
                }
                return { success: true };
            },
        },
        st: () => ({
            player: { worldX: 2968, worldZ: 3206, level: 0, hp: 10 },
            inventory: [],
            nearbyNpcs: questVar === 1 && !groundItems.length ? [{ id: 47, name: 'Rat', index: 7, x: 2957, z: 3203, hp: 2, maxHp: 2, distance: 1 }] : [],
            groundItems: [...groundItems],
            gameMessages: [],
        }),
        cnt: (id: number) => (id === 300 ? tailCount : (invCounts[id] ?? 0)),
        has: (id: number) => (id === 300 ? tailCount > 0 : (invCounts[id] ?? 0) > 0),
        pos: () => ({ worldX: 2968, worldZ: 3206, level: 0, combat: null }),
        npc: () => (questVar === 1 && !groundItems.length ? { id: 47, name: 'Rat', index: 7, x: 2957, z: 3203 } : null),
        dialogOpen: () => dialogOpen,
        sawText: (re: RegExp) => cauldronMesboxSeen && re.test('You drink from the cauldron, it tastes horrible! You feel yourself imbued with power.'),
        milestone: () => {},
        guard: async () => {},
        openDoor: async () => {},
        dash: async () => {},
        waitTicks: async (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                if (questVar === 1 && tick === 1 && tailCount === 0 && groundItems.length === 0) {
                    groundItems.push({ id: 300, x: 2957, z: 3203, count: 1 });
                }
            }
        },
        waitUntil: async (pred: () => boolean, max: number) => {
            for (let i = 0; i <= max; i++) {
                if (pred()) return true;
                tick++;
            }
            return pred();
        },
        attackNpc: async () => ({ success: true }),
        talk: async (label: string, _re: RegExp, _pats: RegExp[], _ok: () => boolean, _home: any, _max?: number, stopOpen?: boolean, plan?: readonly unknown[]) => {
            talkCalls.push({ label, stopOpen, plan });
            if (label === 'hetty 1') questVar = 1;
            if (label === 'hetty 2') {
                questVar = 2;
                tailCount = 0;
                invCounts[1957] = 0;
                invCounts[221] = 0;
                invCounts[2146] = 0;
                // Simulate Hetty leaving "Ok, now drink from the cauldron." open when stopOpen=true.
                dialogOpen = true;
            }
        },
        opLoc: async () => {
            cauldronMesboxSeen = true;
            dialogOpen = true;
            return { success: true };
        },
        step: async (label: string, send: () => Promise<unknown>, ok: () => boolean, max: number) => {
            const t0 = tick;
            await send();
            while (!ok() && tick - t0 < max) tick++;
            if (label === 'cauldron') cauldronStepTicks = tick - t0;
            expect(ok()).toBe(true);
        },
        converse: async (_pats: RegExp[], ok: () => boolean) => {
            dialogOpen = false;
            questVar = 3;
            return ok();
        },
        fail: async (why: string) => {
            throw Error(why);
        },
    };

    const res = await executeHetty(fakeQ);
    expect(res.ok).toBe(true);
    expect(talkCalls).toEqual([
        { label: 'hetty 1', stopOpen: true, plan: HETTY_1_PLAN },
        { label: 'hetty 2', stopOpen: true, plan: HETTY_2_PLAN },
    ]);
    // Rat loop attacks at t=0, tail drops at t=1 (where 1 % 3 !== 0) -> immediate pickup at t=1, retry at t=4.
    expect(pickupTicks).toEqual([1, 4]);
    // Cauldron step exits immediately on the mesbox without burning the 10-tick step timeout.
    expect(cauldronStepTicks).toBe(0);
});

test('executeHetty opens rat door without intermediate dash and attacks a newly visible rat immediately on tick 1', async () => {
    const hettyIfId = questDefinitions().find(q => q.name === "Witch's Potion")!.id;
    let tick = 0;
    let questVar = 1;
    let tailCount = 0;
    const dashes: string[] = [];
    const doors: string[] = [];
    const attackTicks: number[] = [];
    const invCounts: Record<number, number> = { 1957: 1, 221: 1, 2146: 1 };
    const groundItems: { id: number; x: number; z: number; count: number }[] = [];
    const colourOf = () => (questVar === 0 ? 0xf80000 : questVar === 3 ? 0x00f800 : 0xf8f800);

    const fakeQ: any = {
        s: {
            tick: () => tick,
            client: { ingame: true, ifType: (id: number) => (id === hettyIfId ? { colour: colourOf() } : { colour: 0xf80000 }) },
            bankObservation: () => null,
            sdk: { getSkillXp: () => 0 },
            direct: async (action: any) => {
                if (action.type === 'pickupItem' && action.itemId === 300) {
                    tailCount = 1;
                    groundItems.length = 0;
                }
                return { success: true };
            },
        },
        st: () => ({
            player: { worldX: 2957, worldZ: 3204, level: 0, hp: 10, combat: null },
            inventory: [],
            nearbyNpcs: tick >= 1 && !groundItems.length ? [{ id: 47, name: 'Rat', index: 9, x: 2957, z: 3203, hp: 2, maxHp: 2, distance: 1 }] : [],
            groundItems: [...groundItems],
            gameMessages: [],
        }),
        cnt: (id: number) => (id === 300 ? tailCount : (invCounts[id] ?? 0)),
        has: (id: number) => (id === 300 ? tailCount > 0 : (invCounts[id] ?? 0) > 0),
        pos: () => ({ worldX: 2957, worldZ: 3204, level: 0, combat: null }),
        npc: () => (tick >= 1 && !groundItems.length ? { id: 47, name: 'Rat', index: 9, x: 2957, z: 3203 } : null),
        dialogOpen: () => false,
        sawText: () => true,
        milestone: () => {},
        guard: async () => {},
        openDoor: async (label: string) => { doors.push(label); },
        dash: async (label: string) => { dashes.push(label); },
        waitTicks: async (n: number) => {
            for (let i = 0; i < n; i++) {
                tick++;
                if (tick === 3 && tailCount === 0) groundItems.push({ id: 300, x: 2957, z: 3203, count: 1 });
            }
        },
        waitUntil: async (pred: () => boolean) => pred(),
        attackNpc: async () => { attackTicks.push(tick); return { success: true }; },
        talk: async (label: string) => {
            if (label === 'hetty 2') {
                questVar = 2;
                tailCount = 0;
                invCounts[1957] = 0;
                invCounts[221] = 0;
                invCounts[2146] = 0;
            }
        },
        opLoc: async () => ({ success: true }),
        step: async () => { questVar = 3; },
        converse: async (_pats: RegExp[], ok: () => boolean) => ok(),
        fail: async (why: string) => { throw Error(why); },
    };

    const res = await executeHetty(fakeQ);
    expect(res.ok).toBe(true);
    expect(doors.slice(0, 2)).toEqual(['hetty door', 'rat door']);
    expect(dashes).not.toContain('rat house');
    // Rat appears on tick 1 (1 % 4 !== 0) and is attacked immediately without waiting for tick 4, and not re-attacked on tick 2.
    expect(attackTicks).toEqual([1]);
});
