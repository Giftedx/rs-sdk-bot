import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PathDeps, PathResult } from '../../core/src/walk';
import { barcrawlTeleportOrder } from '../../../scripts/generated/quest-barcrawl';

const sweep = () => import('../src/quest/sweep');

test('a gather added after the preset uses banked and worn tools without buying bronze', async () => {
    const { ownedGatherTools, toolPlan } = await import('../src/quest/sweep-plan');
    const tools = [{ id: 1265, count: 1 }, { id: 1351, count: 1 }, { id: 1925, count: 2 }];
    const bank = [{ id: 1275, count: 1 }, { id: 1267, count: 1 }, { id: 1359, count: 0 }, tools[2]!];
    const worn = [{ id: 1355, count: 1 }];
    const owned = [...bank, ...worn];
    const selected = ownedGatherTools(tools, owned, 41, 41, 'doric');
    expect(selected.map(t => t.id)).toEqual([1275, 1355, 1925]);
    const plan = toolPlan(selected, new Map(), [], worn, bank, []);
    expect(plan.missing).toEqual([]);
    expect(plan.withdraw).toEqual([bank[0]!, bank[3]!]);
    expect(ownedGatherTools(tools, owned, 1, 1, 'doric').map(t => t.id)).toEqual([1267, 1351, 1925]);
    expect(ownedGatherTools(tools, owned, 41, 41, 'zanaris')[1]).toEqual(tools[1]!);
    expect(ownedGatherTools(tools, [], 99, 99, 'doric')).toEqual(tools);
});

test('Elena approach preserves a guild timeout for offline preparation', async () => {
    const { enterElenaHouse } = await import('../src/quest/sweep-travel');
    const s = {sdk:{getState:()=>({player:{worldX:2595,worldZ:3088,level:1}})}} as unknown as Parameters<typeof enterElenaHouse>[0];
    const r = await enterElenaHouse(s, {approach:async()=>({ok:false,detail:'route-service timeout (2000 ms)'})});
    expect(r.detail).toContain('route-service timeout');
});

test('a cold Grand Tree approach checks both gate landings before the final walk', async () => {
    const { enterStronghold } = await import('../src/quest/sweep-travel');
    let p = { x:2655, z:3283, level:0 };
    const io = { pos: () => p, travel: async (to: typeof p) => { p = to; return { ok:true }; }, gate: async () => {} };
    expect((await enterStronghold(io)).ok).toBe(false);
    expect(p).toEqual({x:2461, z:3382, level:0});
    expect((await enterStronghold({ ...io, gate: async () => { p.z = 3385; } })).ok).toBe(true);
});

test('Lathas starts cross the closed upstairs door even within walk tolerance', async () => {
    const { reachStart } = await import('../src/quest/sweep-travel');
    const state = { player: { worldX: 2574, worldZ: 3292, level: 1 }, nearbyLocs: [{ id: 1536, x: 2575, z: 3293 }] };
    const steps: string[] = [];
    const s = {
        sdk: { getState: () => state },
        bot: { openDoor: () => { steps.push('open'); state.nearbyLocs = []; } },
        direct: ({ x, z }: { x: number; z: number }) => {
            steps.push('enter');
            state.player = { worldX: x, worldZ: z, level: 1 };
        },
    } as unknown as Parameters<typeof reachStart>[0];
    const start = { x: 2577, z: 3292, level: 1 };
    await reachStart(s, {} as never, start, 'regicide');
    await reachStart(s, {} as never, start, 'upass');
    expect(steps).toEqual(['open', 'enter']);
});

test('Lost City sources the disposable bronze axe when Tai Bwo Wannai leaves only mithril', async () => {
    const { withOwnedAxe } = await import('../src/quest/sweep-plan');
    const tools = new Map([[946, 1], [1351, 1]]);
    const stock = [{ id: 1355, count: 1 }];
    expect(withOwnedAxe(tools, stock, 99, 'zanaris')).toEqual(tools);
    expect(withOwnedAxe(tools, stock, 99, 'viking')).toEqual(new Map([[946, 1], [1355, 1]]));
    expect(withOwnedAxe(new Map([[946, 1]]), stock, 99, 'zanaris')).toEqual(new Map([[946, 1]]));
});

test('the telescope needs a fresh view after a missed constellation prompt and never repeats a completed reward', async () => {
    const { awaitConstellation } = await import('../src/quest/helpers');
    let views = 1, ready = false, done = false;
    const seen: number[] = [];
    const run = () => awaitConstellation({
        views: () => views, ready: () => ready, rewarded: () => done,
        answer: async () => { done = true; },
        look: async before => { seen.push(before); views++; },
        waitForChoice: async () => { ready = views === 3; },
    });
    expect(await run()).toBe(true);
    expect(seen).toEqual([1, 2]);
    expect(done).toBe(true);
    ready = false;
    expect(await run()).toBe(true);
    expect(seen).toEqual([1, 2]);
    done = false;
    expect(await run()).toBe(false);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
});

test('an interrupted constellation answer retries but an XP reward before the completion message stops retries', async () => {
    const { awaitConstellation } = await import('../src/quest/helpers');
    let views = 0, open = false, answers = 0;
    const result = await awaitConstellation({
        views: () => views, ready: () => open, rewarded: () => answers === 2,
        look: async () => { views++; },
        waitForChoice: async () => { open = true; },
        answer: async () => { open = false; answers++; },
    });
    expect(result).toBe(true);
    expect(views).toBe(2);
    expect(answers).toBe(2);
});

