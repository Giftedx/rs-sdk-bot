// Focused unit tests for Rune Mysteries explicit talk plans, Duke @multi2/@multi3 selection, and castle/Aubury shortcuts.
import { expect, test } from 'bun:test';
import { questDefinitions } from '../../packages/core/src/quest-status';
import {
    AUBURY_1_PLAN,
    AUBURY_2_PLAN,
    DUKE_PLAN_BOTH,
    DUKE_PLAN_MULTI2,
    DUKE_PLAN_MULTI3,
    SEDRIDOR_1_PLAN,
    SEDRIDOR_2_PLAN,
    dukeTalkPlan,
    executeRuneMysteries,
    inLumbridgeCastleFloor1,
    needsRuneMysteriesTeleBank,
    pickRuneMysteriesStartupBank,
    runeMysteriesTeleWithdraw,
} from './quest-runemysteries';

test('dukeTalkPlan selects @multi2, @multi3, or dual-token plan from Dragon Slayer state and anti-dragon shield', () => {
    expect(dukeTalkPlan('not started', false)).toBe(DUKE_PLAN_MULTI2);
    expect(dukeTalkPlan('not started', true)).toBe(DUKE_PLAN_MULTI2);
    expect(dukeTalkPlan('complete', false)).toBe(DUKE_PLAN_MULTI3);
    expect(dukeTalkPlan('complete', true)).toBe(DUKE_PLAN_MULTI2);
    expect(dukeTalkPlan('started', false)).toBe(DUKE_PLAN_BOTH);
    expect(dukeTalkPlan('started', true)).toBe(DUKE_PLAN_MULTI2);
    expect(dukeTalkPlan('unknown', false)).toBe(DUKE_PLAN_BOTH);
    expect(dukeTalkPlan('unknown', true)).toBe(DUKE_PLAN_MULTI2);

    expect(DUKE_PLAN_MULTI2).toEqual(['R', 2461, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R']);
    expect(DUKE_PLAN_MULTI3).toEqual(['R', 2472, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R']);
    expect(DUKE_PLAN_BOTH).toEqual(['R', 2461, 2472, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R']);
    expect(AUBURY_1_PLAN).toEqual(['R', 2473, 'R', 'R', 'R']);
    expect(AUBURY_2_PLAN).toEqual(['R', 'R', 'R', 'R']);
    expect(SEDRIDOR_2_PLAN).toHaveLength(29);
});

test('executeRuneMysteries passes explicit plans for all 5 talks, handles Aubury stopOpen handoff, and skips Aubury exit door when teleporting', async () => {
    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    const dragonColour = 0x00f800; // complete -> @multi3 when no anti-dragon shield
    let pos = { worldX: 3210, worldZ: 3221, level: 1, combatLevel: 3, runEnergy: 100 };
    const inv = new Map<number, number>([
        [563, 10], // law rune
        [556, 30], // air rune
        [554, 10], // fire rune
        [557, 10], // earth rune
    ]);
    let dialogOpen = false;
    let sawAubury2 = false;
    const talkCalls: { label: string; stopOpen: unknown; plan: unknown }[] = [];
    const openedDoors: string[] = [];
    const walks: string[] = [];
    let auburyTalkToClicks = 0;

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 1 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? dragonColour : 0xf80000 }),
            },
            sdk: {
                getState: () => ({
                    player: pos,
                    skills: [{ name: 'Magic', level: 40 }],
                    equipment: [],
                    inventory: [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
                }),
            },
            direct: async () => ({ success: true }),
        },
        st: () => ({ equipment: [] }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => dialogOpen,
        sawText: (re: RegExp) => sawAubury2 && re.test('My gratitude to you adventurer for bringing me these research notes.'),
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: () => undefined,
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        findLoc: (pred: (l: any) => boolean) => {
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }, { text: 'Climb-down', opIndex: 3 }],
            };
            return pred(stair) ? stair : undefined;
        },
        npc: (re: RegExp) => (re.test('Aubury') ? { index: 5, name: 'Aubury', x: 3253, z: 3402 } : undefined),
        talkTo: async (n: any) => {
            if (n?.name === 'Aubury') {
                auburyTalkToClicks++;
                sawAubury2 = true;
            }
            return { success: true };
        },
        walk: async (label: string, pts: { x: number; z: number }[]) => {
            walks.push(label);
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z };
        },
        dash: async (_label: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z };
        },
        openDoor: async (label: string) => {
            openedDoors.push(label);
        },
        climb: async (label: string) => {
            if (label.includes('stairs down')) pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
            if (label.includes('ladder down')) pos = { ...pos, worldX: 3104, worldZ: 9576, level: 0 };
            if (label.includes('ladder up')) pos = { ...pos, worldX: 3104, worldZ: 3162, level: 0 };
        },
        teleport: async (_label: string, _comp: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z, level: 0 };
        },
        waitUntil: async (pred: () => boolean) => pred(),
        converse: async (_pats: RegExp[], ok: () => boolean) => {
            dialogOpen = false;
            return ok();
        },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean, _home: any, _max: number, stopOpen: unknown, plan: unknown) => {
            talkCalls.push({ label, stopOpen, plan });
            if (label === 'duke') {
                rmColour = 0xf8f800;
                inv.set(1438, 1);
            } else if (label === 'sedridor 1') {
                inv.delete(1438);
                inv.set(290, 1);
            } else if (label === 'aubury 1') {
                inv.delete(290);
                // Simulate aubury 1 leaving page 6 open under stopOpen=true.
                dialogOpen = true;
            } else if (label === 'aubury 2') {
                inv.set(291, 1);
                dialogOpen = false;
            } else if (label === 'sedridor 2') {
                inv.delete(291);
                inv.set(1438, 1);
                rmColour = 0x00f800;
                dialogOpen = false;
            }
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ);
    expect(res.ok).toBe(true);
    expect(res.reward).toBe(true);
    expect(talkCalls).toEqual([
        { label: 'duke', stopOpen: false, plan: DUKE_PLAN_MULTI3 },
        { label: 'sedridor 1', stopOpen: false, plan: SEDRIDOR_1_PLAN },
        { label: 'aubury 1', stopOpen: true, plan: AUBURY_1_PLAN },
        { label: 'aubury 2', stopOpen: false, plan: AUBURY_2_PLAN },
        { label: 'sedridor 2', stopOpen: true, plan: SEDRIDOR_2_PLAN },
    ]);
    expect(auburyTalkToClicks).toBe(1);
    expect(openedDoors).not.toContain('duke door enter');
    expect(openedDoors).not.toContain('aubury door exit');
    expect(walks).not.toContain('to duke door');
    expect(walks).not.toContain('into duke room');
    expect(walks).not.toContain('to stairs');
});

