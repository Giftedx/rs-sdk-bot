// Unit tests for Restless Ghost early-stop talk plans and coffin mesbox progression.
import { expect, test } from 'bun:test';
import { AERECK_PLAN, URHNEY_PLAN, executePriest } from './quest-priest';

test('executePriest dispatches exact Aereck/Urhney stopOpen plans and exits skull-in-coffin step immediately on mesbox', async () => {
    let colour = 0xf80000;
    let questComplete = false;
    let dialogOpen = false;
    let tick = 0;
    let coffinOpen = false;
    let inv = new Map<number, number>();
    let eq: { id: number; slot: number }[] = [];
    let groundSkull = true;
    const talkCalls: { label: string; stopOpen: unknown; plan: unknown }[] = [];
    let skullStepWaitCount = 0;
    let skullDone = false;
    let sawSkullMesbox = false;

    const client: any = {
        ingame: true,
        ifType: () => ({ colour }),
    };

    const q: any = {
        s: {
            client,
            tick: () => tick,
            onTick: (fn: () => void) => {
                // Trigger tick check on demand when skull completion triggers.
                q._onTick = fn;
                return () => {};
            },
            sdk: {
                getState: () => ({ tick }),
                getInventory: () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot })),
                getEquipment: () => eq,
            },
            direct: async (act: any) => {
                if (act.type === 'useInventoryItem' && inv.get(552)) {
                    inv.delete(552);
                    eq = [{ id: 552, slot: 2 }];
                }
                if (act.type === 'pickupItem' && act.itemId === 553) {
                    groundSkull = false;
                    inv.set(553, 1);
                }
            },
        },
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot })),
        st: () => ({ groundItems: groundSkull ? [{ id: 553, x: 3120, z: 9567 }] : [] }),
        pos: () => ({ worldX: 3244, worldZ: 3206, level: 0 }),
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => (inv.get(id) ? 0 : undefined),
        msgCount: (re: RegExp) => (questComplete && re.test('quest complete') ? 1 : 0),
        sawText: (re: RegExp) => {
            if (sawSkullMesbox && re.test('you put the skull in the coffin.')) return true;
            if (re.test('try and get the skull back')) return true;
            return false;
        },
        dialogOpen: () => dialogOpen,
        findLoc: (pred: (l: any) => boolean) => {
            const loc = {
                x: 3249,
                z: 3192,
                id: coffinOpen ? 2146 : 2145,
                optionsWithIndex: [{ text: coffinOpen ? 'Close' : 'Open', opIndex: 1 }],
            };
            return pred(loc) ? loc : undefined;
        },
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        opIndex: () => 1,
        opLoc: async () => { coffinOpen = true; },
        useOnLoc: async () => {
            // Simulates quest_priest.rs2:55 opening the mesbox BEFORE deleting item 553 or queueing completion.
            sawSkullMesbox = true;
            dialogOpen = true;
        },
        canCast: () => true,
        walk: async () => {},
        dash: async () => {},
        openDoor: async () => { coffinOpen = false; },
        climb: async () => {},
        teleport: async () => {},
        waitTicks: async () => { tick++; },
        waitUntil: async (pred: () => boolean) => pred(),
        milestone: () => {},
        talk: async (label: string, _npc: RegExp, _opts: RegExp[], ok: () => boolean, _spot: unknown, _cap: number, stopOpen: unknown, plan: unknown) => {
            talkCalls.push({ label, stopOpen, plan });
            if (label === 'aereck') colour = 0xf8f800;
            if (label === 'urhney') inv.set(552, 1);
            expect(ok()).toBe(true);
        },
        step: async (label: string, action: () => Promise<unknown>, ok: () => boolean) => {
            await action();
            if (label === 'skull in coffin') {
                // Must pass on first check via sawText BEFORE inv.delete(553) or questDone.
                skullStepWaitCount++;
                expect(ok()).toBe(true);
                skullDone = true;
                return;
            }
            expect(ok()).toBe(true);
        },
        converse: async (_opts: unknown[], ok: () => boolean) => {
            inv.delete(553);
            questComplete = true;
            colour = 0x00f800;
            dialogOpen = false;
            q._onTick?.();
            expect(ok()).toBe(true);
            return true;
        },
    };

    const done = await executePriest(q);
    expect(done).toBe(true);
    expect(skullDone).toBe(true);
    expect(skullStepWaitCount).toBe(1);
    expect(talkCalls.slice(0, 2)).toEqual([
        { label: 'aereck', stopOpen: true, plan: AERECK_PLAN },
        { label: 'urhney', stopOpen: true, plan: URHNEY_PLAN },
    ]);
    expect(AERECK_PLAN).toEqual(['R', 2473, 'R', 'R']);
    expect(URHNEY_PLAN).toEqual(['R', 2472, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R']);
});