test('the Ardougne bar trip crosses the south gate and returns via the actual staircase', async () => {
    const { barmanGateEntry, westBarExit } = await import('../src/quest/sweep-travel');
    const bank = { x: 2615, z: 3332, level: 0 };
    for (const bar of [{ x: 2482, z: 3487, level: 1 }, { x: 2482, z: 3489, level: 1 }, { x: 2417, z: 3498, level: 1 }]) {
        expect(barmanGateEntry(bank, bar)).toBe(true);
        expect(barmanGateEntry({ x: 2461, z: 3385, level: 0 }, bar)).toBe(false);
        expect(barmanGateEntry(bank, { ...bar, level: 0 })).toBe(false);
    }
    const baker = { x: 2654, z: 3311, level: 0 };
    const west = { x: 2417, z: 3496, level: 1 };
    expect(westBarExit(west, baker)).toBe('stairs');
    expect(westBarExit({ x: 2419, z: 3491, level: 0 }, baker)).toBe('gate');
    expect(westBarExit({ x: 2489, z: 3521, level: 0 }, baker)).toBeUndefined();
    expect(westBarExit({ x: 2482, z: 3489, level: 1 }, baker)).toBeUndefined();
    expect(westBarExit(west, { x: 2466, z: 3494, level: 1 })).toBeUndefined();
    expect(westBarExit(west, { x: 2419, z: 3491, level: 0 })).toBeUndefined();
});

test('Hudo to chisel and a resumed trunk landing require a verified exit', async () => {
    const { treeExitFor } = await import('../src/quest/sweep-travel');
    const hudo = {x:2449,z:3508,level:1};
    const chisel = {x:2683,z:3318,level:0};
    expect(treeExitFor(hudo, chisel)).toBe(true);
    expect(treeExitFor({x:2467,z:3493,level:0}, chisel)).toBe(true);
    expect(treeExitFor({x:2466,z:3491,level:0}, chisel)).toBe(false);
    expect(treeExitFor(hudo, {x:2466,z:3494,level:1})).toBe(false);
    expect(treeExitFor(hudo, {x:2466,z:3495,level:0})).toBe(false);
});

test('resume one-stock berries in the shop then use the north aisle for a bank leg', async () => {
    const { wydinBeforeBank } = await import('../src/quest/sweep-plan');
    const { leaveWydin } = await import('../src/quest/sweep-travel');
    const tile = { x:3013, z:3204, level:0 };
    const shop = { buys:[{ id:1951, count:2, name:'Redberries', npcId:557, npc:'Wydin', tile }], coins:213 };
    const pack = [{ id:995, count:9178 }];
    expect(wydinBeforeBank(tile, pack, shop)).toBe(true);
    expect(wydinBeforeBank(tile, [], shop)).toBe(false);
    expect(wydinBeforeBank({...tile,x:3011}, pack, shop)).toBe(false);
    const player = { worldX:3011, worldZ:3209, level:0 };
    const calls: number[] = [];
    const nearbyLocs = [{x:3012,z:3204,id:2069},{x:3013,z:3210,id:1530,optionsWithIndex:[{text:'Open'}]}];
    const s = {
        sdk:{getState:()=>({player,nearbyLocs})},
        bot:{ interactLoc:()=>{calls.push(2069); player.worldX=3012; player.worldZ=3204;},
            openDoor:()=>{calls.push(1530); nearbyLocs.pop();} },
        direct:({x,z}:{x:number;z:number})=>{calls.push(z); player.worldX=x; player.worldZ=z;},
    } as unknown as Parameters<typeof leaveWydin>[0];
    expect((await leaveWydin(s,tile)).ok).toBe(true);
    expect(calls).toEqual([]);
    expect((await leaveWydin(s,{x:3092,z:3243,level:0})).ok).toBe(true);
    expect(calls).toEqual([2069,3209,1530,3211]);
});

test('the Pirate’s Treasure return leg clears both shop doors after the flour trade or a resume', async () => {
    const { wydinRoom } = await import('../src/quest/sweep-plan');
    expect(wydinRoom(3011, 3209)).toBe('storeroom');
    expect(wydinRoom(3011, 3204)).toBe('storeroom');
    expect(wydinRoom(3012, 3204)).toBe('shop');
    expect(wydinRoom(3013, 3210)).toBe('shop');
    expect(wydinRoom(3013, 3211)).toBeUndefined();
    expect(wydinRoom(3053, 3250)).toBeUndefined();
    expect(wydinRoom(3008, 3204)).toBeUndefined();
});

test('Mortton uses serum when the shopkeeper changes form on the way back from Ulsquire', async () => {
    const { morttonNpcOption } = await import('../src/quest/sweep-plan');
    for (const requested of [1, 3, 4] as const) {
        const forms = ['Razmire Keelgan', 'Afflicted(Razmire)', 'Razmire Keelgan'];
        expect(forms.map(name => morttonNpcOption(name, requested, true))).toEqual([requested, 1, requested]);
        // Another player's serum shows the healed form to all, but he talks nonsense to a player with no cure of their own.
        expect(forms.map(name => morttonNpcOption(name, requested, false))).toEqual([null, null, null]);
    }
    expect(morttonNpcOption('Afflicted(Ulsquire)', 1, false)).toBeNull();
    expect(morttonNpcOption('Ulsquire Shauncy', 1, true)).toBe(1);
});