test('executeRuneMysteries Duke checkpoint uses @multi2 plan and skips redundant castle walk stops', async () => {
    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    let pos = { worldX: 3222, worldZ: 3222, level: 0, combatLevel: 3, runEnergy: 100 };
    const inv = new Map<number, number>();
    const shutDoors = new Set(['3217,3219', '3217,3218', '3215,3211', '3207,3222']);
    const walks: string[] = [];
    const openedDoors: string[] = [];
    const directCalls: any[] = [];
    const talkCalls: { label: string; plan: unknown }[] = [];

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 0 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? 0xf80000 : 0xf80000 }),
            },
            sdk: { getState: () => ({ player: pos, skills: [{ name: 'Magic', level: 1 }], equipment: [], inventory: [] }) },
            direct: async (action: any) => {
                directCalls.push(action);
                if (action?.type === 'clickComponent' && action.componentId === 153) fakeQ.s.client.var[173] = 1;
                return { success: true };
            },
        },
        st: () => ({ equipment: [] }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => false,
        sawText: () => false,
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: (x: number, z: number) => (shutDoors.has(`${x},${z}`) ? { x, z } : undefined),
        findLoc: (pred: (l: any) => boolean) => {
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }, { text: 'Climb-down', opIndex: 3 }],
            };
            const visible = Math.max(Math.abs(pos.worldX - stair.x), Math.abs(pos.worldZ - stair.z)) <= 15;
            return visible && pred(stair) ? stair : undefined;
        },
        walk: async (label: string, pts: { x: number; z: number }[]) => {
            walks.push(label);
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z };
        },
        openDoor: async (label: string, x: number, z: number) => {
            if (!shutDoors.has(`${x},${z}`)) return;
            openedDoors.push(label);
            shutDoors.delete(`${x},${z}`);
            if (x === 3217 && z === 3219) { shutDoors.delete('3217,3218'); pos = { ...pos, worldX: 3217, worldZ: 3219 }; }
            if (x === 3215 && z === 3211) pos = { ...pos, worldX: 3215, worldZ: 3212 };
            if (x === 3207 && z === 3222) pos = { ...pos, worldX: 3207, worldZ: 3222 };
        },
        climb: async (label: string) => {
            if (label === 'castle stairs up') pos = { ...pos, worldX: 3205, worldZ: 3209, level: 1 };
            if (label === 'castle stairs down') pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
        },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean, _home: any, _max: number, _stopOpen: unknown, plan: unknown) => {
            talkCalls.push({ label, plan });
            pos = { ...pos, worldX: 3211, worldZ: 3220 };
            rmColour = 0xf8f800;
            inv.set(1438, 1);
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ, { dukeCheckpoint: true });
    expect(res.ok).toBe(true);
    expect(res.reward).toBe(true);
    expect(pos).toMatchObject({ worldX: 3205, worldZ: 3209, level: 0 });
    expect(walks).toEqual([]);
    expect(openedDoors).toEqual(['castle outer door', 'castle south door', 'duke door enter']);
    expect(directCalls).toContainEqual({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
    expect(talkCalls).toEqual([{ label: 'duke', plan: DUKE_PLAN_MULTI2 }]);
});

