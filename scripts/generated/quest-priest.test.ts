import { readFileSync } from 'node:fs';
// Unit tests for Restless Ghost talk/converse plans, coffin mesbox progression, and trimmed approaches.
import { expect, test } from 'bun:test';
import { AERECK_PLAN, COFFIN_COMPLETE_PLAN, GHOST_PLAN, URHNEY_PLAN, executePriest } from './quest-priest';

function makePriestMock(opts: {
    startStage?: 'not started' | 'started';
    wornAmulet?: boolean;
    groundSkullVisible?: boolean;
    nearShedAfterTeleport?: boolean;
    domain?: string;
    /** Another player opened the coffin before: `gone` when his ghost left again, `here` while it stands there. */
    openedByOther?: 'gone' | 'here';
} = {}) {
    let colour = opts.startStage === 'started' ? 0xf8f800 : 0xf80000;
    let questComplete = false;
    let dialogOpen = false;
    let tick = 0;
    let coffinOpen = false, ghost = opts.openedByOther === 'here';
    const coffinClicks: string[] = [];
    let inv = new Map<number, number>();
    let eq: { id: number; slot: number }[] = opts.wornAmulet ? [{ id: 552, slot: 2 }] : [];
    let groundSkull = opts.groundSkullVisible ?? true;
    let pos = { worldX: 3244, worldZ: 3206, level: 0 };
    const talkCalls: { label: string; stopOpen: unknown; plan: unknown }[] = [];
    const converseCalls: { maxTicks: number; allowBurst: unknown; plan: unknown }[] = [];
    const walkCalls: { label: string; pts: unknown[] }[] = [];
    const dashCalls: { label: string; x: number; z: number; tol: number }[] = [];
    const doorCalls: { label: string; x: number; z: number }[] = [];
    const directCalls: { type: string; [k: string]: unknown }[] = [];
    let skullStepWaitCount = 0;
    let skullDone = false;
    let sawSkullMesbox = false;
    let sawGhostLine139 = false;
    let sawGhostLine136 = false;

    const client: any = {
        ingame: true,
        ifType: () => ({ colour }),
    };

    const q: any = {
        s: {
            client,
            lifecycle: { domain: opts.domain ?? 'practice' },
            tick: () => tick,
            onTick: (fn: () => void) => {
                q._onTick = fn;
                return () => {};
            },
            sdk: {
                getState: () => ({ tick }),
                getInventory: () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, count, slot })),
                getEquipment: () => eq,
            },
            direct: async (act: any) => {
                directCalls.push(act);
                if (act.type === 'closeModal') {
                    dialogOpen = false;
                }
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
        pos: () => pos,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => (inv.get(id) ? 0 : undefined),
        msgCount: (re: RegExp) => (questComplete && re.test('quest complete') ? 1 : 0),
        sawText: (re: RegExp) => {
            if (sawSkullMesbox && re.test('You put the skull in the coffin.')) return true;
            if (sawGhostLine139 && re.test('It is so dull being a ghost...')) return true;
            if (sawGhostLine136 && re.test('Ok. I will try and get the skull back for you, so you can rest in peace.')) return true;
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
        npc: (re: RegExp) => (ghost && re.test('Restless ghost') ? { name: 'Restless ghost' } : undefined),
        // Both clicks run check_restlessghost_spawn (quest_priest.rs2).
        opLoc: async () => { coffinClicks.push(coffinOpen ? 'close' : 'open'); coffinOpen = !coffinOpen; ghost = true; },
        useOnLoc: async () => {
            // Simulates quest_priest.rs2:55 opening the mesbox BEFORE deleting item 553 or queueing completion.
            sawSkullMesbox = true;
            dialogOpen = true;
        },
        canCast: () => true,
        walk: async (label: string, pts: { x: number; z: number; tol?: number }[]) => {
            walkCalls.push({ label, pts });
            const last = pts[pts.length - 1];
            if (last) pos = { worldX: last.x, worldZ: last.z, level: 0 };
            if (label === 'to skull') groundSkull = true;
        },
        dash: async (label: string, x: number, z: number, tol = 1) => {
            dashCalls.push({ label, x, z, tol });
            pos = { worldX: x, worldZ: z, level: 0 };
        },
        openDoor: async (label: string, x: number, z: number) => {
            doorCalls.push({ label, x, z });
            if (label.includes('shed door')) coffinOpen = label.startsWith('ghost') && !!opts.openedByOther;
        },
        climb: async () => { pos = { worldX: 3104, worldZ: 9576, level: 0 }; },
        teleport: async () => {
            pos = opts.nearShedAfterTeleport
                ? { worldX: 3244, worldZ: 3193, level: 0 }
                : { worldX: 3221, worldZ: 3218, level: 0 };
        },
        waitTicks: async () => { tick++; },
        waitUntil: async (pred: () => boolean) => pred(),
        milestone: () => {},
        talk: async (label: string, _npc: RegExp, _opts: RegExp[], ok: () => boolean, _spot: unknown, _cap: number, stopOpen: unknown, plan: unknown) => {
            talkCalls.push({ label, stopOpen, plan });
            if (label === 'aereck') {
                colour = 0xf8f800;
                dialogOpen = true;
            }
            if (label === 'urhney') {
                inv.set(552, 1);
                dialogOpen = true;
            }
            if (label === 'ghost') {
                expect(ghost).toBe(true);
                // Token 15 text arrives BEFORE %prieststart = 3 at line 138; ok() must stay false until line 139.
                sawGhostLine136 = true;
                expect(ok()).toBe(false);
                sawGhostLine139 = true;
                dialogOpen = false;
            }
            expect(ok()).toBe(true);
        },
        step: async (label: string, action: () => Promise<unknown>, ok: () => boolean) => {
            await action();
            if (label === 'skull in coffin') {
                skullStepWaitCount++;
                expect(ok()).toBe(true);
                skullDone = true;
                return;
            }
            expect(ok()).toBe(true);
        },
        converse: async (_opts: unknown[], ok: () => boolean, maxTicks: number, allowBurst?: unknown, plan?: unknown) => {
            converseCalls.push({ maxTicks, allowBurst, plan });
            inv.delete(553);
            questComplete = true;
            colour = 0x00f800;
            dialogOpen = false;
            q._onTick?.();
            expect(ok()).toBe(true);
            return true;
        },
    };

    return {
        q,
        talkCalls,
        converseCalls,
        walkCalls,
        dashCalls,
        doorCalls,
        directCalls,
        coffinClicks,
        get skullDone() { return skullDone; },
        get skullStepWaitCount() { return skullStepWaitCount; },
    };
}

