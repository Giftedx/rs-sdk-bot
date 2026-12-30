// Consolidated unit tests for woodcutting gathering: Edgeville oaks, yews/groves/processing, and woodcut supply.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, spyOn, test } from 'bun:test';
import { respawnWatch } from '../../core/src/wait-offline';
import type { Session } from '../../core/src/inprocess';
import * as cargo from '../../core/src/cargo';
import * as proxy from '../../core/src/websocket-proxy';
import * as questComplete from '../../core/src/quest-complete';
import * as siteCensus from '../../core/src/site-census';
import * as walking from '../../core/src/walk';
import { at, fakeSession } from '../../core/test/fake';
import {
    chopProcessingTree,
    endGroveVisit,
    magicGroveTicks,
    magicGroveWait,
    pickMagicGrove,
    observeMagicGrove,
    SEERS_MAGIC_TREES,
    decomposeInstantBankAmounts,
    isBesideTreeLoc,
    normalizeGatherConfig,
    normalGrove,
    oakGrove,
    openBankBoothDirect,
    pickWoodcutBankOption,
    processingTreeEdges,
    reconcileWoodSupplyAxe,
    reconcileWoodcuttingAxeAtBank,
    runDraynorOak,
    runEdgevilleWoodcut,
    runWcLoop,
    runWoodSupply,
    runYewsGather,
    seersProcessingGrove,
    selectEdgevilleWoodcutAxe,
    selectWoodSupplyAxe,
    supplyPlan,
    takeOwnedSupplyKnife,
    treeAfterBank,
    treeEdgeDistance,
    treeFootprintSize,
    westOakPathAllowed,
    woodStallTicks,
    woodTreeOrder,
} from '../src/gather';

// --- Edgeville woodcutting (formerly edgeville-woodcut-order.test.ts) ---
test('selectEdgevilleWoodcutAxe picks highest owned rev-289 axe and carries vs wields by Attack', () => {
    const bank = [{ id: 1351, count: 1 }, { id: 1353, count: 1 }, { id: 1359, count: 1 }];
    const low = selectEdgevilleWoodcutAxe(bank, { Woodcutting: 15, Attack: 1 });
    expect(low.current?.item.id).toBe(1359);
    expect(low.current?.canWield).toBe(false);

    const high = selectEdgevilleWoodcutAxe(bank, { Woodcutting: 15, Attack: 40 });
    expect(high.current?.item.id).toBe(1359);
    expect(high.current?.canWield).toBe(true);
});

for (const attack of [1, 40]) {
    test(`runEdgevilleWoodcut upgrades to Rune axe (Attack ${attack}) and reconciles container totals at bank`, async () => {
        let tick = 0;
        let bankOpen = false;
        let gen = 1;
        let wcLevel = 15;
        let wcXp = 2500;
        const listeners = new Set<() => void>();
        const timer = setInterval(() => {
            tick++;
            for (const fn of [...listeners]) fn();
        }, 1);
        const inv: any[] = [];
        const eq: any[] = [];
        const bank: any[] = [
            { id: 1359, name: 'Rune axe', count: 1, slot: 0 },
            { id: 1351, name: 'Bronze axe', count: 1, slot: 1 },
            { id: 1521, name: 'Oak logs', count: 5, slot: 2 },
        ];
        const oakTree = { id: 1281, name: 'Oak', x: 3126, z: 3437, distance: 1, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
        const state: any = {
            player: { worldX: 3094, worldZ: 3492, level: 0, hp: 10, isDead: false },
            bank: { isOpen: false, items: bank },
            inventory: inv,
            equipment: eq,
            nearbyLocs: [oakTree],
        };

        const s: any = {
            tick: () => tick,
            onTick: (fn: () => void) => {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
            sdk: {
                getState: () => ({ ...state, inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank } }),
                getInventory: () => inv,
                getEquipment: () => eq,
                getBankItems: () => bank,
                getSkill: (n: string) => ({ level: n === 'Woodcutting' ? wcLevel : n === 'Attack' ? attack : 10, baseLevel: n === 'Woodcutting' ? wcLevel : n === 'Attack' ? attack : 10 }),
                getSkillXp: () => wcXp,
            },
            bot: {
                dismissBlockingUI: async () => undefined,
                openBank: async () => {
                    bankOpen = true;
                    state.bank.isOpen = true;
                    gen++;
                    return { success: true };
                },
                closeBank: async () => {
                    bankOpen = false;
                    state.bank.isOpen = false;
                    return { success: true };
                },
                withdrawItem: async (item: any, n: number) => {
                    const row = bank.find(r => r.id === item.id);
                    row.count -= n;
                    if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                    inv.push({ id: item.id, name: item.name, count: n });
                    gen++;
                    return { success: true };
                },
                depositItem: async (item: any) => {
                    const idx = inv.findIndex(r => r.id === item.id);
                    const [removed] = inv.splice(idx, 1);
                    const row = bank.find(r => r.id === removed.id);
                    if (row) row.count += removed.count;
                    else bank.push({ ...removed });
                    gen++;
                    return { success: true };
                },
                equipItem: async (item: any) => {
                    bankOpen = false;
                    state.bank.isOpen = false;
                    const idx = inv.findIndex(r => r.id === item.id);
                    const [removed] = inv.splice(idx, 1);
                    eq.push({ ...removed, slot: 3 });
                    return { success: true };
                },
                unequipItem: async (item: any) => {
                    bankOpen = false;
                    state.bank.isOpen = false;
                    const idx = eq.findIndex(r => r.id === item.id);
                    const [removed] = eq.splice(idx, 1);
                    inv.push({ id: removed.id, name: removed.name, count: removed.count });
                    return { success: true };
                },
                interactLoc: async () => {
                    const logRow = inv.find(i => i.id === 1521);
                    if (logRow) logRow.count++;
                    else inv.push({ id: 1521, name: 'Oak logs', count: 1 });
                    wcXp += 1000;
                    wcLevel = 36;
                    return { success: true };
                },
            },
        };

        const spies = [
            spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
            spyOn(walking, 'walkPath').mockImplementation(async (_w, points) => {
                const last = points.at(-1)!;
                state.player.worldX = last.x;
                state.player.worldZ = last.z;
                return { ok: true, ticks: 1 } as any;
            }),
        ];
        try {
            const res = await runEdgevilleWoodcut(s, () => false);
            expect(res.ok).toBe(true);
            expect(res.level).toBe(36);
            expect(res.banked).toBe(1);
            expect(inv).toHaveLength(0);
            expect(eq).toHaveLength(0);
            expect(bank.find(i => i.id === 1359)?.count).toBe(1);
            expect(bank.find(i => i.id === 1351)?.count).toBe(1);
            expect(bank.find(i => i.id === 1521)?.count).toBe(6);
        } finally {
            for (const spy of spies) spy.mockRestore();
            clearInterval(timer);
        }
    });
}

// --- Yews, groves & processing trees (formerly gather-yews.test.ts) ---
const woodTree = (x: number, distance: number) => ({ x, z: 3285, distance, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] });

test('Draynor chooses an available tree over the closer tree another player is already chopping', () => {
    const close = woodTree(3086, 1);
    const clear = woodTree(3091, 5);
    expect(woodTreeOrder([close, clear], [{ x: 3086, z: 3284 }])[0]).toBe(clear);
    expect(woodTreeOrder([close, clear], [])[0]).toBe(close);
});

test('wood selection excludes unreachable or non-choppable resources before ranking', () => {
    const clear = woodTree(3091, 5);
    expect(woodTreeOrder([{ ...woodTree(3086, 1), reachable: false }, { ...woodTree(3087, 2), optionsWithIndex: [] }, clear], [])).toEqual([clear]);
});

test('northern normal grove has separate primary map trees and keeps the old grove unchanged', () => {
    const north = normalGrove('north');
    const south = normalGrove();
    expect(north.spot).toEqual({ x: 3088, z: 3303 });
    expect(north.contains(3089, 3301)).toBe(true);
    expect(north.contains(3086, 3284)).toBe(false);
    expect(south.contains(3086, 3284)).toBe(true);
    expect(south.contains(3089, 3301)).toBe(false);
    expect(() => normalGrove('unknown')).toThrow('unsupported NORMAL_GROVE');
});

test('explicit TREE survives a bank visit with fewer than 100 normal logs', () => {
    expect(treeAfterBank('oak', 13)).toBe('oak');
    expect(treeAfterBank('normal', 500)).toBe('normal');
    expect(treeAfterBank(undefined, 13)).toBe('normal');
    expect(treeAfterBank(undefined, 100)).toBe('oak');
});

function oakFixture(stalled = false, west = false) {
    let tick = 0;
    let open = false;
    let generation = 0;
    let xp = 1010625;
    const listeners = new Set<() => void>();
    const inv: any[] = [];
    const bank: any[] = [
        { id: 1349, name: 'Iron axe', count: 2, slot: 0 },
        { id: 1351, name: 'Bronze axe', count: 1, slot: 1 },
        { id: 315, name: 'Shrimps', count: 1, slot: 2 },
        { id: 2309, name: 'Bread', count: 1, slot: 3 },
        { id: 1511, name: 'Logs', count: 13, slot: 4 },
        { id: 995, name: 'Coins', count: 84, slot: 5 },
    ];
    const trees = (west ? [[3102, 3242, 1], [3081, 3291, 1], [3070, 3253, 3]] : [[3081, 3291, 2]]).map(([x, z, distance]) => ({
        id: 1281,
        name: 'Oak',
        x,
        z,
        distance,
        optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }],
    }));
    const chopped: { x: number; z: number }[] = [];
    const state = () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, lifeId: 1, respawnCount: 0 }, equipment: [], inventory: inv, bank: { isOpen: open, items: bank }, nearbyLocs: trees });
    const timer = setInterval(() => {
        tick++;
        for (const f of [...listeners]) f();
    }, 1);
    const s: any = {
        name: 'fixture',
        tick: () => tick,
        onTick: (f: () => void) => {
            listeners.add(f);
            return () => listeners.delete(f);
        },
        ended: new Promise(() => {}),
        bankObservation: () => (open ? { generation, at: Date.now(), items: bank } : null),
        sdk: {
            getState: state,
            getInventory: () => inv,
            getSkill: (n: string) => ({ level: n === 'Hitpoints' ? 11 : 99, baseLevel: n === 'Hitpoints' ? 11 : 99 }),
            getSkillXp: () => xp,
            sendInteractLoc: async (x: number, z: number) => {
                chopped.push({ x, z });
                if (!stalled) {
                    const row = inv.find(i => i.id === 1521);
                    if (row) row.count++;
                    else inv.push({ id: 1521, name: 'Oak logs', count: 1, slot: inv.length });
                    xp += 937;
                }
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                open = true;
                generation++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                item.count -= n;
                inv.push({ id: item.id, name: item.name, count: n, slot: inv.length });
                generation++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                let row = bank.find(i => i.id === item.id);
                if (!row) {
                    row = { ...item, slot: bank.length, count: 0 };
                    bank.push(row);
                }
                row.count += item.count;
                inv.splice(inv.indexOf(item), 1);
                generation++;
                return { success: true };
            },
        },
        direct: async () => ({ success: true }),
    };
    return { s: s as Session, inv, bank, chopped, dispose: () => clearInterval(timer) };
}