test('executeRuneMysteries skips varrock bank finish by default and uses q.travel at combatLevel >= 20 without teleports', async () => {
    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    let pos = { worldX: 2572, worldZ: 3462, level: 0, combatLevel: 99, runEnergy: 100 };
    const inv = new Map<number, number>();
    let dialogOpen = false;
    const travels: Array<{ label: string; x: number; z: number }> = [];
    const walks: string[] = [];

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 1 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? 0x00f800 : 0xf80000 }),
            },
            sdk: { getState: () => ({ player: pos, skills: [{ name: 'Magic', level: 78 }], equipment: [], inventory: [] }) },
            direct: async () => ({ success: true }),
        },
        st: () => ({ equipment: [] }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => dialogOpen,
        sawText: () => false,
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: () => undefined,
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        findLoc: (pred: (l: any) => boolean) => {
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }, { text: 'Climb-down', opIndex: 3 }],
            };
            return pred(stair) ? stair : undefined;
        },
        npc: () => undefined,
        talkTo: async () => ({ success: true }),
        walk: async (label: string, pts: { x: number; z: number }[]) => {
            walks.push(label);
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z };
        },
        travel: async (label: string, to: { x: number; z: number }) => {
            travels.push({ label, x: to.x, z: to.z });
            pos = { ...pos, worldX: to.x, worldZ: to.z, level: 0 };
        },
        dash: async (_label: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z };
        },
        openDoor: async () => {},
        climb: async (label: string) => {
            if (label.includes('stairs up')) pos = { ...pos, worldX: 3205, worldZ: 3209, level: 1 };
            if (label.includes('stairs down')) pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
            if (label.includes('ladder down')) pos = { ...pos, worldX: 3104, worldZ: 9576, level: 0 };
            if (label.includes('ladder up')) pos = { ...pos, worldX: 3104, worldZ: 3162, level: 0 };
        },
        teleport: async () => { throw Error('unexpected teleport without runes'); },
        waitUntil: async (pred: () => boolean) => pred(),
        converse: async (_pats: RegExp[], ok: () => boolean) => { dialogOpen = false; return ok(); },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean) => {
            if (label === 'duke') { rmColour = 0xf8f800; inv.set(1438, 1); }
            else if (label === 'sedridor 1') { inv.delete(1438); inv.set(290, 1); }
            else if (label === 'aubury 1') { inv.delete(290); dialogOpen = false; }
            else if (label === 'aubury 2') { inv.set(291, 1); }
            else if (label === 'sedridor 2') { inv.delete(291); inv.set(1438, 1); rmColour = 0x00f800; }
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ);
    expect(res.ok).toBe(true);
    expect(travels.map(t => `${t.label}@${t.x},${t.z}`)).toEqual([
        'to castle stairs up@3205,3209',
        'sed 1 tower@3109,3167',
        'walk fallback varrock teleport@3253,3398',
        'walk fallback lumbridge teleport@3109,3167',
    ]);
    expect(walks).not.toContain('varrock bank finish');
});