test('executePriest dispatches exact Aereck/Urhney/Ghost plans, bursts coffin completion, and trims tower/basement stops', async () => {
    const m = makePriestMock({ nearShedAfterTeleport: true });

    const done = await executePriest(m.q);
    expect(done).toBe(true);
    expect(m.skullDone).toBe(true);
    expect(m.skullStepWaitCount).toBe(1);
    expect(m.talkCalls).toEqual([
        { label: 'aereck', stopOpen: true, plan: AERECK_PLAN },
        { label: 'urhney', stopOpen: true, plan: URHNEY_PLAN },
        { label: 'ghost', stopOpen: false, plan: GHOST_PLAN },
    ]);
    expect(m.converseCalls).toEqual([
        { maxTicks: 20, allowBurst: true, plan: COFFIN_COMPLETE_PLAN },
    ]);
    expect(AERECK_PLAN).toEqual(['R', 2473, 'R', 'R']);
    expect(URHNEY_PLAN).toEqual(['R', 2472, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R']);
    expect(GHOST_PLAN).toEqual(['R', 'R', 'R', 'R', 2471, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R']);
    expect(COFFIN_COMPLETE_PLAN).toEqual(['R', 'R', 'R']);

    // Tower hall dash is removed; corridor dash exits early for door click; visible skull skips to-skull walk;
    // return walk already within 6 tiles of the shed skips the skull shed walk.
    expect(m.dashCalls).toEqual([{ label: 'corridor', x: 3109, z: 9560, tol: 7 }]);
    expect(m.walkCalls.map(w => w.label)).toEqual(['to urhney', 'ghost shed', 'tower']);
    expect(m.walkCalls[0]!.pts).toEqual([{ x: 3234, z: 3157, tol: 6 }]);
    expect(m.walkCalls[1]!.pts).toEqual([{ x: 3246, z: 3193, tol: 6 }]);
    expect(m.walkCalls[2]!.pts).toEqual([{ x: 3109, z: 3167, tol: 5 }]);
});

test('executePriest falls back to walking to skull when skull is absent on ground and skips Urhney when amulet is worn', async () => {
    const m = makePriestMock({ startStage: 'started', wornAmulet: true, groundSkullVisible: false, nearShedAfterTeleport: false });

    const done = await executePriest(m.q);
    expect(done).toBe(true);
    expect(m.talkCalls.map(t => t.label)).toEqual(['aereck', 'ghost']);
    expect(m.walkCalls.map(w => w.label)).toEqual(['ghost shed', 'tower', 'to skull', 'skull shed']);
    expect(m.converseCalls).toEqual([{ maxTicks: 20, allowBurst: true, plan: COFFIN_COMPLETE_PLAN }]);
});

test('executePriest aereckOnly closes the post-stage-1 modal immediately without falling back to converse', async () => {
    const m = makePriestMock({ startStage: 'not started' });

    const done = await executePriest(m.q, { aereckOnly: true });
    expect(done).toBe(true);
    expect(m.talkCalls).toEqual([{ label: 'aereck', stopOpen: true, plan: AERECK_PLAN }]);
    expect(m.directCalls).toContainEqual({ type: 'closeModal', reason: 'SDK' });
    expect(m.converseCalls).toEqual([]);
});

test('an open coffin with no ghost is closed to call the ghost, and one with a ghost is left open', async () => {
    const gone = makePriestMock({ openedByOther: 'gone' });
    expect(await executePriest(gone.q)).toBe(true);
    expect(gone.coffinClicks).toEqual(['close', 'open']);
    const here = makePriestMock({ openedByOther: 'here' });
    expect(await executePriest(here.q)).toBe(true);
    expect(here.coffinClicks).toEqual(['open']);
    const shut = makePriestMock();
    expect(await executePriest(shut.q)).toBe(true);
    expect(shut.coffinClicks).toEqual(['open', 'open']);
});

test('a ghost that told his problem before ends the talk with the pages that he has then', () => {
    const server = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_priest/scripts/restless_ghost.rs2', 'utf8');
    const script = readFileSync('scripts/generated/quest-priest.ts', 'utf8');
    const source = /const ghostState = \(\) => q\.sawText\(\/(.*?)\/i\);/.exec(script)![1]!;
    const done = new RegExp(source, 'i');
    const pages = (text: string) => [...text.matchAll(/~chat(?:npc|player)\("<p,\w+>([^"]*)"\)/g)].map(m => m[1]!.replace(/\|/g, ' '));
    const again = server.slice(server.indexOf('case ^priest_spoken_ghost :'), server.indexOf('case ^priest_obtained_skull :'));
    expect(pages(again).filter(p => done.test(p)).length).toBeGreaterThan(1);
    // No page of the first talk matches before the server sets the stage.
    const first = server.slice(server.indexOf('case ^priest_spoken_urhney :'), server.indexOf('case ^priest_spoken_ghost :'))
        + server.slice(server.indexOf('[label,priest_ghost_certain_task]'), server.indexOf('%prieststart = ^priest_spoken_ghost;'));
    expect(pages(first).length).toBeGreaterThan(10);
    expect(pages(first).filter(p => done.test(p))).toEqual([]);
});