test('prepare withdraws only owned axe and 2 foods then banks 25 NEW oak while preserving all kit assets', async () => {
    const f = oakFixture();
    try {
        const r = await runDraynorOak(f.s, { cap: 500, maximum: 25, prepare: true, walk: async () => true });
        expect(r.ok).toBe(true);
        expect(r.banked).toBe(25);
        expect(r.newLogs).toBe(25);
        expect(r.preserved).toBe(true);
        expect(f.inv.find(i => i.id === 1349).count).toBe(1);
        expect(f.bank.find(i => i.id === 1349).count).toBe(1);
        expect(f.bank.find(i => i.id === 1511).count).toBe(13);
    } finally {
        f.dispose();
    }
});

test('west opt-in uses only verified 3070,3253 Oak and northern waypoints both ways; default stays north', async () => {
    expect(oakGrove().name).toBe('north');
    expect([...oakGrove().trees]).toEqual(['3081,3291', '3082,3295']);
    expect(() => oakGrove('nearest')).toThrow('unsupported OAK_GROVE');
    const f = oakFixture(false, true);
    const walks: number[][] = [];
    try {
        const r = await runDraynorOak(f.s, {
            cap: 500,
            maximum: 25,
            prepare: true,
            grove: 'west',
            walk: async (x, z, tol) => {
                walks.push([x, z, tol]);
                return true;
            },
        });
        expect(r.ok).toBe(true);
        expect(r.grove).toBe('west');
        expect(r.banked).toBe(25);
        expect(r.preserved).toBe(true);
        expect(r.plannedPathTiles).toBeNull();
        expect(walks).toEqual([[3092, 3250, 1], [3089, 3266, 1], [3070, 3253, 3], [3089, 3266, 1], [3092, 3250, 1], [3092, 3243, 2]]);
        expect(f.chopped).toHaveLength(25);
        expect(f.chopped.every(p => p.x === 3070 && p.z === 3253)).toBe(true);
    } finally {
        f.dispose();
    }
});

test('west full expanded paths reject dark-wizard shortcut, eastern guard approach and unknown empty fallback', () => {
    const bank = { x: 3092, z: 3243 };
    expect(westOakPathAllowed(bank, [{ x: 3092, z: 3250 }, { x: 3089, z: 3266 }, { x: 3073, z: 3255 }])).toBe(true);
    expect(westOakPathAllowed(bank, [{ x: 3089, z: 3247 }, { x: 3073, z: 3255 }])).toBe(false);
    expect(westOakPathAllowed(bank, [{ x: 3098, z: 3250 }, { x: 3073, z: 3255 }])).toBe(false);
    expect(westOakPathAllowed(bank, [])).toBe(false);
});

test('west guard permits the observed F88E northern fence detour 3103,3271 only for its bank access leg', () => {
    const south = { x: 3092, z: 3250 };
    const north = { x: 3089, z: 3266 };
    const outward = [{ x: 3094, z: 3250 }, { x: 3096, z: 3251 }, { x: 3098, z: 3252 }, { x: 3100, z: 3254 }, { x: 3102, z: 3255 }, { x: 3103, z: 3265 }, { x: 3103, z: 3271 }, { x: 3095, z: 3271 }, { x: 3092, z: 3269 }, north];
    const returning = [{ x: 3092, z: 3269 }, { x: 3096, z: 3271 }, { x: 3102, z: 3271 }, { x: 3103, z: 3270 }, { x: 3103, z: 3256 }, { x: 3101, z: 3255 }, { x: 3097, z: 3252 }, { x: 3095, z: 3250 }, south];
    expect(westOakPathAllowed({ x: 3092, z: 3242 }, [south])).toBe(true);
    expect(westOakPathAllowed(south, outward, north)).toBe(true);
    expect(westOakPathAllowed(north, returning, south)).toBe(true);
    expect(westOakPathAllowed(south, [{ x: 3104, z: 3265 }, north], north)).toBe(false);
    expect(westOakPathAllowed(south, [{ x: 3103, z: 3249 }, north], north)).toBe(false);
    expect(westOakPathAllowed(south, [{ x: 3089, z: 3247 }, north], north)).toBe(false);
    expect(westOakPathAllowed(north, [{ x: 3103, z: 3271 }, { x: 3073, z: 3255 }])).toBe(false);
});

test('already held owned foods count toward preparation without withdrawing duplicate bank food', async () => {
    const f = oakFixture();
    f.inv.push(...f.bank.splice(2, 2).map((i: any, j: number) => ({ ...i, slot: j })));
    try {
        const r = await runDraynorOak(f.s, { cap: 500, maximum: 25, prepare: true, walk: async () => true });
        expect(r.ok).toBe(true);
        expect(f.inv.filter(i => i.id === 315 || i.id === 2309).reduce((n, i) => n + i.count, 0)).toBe(2);
        expect(r.preserved).toBe(true);
    } finally {
        f.dispose();
    }
});

test('missing owned preparation food fails without chopping; stalled output remains bounded', async () => {
    const missing = oakFixture();
    missing.bank.splice(2, 2);
    try {
        const r = await runDraynorOak(missing.s, { cap: 100, maximum: 25, prepare: true, walk: async () => true });
        expect(r.ok).toBe(false);
        expect(r.newLogs).toBe(0);
        expect(r.failure).toContain('food');
    } finally {
        missing.dispose();
    }
    const stalled = oakFixture(true);
    try {
        const r = await runDraynorOak(stalled.s, { cap: 100, maximum: 25, prepare: true, noProgress: 12, walk: async () => true });
        expect(r.ok).toBe(false);
        expect(r.newLogs).toBe(0);
        expect(r.failure).toContain('no wood progress');
    } finally {
        stalled.dispose();
    }
});

test('opt-in Native processing groves put willow and magic placements within observed loc radius', () => {
    for (const [tree, tiles] of [['willow', [[2704, 3506]]], ['magic', [[2690, 3427], [2691, 3424], [2696, 3423]]]] as const) {
        const point = seersProcessingGrove(tree);
        for (const [x, z] of tiles) expect(Math.max(Math.abs(point.x - x), Math.abs(point.z - z))).toBeLessThanOrEqual(15);
    }
    for (const [tree, map, id] of [['willow', 54, 1308], ['magic', 53, 1306]] as const) {
        const p = seersProcessingGrove(tree);
        const rows = readFileSync(resolve(import.meta.dir, `../../../vendor/rs-sdk/server/content/maps/m42_${map}.jm2`), 'utf8')
            .split(/\r?\n/)
            .map(l => l.match(/^0 (\d+) (\d+): (\d+) /))
            .filter(v => v && Number(v[3]) === id);
        expect(rows.some(v => Math.max(Math.abs(42 * 64 + Number(v![1]) - p.x), Math.abs(map * 64 + Number(v![2]) - p.z)) <= 15)).toBe(true);
    }
    expect(seersProcessingGrove('yew')).toEqual({ x: 2712, z: 3462 });
    expect(seersProcessingGrove('maple')).toEqual({ x: 2712, z: 3462 });
    expect(() => seersProcessingGrove('redwood')).toThrow();
});