test('inLumbridgeCastleFloor1 distinguishes Lumbridge Castle level 1 from Troll Stronghold level 1 (Qual 7 regression)', async () => {
    expect(inLumbridgeCastleFloor1({ worldX: 3210, worldZ: 3221, level: 1 })).toBe(true);
    expect(inLumbridgeCastleFloor1({ worldX: 3205, worldZ: 3209, level: 1 })).toBe(true);
    expect(inLumbridgeCastleFloor1({ worldX: 3205, worldZ: 3209, level: 0 })).toBe(false);
    // Exact Troll Romance end tile (plan-54-qp-troll-chain -> plan-55-rune-mysteries).
    expect(inLumbridgeCastleFloor1({ worldX: 2827, worldZ: 10065, level: 1 })).toBe(false);
    expect(inLumbridgeCastleFloor1(undefined)).toBe(false);

    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    let pos = { worldX: 2827, worldZ: 10065, level: 1, combatLevel: 123, runEnergy: 100 };
    const inv = new Map<number, number>();
    let dialogOpen = false;
    let trollExits = 0;
    const travels: string[] = [];
    const walks: string[] = [];

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 1 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? 0x00f800 : 0xf80000 }),
            },
            sdk: { getState: () => ({ player: pos, skills: [{ name: 'Magic', level: 99 }], equipment: [], inventory: [] }) },
            direct: async () => ({ success: true }),
        },
        st: () => ({ equipment: [] }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => dialogOpen,
        sawText: () => false,
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: () => undefined,
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        findLoc: (pred: (l: any) => boolean) => {
            if (Math.max(Math.abs(pos.worldX - 3205), Math.abs(pos.worldZ - 3209)) > 15) return undefined;
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }, { text: 'Climb-down', opIndex: 3 }],
            };
            return pred(stair) ? stair : undefined;
        },
        npc: () => undefined,
        talkTo: async () => ({ success: true }),
        walk: async (label: string, pts: { x: number; z: number }[]) => {
            if (label === 'to duke door') throw Error('should not walk to duke door from Troll Stronghold');
            walks.push(label);
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z };
        },
        travel: async (label: string, to: { x: number; z: number }) => {
            travels.push(`${label}@${to.x},${to.z}`);
            pos = { ...pos, worldX: to.x, worldZ: to.z, level: 0 };
        },
        dash: async (_label: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z };
        },
        openDoor: async () => {},
        climb: async (label: string) => {
            if (label.includes('stairs up')) pos = { ...pos, worldX: 3205, worldZ: 3209, level: 1 };
            if (label.includes('stairs down')) pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
            if (label.includes('ladder down')) pos = { ...pos, worldX: 3104, worldZ: 9576, level: 0 };
            if (label.includes('ladder up')) pos = { ...pos, worldX: 3104, worldZ: 3162, level: 0 };
        },
        teleport: async () => { throw Error('unexpected teleport without runes'); },
        waitUntil: async (pred: () => boolean) => pred(),
        converse: async (_pats: RegExp[], ok: () => boolean) => { dialogOpen = false; return ok(); },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean) => {
            if (label === 'duke') { rmColour = 0xf8f800; inv.set(1438, 1); }
            else if (label === 'sedridor 1') { inv.delete(1438); inv.set(290, 1); }
            else if (label === 'aubury 1') { inv.delete(290); dialogOpen = false; }
            else if (label === 'aubury 2') { inv.set(291, 1); }
            else if (label === 'sedridor 2') { inv.delete(291); inv.set(1438, 1); rmColour = 0x00f800; }
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ, {
        exitTrollStronghold: async () => {
            trollExits++;
            pos = { ...pos, worldX: 2880, worldZ: 3593, level: 0 };
            return { ok: true };
        },
    });
    expect(res.ok).toBe(true);
    expect(trollExits).toBe(1);
    expect(travels[0]).toBe('to castle stairs up@3205,3209');
    expect(walks).not.toContain('to duke door');
});