test('Mortton knows the nonsense talk and counts only the kills that the server counts', async () => {
    const { MORTTON_AFFLICTED_TALK, MORTTON_SHADE_COUNTED, morttonShadesToKill } = await import('../src/quest/sweep-plan');
    // Live FastHaggis, plan-59: both pages came while Razmire stood in his healed form for another player.
    for (const page of ['Afflicted(Razmire)', "@dbl@~ This person doesn't make any sense at all. ~"]) expect(MORTTON_AFFLICTED_TALK.test(page)).toBe(true);
    for (const page of ['Razmire Keelgan', "Ah, it's you, how's it going?"]) expect(MORTTON_AFFLICTED_TALK.test(page)).toBe(false);
    for (const m of ["That's one Shade!", "That's two Shades!", "That's all five Shades!"]) expect(MORTTON_SHADE_COUNTED.test(m)).toBe(true);
    expect(MORTTON_SHADE_COUNTED.test("That's one Ghast, 2 more to kill.")).toBe(false);
    expect([5, 10, 15, 20, 25, 35, 40, 45].map(stage => morttonShadesToKill(stage, 0))).toEqual([5, 5, 5, 4, 3, 1, 0, 0]);
    expect(morttonShadesToKill(15, 2)).toBe(3);
});

test('Ulsquire wants to see a shade remains at 45, so an account without one kills a shade first', async () => {
    const { morttonRemainsShort } = await import('../src/quest/sweep-plan');
    expect(morttonRemainsShort(45, 0)).toBe(true);
    expect([1, 3].map(held => morttonRemainsShort(45, held))).toEqual([false, false]);
    expect([15, 40, 47, 50, 75].map(stage => morttonRemainsShort(stage, 0))).toEqual([false, false, false, false, false]);
    // Without a remains his talk ends before the temple (ulsquire_shauncy.rs2).
    const talk = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts/quests/quest_mortton/scripts/ulsquire_shauncy.rs2'), 'utf8');
    expect(talk).toMatch(/%morttonquest = \^mortton_shades_to_razmire\) \{[\s\S]{0,200}if\(inv_total\(inv, shade_bones1\) < 1\) \{[\s\S]{0,600}return;/);
});

test('Mortton takes a near Loar Shadow before the shades that another player woke at the temple', async () => {
    const { morttonShadeTarget } = await import('../src/quest/sweep-plan');
    const n = (index: number, name: string, distance: number, target = -1, hp: number | undefined = undefined) => ({ index, name, distance, target, hp, reachable: true });
    const pick = (...npcs: ReturnType<typeof n>[]) => morttonShadeTarget(npcs, x => x.target === 352, x => x.target >= 0 && x.target !== 352)?.index;
    expect(pick(n(1, 'Loar Shade', 1), n(2, 'Loar Shadow', 9))).toBe(2);
    expect(pick(n(1, 'Loar Shade', 1), n(2, 'Loar Shadow', 20))).toBe(1);
    expect(pick(n(1, 'Loar Shade', 4, 352), n(2, 'Loar Shadow', 1))).toBe(1);
    expect(pick(n(1, 'Loar Shade', 1, 198), n(2, 'Loar Shade', 5))).toBe(2);
    expect(pick(n(1, 'Loar Shade', 1, 198), n(2, 'Loar Shadow', 1, -1, 0))).toBeUndefined();
});

test('Mortton leaves a shadow that walks into a house, and stays on a shade that fights the player', async () => {
    const { morttonShadeLost } = await import('../src/quest/sweep-plan');
    const lost = (n: { hp?: number; reachable?: boolean; target?: number } | undefined) => morttonShadeLost(n, x => x.target === 352);
    expect(lost({ reachable: true })).toBe(false);
    // Whole route 51795641525, seed 7: the shadow stood behind the wall at 3475,3287 and the attack waited 25 ticks.
    expect(lost({ reachable: false })).toBe(true);
    expect(lost({ reachable: false, target: 352 })).toBe(false);
    expect(lost({ reachable: true, hp: 0 })).toBe(true);
    expect(lost(undefined)).toBe(true);
});

test('the temple handoff buys only the missing Myreque planks with known stock, room and coins', async () => {
    const { razmirePlanks } = await import('../src/quest/sweep-plan');
    const coins = { id: 995, count: 900 }, plank = { id: 960, count: 1 };
    expect(razmirePlanks(false, [coins], [])).toBe(6);
    expect(razmirePlanks(false, [plank, coins], [plank])).toBe(4);
    expect(razmirePlanks(false, [coins], null)).toBe(0);
    expect(razmirePlanks(true, [coins], [])).toBe(0);
    expect(razmirePlanks(false, [], [])).toBe(0);
    expect(razmirePlanks(false, [coins, ...Array(22).fill({id: 299, count:1})], [])).toBe(0);
});

test('three blossoms get three free slots: a spare item goes first, then food', async () => {
    const { bloomDropSlot } = await import('../src/quest/prep-utils');
    // Hosted run 51636323746: 26 slots held left two for the blossoms, and the pouch takes only three at once.
    const pack = (n: number, ...last: { id: number; name?: string }[]) => [...Array(n - last.length).fill({ id: 1 }), ...last].map((i, slot) => ({ ...i, slot }));
    expect(bloomDropSlot(pack(26, { id: 385, name: 'Shark' }), 0)).toBe(25);
    expect(bloomDropSlot(pack(26, { id: 385, name: 'Shark' }), 1)).toBeUndefined();
    expect(bloomDropSlot(pack(25, { id: 385, name: 'Shark' }), 0)).toBeUndefined();
    expect(bloomDropSlot(pack(27, { id: 385, name: 'Shark' }, { id: 2959 }), 0, [2959])).toBe(26);
    expect(bloomDropSlot(pack(27), 0)).toBeUndefined();
});

test('the rum handoff uses freed banana slots only for the next Murder Mystery flour shortfall', async () => {
    const { wydinFlour } = await import('../src/quest/sweep-plan');
    const rum = { id: 431, count: 1 }, coins = { id: 995, count: 90 }, flour = { id: 1933, count: 1 };
    const pack = [rum, coins];
    expect(wydinFlour('murder', pack, [])).toBe(3);
    expect(wydinFlour('murder', [...pack, flour], [flour])).toBe(1);
    expect(wydinFlour('murder', pack, [{ ...flour, count: 3 }])).toBe(0);
    expect(wydinFlour('murder', pack, null)).toBe(0);
    expect(wydinFlour('murder', [coins], [])).toBe(0);
    expect(wydinFlour('murder', [rum, { ...coins, count: 89 }], [])).toBe(0);
    expect(wydinFlour('murder', [...pack, ...Array(20).fill({ id: 1963, count: 1 })], [])).toBe(0);
    expect(wydinFlour('gobdip', pack, [])).toBe(0);
});

test('a missing Shilo rope uses Ned if shops cannot supply it, avoiding the Fishing Platform', async () => {
    const { questGatherPlan } = await sweep();
    const p = questGatherPlan('zombiequeen', [{ id: 954, count: 1 }], { x: 2655, z: 3283, level: 0 }, () => Infinity);
    expect(p.gathers).toEqual([{ id: 954, how: 'npc', count: 1 }]);
    expect(p.coins).toBe(15);
});

test('Merlin uses only the local baker with spare coins and a bread spawn fallback', async () => {
    const { merlinBaker } = await sweep();
    const at = { x: 2615, z: 3332, level: 0 };
    const loaf = { id: 2309, count: 1, npcId: 571, npc: 'Baker', name: 'Bread', tile: { x: 2654, z: 3311, level: 0 } };
    const spawns = [{ id: 2309, count: 1, how: 'spawn' as const }];
    expect(merlinBaker('merlin', at, spawns, loaf, 200)).toMatchObject({ atLeast: 0, alts: [] });
    expect(merlinBaker('merlin', at, spawns, loaf, 60)).toBeUndefined();
    expect(merlinBaker('merlin', at, [], loaf, 200)).toBeUndefined();
    expect(merlinBaker('merlin', { ...at, x: 3000 }, spawns, loaf, 200)).toBeUndefined();
    expect(merlinBaker('death', at, spawns, loaf, 200)).toBeUndefined();
});

test('Goblin Diplomacy collects woad before the dye visit and keeps each recipe in order', async () => {
    const { questGatherPlan } = await sweep();
    const plan = questGatherPlan('gobdip', [1769, 1767].map(id => ({ id, count: 1 })),
        { x: 2655, z: 3283, level: 0 }, id => id === 1951 ? 0 : Infinity);
    expect(plan.gathers.map(g => g.id)).toEqual([1957, 1793, 1763, 1765, 1769, 1767]);
});

test('Scorpion Catcher buys the missing cure on the island before banking only with space and return fare', async () => {
    const { scorpionShopBeforeBank, JIMINUA, BOAT_FARES } = await sweep();
    const at = { x: 2792, z: 3183, level: 0 };
    const buy = { id: 175, count: 1, npc: 'Jiminua', npcId: 560, name: 'Antipoison(3)', tile: JIMINUA };
    const shop = { buys: [buy], coins: 964 };
    const pack = [{ id: 995, count: shop.coins + BOAT_FARES }];
    expect(scorpionShopBeforeBank('scorpion', at, pack, shop)).toBe(true);
    expect(scorpionShopBeforeBank('scorpion', at, [{ id: 995, count: shop.coins + BOAT_FARES - 1 }], shop)).toBe(false);
    expect(scorpionShopBeforeBank('scorpion', at, [...pack, ...Array(27).fill({ id: 373, count: 1 })], shop)).toBe(false);
    expect(scorpionShopBeforeBank('scorpion', { x: 2655, z: 3283, level: 0 }, pack, shop)).toBe(false);
    expect(scorpionShopBeforeBank('scorpion', at, pack, { buys: [], coins: 0 })).toBe(false);
    expect(scorpionShopBeforeBank('scorpion', at, pack, { ...shop, buys: [buy, buy] })).toBe(false);
    expect(scorpionShopBeforeBank('crest', at, pack, shop)).toBe(false);
});

test('a corridor try the client rejected in place ends the corridor; a try that moved first gets another', async () => {
    const { walkCorridor } = await sweep();
    const rejected = 'no progress: walk rejected 3 times start=2496,3489,0 at=2496,3489,0 target=2490,3495';
    let n = 0;
    const still = (async () => {
        n++;
        return { ok: false, next: 0, detail: rejected } as PathResult;
    }) as unknown as typeof import('../../core/src/walk').walkPath;
    const at = { x: 2496, z: 3489, level: 0 };
    const r = await walkCorridor({ pos: () => at } as unknown as PathDeps, [[2466, 3495, 2]], still);
    expect(n).toBe(1);
    expect(r.ok).toBe(false);
    // The toll gate: the first try walked from Shantay to 3268,3227 before the rejection, and the second got through.
    let pos = { x: 3304, z: 3124, level: 0 };
    const calls: number[] = [];
    const moved = (async () => {
        calls.push(calls.length);
        if (calls.length === 1) {
            pos = { x: 3268, z: 3227, level: 0 };
            return { ok: false, next: 0, detail: 'no progress: walk rejected 3 times' } as PathResult;
        }
        pos = { x: 3222, z: 3218, level: 0 };
        return { ok: true, next: 1 } as PathResult;
    }) as unknown as typeof import('../../core/src/walk').walkPath;
    const r2 = await walkCorridor({ pos: () => pos } as unknown as PathDeps, [[3222, 3218, 2]], moved);
    expect(calls.length).toBe(2);
    expect(r2.ok).toBe(true);
});

test('a strict sweep buys at a shop it already visits when the shop config stocks the item: the Tourist Trap hammer at Shantay', async () => {
    const { gatherSeller, visitedShopSeller } = await sweep();
    const { gatherPlan } = await import('../../core/src/gather');
    const env = { QUEST_SWEEP_STRICT_SOURCES: '1' };
    const at = { x: 3092, z: 3243, level: 0 };
    const shops = (id: number) => (({ 1823: ['Shantay Pass Shop'], 2347: ['Shantay Pass Shop', 'General Store'] }) as Record<number, string[]>)[id] ?? [];
    const seller = (id: number) => (id === 1823 || id === 2347 ? 220 : Infinity);
    const spawns = (id: number) => (id === 2347 ? [{ x: 2975, z: 3368, level: 0 }] : []);
    const missing = [{ id: 1823, count: 2 }, { id: 2347, count: 1 }];
    const first = gatherPlan(missing, at, spawns, gatherSeller(seller, env), () => []);
    expect(first.gathers).toEqual([{ id: 2347, count: 1, how: 'spawn' }]);
    const shared = visitedShopSeller(first.still, shops, seller);
    const second = gatherPlan(missing, at, spawns, gatherSeller(shared, env), () => []);
    expect(second.gathers).toEqual([]);
    expect(second.still).toEqual(missing);
    // The account's own opens show the shelf empty: the spawn wins again.
    expect(gatherPlan(missing, at, spawns, gatherSeller(shared, env, () => 0, (id) => id === 2347), () => []).gathers).toEqual([{ id: 2347, count: 1, how: 'spawn' }]);
    // A seller at the quest start counts as visited.
    expect(visitedShopSeller([], shops, seller, (id) => id === 2347)(2347)).toBe(0);
    expect(visitedShopSeller([], shops, seller)(2347)).toBe(220);
});

test('a tool the quest also needs is one item, not two: the Elemental Workshop knife and pickaxe', async () => {
    const { toolPlan } = await sweep();
    const need = new Map([[946, 1], [1265, 1]]);
    // The quest withdraws the bank's knife and pickaxe; the mining gather's knife and pickaxe are those same items.
    const bank = [{ id: 946, count: 1 }, { id: 1265, count: 1 }, { id: 556, count: 50 }];
    const questWithdraw = [{ id: 946, count: 1 }, { id: 1265, count: 1 }];
    expect(toolPlan([{ id: 946, count: 1 }, { id: 1265, count: 1 }], need, [], [], bank, questWithdraw)).toEqual({ withdraw: [], missing: [] });
    // Runes are spent: the casts' runes add to the quest's.
    expect(toolPlan([{ id: 556, count: 20 }], new Map([[556, 3]]), [], [], bank, [{ id: 556, count: 3 }])).toEqual({ withdraw: [{ id: 556, count: 20 }], missing: [] });
});

test('the shop tour takes the order with the least travel to the quest start: Death Plateau from Ardougne', async () => {
    const { nextBuyIndex, requeueBuy } = await sweep();
    const baker = { x: 2671, z: 3309, level: 0 };
    const tostig = { x: 2906, z: 3537, level: 0 };
    const blurberry = { x: 2483, z: 3486, level: 0 };
    const sigmund = { x: 2641, z: 3680, level: 0 };
    const start = { x: 2896, z: 3529, level: 0 };
    // Stronghold, Rellekka, Burthorpe: 188 + 194 + 265 + 10; Rellekka first is 371 + 194 + 423 + 10.
    expect(nextBuyIndex(baker, [tostig, sigmund, blurberry], start)).toBe(2);
    expect(nextBuyIndex(baker, [tostig], start)).toBe(0);
    const bread = { id: 2309, count: 10, name: 'Bread', npcId: 571, npc: 'Baker', tile: { x: 2654, z: 3311, level: 0 }, atLeast: 9 };
    const rest = requeueBuy(bread, { npc: 'Sigmund The Merchant', npcId: 1282, tile: sigmund }, [{ npc: 'Jiminua', npcId: 560, tile: { x: 2767, z: 3122, level: 0 } }], 1);
    expect(rest).toEqual({ id: 2309, count: 9, name: 'Bread', npcId: 1282, npc: 'Sigmund The Merchant', tile: sigmund, alts: [{ npc: 'Jiminua', npcId: 560, tile: { x: 2767, z: 3122, level: 0 } }], atLeast: 8 });
});

test('the next row quest buys at a seller on the current route: antipoison at Jiminua during Tribal Totem, flour at Wydin during Pirate\'s Treasure', async () => {
    const { prestageRouteBuys } = await sweep();
    const item = (id: number) => ({ 175: { name: 'Antipoison(3)', cost: 288 }, 1933: { name: 'Pot of flour', cost: 10 } })[id as 175 | 1933];
    const jiminua = { npc: 'Jiminua', npcId: 560, tile: { x: 2767, z: 3122, level: 0 } };
    const wydin = { npc: 'Wydin', npcId: 557, tile: { x: 3014, z: 3204, level: 0 } };
    const sellers = (id: number) => (id === 175 ? [jiminua] : id === 1933 ? [wydin] : []);
    const base = { buys: [], currentNeed: new Map<number, number>(), pack: [], bank: [], freeSlots: 20, coins: 5000, sellers, item };
    const totem = prestageRouteBuys({ ...base, currentQuest: 'totem', next: 'scorpion', start: { x: 2791, z: 3183, level: 0 } });
    expect(totem.buys.map((b) => [b.id, b.count, b.npc])).toEqual([[175, 1, 'Jiminua']]);
    expect(totem.extraCoins).toBe(864);
    const hunt = prestageRouteBuys({ ...base, currentQuest: 'hunt', next: 'murder', start: { x: 3052, z: 3251, level: 0 } });
    expect(hunt.buys.map((b) => [b.id, b.count, b.npc])).toEqual([[1933, 3, 'Wydin']]);
    // No room beyond the spare slots, an owned item, or a seller off the route: no buy.
    expect(prestageRouteBuys({ ...base, freeSlots: 6, currentQuest: 'hunt', next: 'murder', start: { x: 3052, z: 3251, level: 0 } }).buys).toEqual([]);
    expect(prestageRouteBuys({ ...base, bank: [{ id: 175, count: 1 }], currentQuest: 'totem', next: 'scorpion', start: { x: 2791, z: 3183, level: 0 } }).buys).toEqual([]);
    expect(prestageRouteBuys({ ...base, currentQuest: 'totem', next: 'scorpion', start: { x: 2618, z: 3332, level: 0 } }).buys).toEqual([]);
});

test('the bank pass takes the next row quest\'s kit when the slots allow: Nature Spirit\'s sickle', async () => {
    const { prestageBankHubItems, upcomingQuestNeeds } = await sweep();
    const kit = [...upcomingQuestNeeds('druidspirit', [], [])].filter(([id]) => id !== 995);
    expect(kit.length).toBeGreaterThan(0);
    const bank = kit.map(([id, count]) => ({ id, count }));
    const taken = prestageBankHubItems('priest', ['druidspirit'], { x: 3243, z: 3206, level: 0 }, [], bank, [], 12);
    expect(taken).toEqual(bank);
    // Too few free slots: nothing.
    expect(prestageBankHubItems('priest', ['druidspirit'], { x: 3243, z: 3206, level: 0 }, [], bank, [], 5)).toEqual([]);
});

test('Tribal Totem takes the coins of the Agility potion step from its own bank stop', async () => {
    const { prestageBankHubItems } = await sweep();
    const bank = [{ id: 995, count: 3_380 }, { id: 303, count: 1 }], at = { x: 2443, z: 3425, level: 1 };
    const coins = (pack: { id: number; count: number }[], rows = bank) =>
        prestageBankHubItems('totem', ['tbwt', 'misc'], at, pack, rows, pack.length ? [] : [{ id: 995, count: 90 }], 12).filter(i => i.id === 995);
    // 90 for the quest and 600 for the potion step, which refuses the way around Karamja below 320.
    expect(coins([])).toEqual([{ id: 995, count: 600 }]);
    expect(coins([{ id: 995, count: 3_000 }])).toEqual([]);
    // An owned potion needs no arena.
    expect(coins([], [...bank, { id: 3032, count: 1 }])).toEqual([]);
});

test('Tai Bwo Wannai Trio brings the Camelot runes for Throne of Miscellania, and its bow is the gift there', async () => {
    const { prestageBankHubItems, wornStacksToPack } = await sweep();
    const at = { x: 2853, z: 2956, level: 0 }, bank = [{ id: 563, count: 21 }, { id: 556, count: 200 }];
    const runes = (magic: number, next = 'misc') => prestageBankHubItems('tbwt', [next], at, [], bank, [{ id: 563, count: 2 }], 12, magic)
        .filter(i => i.id === 563 || i.id === 556);
    // The two laws of the Ardougne Teleport pay the Camelot Teleport.
    expect(runes(99)).toEqual([{ id: 556, count: 5 }]);
    expect(runes(44)).toEqual([]);
    expect(runes(99, 'hazeelcult')).toEqual([]);
    const need = new Map([[841, 1]]), worn = [{ id: 841, count: 1 }];
    expect(wornStacksToPack(need, [], worn, 'misc')).toEqual([841]);
    expect(wornStacksToPack(need, [{ id: 841, count: 1 }], worn, 'misc')).toEqual([]);
    expect(wornStacksToPack(need, [], worn, 'tbwt')).toEqual([]);
});

test('Demon Slayer leaves its bones in the bank when the runes of both teleports are owned', async () => {
    const { demonBankBoneNeeds } = await sweep();
    const base = new Map([[526, 25], [995, 1]]);
    const bank = (bones: number, laws = 9) => [{ id: 526, count: bones }, { id: 563, count: laws }, { id: 556, count: 50 }, { id: 554, count: 9 }, { id: 557, count: 9 }];
    expect([...demonBankBoneNeeds(base, [], bank(23), 99, 9)]).toEqual([[995, 1], [563, 2], [556, 6], [554, 1], [557, 1]]);
    // Too few bones, one law to spend, a low Magic level, no runes, or the bones in the pack: the bones stay in the kit.
    expect(demonBankBoneNeeds(base, [], bank(19), 99, 9)).toEqual(base);
    expect(demonBankBoneNeeds(base, [], bank(25), 99, 1)).toEqual(base);
    expect(demonBankBoneNeeds(base, [], bank(25), 30, 9)).toEqual(base);
    expect(demonBankBoneNeeds(base, [], [{ id: 526, count: 25 }, { id: 563, count: 9 }], 99, 9)).toEqual(base);
    expect(demonBankBoneNeeds(base, [{ id: 526, count: 25 }], bank(0), 99, 9)).toEqual(base);
    expect(demonBankBoneNeeds(new Map([[995, 1]]), [], bank(25), 99, 9)).toEqual(new Map([[995, 1]]));
    // The bank stop makes room for two bones of the men in any pack. Four rune stacks and three bones need seven free slots.
    const other = (n: number) => Array.from({ length: n }, () => ({ id: 329, count: 1 }));
    expect(demonBankBoneNeeds(base, other(27), bank(23), 99, 9).has(526)).toBe(false);
    expect(demonBankBoneNeeds(base, other(21), bank(22), 99, 9).has(526)).toBe(false);
    expect(demonBankBoneNeeds(base, other(22), bank(22), 99, 9)).toEqual(base);
});

test('Demon Slayer brings the clay and the skirt of Prince Ali Rescue from Varrock when its bones stay in the bank', async () => {
    const { princeKitNeeds } = await sweep();
    const base = new Map([[995, 1], [563, 2]]);
    expect([...princeKitNeeds(base, [], [], ['sheep', 'prince'])]).toEqual([[995, 1], [563, 2], [434, 1], [1013, 1]]);
    expect(princeKitNeeds(base, [{ id: 1761, count: 1 }], [{ id: 1013, count: 1 }], ['prince'])).toEqual(base);
    expect(princeKitNeeds(base, [], [], ['sheep', 'cog'])).toEqual(base);
    const bones = new Map([[526, 25]]);
    expect(princeKitNeeds(bones, [], [], ['prince'])).toEqual(bones);
    expect(princeKitNeeds(base, Array.from({ length: 25 }, () => ({ id: 526, count: 1 })), [], ['prince'])).toEqual(base);
});

test('Grand Tree carries the banked bar and wool for Monkey Madness without crowding out quest pickups', async () => {
    const { prestageBankHubItems } = await sweep();
    const bank = [{ id: 2357, count: 4 }, { id: 1759, count: 1 }];
    const take = (free: number) => prestageBankHubItems('grandtree', ['mm'], { x: 2655, z: 3283, level: 0 }, [], bank, [], free);
    expect(take(6)).toEqual([{ id: 2357, count: 1 }, { id: 1759, count: 1 }]);
    expect(take(5)).toEqual([]);
});

test('a sweep brings the kit of the step after it, with its runes on top of those of the quest', async () => {
    const { nextStepKit } = await sweep();
    const kit = [{ id: 1275, alts: [1265], amount: 1 }, { id: 946, amount: 1 }, { id: 561, amount: 7 }, { id: 554, amount: 28 }];
    const bank = [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 561, count: 9 }, { id: 554, count: 40 }];
    const fires = [{ id: 554, count: 3 }];
    const items = (...args: Parameters<typeof nextStepKit>) => nextStepKit(...args).items;
    expect(nextStepKit(kit, [], bank, fires, 3)).toEqual({ items: [{ id: 1265, count: 1 }, { id: 946, count: 1 }, { id: 561, count: 7 }, { id: 554, count: 28 }], held: [] });
    // The quest keeps its slots and its runes: without room or runes for all of it, no part of the kit comes.
    expect(items(kit, [], bank, fires, 2)).toEqual([]);
    expect(items(kit, [], bank, [{ id: 554, count: 13 }], 9)).toEqual([]);
    expect(items([], [], bank, fires, 9)).toEqual([]);
    const tools = [{ id: 1265, count: 1 }, { id: 946, count: 1 }];
    // A tool of the kit in the pack takes a slot that the quest does not count.
    expect(nextStepKit(kit, tools, bank, fires, 3)).toEqual({ items: [{ id: 561, count: 7 }, { id: 554, count: 28 }], held: [1265, 946] });
    expect(nextStepKit(kit, tools, bank, fires, 2)).toEqual({ items: [], held: [] });
    expect(nextStepKit(kit, tools, bank, fires, 2, id => id === 946)).toEqual({ items: [{ id: 561, count: 7 }, { id: 554, count: 28 }], held: [1265, 946] });
});