function processingActor(refuse = false) {
    let tick = 10;
    let inputs = 0;
    const tree: any = { id: 1306, name: 'Magic tree', x: 2690, z: 3427, level: 0, distance: 2, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const state: any = {
        tick: 10,
        player: { worldX: 2692, worldZ: 3426, level: 0, lifeId: 1, respawnCount: 0 },
        nearbyLocs: [tree],
        inventory: [],
        dialog: { isOpen: false, options: [] },
        interface: { isOpen: false },
        gameMessages: [],
    };
    const timers = new Set<ReturnType<typeof setInterval>>();
    const s: any = {
        name: 'woodunit',
        client: {
            executeBotAction: () => {},
            mapBuildBaseX: 0,
            mapBuildBaseZ: 0,
            minusedlevel: 0,
            localPlayer: {
                get routeX() {
                    return [state.player.worldX];
                },
                get routeZ() {
                    return [state.player.worldZ];
                },
                routeLength: 0,
            },
            locTypeOf: () => ({ width: 2, length: 2 }),
        },
        tick: () => tick,
        onTick: (f: () => void) => {
            const timer = setInterval(() => {
                tick++;
                state.tick = tick;
                f();
            }, 1);
            timers.add(timer);
            return () => {
                clearInterval(timer);
                timers.delete(timer);
            };
        },
        sdk: {
            getState: () => state,
            getSkill: () => ({ level: 99 }),
            findPath: (x: number, z: number) => ({ success: true, reachedDestination: true, waypoints: [{ x, z, level: 0 }] }),
            countInventoryItems: () => state.inventory.length,
            sendInteractLoc: async () => {
                inputs++;
                return { success: true };
            },
            waitForCondition: async (predicate: (s: any) => boolean) => {
                tick++;
                state.tick = tick;
                if (refuse) state.gameMessages.push({ type: 0, text: "I can't reach that!", tick, observationId: 1 });
                else state.inventory.push({ id: 1513, count: 1, name: 'Magic logs' });
                if (!predicate(state)) throw Error('predicate not satisfied');
                return state;
            },
        },
    };
    return { s, tree, state, inputs: () => inputs };
}

describe('the camped Seers magic grove', () => {
    const tree = (x: number, z: number, up: boolean) => ({
        id: up ? 1306 : 1342, name: up ? 'Magic tree' : 'Tree stump', x, z, level: 0, distance: 3,
        optionsWithIndex: up ? [{ text: 'Chop down', opIndex: 1 }] : [],
    }) as any;
    const grove = (...up: boolean[]) => SEERS_MAGIC_TREES.map((t, i) => tree(t.x, t.z, up[i]!));

    test('three stumps with no seen cut poll logged out after 60 ticks', () => {
        const watch = respawnWatch();
        expect(observeMagicGrove(grove(false, false, false), watch, 10)).toBe(true);
        expect(magicGroveWait(watch, 1_000, 10)).toBe('wait_offline=62');
    });

    test('a seen cut waits the rest of its respawn, scaled by the players online', () => {
        const watch = respawnWatch();
        expect(observeMagicGrove(grove(true, true, true), watch, 10)).toBe(false);
        expect(observeMagicGrove(grove(false, true, true), watch, 30)).toBe(false);
        expect(observeMagicGrove(grove(false, false, false), watch, 60)).toBe(true);
        // 400 * (4000 - 1000) / 4000 = 300 ticks from tick 30, and 2 ticks of margin.
        expect(magicGroveWait(watch, 1_000, 60)).toBe('wait_offline=272');
        expect(magicGroveWait(watch, 1_000, 320)).toBeNull();
    });

    const live = { seers: 18, 'stronghold-east': 2, 'stronghold-middle': 4, 'stronghold-west': 1 };
    const empty = { seers: 0, 'stronghold-east': 0, 'stronghold-middle': 0, 'stronghold-west': 0 };
    test('the grove with the lowest price in ticks: the way counts, and so do the rivals at each tree', () => {
        // Six rivals at each tree of Seers cost less than 10% more than the way to the Stronghold.
        expect(pickMagicGrove({ logs: 12, crowd: live, near: false })).toBe('seers');
        expect(pickMagicGrove({ logs: 12, crowd: empty, near: false })).toBe('seers');
        expect(pickMagicGrove({ logs: 12, crowd: { ...live, seers: 40 }, near: false })).toBe('stronghold-west');
        expect(pickMagicGrove({ logs: 1, crowd: live, near: false })).toBe('seers');
        // Live: 34 visits to Seers, 618 ticks and a relog each brought 7 logs.
        expect(magicGroveTicks('seers', 7, 18, false)).toBeWithin(480, 860);
    });
    test('visits without a log end a grove when they cost as much as the walk to the next one', () => {
        const v = { site: 'seers' as const, empty: 0, tried: new Set<any>(), crowd: live } as Parameters<typeof endGroveVisit>[0];
        const dry = () => { const from = v.site; let n = 1; while (!endGroveVisit(v, 0, 11)) n++; return `${from} ${n}`; };
        for (let i = 0; i < 20; i++) expect(endGroveVisit(v, 0, 11)).toBe(false);
        expect(endGroveVisit(v, 1, 11)).toBe(false);
        // The walk to the Stronghold takes 145 ticks, and a visit 7. Its three trees stand 31 to 60 ticks apart.
        expect([dry(), dry(), dry(), dry()]).toEqual(['seers 21', 'stronghold-west 9', 'stronghold-east 4', 'stronghold-middle 5']);
        expect(v.site).toBe('stronghold-west');
    });
    test('the last logs stay at their grove: the way costs more than the visits', () => {
        const v = { site: 'seers' as const, empty: 30, tried: new Set<any>(), crowd: live } as Parameters<typeof endGroveVisit>[0];
        expect(endGroveVisit(v, 0, 3)).toBe(false);
        expect(v.site).toBe('seers');
    });
    test('one tree waits its full respawn when nobody saw the cut', () => {
        const watch = respawnWatch(), west = [{ x: 2371, z: 3426 }];
        expect(observeMagicGrove([tree(2371, 3426, false)], watch, 10, west)).toBe(true);
        expect(magicGroveWait(watch, 1_000, 10, 1)).toBe('wait_offline=302');
    });

    /** Live lines: `chops=1 banked=1 held=0 bankTrips=1` ended `yews 3000 12 ... MAX_TRIPS=1` with ok, and the quest then lacked 11 logs. */
    const trip = async (o: { held: number; logs: number }) => {
        let tick = 0, logs = o.logs, bankOpen = false;
        const listeners = new Set<() => void>();
        const timer = setInterval(() => { tick++; for (const fn of [...listeners]) fn(); }, 1);
        const LOG = { id: 1513, name: 'Magic logs', count: 1 };
        const pos = { worldX: 2692, worldZ: 3425, level: 0, isDead: false, lifeId: 1, respawnCount: 0, combatLevel: 100 };
        const pack: any[] = [{ id: 1359, name: 'Rune axe', count: 1 }, ...Array.from({ length: o.held }, () => ({ ...LOG }))], bank: any[] = [];
        const skill = (name: string) => ({ name, level: 99, baseLevel: 99, xp: 0 });
        const s: any = {
            name: 'MagicTrip', tick: () => tick, ended: new Promise(() => {}),
            onTick: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
            bankObservation: () => null, direct: async () => ({ success: true }),
            sdk: {
                getState: () => ({
                    player: pos, inventory: pack, equipment: [], bank: { isOpen: bankOpen, items: bank }, nearbyLocs: grove(logs > 0, false, false),
                    nearbyPlayers: [], dialog: { isOpen: false, options: [] }, interface: { isOpen: false }, modalOpen: false, skills: [skill('Woodcutting'), skill('Attack')],
                }),
                getInventory: () => pack, getEquipment: () => [], getSkill: skill, getSkillXp: () => 0,
                sendInteractLoc: async () => { if (logs > 0) { logs--; pack.push({ ...LOG }); } return { success: true }; },
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; }, closeInterface: async () => { bankOpen = false; return { success: true }; },
                depositItem: async (re: RegExp | string) => {
                    for (let i = pack.length - 1; i >= 0; i--) if (typeof re === 'string' ? pack[i].name === re : re.test(pack[i].name)) bank.push(...pack.splice(i, 1));
                    return { success: true };
                },
            },
        };
        const spies = [
            spyOn(cargo, 'bankCargo').mockResolvedValue(), spyOn(questComplete, 'accountServer').mockReturnValue('rs2b2t.com' as any), spyOn(proxy, 'isLiveWorld').mockReturnValue(true),
            spyOn(siteCensus, 'readWorldRoster').mockResolvedValue([[0, 'Someone', 3200, 3200, 0, 3]]),
            spyOn(walking, 'walkPath').mockImplementation(async (_w: any, to: readonly { x: number; z: number }[]) => { pos.worldX = to[0]!.x; pos.worldZ = to[0]!.z; return { ok: true } as any; }),
        ];
        try {
            const r = await runYewsGather(s as Session, normalizeGatherConfig({
                skill: 'woodcutting', method: 'yews', args: ['3000', '12'], env: { TREE: 'magic', WOOD_GROVE: 'seers-magic', WC_BURY: '0', WC_KNIFE: '0', MAX_TRIPS: '1' },
            }), () => tick > 2_000);
            const count = (rows: any[]) => rows.filter(i => i.id === LOG.id).length;
            return { r, held: count(pack), banked: count(bank) };
        } finally { clearInterval(timer); for (const spy of spies) spy.mockRestore(); }
    };
    test('a trip with 1 of 12 logs is not ok: it asks for the wait and keeps the log in the pack', async () => {
        const { r, held, banked } = await trip({ held: 0, logs: 1 });
        expect(r.ok).toBe(false);
        expect(r.resultLine).toMatch(/ chops=1 banked=0 held=1 .* wanted=12 contested magic grove progress=1 wait_offline=\d+$/);
        expect([held, banked]).toEqual([1, 0]);
    });
    test('the next login cuts only the rest and banks all 12', async () => {
        const { r, held, banked } = await trip({ held: 5, logs: 20 });
        expect(r.ok).toBe(true);
        expect([held, banked]).toEqual([0, 12]);
    });

    test('a tree out of view is no stump, so a login that has not drawn the grove yet does not leave', () => {
        expect(observeMagicGrove([], respawnWatch(), 5)).toBe(false);
        expect(observeMagicGrove(grove(false, false, false).slice(0, 2), respawnWatch(), 5)).toBe(false);
    });
});

test('Native 2x2 processing tree diagonal corner requires complete cardinal path and actual arrival before chop', async () => {
    const a = processingActor();
    const walks: any[] = [];
    expect(processingTreeEdges(a.tree, 2, 2)).not.toContainEqual({ x: 2692, z: 3426 });
    const r = await chopProcessingTree(a.s, a.tree, () => false, async (x, z) => {
        walks.push([x, z]);
        a.state.player.worldX = x;
        a.state.player.worldZ = z;
        return true;
    });
    expect(r.success).toBe(true);
    expect(walks).toHaveLength(1);
    expect(processingTreeEdges(a.tree, 2, 2)).toContainEqual({ x: walks[0][0], z: walks[0][1] });
    expect(a.inputs()).toBe(1);
});

test('Native processing reach refusal ends the paid wait with no retry or false effect', async () => {
    const a = processingActor(true);
    await expect(
        chopProcessingTree(a.s, a.tree, () => false, async (x, z) => {
            a.state.player.worldX = x;
            a.state.player.worldZ = z;
            return true;
        }),
    ).rejects.toThrow("native processing tree refusal: I can't reach that!");
    expect(a.inputs()).toBe(1);
    expect(a.state.inventory).toHaveLength(0);
});

test('Native processing partial path or unobserved arrival cannot authorize a chop despite reachable true', async () => {
    for (const partial of [true, false]) {
        const a = processingActor();
        if (partial) a.s.sdk.findPath = () => ({ success: true, reachedDestination: false, waypoints: [] });
        await expect(chopProcessingTree(a.s, a.tree, () => false, async () => true)).rejects.toThrow(partial ? 'complete cardinal' : 'arrival unobserved');
        expect(a.inputs()).toBe(0);
    }
});

test('actual processing consumer cancels t36 corner route while t39 public position passes a cardinal edge before sole chop', async () => {
    const a = processingActor();
    a.state.player.worldX = 2690;
    a.state.player.worldZ = 3429;
    const local: any = { routeX: [2692], routeZ: [3426], routeLength: 3 };
    a.s.client.localPlayer = local;
    let resets = 0;
    a.s.sdk.sendWalk = async (x: number, z: number) => {
        resets++;
        expect(a.inputs()).toBe(0);
        expect(processingTreeEdges(a.tree, 2, 2)).toContainEqual({ x, z });
        expect([x, z]).not.toEqual([local.routeX[0], local.routeZ[0]]);
        a.state.player.worldX = x;
        a.state.player.worldZ = z;
        local.routeX[0] = x;
        local.routeZ[0] = z;
        local.routeLength = 9;
        return { success: true };
    };
    const r = await chopProcessingTree(a.s, a.tree, () => false);
    expect(r.success).toBe(true);
    expect(resets).toBe(1);
    expect(a.inputs()).toBe(1);
});

test('moving received head or a replacement during the single stand reset cannot authorize a chop', async () => {
    for (const kind of ['unknown', 'replacement']) {
        const a = processingActor();
        a.state.player.worldX = 2690;
        a.state.player.worldZ = 3429;
        const local: any = { routeX: [2692], routeZ: [3426] };
        a.s.client.localPlayer = local;
        let resets = 0;
        a.s.sdk.sendWalk = async () => {
            resets++;
            if (kind === 'replacement') a.s.client.executeBotAction = () => {};
            return { success: true };
        };
        await expect(chopProcessingTree(a.s, a.tree, () => false)).rejects.toThrow('cardinal arrival unobserved');
        expect(resets).toBe(1);
        expect(a.inputs()).toBe(0);
    }
});

test('delayed blocking-UI close cannot dispatch chop after the received head resumes movement', async () => {
    const a = processingActor();
    a.state.player.worldX = 2690;
    a.state.player.worldZ = 3429;
    a.state.interface = { isOpen: true, interfaceId: 123 };
    a.s.sdk.sendWalk = async (x: number, z: number) => {
        a.state.player.worldX = x;
        a.state.player.worldZ = z;
        return { success: true };
    };
    let closed = 0;
    a.s.sdk.waitForStateChange = async () => a.state;
    a.s.sdk.sendCloseModal = async () => {
        closed++;
        a.state.interface.isOpen = false;
        a.s.client.localPlayer = { routeX: [2692], routeZ: [3426], routeLength: 1 };
        return { success: true };
    };
    await expect(chopProcessingTree(a.s, a.tree, () => false)).rejects.toThrow('pre-dispatch context changed');
    expect(closed).toBe(1);
    expect(a.inputs()).toBe(0);
});

test('persistent nonzero Lite render routeLength permits chop only after two fresh exact received stand frames', async () => {
    const a = processingActor();
    a.state.player.worldX = 2690;
    a.state.player.worldZ = 3429;
    a.s.client.localPlayer.routeLength = 9;
    let walks = 0;
    a.s.sdk.sendWalk = async (x: number, z: number) => {
        walks++;
        a.state.player.worldX = x;
        a.state.player.worldZ = z;
        return { success: true };
    };
    const r = await chopProcessingTree(a.s, a.tree, () => false);
    expect(r.success).toBe(true);
    expect(a.state.tick).toBeGreaterThanOrEqual(12);
    expect(a.s.client.localPlayer.routeLength).toBe(9);
    expect(walks).toBe(1);
    expect(a.inputs()).toBe(1);
});

test('actual Lite same-tile walk no-op cannot retain an old corner destination: consumer selects a different complete edge', async () => {
    const a = processingActor();
    a.state.player.worldX = 2690;
    a.state.player.worldZ = 3429;
    let packets = 0;
    let calls = 0;
    a.s.sdk.sendWalk = async (x: number, z: number) => {
        calls++;
        if (x === a.state.player.worldX && z === a.state.player.worldZ) return { success: true };
        packets++;
        a.state.player.worldX = x;
        a.state.player.worldZ = z;
        return { success: true };
    };
    const r = await chopProcessingTree(a.s, a.tree, () => false);
    expect(r.success).toBe(true);
    expect(calls).toBe(1);
    expect(packets).toBe(1);
    expect(a.inputs()).toBe(1);
    expect(processingTreeEdges(a.tree, 2, 2)).toContainEqual({ x: a.state.player.worldX, z: a.state.player.worldZ });
});