test('runeMysteriesTeleWithdraw plans Varrock + Lumbridge runes, respects worn staff, and falls back when bank is short', () => {
    const empty = () => 0;
    expect(needsRuneMysteriesTeleBank(24, empty, [], 20)).toBe(false);
    expect(needsRuneMysteriesTeleBank(99, empty, [], 20, { dukeCheckpoint: true })).toBe(false);
    expect(needsRuneMysteriesTeleBank(99, empty, [], 20)).toBe(true);
    expect(needsRuneMysteriesTeleBank(99, id => ({ 563: 2, 556: 6, 554: 1, 557: 1 }[id] ?? 0), [], 20)).toBe(false);

    // Full Varrock + Lumbridge runes from bank when no staff worn.
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: empty,
        wornIds: [],
        bank: { 563: 10, 556: 20, 554: 10, 557: 10 },
        freeSlots: 10,
    })).toEqual([
        { id: 554, amount: 1 },
        { id: 556, amount: 6 },
        { id: 563, amount: 2 },
        { id: 557, amount: 1 },
    ]);

    // Worn Staff of fire (1387) covers Fire rune (554).
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: id => (id === 556 ? 2 : 0),
        wornIds: [1387],
        bank: { 563: 10, 556: 20, 557: 10 },
        freeSlots: 10,
    })).toEqual([
        { id: 556, amount: 4 },
        { id: 563, amount: 2 },
        { id: 557, amount: 1 },
    ]);

    // Only 1 Law rune in bank -> falls back to Varrock Teleport only (biggest single walk cut).
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: empty,
        wornIds: [],
        bank: { 563: 1, 556: 20, 554: 10, 557: 10 },
        freeSlots: 10,
    })).toEqual([
        { id: 554, amount: 1 },
        { id: 556, amount: 3 },
        { id: 563, amount: 1 },
    ]);

    // Magic 25..30 -> Varrock Teleport only.
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 28,
        held: empty,
        wornIds: [],
        bank: { 563: 10, 556: 20, 554: 10, 557: 10 },
        freeSlots: 10,
    })).toEqual([
        { id: 554, amount: 1 },
        { id: 556, amount: 3 },
        { id: 563, amount: 1 },
    ]);

    // Insufficient pack slots -> returns empty instead of forcing partial withdraw.
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: empty,
        wornIds: [],
        bank: { 563: 10, 556: 20, 554: 10, 557: 10 },
        freeSlots: 2,
    })).toEqual([]);
});