test('a full pack that makes room at the bank keeps the pickaxe of the next step', async () => {
    const { nextStepKit, staysCount, slotNeed, depositPlan } = await sweep();
    // The pickaxe stands in front of the junk, so a deposit plan that does not know it banks it first.
    const pack = [{ id: 1265, count: 1 }, ...Array.from({ length: 27 }, (_, i) => ({ id: 4000 + i, count: 1 }))];
    const kit = [{ id: 1265, amount: 1 }, { id: 561, amount: 7 }], bank = [{ id: 561, count: 9 }];
    const next = nextStepKit(kit, pack, bank, [], 28), kept = new Set([...next.held, ...next.items.map(i => i.id)]);
    const keep = (id: number) => kept.has(id), stays = staysCount(pack, keep);
    expect(stays).toBe(1);
    const need = slotNeed(next.items.length, stays), banked = depositPlan(pack, need, keep);
    expect(banked.map(i => i.id)).not.toContain(1265);
    expect(banked).toHaveLength(need);
    expect(depositPlan(pack, need, id => id === 561).map(i => i.id)).toContain(1265);
});

test('worn arrows that the quest needs in the pack come off at the bank, so the plan buys no second stack: Underground Pass', async () => {
    const { wornStacksToPack, plan } = await sweep();
    // The live Underground Pass sweep owned 332 iron arrows, none in the pack or the bank, and bought 5 for the cloth arrow.
    const need = new Map([[884, 5], [590, 1]]);
    const worn = [{ id: 884, count: 332 }, { id: 841, count: 1 }];
    expect(wornStacksToPack(need, [], worn)).toEqual([884]);
    // After the arrows come off, the plan finds them in the pack.
    expect(plan(need, [{ id: 884, count: 332 }], [{ id: 590, count: 1 }])).toEqual({ withdraw: [{ id: 590, count: 1 }], missing: [] });
    // Enough in the pack, a worn bow (not a stack), or no worn stack: nothing comes off.
    expect(wornStacksToPack(need, [{ id: 884, count: 5 }], worn)).toEqual([]);
    expect(wornStacksToPack(new Map([[841, 1]]), [], worn)).toEqual([]);
    expect(wornStacksToPack(need, [], [])).toEqual([]);
});