test('cached loc type mutation after approach cannot alter the snapshotted Native footprint receipt', async () => {
    const a = processingActor();
    const type = { width: 2, length: 2 };
    const old = console.log;
    const logs: string[] = [];
    a.s.client.locTypeOf = () => type;
    console.log = (message: unknown) => {
        logs.push(String(message));
    };
    try {
        const r = await chopProcessingTree(a.s, a.tree, () => false, async (x, z) => {
            a.state.player.worldX = x;
            a.state.player.worldZ = z;
            type.width = 1;
            type.length = 1;
            return true;
        });
        expect(r.success).toBe(true);
        const receipt = JSON.parse(logs.find(l => l.startsWith('WOOD_TREE_APPROACH '))!.slice('WOOD_TREE_APPROACH '.length));
        expect(receipt.tree.width).toBe(2);
        expect(receipt.tree.length).toBe(2);
        expect(type.width).toBe(1);
        expect(a.inputs()).toBe(1);
    } finally {
        console.log = old;
    }
});

test('reconcileWoodcuttingAxeAtBank buys Bob upgrade when funded on starter Bronze and equips when Attack allows', async () => {
    let tick = 0;
    let bankOpen = true;
    let shopOpen = false;
    let gen = 1;
    let attack = 1;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const inv: any[] = [];
    const eq: any[] = [{ id: 1351, name: 'Bronze axe', count: 1, slot: 3 }];
    const bank: any[] = [{ id: 995, name: 'Coins', count: 400, slot: 0 }];
    const shopItems = [{ id: 1353, name: 'Steel axe', count: 3, buyPrice: 200, slot: 0 }];
    const walks: string[] = [];

    const state: any = { inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, shop: { isOpen: shopOpen, shopItems } };
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ ...state, inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, shop: { isOpen: shopOpen, shopItems } }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Attack' ? attack : 15, baseLevel: n === 'Attack' ? attack : 15 }),
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                bankOpen = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                inv.push({ id: item.id, name: item.name, count: n });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.findIndex(r => r.id === item.id);
                const [removed] = inv.splice(idx, 1);
                const row = bank.find(r => r.id === removed.id);
                if (row) row.count += removed.count;
                else bank.push({ ...removed });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                bankOpen = false;
                const old = eq.splice(0, eq.length);
                for (const o of old) inv.push({ id: o.id, name: o.name, count: o.count });
                const idx = inv.findIndex(r => r.id === item.id);
                const [removed] = inv.splice(idx, 1);
                eq.push({ ...removed, slot: 3 });
                return { success: true };
            },
            openShop: async () => {
                shopOpen = true;
                return { success: true };
            },
            buyFromShop: async (row: any, n: number) => {
                row.count -= n;
                inv.find(i => i.id === 995).count -= row.buyPrice * n;
                inv.push({ id: row.id, name: row.name, count: n });
                return { success: true };
            },
            closeShop: async () => {
                shopOpen = false;
                return { success: true };
            },
        },
    };

    try {
        const r1 = await reconcileWoodcuttingAxeAtBank(s, {
            bankSpot: { x: 3092, z: 3243 },
            stop: () => false,
            allowShop: true,
            walkTo: async spot => {
                walks.push(`${spot.x},${spot.z}`);
                return true;
            },
        });
        expect(r1).toEqual({ activeId: 1353, worn: false, bought: 1353 });
        expect(walks).toEqual(['3231,3203', '3092,3243']);
        expect(inv.map(i => i.id)).toEqual([1353]);
        expect(bank.find(i => i.id === 995)?.count).toBe(200);

        attack = 5;
        const r2 = await reconcileWoodcuttingAxeAtBank(s, {
            bankSpot: { x: 3092, z: 3243 },
            stop: () => false,
            allowShop: false,
        });
        expect(r2.activeId).toBe(1353);
        expect(r2.worn).toBe(true);
        expect(eq[0]?.id).toBe(1353);
        expect(inv).toHaveLength(0);
        expect(bank.find(i => i.id === 1351)?.count).toBe(1);
    } finally {
        clearInterval(timer);
    }
});

test('runDraynorOak withdraws best owned axe over lower-tier bank axes', async () => {
    const f = oakFixture();
    f.bank.push({ id: 1359, name: 'Rune axe', count: 1, slot: 6 });
    try {
        const r = await runDraynorOak(f.s, { cap: 500, maximum: 25, prepare: true, walk: async () => true });
        expect(r.ok).toBe(true);
        expect(f.inv.find(i => i.id === 1359)?.count).toBe(1);
        expect(f.bank.find(i => i.id === 1349)?.count).toBe(2);
    } finally {
        f.dispose();
    }
});

test('reconcileWoodcuttingAxeAtBank recovers coins on empty Bob stock and cools down per tier for 700 ticks', async () => {
    let tick = 50;
    let bankOpen = true;
    let shopOpen = false;
    let gen = 1;
    const wc = 15;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 2);
    const inv: any[] = [];
    const eq: any[] = [{ id: 1351, name: 'Bronze axe', count: 1, slot: 3 }];
    const bank: any[] = [{ id: 995, name: 'Coins', count: 400, slot: 0 }];
    const shopItems = [{ id: 1353, name: 'Steel axe', count: 0, buyPrice: 200, slot: 0 }];
    const walks: string[] = [];

    const state: any = { inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, shop: { isOpen: shopOpen, shopItems } };
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ ...state, inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank }, shop: { isOpen: shopOpen, shopItems } }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Woodcutting' ? wc : 1, baseLevel: n === 'Woodcutting' ? wc : 1 }),
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                bankOpen = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                inv.push({ id: item.id, name: item.name, count: n, slot: 0 });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any, n: number) => {
                const idx = inv.findIndex(r => r.id === item.id);
                const cur = inv[idx];
                const amt = n === -1 ? cur.count : n;
                cur.count -= amt;
                if (cur.count <= 0) inv.splice(idx, 1);
                const row = bank.find(r => r.id === item.id);
                if (row) row.count += amt;
                else bank.push({ id: item.id, name: item.name, count: amt, slot: 0 });
                gen++;
                return { success: true };
            },
            openShop: async () => {
                shopOpen = true;
                return { success: true };
            },
            buyFromShop: async (row: any, n: number) => {
                row.count -= n;
                inv.find(i => i.id === 995).count -= row.buyPrice * n;
                inv.push({ id: row.id, name: row.name, count: n, slot: 1 });
                return { success: true };
            },
            closeShop: async () => {
                shopOpen = false;
                return { success: true };
            },
        },
    };
    const walkTo = async (spot: { x: number; z: number }) => {
        walks.push(`${spot.x},${spot.z}`);
        return true;
    };

    try {
        const r1 = await reconcileWoodcuttingAxeAtBank(s, { bankSpot: { x: 3092, z: 3243 }, stop: () => false, allowShop: true, walkTo });
        expect(r1).toEqual({ activeId: 1351, worn: true, bought: undefined });
        expect(walks).toEqual(['3231,3203', '3092,3243']);
        expect(bank.find(i => i.id === 995)?.count).toBe(400);
        expect(inv.filter(i => i.id === 995)).toHaveLength(0);

        shopItems[0]!.count = 1;
        tick += 40;
        await reconcileWoodcuttingAxeAtBank(s, { bankSpot: { x: 3092, z: 3243 }, stop: () => false, allowShop: true, walkTo });
        expect(walks).toHaveLength(2);

        tick += 700;
        const r2 = await reconcileWoodcuttingAxeAtBank(s, { bankSpot: { x: 3092, z: 3243 }, stop: () => false, allowShop: true, walkTo });
        expect(r2).toEqual({ activeId: 1353, worn: false, bought: 1353 });
        expect(inv.map(i => i.id)).toEqual([1353]);
    } finally {
        clearInterval(timer);
    }
});

test('woodStallTicks scales stall tolerance for slow magic trees', () => {
    expect(woodStallTicks('magic')).toBe(700);
    expect(woodStallTicks('yew')).toBe(220);
});

// --- Woodcut supply (formerly woodcut-supply.test.ts) ---
test('retained log supply admits only a finite accounting-compatible headless batch', () => {
    expect(supplyPlan(25, 165, 3000)).toEqual({ logs: 25, headless: 165, shafts: 375 });
    for (const args of [[0, 0, 3000], [26, 0, 3000], [25, 180, 3000], [25, 164, 3000], [25, 165, 0], [NaN, 0, 3000]]) {
        expect(() => supplyPlan(...(args as [number, number, number]))).toThrow();
    }
});

test('a stop at the current bank permits no bank or inventory action', async () => {
    const file = '.practice/stop-Supplystop';
    mkdirSync('.practice', { recursive: true });
    writeFileSync(file, 'unit-owned stop', { flag: 'wx' });
    let calls = 0;
    let released = false;
    const session: any = {
        name: 'Supplystop',
        tick: () => 0,
        onTick: () => () => {
            released = true;
        },
        sdk: { getSkill: () => ({ level: 54 }), getInventory: () => [], getState: () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, isDead: false } }) },
        bot: {
            openBank: async () => {
                calls++;
                throw Error('unexpected bank action');
            },
        },
    };
    try {
        const r = await runWoodSupply(session, 1, 0, 3000);
        expect(r.ok).toBe(false);
        expect(r).toHaveProperty('error', 'Error: supply stopped, capped or damaged');
        expect(calls).toBe(0);
        expect(released).toBe(true);
    } finally {
        unlinkSync(file);
    }
});

function knifeBank(stock = 1, mode = 'observed') {
    let generation = 3;
    const ticks = fakeSession([at(3092, 3243)]);
    const pack: { id: number; name: string; count: number }[] = [{ id: 1351, name: 'Bronze axe', count: 1 }];
    const bank: { id: number; name: string; count: number }[] = stock ? [{ id: 946, name: 'Knife', count: stock }] : [];
    const calls: { id: number; amount: number; notes: boolean }[] = [];
    const s: any = {
        ...ticks,
        name: 'Supplyknife',
        bankObservation: () => ({ generation, items: bank }),
        sdk: {
            getInventory: () => pack,
            getState: () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, isDead: false }, bank: { isOpen: true, items: bank } }),
        },
        bot: {
            withdrawItem: async (item: any, amount: number, o: any) => {
                calls.push({ id: item.id, amount, notes: o.asNote });
                if (mode === 'refused') return { success: false };
                if (mode !== 'no-debit') bank[0]!.count -= amount;
                if (mode !== 'no-credit') pack.push({ id: 946, name: 'Knife', count: amount });
                if (mode !== 'no-generation') generation++;
                return { success: true };
            },
        },
    };
    return { s, pack, bank, calls, advance: (n: number) => ticks.run(n) };
}

test('an owned bank knife is reused once with unnoted debit and pack credit', async () => {
    const f = knifeBank(2);
    expect(await takeOwnedSupplyKnife(f.s, () => {})).toBe('withdrawn');
    expect(f.calls).toEqual([{ id: 946, amount: 1, notes: false }]);
    expect(f.bank[0]!.count).toBe(1);
    expect(f.pack.filter(i => i.id === 946).reduce((n, i) => n + i.count, 0)).toBe(1);
    expect(f.pack.filter(i => i.id === 946).reduce((n, i) => n + i.count, 0) + f.bank[0]!.count).toBe(2);
});