test('executeRuneMysteries stops at Draynor Bank on the way to Wizards Tower to withdraw Varrock + Lumbridge runes', async () => {
    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    let pos = { worldX: 3210, worldZ: 3221, level: 1, combatLevel: 99, runEnergy: 100 };
    const inv = new Map<number, number>();
    const bankItems = [
        { id: 563, count: 19 },
        { id: 556, count: 54 },
        { id: 554, count: 80 },
        { id: 557, count: 82 },
    ];
    let bankOpen = false;
    let dialogOpen = false;
    const travels: string[] = [];
    const teleports: string[] = [];

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 1 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? 0x00f800 : 0xf80000 }),
            },
            sdk: {
                getState: () => ({
                    player: pos,
                    skills: [{ name: 'Magic', level: 99 }],
                    equipment: [{ id: 1387, count: 1, slot: 3 }],
                    inventory: [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
                    bank: { isOpen: bankOpen, items: bankOpen ? bankItems : [] },
                }),
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                withdrawItem: async (row: { id: number; count: number }, amount: number) => {
                    row.count -= amount;
                    inv.set(row.id, (inv.get(row.id) ?? 0) + amount);
                    return { success: true };
                },
            },
            direct: async (action: any) => {
                if (action?.type === 'closeModal') bankOpen = false;
                return { success: true };
            },
        },
        st: () => ({
            equipment: [{ id: 1387, count: 1, slot: 3 }],
            bank: { isOpen: bankOpen, items: bankOpen ? bankItems : [] },
        }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => dialogOpen,
        sawText: () => false,
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: () => undefined,
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        findLoc: (pred: (l: any) => boolean) => {
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 2 }, { text: 'Climb-down', opIndex: 3 }],
            };
            return pred(stair) ? stair : undefined;
        },
        npc: () => undefined,
        talkTo: async () => ({ success: true }),
        walk: async (_label: string, pts: { x: number; z: number; level?: number }[]) => {
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z, level: pts[0]!.level ?? pos.level };
        },
        travel: async (label: string, to: { x: number; z: number }) => {
            if (label.startsWith('walk fallback')) throw Error(`unexpected ${label}`);
            travels.push(label);
            pos = { ...pos, worldX: to.x, worldZ: to.z, level: 0 };
        },
        dash: async (_label: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z };
        },
        openDoor: async () => {},
        climb: async (label: string) => {
            if (label === 'castle stairs down') pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
            if (label.includes('ladder down')) pos = { ...pos, worldX: 3104, worldZ: 9576, level: 0 };
            if (label.includes('ladder up')) pos = { ...pos, worldX: 3104, worldZ: 3162, level: 0 };
        },
        teleport: async (_label: string, comp: string, x: number, z: number) => {
            teleports.push(comp);
            inv.set(563, (inv.get(563) ?? 0) - 1);
            inv.set(556, (inv.get(556) ?? 0) - 3);
            if (comp === 'magic:lumbridge_teleport') inv.set(557, (inv.get(557) ?? 0) - 1);
            pos = { ...pos, worldX: x, worldZ: z, level: 0 };
        },
        waitUntil: async (pred: () => boolean) => pred(),
        converse: async (_pats: RegExp[], ok: () => boolean) => { dialogOpen = false; return ok(); },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean) => {
            if (label === 'duke') { rmColour = 0xf8f800; inv.set(1438, 1); }
            else if (label === 'sedridor 1') { inv.delete(1438); inv.set(290, 1); }
            else if (label === 'aubury 1') { inv.delete(290); dialogOpen = false; }
            else if (label === 'aubury 2') { inv.set(291, 1); }
            else if (label === 'sedridor 2') { inv.delete(291); inv.set(1438, 1); rmColour = 0x00f800; }
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ);
    expect(res.ok).toBe(true);
    expect(travels).toContain('to draynor bank');
    expect(travels).toContain('sed 1 tower');
    expect(teleports).toEqual(['magic:varrock_teleport', 'magic:lumbridge_teleport']);
    expect(bankOpen).toBe(false);
    // Worn Staff of fire avoided withdrawing Fire rune (554).
    expect(bankItems.find(b => b.id === 554)!.count).toBe(80);
    expect(bankItems.find(b => b.id === 563)!.count).toBe(17);
});