test('worn stacks come off with no bank in reach: a pass planned from the bank view opens no bank', async () => {
    const { takeOffWornStacks } = await sweep();
    const run = async (open: boolean, reopens = true) => {
        const calls: string[] = [];
        const err = await takeOffWornStacks([884], {
            bankOpen: () => open,
            closeBank: async () => { calls.push('close'); },
            unequip: async (id) => { calls.push(`off ${id}`); },
            openBank: async () => { calls.push('open'); return reopens; },
        });
        return { err, calls };
    };
    // Away from a bank with the cached bank view: unequip only.
    expect(await run(false)).toEqual({ err: null, calls: ['off 884'] });
    // At an open bank: close, unequip, open again; a bank that does not reopen fails.
    expect(await run(true)).toEqual({ err: null, calls: ['close', 'off 884', 'open'] });
    expect((await run(true, false)).err).toBe('bank did not reopen after the worn stacks came off');
});

test('the barcrawl takes the teleport order only when all three teleports can be cast', () => {
    expect(barcrawlTeleportOrder(() => true, 3)).toBe(true);
    expect(barcrawlTeleportOrder(() => true, 2)).toBe(false);
    expect(barcrawlTeleportOrder((c) => c !== 'magic:camelot_teleport', 5)).toBe(false);
    expect(barcrawlTeleportOrder(() => false, 0)).toBe(false);
});