test('only observed absence selects the spawn fallback; a held knife needs no bank action', async () => {
    const f = knifeBank(0);
    expect(await takeOwnedSupplyKnife(f.s, () => {})).toBe('missing');
    expect(f.calls).toEqual([]);
    f.pack.push({ id: 946, name: 'Knife', count: 1 });
    f.s.bankObservation = () => null;
    expect(await takeOwnedSupplyKnife(f.s, () => {})).toBe('held');
    expect(f.calls).toEqual([]);
    const unknown = knifeBank(0);
    unknown.s.bankObservation = () => null;
    await expect(takeOwnedSupplyKnife(unknown.s, () => {})).rejects.toThrow('bank unobserved');
    expect(unknown.calls).toEqual([]);
});

test('an owner stop before withdrawal prevents inventory actions', async () => {
    for (const when of [1, 2]) {
        const f = knifeBank();
        let checks = 0;
        await expect(
            takeOwnedSupplyKnife(f.s, () => {
                if (++checks === when) throw Error('owner stopped');
            }),
        ).rejects.toThrow('owner stopped');
        expect(f.calls).toEqual([]);
        expect(f.bank[0]!.count).toBe(1);
        expect(f.pack.some(i => i.id === 946)).toBe(false);
    }
});

test('refused and unobserved withdrawals stop instead of acquiring a duplicate knife', async () => {
    const refused = knifeBank(1, 'refused');
    await expect(takeOwnedSupplyKnife(refused.s, () => {})).rejects.toThrow('withdrawal refused');
    expect(refused.calls).toHaveLength(1);
    expect(refused.bank[0]!.count).toBe(1);
    expect(refused.pack.some(i => i.id === 946)).toBe(false);
    for (const mode of ['no-credit', 'no-debit', 'no-generation']) {
        const f = knifeBank(1, mode);
        const pending = takeOwnedSupplyKnife(f.s, () => {});
        const failure = pending.catch(error => error);
        await f.advance(6);
        const error = await failure;
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toContain('withdrawal unobserved');
        expect(f.calls).toHaveLength(1);
    }
});

test('a stop received while the initial bank opens prevents knife withdrawal and spawn acquisition', async () => {
    const file = '.practice/stop-Supplymid';
    mkdirSync('.practice', { recursive: true });
    if (existsSync(file)) throw Error('test stop already exists');
    const f = knifeBank();
    f.s.name = 'Supplymid';
    f.s.sdk.getSkill = () => ({ level: 54 });
    let opens = 0;
    f.s.bot.openBank = async () => {
        opens++;
        writeFileSync(file, 'unit-owned bank-open stop', { flag: 'wx' });
        return { success: true };
    };
    try {
        const r = await runWoodSupply(f.s, 1, 0, 3000);
        expect(r.ok).toBe(false);
        expect(r).toHaveProperty('error', 'Error: supply stopped, capped or damaged');
        expect(opens).toBe(1);
        expect(f.calls).toEqual([]);
        expect(f.bank[0]!.count).toBe(1);
        expect(f.pack.some(i => i.id === 946)).toBe(false);
    } finally {
        if (existsSync(file)) unlinkSync(file);
    }
});

test('a stop that lands while the bank opens permits no deposit', async () => {
    const file = '.practice/stop-Supplybank';
    mkdirSync('.practice', { recursive: true });
    if (existsSync(file)) unlinkSync(file);
    let deposits = 0;
    const inventory = [{ id: 1351, name: 'Bronze axe', count: 1, slot: 0 }, { id: 946, name: 'Knife', count: 1, slot: 1 }];
    const session: any = {
        name: 'Supplybank',
        tick: () => 0,
        onTick: () => () => {},
        sdk: { getSkill: () => ({ level: 54 }), getInventory: () => inventory, getState: () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, isDead: false }, bank: { isOpen: true, items: [] } }) },
        bot: {
            openBank: async () => {
                writeFileSync(file, 'unit-owned stop', { flag: 'wx' });
                return { success: true };
            },
            depositItem: async () => {
                deposits++;
                return { success: true };
            },
            closeBank: async () => ({ success: true }),
        },
    };
    try {
        const r = await runWoodSupply(session, 1, 0, 3000);
        expect(r.ok).toBe(false);
        expect(r).toHaveProperty('error', 'Error: supply stopped, capped or damaged');
        expect(deposits).toBe(0);
    } finally {
        if (existsSync(file)) unlinkSync(file);
    }
});

test('reconcileWoodSupplyAxe swaps starter Bronze for higher owned/Bob axe and equips when Attack permits', async () => {
    let open = true;
    let shopOpen = false;
    let gen = 1;
    const ticks = fakeSession([at(3092, 3243)]);
    const pack: any[] = [{ id: 1351, name: 'Bronze axe', count: 1 }];
    const eq: any[] = [];
    const bank: any[] = [{ id: 1359, name: 'Rune axe', count: 1 }, { id: 995, name: 'Coins', count: 500 }];
    const shopItems = [{ id: 1353, name: 'Steel axe', count: 3, buyPrice: 200 }];
    let attack = 1;
    const s: any = {
        ...ticks,
        name: 'Supplyaxe',
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        sdk: {
            getInventory: () => pack,
            getEquipment: () => eq,
            getSkill: (n: string) => ({ level: n === 'Attack' ? attack : 15, baseLevel: n === 'Attack' ? attack : 15 }),
            getState: () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, isDead: false }, bank: { isOpen: open, items: bank }, shop: { isOpen: shopOpen, shopItems } }),
        },
        bot: {
            openBank: async () => {
                open = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                const r = bank.find(v => v.id === item.id);
                r.count -= n;
                if (r.count <= 0) bank.splice(bank.indexOf(r), 1);
                pack.push({ id: item.id, name: item.name, count: n });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = pack.findIndex(v => v.id === item.id);
                const [rm] = pack.splice(idx, 1);
                const r = bank.find(v => v.id === rm.id);
                if (r) r.count += rm.count;
                else bank.push({ ...rm });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                open = false;
                const idx = pack.findIndex(v => v.id === item.id);
                const [rm] = pack.splice(idx, 1);
                eq.push({ ...rm, slot: 3 });
                return { success: true };
            },
            openShop: async () => {
                shopOpen = true;
                return { success: true };
            },
            buyFromShop: async () => ({ success: true }),
            closeShop: async () => {
                shopOpen = false;
                return { success: true };
            },
        },
    };

    expect(selectWoodSupplyAxe(bank, { Woodcutting: 1, Attack: 1 }).current?.item.id).toBe(1359);
    const lowId = await reconcileWoodSupplyAxe(s, { check: () => {}, allowShop: false });
    expect(lowId).toBe(1359);
    expect(pack.map(i => i.id)).toEqual([1359]);
    expect(eq).toHaveLength(0);
    expect(bank.find(i => i.id === 1351)?.count).toBe(1);

    attack = 40;
    const highId = await reconcileWoodSupplyAxe(s, { check: () => {}, allowShop: false });
    expect(highId).toBe(1359);
    expect(eq[0]?.id).toBe(1359);
    expect(pack).toHaveLength(0);
});

test('runYewsGather preserves MAX_TRIPS=1 after initial Draynor forceToolCheck bank visit', async () => {
    let tick = 0;
    let gen = 1;
    let bankOpen = false;
    let wcXp = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const grove = normalGrove();
    const pos = { worldX: 3092, worldZ: 3243, level: 0, isDead: false, lifeId: 1, respawnCount: 0, combatLevel: 20 };
    const pack: any[] = [{ id: 1351, name: 'Bronze axe', count: 1 }];
    const bank: any[] = [{ id: 946, name: 'Knife', count: 1 }];
    const tree = { id: 1276, name: 'Tree', x: grove.spot.x, z: grove.spot.z, distance: 1, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const s: any = {
        name: 'WoodYewsTrip',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => ({
                player: pos,
                inventory: pack,
                equipment: [],
                bank: { isOpen: bankOpen, items: bank },
                nearbyLocs: [tree],
                nearbyPlayers: [],
                dialog: { isOpen: false },
                interface: { isOpen: false },
                modalOpen: false,
            }),
            getInventory: () => pack,
            getEquipment: () => [],
            getSkill: (name: string) =>
                name === 'Hitpoints' ? { level: 30, baseLevel: 30 } : name === 'Attack' ? { level: 20, baseLevel: 20 } : { level: 1, baseLevel: 1 },
            getSkillXp: (name: string) => (name === 'Woodcutting' || name === 'woodcutting' ? wcXp : 0),
            sendInteractLoc: async () => {
                pack.push({ id: 1511, name: 'Logs', count: 1 });
                wcXp += 25;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeInterface: async () => {
                bankOpen = false;
                return { success: true };
            },
            depositItem: async (re: RegExp | string) => {
                for (let i = pack.length - 1; i >= 0; i--) {
                    const item = pack[i]!;
                    const match = typeof re === 'string' ? item.name === re : re.test(item.name);
                    if (!match) continue;
                    pack.splice(i, 1);
                    const row = bank.find(r => r.id === item.id);
                    if (row) row.count += item.count;
                    else bank.push({ ...item });
                    gen++;
                }
                return { success: true };
            },
        },
    };
    const cargoSpy = spyOn(cargo, 'bankCargo').mockResolvedValue();
    const walkSpy = spyOn(walking, 'walkPath').mockImplementation(async (_w: any, targets: readonly { x: number; z: number }[]) => {
        const t = targets[0];
        if (t) {
            pos.worldX = t.x;
            pos.worldZ = t.z;
        }
        return { ok: true } as any;
    });
    try {
        const cfg = normalizeGatherConfig({
            skill: 'woodcutting',
            method: 'yews',
            args: ['200', '1'],
            env: { REGION: 'draynor', TREE: 'normal', MAX_TRIPS: '1', BANK_AT: '1', CAP: '200' },
        });
        const r = await runYewsGather(s as Session, cfg, () => false);
        expect(r.ok).toBe(true);
        expect(r.summary).toMatchObject({ chops: 1, banked: 1, tree: 'normal' });
    } finally {
        clearInterval(timer);
        cargoSpy.mockRestore();
        walkSpy.mockRestore();
    }
});

test('runYewsGather yields on async closeModal after post-bank level-up dialog without stalling the event loop', async () => {
    let tick = 0;
    let gen = 1;
    let bankOpen = false;
    let wcXp = 0;
    let dialogOpen = false;
    let closePending = false;
    let closeModalCalls = 0;
    let interactCalls = 0;
    let timerTicks = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        timerTicks++;
        tick++;
        if (closePending) {
            closePending = false;
            dialogOpen = false;
        }
        for (const fn of [...listeners]) fn();
    }, 1);
    const grove = normalGrove();
    const pos = { worldX: 3092, worldZ: 3243, level: 0, isDead: false, lifeId: 1, respawnCount: 0, combatLevel: 20 };
    const pack: any[] = [{ id: 1351, name: 'Bronze axe', count: 1 }];
    const bank: any[] = [{ id: 946, name: 'Knife', count: 1 }];
    const tree = { id: 1276, name: 'Tree', x: grove.spot.x, z: grove.spot.z, distance: 1, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const s: any = {
        name: 'WoodYewsModalYield',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        // Mirror LiteClient.closeBotModal: queue CLOSE_MODAL synchronously without clearing dialogOpen until the next tick.
        direct: async (act: any) => {
            if (act?.type === 'closeModal') {
                closeModalCalls++;
                closePending = true;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: pos,
                inventory: pack,
                equipment: [],
                bank: { isOpen: bankOpen, items: bank },
                nearbyLocs: [tree],
                nearbyPlayers: [],
                dialog: { isOpen: dialogOpen, options: [] },
                interface: { isOpen: false },
                modalOpen: dialogOpen,
            }),
            getInventory: () => pack,
            getEquipment: () => [],
            getSkill: (name: string) =>
                name === 'Hitpoints' ? { level: 30, baseLevel: 30 } : name === 'Attack' ? { level: 20, baseLevel: 20 } : { level: 29, baseLevel: 29 },
            getSkillXp: (name: string) => (name === 'Woodcutting' || name === 'woodcutting' ? wcXp : 0),
            sendInteractLoc: async () => {
                interactCalls++;
                pack.push({ id: 1511, name: 'Logs', count: 1 });
                wcXp += 625;
                // First chop opens a level-up dialog on the same tick as the log gain.
                if (interactCalls === 1) dialogOpen = true;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeInterface: async () => {
                bankOpen = false;
                return { success: true };
            },
            depositItem: async (re: RegExp | string) => {
                for (let i = pack.length - 1; i >= 0; i--) {
                    const item = pack[i]!;
                    const match = typeof re === 'string' ? item.name === re : re.test(item.name);
                    if (!match) continue;
                    pack.splice(i, 1);
                    const row = bank.find(r => r.id === item.id);
                    if (row) row.count += item.count;
                    else bank.push({ ...item });
                    gen++;
                }
                return { success: true };
            },
        },
    };
    const cargoSpy = spyOn(cargo, 'bankCargo').mockResolvedValue();
    const walkSpy = spyOn(walking, 'walkPath').mockImplementation(async (_w: any, targets: readonly { x: number; z: number }[]) => {
        const t = targets[0];
        if (t) {
            pos.worldX = t.x;
            pos.worldZ = t.z;
        }
        return { ok: true } as any;
    });
    try {
        const cfg = normalizeGatherConfig({
            skill: 'woodcutting',
            method: 'yews',
            args: ['200', '2'],
            env: { REGION: 'draynor', TREE: 'normal', MAX_TRIPS: '1', BANK_AT: '2', CAP: '200' },
        });
        const r = await runYewsGather(s as Session, cfg, () => false);
        expect(r.ok).toBe(true);
        expect(r.summary).toMatchObject({ chops: 2, banked: 2, tree: 'normal' });
        expect(closeModalCalls).toBe(1);
        expect(interactCalls).toBe(2);
        expect(timerTicks).toBeGreaterThanOrEqual(1);
    } finally {
        clearInterval(timer);
        cargoSpy.mockRestore();
        walkSpy.mockRestore();
    }
});