test('pickRuneMysteriesStartupBank and runeMysteriesTeleWithdraw(includeStartupLumbridge) stage 3 casts at distant startup banks', () => {
    const empty = () => 0;
    const ardyNorth = { worldX: 2616, worldZ: 3333, level: 0 };
    const picked = pickRuneMysteriesStartupBank(ardyNorth, 99, empty, [1387], 15);
    expect(picked).toBeDefined();
    expect(Math.max(Math.abs(picked!.x - ardyNorth.worldX), Math.abs(picked!.z - ardyNorth.worldZ))).toBeLessThanOrEqual(5);

    // Near Lumbridge, low Magic, dukeCheckpoint, cargo, or already carrying all 3 casts -> skip startup bank.
    expect(pickRuneMysteriesStartupBank({ worldX: 3205, worldZ: 3209, level: 0 }, 99, empty, [1387], 15)).toBeUndefined();
    expect(pickRuneMysteriesStartupBank(ardyNorth, 30, empty, [1387], 15)).toBeUndefined();
    expect(pickRuneMysteriesStartupBank(ardyNorth, 99, empty, [1387], 15, { dukeCheckpoint: true })).toBeUndefined();
    expect(pickRuneMysteriesStartupBank(ardyNorth, 99, id => (id === 4033 ? 1 : 0), [1387], 15)).toBeUndefined();
    expect(pickRuneMysteriesStartupBank(ardyNorth, 99, id => (id === 563 ? 3 : id === 556 ? 9 : id === 557 ? 2 : 0), [1387], 15)).toBeUndefined();

    // 3 casts (2x Lumbridge + 1x Varrock) with Staff of fire worn -> 3 Law, 9 Air, 2 Earth (no Fire).
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: empty,
        wornIds: [1387],
        bank: { 563: 19, 556: 54, 554: 80, 557: 82 },
        freeSlots: 10,
        includeStartupLumbridge: true,
    })).toEqual([
        { id: 556, amount: 9 },
        { id: 557, amount: 2 },
        { id: 563, amount: 3 },
    ]);

    // Tight Laws (only 2 banked) -> falls back to startup Lumbridge + Sedridor->Aubury Varrock (2 Law, 6 Air, 1 Earth).
    expect(runeMysteriesTeleWithdraw({
        magicLevel: 99,
        held: empty,
        wornIds: [1387],
        bank: { 563: 2, 556: 54, 554: 80, 557: 82 },
        freeSlots: 10,
        includeStartupLumbridge: true,
    })).toEqual([
        { id: 556, amount: 6 },
        { id: 557, amount: 1 },
        { id: 563, amount: 2 },
    ]);
});