test('Shades of Mort\'ton goes on beside the altar, and only a lit or a ready altar ends the repair', async () => {
    const { morttonAltar } = await import('../src/quest/sweep-plan');
    const { morttonInPlace } = await import('../src/quest/resume');
    expect([4090, 4091, 4092, undefined].map(morttonAltar)).toEqual(['lit', 'ready', 'broken', 'broken']);
    // Live FastHaggis at 3506,3315 with the journal at 60.
    const pack: Record<number, number> = { 2347: 1, 590: 1, 1511: 1, 995: 1665, 3412: 1, 385: 1, 3396: 2 };
    const held = (id: number) => pack[id] ?? 0;
    const temple = { x: 3506, z: 3315, level: 0 };
    expect(morttonInPlace(60, temple, held)).toBe(60);
    expect(morttonInPlace(60, { x: 3512, z: 3480, level: 0 }, held)).toBeUndefined();
    expect(morttonInPlace(60, temple, id => id === 3412 ? 0 : held(id))).toBeUndefined();
    expect(morttonInPlace(60, temple, id => id === 3396 ? 0 : held(id))).toBeUndefined();
    expect(morttonInPlace(65, temple, held)).toBeUndefined();
    expect(morttonInPlace(15, temple, held)).toBeUndefined();
});