// --- Lever 4 server-truth woodcutting optimizations ---
test('treeFootprintSize, isBesideTreeLoc, and treeEdgeDistance use exact Rev 289 2x2/3x3 footprints', () => {
    expect(treeFootprintSize({ name: 'Tree' })).toEqual({ width: 2, length: 2 });
    expect(treeFootprintSize({ name: 'Willow' })).toEqual({ width: 2, length: 2 });
    expect(treeFootprintSize({ name: 'Maple tree' })).toEqual({ width: 2, length: 2 });
    expect(treeFootprintSize({ name: 'Magic tree' })).toEqual({ width: 2, length: 2 });
    expect(treeFootprintSize({ name: 'Oak' })).toEqual({ width: 3, length: 3 });
    expect(treeFootprintSize({ name: 'Yew' })).toEqual({ width: 3, length: 3 });
    expect(treeFootprintSize({ id: 1278, name: 'Tree' }, { locTypeOf: () => ({ width: 3, length: 3 }) })).toEqual({ width: 3, length: 3 });

    // 3x3 Yew at (2714,3459) occupies [2714..2716, 3459..3461].
    const yew = { id: 1309, name: 'Yew', x: 2714, z: 3459 };
    expect(isBesideTreeLoc(2715, 3462, yew)).toBe(true); // North edge
    expect(isBesideTreeLoc(2717, 3461, yew)).toBe(true); // East edge
    expect(isBesideTreeLoc(2713, 3459, yew)).toBe(true); // West edge
    expect(isBesideTreeLoc(2714, 3458, yew)).toBe(true); // South edge
    expect(isBesideTreeLoc(2717, 3462, yew)).toBe(false); // NE diagonal corner
    expect(isBesideTreeLoc(2715, 3460, yew)).toBe(false); // Inside footprint

    // 2x2 Willow at (3085,3235) occupies [3085..3086, 3235..3236]:
    // Player NE at (3090,3240) is SW cheb=5 from (3085,3235), but only 4 tiles from cardinal edge (3086,3237)/(3087,3236).
    const willow = { id: 1308, name: 'Willow', x: 3085, z: 3235 };
    expect(treeEdgeDistance(3087, 3236, willow)).toBe(0);
    expect(treeEdgeDistance(3087, 3237, willow)).toBe(1);
    expect(treeEdgeDistance(3090, 3240, willow)).toBe(4);
    expect(treeEdgeDistance(3090, 3236, willow)).toBe(3);

    // 3x3 Oak at (3120,3428) occupies [3120..3122, 3428..3430]:
    // Player East at (3126,3429) is SW cheb=6, but only 3 tiles from cardinal edge (3123,3429).
    const oak = { id: 1281, name: 'Oak', x: 3120, z: 3428 };
    expect(treeEdgeDistance(3126, 3429, oak)).toBe(3);
    expect(treeEdgeDistance(3123, 3429, oak)).toBe(0);
});

test('pickWoodcutBankOption prefers Use-quickly/Bank over Use and decomposeInstantBankAmounts avoids count dialogs', () => {
    const booth = {
        name: 'Bank booth',
        optionsWithIndex: [
            { text: 'Use', opIndex: 1 },
            { text: 'Use-quickly', opIndex: 2 },
        ],
    };
    expect(pickWoodcutBankOption(booth)).toEqual({ text: 'Use-quickly', opIndex: 2 });
    const chest = {
        name: 'Bank chest',
        optionsWithIndex: [{ text: 'Use', opIndex: 1 }],
    };
    expect(pickWoodcutBankOption(chest)).toEqual({ text: 'Use', opIndex: 1 });
    expect(decomposeInstantBankAmounts(1)).toEqual([1]);
    expect(decomposeInstantBankAmounts(17)).toEqual([10, 5, 1, 1]);
    expect(decomposeInstantBankAmounts(25)).toEqual([10, 10, 5]);
    expect(decomposeInstantBankAmounts(0)).toEqual([]);
});

test('openBankBoothDirect clicks nearest booth Use-quickly directly without falling back to bot.openBank', async () => {
    let tick = 0;
    let gen = 1;
    let bankOpen = false;
    let botOpenCalls = 0;
    const locCalls: { x: number; z: number; id: number; op: number }[] = [];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: [] } : null),
        sdk: {
            getState: () => ({
                player: { worldX: 3092, worldZ: 3243, level: 0 },
                bank: { isOpen: bankOpen, items: [] },
                nearbyLocs: [
                    {
                        id: 2213,
                        name: 'Bank booth',
                        x: 3091,
                        z: 3243,
                        level: 0,
                        distance: 1,
                        reachable: true,
                        optionsWithIndex: [
                            { text: 'Use', opIndex: 1 },
                            { text: 'Use-quickly', opIndex: 2 },
                        ],
                    },
                ],
                gameMessages: [],
            }),
            sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                locCalls.push({ x, z, id, op });
                bankOpen = true;
                gen++;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                botOpenCalls++;
                return { success: true };
            },
        },
    };
    try {
        const ok = await openBankBoothDirect(s as Session, { bankTile: { x: 3092, z: 3243 }, requireObservation: true });
        expect(ok).toBe(true);
        expect(locCalls).toEqual([{ x: 3091, z: 3243, id: 2213, op: 2 }]);
        expect(botOpenCalls).toBe(0);
    } finally {
        clearInterval(timer);
    }
});