test('executeRuneMysteries withdraws all 3 teleports at Ardougne North Bank, teleports straight to Lumbridge, and skips Draynor Bank', async () => {
    const rmId = questDefinitions().find(q => q.name === 'Rune Mysteries Quest')!.id;
    const dragonId = questDefinitions().find(q => q.name === 'Dragon Slayer')!.id;
    let rmColour = 0xf80000;
    let pos = { worldX: 2616, worldZ: 3333, level: 0, combatLevel: 99, runEnergy: 100 };
    const inv = new Map<number, number>();
    const bankItems = [
        { id: 563, count: 19 },
        { id: 556, count: 54 },
        { id: 554, count: 80 },
        { id: 557, count: 82 },
    ];
    let bankOpen = false;
    let bankOpens = 0;
    let dialogOpen = false;
    const travels: string[] = [];
    const teleports: Array<{ label: string; comp: string }> = [];

    const fakeQ: any = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            client: {
                ingame: true,
                var: { 173: 1 },
                ifType: (id: number) => ({ colour: id === rmId ? rmColour : id === dragonId ? 0x00f800 : 0xf80000 }),
            },
            sdk: {
                getState: () => ({
                    player: pos,
                    skills: [{ name: 'Magic', level: 99 }],
                    equipment: [{ id: 1387, count: 1, slot: 3 }],
                    inventory: [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
                    bank: { isOpen: bankOpen, items: bankOpen ? bankItems : [] },
                }),
            },
            bot: {
                openBank: async () => { bankOpen = true; bankOpens++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                withdrawItem: async (row: { id: number; count: number }, amount: number) => {
                    row.count -= amount;
                    inv.set(row.id, (inv.get(row.id) ?? 0) + amount);
                    return { success: true };
                },
            },
            direct: async (action: any) => {
                if (action?.type === 'closeModal') bankOpen = false;
                return { success: true };
            },
        },
        st: () => ({
            equipment: [{ id: 1387, count: 1, slot: 3 }],
            bank: { isOpen: bankOpen, items: bankOpen ? bankItems : [] },
        }),
        pos: () => pos,
        lvl: () => pos.level,
        inv: () => [...inv].filter(([, c]) => c > 0).map(([id, count]) => ({ id, count })),
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        near: (x: number, z: number, r: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= r,
        dialogOpen: () => dialogOpen,
        sawText: () => false,
        stats: { eats: 0, died: false },
        milestone: () => {},
        detail: () => '',
        dispose: async () => {},
        shutAt: () => undefined,
        locAt: () => ({ id: 2147, x: 3104, z: 3162 }),
        findLoc: (pred: (l: any) => boolean) => {
            const stair = {
                id: pos.level === 0 ? 1738 : 1739,
                name: 'Staircase',
                x: 3204,
                z: 3207,
                optionsWithIndex: [{ text: 'Climb-up', opIndex: 2 }, { text: 'Climb-down', opIndex: 3 }],
            };
            return pred(stair) ? stair : undefined;
        },
        npc: () => undefined,
        talkTo: async () => ({ success: true }),
        walk: async (_label: string, pts: { x: number; z: number; level?: number }[]) => {
            pos = { ...pos, worldX: pts[0]!.x, worldZ: pts[0]!.z, level: pts[0]!.level ?? pos.level };
        },
        travel: async (label: string, to: { x: number; z: number }) => {
            if (label.startsWith('walk fallback')) throw Error(`unexpected ${label}`);
            travels.push(label);
            pos = { ...pos, worldX: to.x, worldZ: to.z, level: 0 };
        },
        dash: async (_label: string, x: number, z: number) => {
            pos = { ...pos, worldX: x, worldZ: z };
        },
        openDoor: async () => {},
        climb: async (label: string) => {
            if (label === 'castle stairs up') pos = { ...pos, worldX: 3205, worldZ: 3209, level: 1 };
            if (label === 'castle stairs down') pos = { ...pos, worldX: 3205, worldZ: 3209, level: 0 };
            if (label.includes('ladder down')) pos = { ...pos, worldX: 3104, worldZ: 9576, level: 0 };
            if (label.includes('ladder up')) pos = { ...pos, worldX: 3104, worldZ: 3162, level: 0 };
        },
        teleport: async (label: string, comp: string, x: number, z: number) => {
            expect(bankOpen).toBe(false);
            teleports.push({ label, comp });
            inv.set(563, (inv.get(563) ?? 0) - 1);
            inv.set(556, (inv.get(556) ?? 0) - 3);
            if (comp === 'magic:lumbridge_teleport') inv.set(557, (inv.get(557) ?? 0) - 1);
            pos = { ...pos, worldX: x, worldZ: z, level: 0 };
        },
        waitUntil: async (pred: () => boolean) => pred(),
        converse: async (_pats: RegExp[], ok: () => boolean) => { dialogOpen = false; return ok(); },
        talk: async (label: string, _re: RegExp, _pats: RegExp[], ok: () => boolean) => {
            if (label === 'duke') { rmColour = 0xf8f800; inv.set(1438, 1); }
            else if (label === 'sedridor 1') { inv.delete(1438); inv.set(290, 1); }
            else if (label === 'aubury 1') { inv.delete(290); dialogOpen = false; }
            else if (label === 'aubury 2') { inv.set(291, 1); }
            else if (label === 'sedridor 2') { inv.delete(291); inv.set(1438, 1); rmColour = 0x00f800; }
            expect(ok()).toBe(true);
        },
    };

    const res = await executeRuneMysteries(fakeQ);
    expect(res.ok).toBe(true);
    expect(bankOpens).toBe(1);
    expect(travels).not.toContain('to draynor bank');
    expect(travels).not.toContain('to castle stairs up');
    expect(teleports).toEqual([
        { label: 'lumbridge startup teleport', comp: 'magic:lumbridge_teleport' },
        { label: 'varrock teleport', comp: 'magic:varrock_teleport' },
        { label: 'lumbridge teleport', comp: 'magic:lumbridge_teleport' },
    ]);
    expect(bankItems.find(b => b.id === 563)!.count).toBe(16);
    expect(bankItems.find(b => b.id === 556)!.count).toBe(45);
    expect(bankItems.find(b => b.id === 557)!.count).toBe(80);
    expect(bankItems.find(b => b.id === 554)!.count).toBe(80);
});