test('runEdgevilleWoodcut stays on standing oak, keeps axe in pack, skips useless tier trips, and uses fast bank', async () => {
    let tick = 0;
    let bankOpen = false;
    let gen = 1;
    let wcLevel = 15;
    let wcXp = 2500;
    let chopping = false;
    let equipCalls = 0;
    let unequipCalls = 0;
    let botInteractCalls = 0;
    let closeBankCalls = 0;
    let walkTrips = 0;
    const directLocClicks: { x: number; z: number; id: number; op: number }[] = [];
    const directBankActs: string[] = [];
    const listeners = new Set<() => void>();
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 1351, name: 'Bronze axe', count: 1, slot: 0 },
        { id: 1521, name: 'Oak logs', count: 5, slot: 1 },
    ];
    const oak1 = { id: 1281, name: 'Oak', x: 3126, z: 3437, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const oak2 = { id: 1281, name: 'Oak', x: 3131, z: 3432, level: 0, distance: 5, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const booth = {
        id: 2213,
        name: 'Bank booth',
        x: 3095,
        z: 3491,
        level: 0,
        distance: 1,
        reachable: true,
        optionsWithIndex: [
            { text: 'Use', opIndex: 1 },
            { text: 'Use-quickly', opIndex: 2 },
        ],
    };
    const state: any = {
        player: { worldX: 3094, worldZ: 3491, level: 0, hp: 52, animId: -1, isDead: false },
        bank: { isOpen: false, items: bank, noteMode: false },
        inventory: inv,
        equipment: eq,
        nearbyLocs: [booth, oak1, oak2],
        gameMessages: [],
    };
    const timer = setInterval(() => {
        tick++;
        if (chopping && state.player.worldX === 3125 && inv.length < 28 && wcLevel < 36) {
            state.player.animId = 867;
            // Auto-chain oak logs every 2 ticks while standing (crossing WC 21 and 31 mid-pack).
            if (tick % 2 === 0) {
                inv.push({ id: 1521, name: 'Oak logs', count: 1, slot: inv.length });
                wcXp += 937;
                wcLevel = Math.min(36, wcLevel + 7);
            }
        }
        for (const fn of [...listeners]) fn();
    }, 1);

    const s: any = {
        name: 'EdgeAutoChain',
        client: { executeBotAction: () => {} },
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        direct: async (act: any) => {
            if (act.type === 'bankWithdraw') {
                directBankActs.push(`w:${act.slot}:${act.amount}`);
                const row = bank.find(r => r.slot === act.slot);
                if (row && row.count > 0) {
                    const take = act.amount === -1 ? row.count : Math.min(act.amount, row.count);
                    row.count -= take;
                    if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                    inv.push({ id: row.id, name: row.name, count: take, slot: inv.length });
                    gen++;
                }
            } else if (act.type === 'bankDeposit') {
                directBankActs.push(`d:${act.slot}:${act.amount}`);
                const item = inv.find(i => i.slot === act.slot);
                if (item) {
                    const id = item.id;
                    const name = item.name;
                    let total = 0;
                    for (let i = inv.length - 1; i >= 0; i--) {
                        if (inv[i]!.id === id) {
                            total += inv[i]!.count;
                            inv.splice(i, 1);
                        }
                    }
                    const row = bank.find(r => r.id === id);
                    if (row) row.count += total;
                    else bank.push({ id, name, count: total, slot: bank.length });
                    gen++;
                }
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({ ...state, inventory: inv, equipment: eq, bank: { isOpen: bankOpen, items: bank, noteMode: false } }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getBankItems: () => bank,
            getSkill: (n: string) => ({ level: n === 'Woodcutting' ? wcLevel : n === 'Attack' ? 67 : 52, baseLevel: n === 'Woodcutting' ? wcLevel : n === 'Attack' ? 67 : 52 }),
            getSkillXp: () => wcXp,
            sendInteractLoc: async (x: number, z: number, id: number, op: number) => {
                directLocClicks.push({ x, z, id, op });
                if (id === 2213) {
                    bankOpen = true;
                    gen++;
                } else if (id === 1281) {
                    chopping = true;
                }
                return { success: true };
            },
        },
        bot: {
            dismissBlockingUI: async () => undefined,
            openBank: async () => {
                bankOpen = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                closeBankCalls++;
                bankOpen = false;
                return { success: true };
            },
            withdrawItem: async () => ({ success: false }),
            depositItem: async () => ({ success: false }),
            equipItem: async () => {
                equipCalls++;
                return { success: true };
            },
            unequipItem: async () => {
                unequipCalls++;
                return { success: true };
            },
            interactLoc: async () => {
                botInteractCalls++;
                return { success: true };
            },
        },
    };
    const spies = [
        spyOn(walking, 'sessionWalker').mockResolvedValue({} as any),
        spyOn(walking, 'walkPath').mockImplementation(async (_w, points) => {
            walkTrips++;
            bankOpen = false; // MoveClickHandler closes bank on tick 1 of walking.
            chopping = false;
            const last = points.at(-1)!;
            state.player.worldX = last.x;
            state.player.worldZ = last.z;
            return { ok: true, ticks: 1 } as any;
        }),
    ];
    try {
        const res = await runEdgevilleWoodcut(s as Session, () => false);
        expect(res.ok).toBe(true);
        expect(res.level).toBe(36);
        expect(res.gathered).toBe(3);
        expect(res.banked).toBe(3);
        // Kept axe in pack: 0 equip/unequip bank churn even at Attack 67.
        expect(equipCalls).toBe(0);
        expect(unequipCalls).toBe(0);
        // Stayed on standing oak1 with 1 direct sendInteractLoc (no bot.interactLoc, no ping-pong to oak2).
        expect(botInteractCalls).toBe(0);
        const oakClicks = directLocClicks.filter(c => c.id === 1281);
        expect(oakClicks).toHaveLength(1);
        expect(oakClicks[0]).toMatchObject({ x: 3126, z: 3437, op: 1 });
        // Only 1 round-trip (out + back = 2 walks): crossing WC 21 and 31 did not trigger useless bank trips.
        expect(walkTrips).toBe(2);
        // Direct bank booth Use-quickly + walk-closed departure (only final exit calls closeBank).
        expect(directLocClicks.filter(c => c.id === 2213 && c.op === 2)).toHaveLength(2);
        expect(closeBankCalls).toBe(1);
        expect(directBankActs.some(a => a.startsWith('w:'))).toBe(true);
        expect(directBankActs.some(a => a.startsWith('d:'))).toBe(true);
    } finally {
        for (const spy of spies) spy.mockRestore();
        clearInterval(timer);
    }
});

test('runYewsGather avoids 2-tick false bans between 4t yew rolls and skips closeModal for chatbox-only level-ups', async () => {
    let tick = 0;
    let logs = 0;
    let dialogOpen = false;
    let animId = -1;
    let interactCalls = 0;
    let closeModalCalls = 0;
    const listeners = new Set<() => void>();
    const yew1 = { id: 1309, name: 'Yew', x: 2714, z: 3459, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const yew2 = { id: 1309, name: 'Yew', x: 2705, z: 3464, level: 0, distance: 6, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const clickedTrees: string[] = [];

    const s: any = {
        name: 'YewNoFalseBan',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async (act: any) => {
            if (act.type === 'closeModal') {
                closeModalCalls++;
                dialogOpen = false;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { worldX: 2715, worldZ: 3462, level: 0, animId, isDead: false, lifeId: 1, respawnCount: 0 },
                inventory: [
                    { id: 1359, slot: 0, name: 'Rune axe', count: 1 },
                    ...Array.from({ length: logs }, (_, i) => ({ id: 1515, slot: 1 + i, name: 'Yew logs', count: 1 })),
                ],
                equipment: [],
                bank: { isOpen: false, items: [] },
                dialog: { isOpen: dialogOpen, options: [] },
                interface: { isOpen: false },
                modalOpen: false, // Real chatbox level-up has dialog.isOpen=true, modalOpen=false.
                nearbyLocs: [yew1, yew2],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => s.sdk.getState().inventory,
            getEquipment: () => [],
            getSkill: (name: string) =>
                name === 'Hitpoints' ? { level: 50, baseLevel: 50 } : { level: 70, baseLevel: 70 },
            getSkillXp: (name: string) => (/woodcutting/i.test(name) ? 737627 + logs * 175 : 0),
            sendInteractLoc: async (x: number, z: number) => {
                interactCalls++;
                clickedTrees.push(`${x},${z}`);
                dialogOpen = false; // OpLocHandler.clearPendingAction() clears chatbox dialog synchronously.
                animId = 867;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => ({ success: true }),
            closeInterface: async () => ({ success: true }),
            depositItem: async () => {
                logs = 0;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => {
        tick++;
        if (tick === 2) {
            logs = 1;
            animId = -1; // 3 consecutive idle ticks (t=2,3,4) between 4-tick Yew rolls must not ban yew1!
        } else if (tick === 5) {
            animId = 867;
            logs = 2;
            dialogOpen = true; // Pure chatbox level-up dialog (modalOpen=false).
        } else if (tick === 7) {
            logs = 3;
        }
        for (const fn of [...listeners]) fn();
    }, 1);
    const cargoSpy = spyOn(cargo, 'bankCargo').mockResolvedValue();
    const walkSpy = spyOn(walking, 'walkPath').mockResolvedValue({ ok: true } as any);
    try {
        const cfg = normalizeGatherConfig({
            skill: 'woodcutting',
            method: 'yews',
            args: ['10', '200'],
            env: { CAP: '10', BANK_AT: '200' },
        });
        const r = await runYewsGather(s as Session, cfg, () => tick >= 10);
        expect(r.ok).toBe(true);
        // Never banned yew1 despite 3 idle ticks between 4t rolls; stayed on yew1, never touched yew2.
        expect(clickedTrees.every(k => k === '2714,3459')).toBe(true);
        // Click 1 at start + click 2 after chatbox level-up dialog (0 closeModal calls needed).
        expect(interactCalls).toBe(2);
        expect(closeModalCalls).toBe(0);
    } finally {
        clearInterval(timer);
        cargoSpy.mockRestore();
        walkSpy.mockRestore();
    }
});

test('runYewsGather Draynor non-knife branch auto-chains standing oaks without re-clicking per log', async () => {
    let tick = 0;
    let logs = 0;
    let wcXp = 5000;
    let interactCalls = 0;
    const listeners = new Set<() => void>();
    const oak = { id: 1281, name: 'Oak', x: 3082, z: 3285, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const pos = { worldX: 3085, worldZ: 3285, level: 0, animId: -1, isDead: false, lifeId: 1, respawnCount: 0, combatLevel: 20 };
    const s: any = {
        name: 'DraynorOakAuto',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async () => ({ success: true }),
        sdk: {
            getState: () => ({
                player: pos,
                inventory: [
                    { id: 1359, slot: 0, name: 'Rune axe', count: 1 },
                    ...Array.from({ length: logs }, (_, i) => ({ id: 1521, slot: 1 + i, name: 'Oak logs', count: 1 })),
                ],
                equipment: [],
                bank: { isOpen: false, items: [] },
                dialog: { isOpen: false, options: [] },
                interface: { isOpen: false },
                modalOpen: false,
                nearbyLocs: [oak],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => s.sdk.getState().inventory,
            getEquipment: () => [],
            getSkill: (name: string) =>
                name === 'Hitpoints' ? { level: 30, baseLevel: 30 } : { level: 30, baseLevel: 30 },
            getSkillXp: (name: string) => (/woodcutting/i.test(name) ? wcXp : 0),
            sendInteractLoc: async () => {
                interactCalls++;
                pos.animId = 867;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => ({ success: true }),
            closeInterface: async () => ({ success: true }),
            depositItem: async () => {
                logs = 0;
                return { success: true };
            },
        },
    };
    const timer = setInterval(() => {
        tick++;
        if (interactCalls >= 1 && logs < 3 && tick % 2 === 0) {
            logs++;
            wcXp += 937;
        }
        for (const fn of [...listeners]) fn();
    }, 1);
    const cargoSpy = spyOn(cargo, 'bankCargo').mockResolvedValue();
    const walkSpy = spyOn(walking, 'walkPath').mockImplementation(async (_w: any, targets: readonly { x: number; z: number }[]) => {
        const t = targets[0];
        if (t) {
            pos.worldX = t.x;
            pos.worldZ = t.z;
        }
        return { ok: true } as any;
    });
    try {
        const cfg = normalizeGatherConfig({
            skill: 'woodcutting',
            method: 'yews',
            args: ['30', '3'],
            env: { REGION: 'draynor', TREE: 'oak', WC_KNIFE: '0', MAX_TRIPS: '1', BANK_AT: '3', CAP: '30' },
        });
        const r = await runYewsGather(s as Session, cfg, () => false);
        expect(r.ok).toBe(true);
        expect(r.summary).toMatchObject({ chops: 3, banked: 3, tree: 'oak' });
        expect(interactCalls).toBe(1);
    } finally {
        clearInterval(timer);
        cargoSpy.mockRestore();
        walkSpy.mockRestore();
    }
});

test('runDraynorOak auto-chains standing oaks when player.animId is present', async () => {
    let tick = 0;
    let open = false;
    let generation = 0;
    let xp = 1010625;
    let interactCalls = 0;
    const listeners = new Set<() => void>();
    const inv: any[] = [];
    const bank: any[] = [
        { id: 1359, name: 'Rune axe', count: 1, slot: 0 },
        { id: 315, name: 'Shrimps', count: 1, slot: 1 },
        { id: 2309, name: 'Bread', count: 1, slot: 2 },
    ];
    const oak = { id: 1281, name: 'Oak', x: 3081, z: 3291, distance: 1, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    let animId = -1;
    const timer = setInterval(() => {
        tick++;
        if (interactCalls >= 1 && inv.filter(i => i.id === 1521).reduce((n, i) => n + i.count, 0) < 3) {
            const row = inv.find(i => i.id === 1521);
            if (row) row.count++;
            else inv.push({ id: 1521, name: 'Oak logs', count: 1, slot: inv.length });
            xp += 937;
        }
        for (const fn of [...listeners]) fn();
    }, 1);
    const s: any = {
        name: 'OakAutoChain',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (open ? { generation, at: Date.now(), items: bank } : null),
        sdk: {
            getState: () => ({
                player: { worldX: 3092, worldZ: 3243, level: 0, animId, lifeId: 1, respawnCount: 0 },
                equipment: [],
                inventory: inv,
                bank: { isOpen: open, items: bank },
                nearbyLocs: [oak],
            }),
            getInventory: () => inv,
            getSkill: (n: string) => ({ level: n === 'Hitpoints' ? 11 : 99, baseLevel: n === 'Hitpoints' ? 11 : 99 }),
            getSkillXp: () => xp,
            sendInteractLoc: async () => {
                interactCalls++;
                animId = 867;
                return { success: true };
            },
        },
        bot: {
            openBank: async () => {
                open = true;
                generation++;
                return { success: true };
            },
            closeBank: async () => {
                open = false;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                item.count -= n;
                inv.push({ id: item.id, name: item.name, count: n, slot: inv.length });
                generation++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                let row = bank.find(i => i.id === item.id);
                if (!row) {
                    row = { ...item, slot: bank.length, count: 0 };
                    bank.push(row);
                }
                row.count += item.count;
                inv.splice(inv.indexOf(item), 1);
                generation++;
                return { success: true };
            },
        },
        direct: async () => ({ success: true }),
    };
    try {
        const r = await runDraynorOak(s as Session, { cap: 200, maximum: 3, prepare: true, walk: async () => true });
        expect(r.ok).toBe(true);
        expect(r.banked).toBe(3);
        // Auto-chained all 3 oak logs from a single OPLOC1 click.
        expect(interactCalls).toBe(1);
    } finally {
        clearInterval(timer);
    }
});

test('runWoodSupply consolidates startup axe check, owned knife check, and deposit into a single bank open', async () => {
    let tick = 0;
    let gen = 1;
    let open = false;
    let openCalls = 0;
    let closeCalls = 0;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const inv: any[] = [{ id: 1351, name: 'Bronze axe', count: 1, slot: 0 }];
    const bank: any[] = [
        { id: 1359, name: 'Rune axe', count: 1, slot: 0 },
        { id: 946, name: 'Knife', count: 1, slot: 1 },
    ];
    let stopped = false;
    const s: any = {
        name: 'SupplyConsolidate',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({
                player: { worldX: 3092, worldZ: 3243, level: 0, isDead: false },
                inventory: inv,
                equipment: [],
                bank: { isOpen: open, items: bank },
            }),
            getInventory: () => inv,
            getEquipment: () => [],
            getSkill: (n: string) => ({ level: n === 'Attack' ? 1 : 54, baseLevel: n === 'Attack' ? 1 : 54 }),
        },
        bot: {
            openBank: async () => {
                openCalls++;
                open = true;
                gen++;
                return { success: true };
            },
            closeBank: async () => {
                closeCalls++;
                open = false;
                // Stop right after startup banking completes (before walking to Lumbridge trees).
                stopped = true;
                return { success: true };
            },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                row.count -= n;
                if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                inv.push({ id: item.id, name: item.name, count: n, slot: inv.length });
                gen++;
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.findIndex(r => r.id === item.id);
                const [rm] = inv.splice(idx, 1);
                const row = bank.find(r => r.id === rm.id);
                if (row) row.count += rm.count;
                else bank.push({ ...rm, slot: bank.length });
                gen++;
                return { success: true };
            },
        },
    };
    try {
        await runWoodSupply(s as Session, 1, 0, 1000, undefined, () => stopped);
        expect(openCalls).toBe(1);
        expect(closeCalls).toBe(1);
        expect(inv.map(i => i.id)).toEqual([1359]);
        expect(bank.find(i => i.id === 946)?.count).toBe(1);
    } finally {
        clearInterval(timer);
    }
});

test('runWcLoop recognizes east and north cardinal perimeter tiles of a 2x2 tree for 3-tick knife reset', async () => {
    let tick = 0;
    const listeners = new Set<() => void>();
    const inv = [
        { id: 1359, slot: 0, name: 'Rune axe', count: 1, optionsWithIndex: [] },
        { id: 946, slot: 1, name: 'Knife', count: 1, optionsWithIndex: [] },
        { id: 1511, slot: 2, name: 'Logs', count: 1, optionsWithIndex: [] },
    ];
    let xp = 1000;
    let sendInteractLocCalls = 0;
    const directs: string[] = [];
    // 2x2 normal tree at (3221,3230) occupies [3221..3222, 3230..3231].
    // Standing at (3223,3231) is East cardinal edge (Manhattan distance 3 from SW origin!).
    const s: any = {
        name: 'WcLoop2x2',
        ended: new Promise(() => {}),
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        direct: async (a: any) => {
            directs.push(a.type);
            if (a.type === 'interactLoc') xp += 625;
            return { success: true };
        },
        sdk: {
            getSkill: () => ({ name: 'Woodcutting', level: 40, baseLevel: 40, experience: xp }),
            getSkillXp: () => xp,
            getInventory: () => inv,
            getEquipment: () => [],
            sendInteractLoc: async () => {
                sendInteractLocCalls++;
                return { success: true };
            },
            getState: () => ({
                player: { worldX: 3223, worldZ: 3231, level: 0 },
                inventory: inv,
                nearbyLocs: [{ id: 1276, name: 'Tree', x: 3221, z: 3230, distance: 2, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] }],
                dialog: { isOpen: false },
            }),
        },
        bot: {
            equipItem: async () => ({ success: true }),
            chopTree: async () => {
                throw Error('must not fall back to bot.chopTree on valid 2x2 east perimeter tile');
            },
            dropItem: async () => ({ success: true }),
        },
    };
    const timer = setInterval(() => {
        tick++;
        for (const l of [...listeners]) l();
    }, 1);
    try {
        const res = await runWcLoop(s as Session, () => false, 40);
        expect(res.ok).toBe(true);
        expect(sendInteractLocCalls).toBe(0);
        expect(directs).toContain('useItemOnItem');
        expect(directs).toContain('interactLoc');
    } finally {
        clearInterval(timer);
    }
});

test('runEdgevilleWoodcut sends at most one OPLOC1 per tick when a chatbox level-up dialog clears on the next server tick', async () => {
    let tick = 0;
    let gen = 1;
    let bankOpen = false;
    let wcLevel = 15;
    let wcXp = 0;
    let chopping = false;
    let dialogOpen = false;
    let clearDialogNextTick = false;
    let clicksOnSameTick = 0;
    let maxClicksPerTick = 0;
    let lastClickTick = -1;
    let totalOakClicks = 0;
    const pos = { worldX: 3094, worldZ: 3491, level: 0, hp: 52, isDead: false, animId: -1 };
    const inv: any[] = [];
    const bank: any[] = [
        { slot: 0, id: 1351, name: 'Bronze axe', count: 1 },
        { slot: 1, id: 1521, name: 'Oak logs', count: 5 },
    ];
    const oak = { id: 1281, name: 'Oak', x: 3126, z: 3437, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] };
    const booth = {
        id: 2213,
        name: 'Bank booth',
        x: 3095,
        z: 3491,
        distance: 1,
        reachable: true,
        optionsWithIndex: [
            { text: 'Use', opIndex: 1 },
            { text: 'Use-quickly', opIndex: 2 },
        ],
    };
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        if (clearDialogNextTick) {
            clearDialogNextTick = false;
            dialogOpen = false;
        }
        if (chopping && !dialogOpen && inv.length < 28 && wcLevel < 36) {
            pos.animId = 879;
            inv.push({ id: 1521, name: 'Oak logs', count: 1, slot: inv.length });
            wcXp += 937;
            wcLevel = Math.min(36, wcLevel + 7);
            // Mirror server chatbox level-up: dialog.isOpen=true, modalOpen=false, and p_oploc(3) stops auto-chaining.
            dialogOpen = true;
            chopping = false;
        }
        for (const fn of [...listeners]) fn();
    }, 1);

    const s: any = {
        name: 'EdgeChatboxLevelUp',
        client: { executeBotAction: () => {} },
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        bankObservation: () => (bankOpen ? { generation: gen, items: bank } : null),
        direct: async (act: any) => {
            if (act.type === 'bankWithdraw') {
                const row = bank.find(r => r.slot === act.slot);
                if (row && row.count > 0) {
                    row.count -= 1;
                    if (row.count <= 0) bank.splice(bank.indexOf(row), 1);
                    inv.push({ id: row.id, name: row.name, count: 1, slot: inv.length });
                    gen++;
                }
            } else if (act.type === 'bankDeposit') {
                const item = inv.find(i => i.slot === act.slot);
                if (item) {
                    const id = item.id;
                    const name = item.name;
                    let total = 0;
                    for (let i = inv.length - 1; i >= 0; i--) {
                        if (inv[i]!.id === id) {
                            total += inv[i]!.count;
                            inv.splice(i, 1);
                        }
                    }
                    const row = bank.find(r => r.id === id);
                    if (row) row.count += total;
                    else bank.push({ slot: bank.length, id, name, count: total });
                    gen++;
                }
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: pos,
                inventory: inv,
                equipment: [],
                bank: { isOpen: bankOpen, items: bank },
                nearbyLocs: pos.worldZ > 3480 ? [booth] : [oak],
                dialog: { isOpen: dialogOpen, options: [] },
                modalOpen: false,
            }),
            getInventory: () => inv,
            getEquipment: () => [],
            getSkill: (name: string) => (name === 'Woodcutting' ? { level: wcLevel, baseLevel: wcLevel } : { level: 52, baseLevel: 52 }),
            getSkillXp: (name: string) => (name === 'Woodcutting' ? wcXp : 0),
            sendInteractLoc: async (_x: number, _z: number, locId: number) => {
                if (locId === 2213) {
                    bankOpen = true;
                    gen++;
                    return { success: true };
                }
                totalOakClicks++;
                if (tick === lastClickTick) clicksOnSameTick++;
                else {
                    lastClickTick = tick;
                    clicksOnSameTick = 1;
                }
                maxClicksPerTick = Math.max(maxClicksPerTick, clicksOnSameTick);
                // Server clears dialog on the NEXT tick, not synchronously on the click tick.
                if (dialogOpen) clearDialogNextTick = true;
                chopping = true;
                pos.animId = 879;
                return { success: true };
            },
        },
        bot: {
            dismissBlockingUI: async () => ({ success: true }),
            openBank: async () => ({ success: false }),
            closeBank: async () => ({ success: true }),
            withdrawItem: async () => ({ success: false }),
            depositItem: async () => ({ success: false }),
        },
    };

    const walkSpy = spyOn(walking, 'walkPath').mockImplementation(async (_w: any, targets: readonly { x: number; z: number }[]) => {
        bankOpen = false;
        const t = targets.at(-1);
        if (t) {
            pos.worldX = t.x;
            pos.worldZ = t.z;
        }
        return { ok: true } as any;
    });
    try {
        const res = await runEdgevilleWoodcut(s as Session, () => false);
        expect(res.ok).toBe(true);
        expect(res.level).toBe(36);
        expect(maxClicksPerTick).toBe(1);
        expect(totalOakClicks).toBe(3);
    } finally {
        clearInterval(timer);
        walkSpy.mockRestore();
    }
});

test('openBankBoothDirect prefers northernmost Draynor booth near the north entrance when approaching from the west trees', async () => {
    let clickedZ = -1;
    let tick = 0;
    let bankOpen = false;
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const fn of [...listeners]) fn();
    }, 1);
    const booths = [
        { id: 2213, name: 'Bank booth', x: 3091, z: 3242, level: 0, distance: 6, reachable: true, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
        { id: 2213, name: 'Bank booth', x: 3091, z: 3245, level: 0, distance: 8, reachable: true, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 2 }] },
    ];
    const s: any = {
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        sdk: {
            getState: () => ({
                player: { worldX: 3085, worldZ: 3237, level: 0 },
                bank: { isOpen: bankOpen, items: [] },
                nearbyLocs: booths,
                nearbyNpcs: [],
                gameMessages: [],
            }),
            sendInteractLoc: async (_x: number, z: number) => {
                clickedZ = z;
                bankOpen = true;
                return { success: true };
            },
        },
    };
    try {
        const ok = await openBankBoothDirect(s, { bankTile: { x: 3092, z: 3243, level: 0 }, maxDist: 14, timeoutTicks: 5 });
        expect(ok).toBe(true);
        expect(clickedZ).toBe(3245);
    } finally {
        clearInterval(timer);
    }
});
