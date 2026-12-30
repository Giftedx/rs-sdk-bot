// Fly fishing at the Lumbridge river with the cooks on fires of its own (FISH_BANK=lumbridge). Practice proves the
// loop (extra:fish-cook-lumbridge-fire); these tests hold its choices, and the shop states that practice does not have.
import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BETTY_KEEP_COINS, bettyRuneCoins, bettyRunesFor, gerrantCoins, gerrantThinWait, gerrantWait, lumbridgeFinishDrops, lumbridgeKitLack, lumbridgeLoad, riverFoodLoad, parseKitAlso, parseKitOnly, pickLumbridgeFishSpot, runLumbridgeFlyCooking, sardineCoins, sardinesNeeded, steelAxePays, waitPastLevelBox } from '../src/gather/fishing';
import { planFireTile } from '../src/gather/river-fire';
import { isContestedWait, OFFLINE_CONTESTED_MAX_RERUNS, parseWaitOffline, shouldWaitOffline } from '../../core/src/wait-offline';
import { xpForLevel } from '../../core/src/xp-curve';
import { safeStop } from '../../../scripts/route/retry-safe-stop';
// The run loads these at the shop, and Gerrant's shelf fills while a module loads.
import '../src/bank-artisan/amulet-trip';
import '../src/gather/foraging';

const FISHING_LEFT = xpForLevel(99) - xpForLevel(74), COOKING_LEFT = xpForLevel(99) - xpForLevel(33);

describe('the choice of a river spot', () => {
    const spot = (index: number, x: number, z: number) => ({ index, id: 329, name: 'Fishing spot', x, z, distance: 1, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Lure' }, { opIndex: 3, text: 'Bait' }] });
    const state = (worldX: number, worldZ: number, spots: ReturnType<typeof spot>[]): any => ({ player: { worldX, worldZ, level: 0 }, nearbyNpcs: spots, inventory: [], skills: [] });
    const steps = (from: { x: number; z: number }) => (s: { x: number; z: number }) => Math.max(Math.abs(s.x + 1 - from.x), Math.abs(s.z - from.z));

    test('takes the nearest spot of both schools, because a fire burns beside each one', () => {
        const north = spot(1, 3238, 3251), south = spot(2, 3239, 3242);
        expect(pickLumbridgeFishSpot(state(3240, 3247, [north, south]), steps({ x: 3240, z: 3247 }))?.index).toBe(1);
        expect(pickLumbridgeFishSpot(state(3240, 3245, [north, south]), steps({ x: 3240, z: 3245 }))?.index).toBe(2);
    });

    test('stays at the spot beside the account when a move costs more steps than it saves', () => {
        const north = spot(1, 3238, 3252), south = spot(2, 3239, 3241);
        expect(pickLumbridgeFishSpot(state(3239, 3252, [north, south]), steps({ x: 3239, z: 3252 }))?.index).toBe(1);
    });

    test('takes a spot of no other water, and none without a way', () => {
        const other = spot(3, 3104, 3424), south = spot(2, 3239, 3242);
        expect(pickLumbridgeFishSpot(state(3240, 3247, [other]), () => 5)).toBeUndefined();
        expect(pickLumbridgeFishSpot(state(3240, 3247, [south]), () => null)).toBeUndefined();
    });
});

describe('the catches of a load', () => {
    test('a first load fills the pack and takes a small part of the spare catches', () => {
        const load = lumbridgeLoad({ trout: 0, salmon: 0, free: 23, fishingLeft: FISHING_LEFT, cookingLeft: COOKING_LEFT });
        expect(load.last).toBe(false);
        expect(load.catches).toBeGreaterThanOrEqual(24);
        expect(load.catches).toBeLessThanOrEqual(26);
    });

    test('without a spare catch a load is the free slots', () => {
        expect(lumbridgeLoad({ trout: 5, salmon: 3, free: 15, fishingLeft: 600_000, cookingLeft: 960_000 })).toEqual({ catches: 15, last: false });
    });

    test('the load before the last one takes only what a full last load leaves over, so the last one is a pack of food', () => {
        const left = { trout: 0, salmon: 0, free: 23, fishingLeft: 100_000 };
        const before = lumbridgeLoad({ ...left, cookingLeft: 62_000 });
        expect(before.last).toBe(false);
        expect(before.catches).toBeGreaterThan(3);
        expect(before.catches).toBeLessThan(12);
        // The cooks of that load, and the last one is full: 21 or more of its 23 fish are still needed.
        const after = 62_000 - before.catches * 1_965;
        expect(lumbridgeLoad({ ...left, fishingLeft: 85_000, cookingLeft: after })).toEqual({ catches: Infinity, last: true });
        expect(after / 2_250).toBeGreaterThan(20);
    });

    test('one fish is cooked before a last load that has no margin, and fish that are enough for Cooking are not', () => {
        // 23 salmon are 51,750 XP, so one trout among them leaves Cooking 158 XP short.
        const left = { free: 23, trout: 0, salmon: 0, fishingLeft: 89_000, cookingLeft: 51_400 };
        expect(lumbridgeLoad(left)).toEqual({ catches: 1, last: false });
        expect(lumbridgeLoad({ ...left, cookingLeft: 49_150 })).toEqual({ catches: Infinity, last: true });
        expect(lumbridgeLoad({ free: 0, trout: 0, salmon: 23, fishingLeft: 20_000, cookingLeft: 51_400 })).toEqual({ catches: Infinity, last: true });
    });

    test('the load that finishes Cooking fishes on to the level', () => {
        expect(lumbridgeLoad({ trout: 0, salmon: 0, free: 23, fishingLeft: 60_000, cookingLeft: 45_000 })).toEqual({ catches: Infinity, last: true });
        // The same cooks with too few catches left for them: a normal load.
        expect(lumbridgeLoad({ trout: 0, salmon: 0, free: 23, fishingLeft: 15_000, cookingLeft: 45_000 }).last).toBe(false);
    });

    test('one full load among the last few goes to the bank, and the very last load stays in the pack', () => {
        const load = { toBank: 1, raw: 23, trout: 9, rawXp: 23 * 1965 };
        expect(riverFoodLoad({ ...load, cookingLeft: 300_000 })).toBe(false);
        // 10 trout are the food of Tenzing, so such a load may come three loads earlier.
        expect(riverFoodLoad({ ...load, trout: 10, cookingLeft: 300_000 })).toBe(true);
        expect(riverFoodLoad({ ...load, trout: 10, cookingLeft: 330_000 })).toBe(false);
        expect(riverFoodLoad({ ...load, cookingLeft: 150_000 })).toBe(true);
        expect(riverFoodLoad({ ...load, raw: 7, rawXp: 7 * 1965, cookingLeft: 100_000 })).toBe(false);
        expect(riverFoodLoad({ ...load, cookingLeft: 40_000 })).toBe(false);
        expect(riverFoodLoad({ ...load, toBank: 0, cookingLeft: 150_000 })).toBe(false);
    });

    test('at the Fishing level it catches only what Cooking still takes, and with Cooking done it fishes to the level', () => {
        expect(lumbridgeLoad({ trout: 2, salmon: 0, free: 21, fishingLeft: 0, cookingLeft: 10_000 })).toEqual({ catches: 4, last: false });
        expect(lumbridgeLoad({ trout: 0, salmon: 6, free: 17, fishingLeft: 0, cookingLeft: 10_000 })).toEqual({ catches: 0, last: true });
        expect(lumbridgeLoad({ trout: 0, salmon: 0, free: 23, fishingLeft: 5_000, cookingLeft: 0 })).toEqual({ catches: Infinity, last: true });
        expect(lumbridgeLoad({ trout: 0, salmon: 0, free: 23, fishingLeft: 0, cookingLeft: 0 }).catches).toBe(0);
    });
});

describe('the kit', () => {
    const pack = (items: Record<number, number>) => (id: number) => items[id] ?? 0;

    test('a full kit is not fetched again, and a used one goes on without a second shop trip', () => {
        expect(lumbridgeKitLack(pack({ 309: 1, 314: 598, 946: 1, 1511: 1 }), FISHING_LEFT)).toBeUndefined();
        // Half of the XP and half of the feathers.
        expect(lumbridgeKitLack(pack({ 309: 1, 314: 300, 946: 1, 1511: 1 }), FISHING_LEFT / 2)).toBeUndefined();
        expect(lumbridgeKitLack(pack({}), 0)).toBeUndefined();
    });

    test('names each part that is missing', () => {
        expect(lumbridgeKitLack(pack({ 946: 1 }), FISHING_LEFT)).toEqual({ rod: true, feathers: 598, knife: false, log: true });
        expect(lumbridgeKitLack(pack({ 309: 1, 314: 500, 946: 1, 1511: 1 }), FISHING_LEFT)).toEqual({ rod: false, feathers: 98, knife: false, log: false });
        // Cooking can need more fish than Fishing.
        expect(lumbridgeKitLack(pack({ 309: 1, 314: 5, 946: 1, 1511: 1 }), 0, 40)).toEqual({ rod: false, feathers: 45, knife: false, log: false });
    });

    test('a steel axe is bought when enough loads are left to pay for the way to Bob', () => {
        expect(steelAxePays(COOKING_LEFT, 1351, 3_800)).toBe(true);
        expect(steelAxePays(COOKING_LEFT, undefined, 3_800)).toBe(true);
        expect(steelAxePays(COOKING_LEFT, 1351, 249)).toBe(false);
        // Steel, black and better axes stay, and the last loads do not pay.
        for (const axe of [1353, 1361, 1355, 1357, 1359]) expect(steelAxePays(COOKING_LEFT, axe, 3_800)).toBe(false);
        expect(steelAxePays(300_000, 1351, 3_800)).toBe(false);
    });

    test('the price of the feathers rises by one coin each 50, up to 12', () => {
        expect(gerrantCoins(50, false)).toBe(100);
        expect(gerrantCoins(600, true)).toBe(4_455);
        // An empty shelf is 1,000 below its stock. A shelf above it, with the feathers of players, is not cheaper here.
        expect(gerrantCoins(10, false, 10)).toBe(120);
        expect(gerrantCoins(10, false, 1_200)).toBe(20);
    });

    test('the wait for the shelf ends when it has the feathers at a price that the coins pay', () => {
        expect(gerrantWait(598, 1_000, 5_000)).toBe(0);
        expect(gerrantWait(298, 1, 20_000)).toBe(297);
        expect(gerrantWait(10, 1_200, 100)).toBe(0);
        // 298 feathers cost 1,336 on a full shelf and 3,576 on a short one.
        const ticks = gerrantWait(298, 1, 1_400)!;
        expect(gerrantCoins(298, false, 1 + ticks)).toBeLessThanOrEqual(1_400);
        expect(gerrantCoins(298, false, ticks)).toBeGreaterThan(1_400);
        expect(gerrantWait(298, 1, 1_335)).toBeUndefined();
    });
    test('a dear shelf at Gerrant is one logged-out wait until it is full, and a small saving is none', () => {
        // Live routes paid 7,152 coins for 596 feathers of a drained shelf. A full shelf sells them for 4,402.
        expect(gerrantCoins(596, false, 0)).toBe(7_152);
        expect(gerrantCoins(596, false)).toBe(4_402);
        expect(gerrantThinWait(596, 82)).toBe(918);
        // The shelf holds enough, but the last ones cost 12 coins each.
        expect(gerrantThinWait(596, 598)).toBe(402);
        expect(gerrantThinWait(596, 0)).toBe(1_000);
        // One more login costs more than these coins.
        expect(gerrantThinWait(596, 950)).toBe(0);
        expect(gerrantThinWait(50, 10)).toBe(0);
        expect(gerrantThinWait(596, 1_200)).toBe(0);
        expect(gerrantThinWait(0, 0)).toBe(0);
    });

    test('FISH_KIT_ONLY names the next place', () => {
        expect(parseKitOnly('3109/3167')).toEqual({ x: 3109, z: 3167, level: 0 });
        expect(parseKitOnly(undefined)).toBeUndefined();
        expect(() => parseKitOnly('tower')).toThrow('invalid FISH_KIT_ONLY');
    });

    test('FISH_KIT_ALSO names items of a quest on the way', () => {
        expect(parseKitAlso('1470,1472,1474,1476')).toEqual([1470, 1472, 1474, 1476]);
        expect(parseKitAlso(undefined)).toEqual([]);
        expect(() => parseKitAlso('beads')).toThrow('invalid FISH_KIT_ALSO');
    });

    test('sardinesNeeded and lumbridgeKitLack ask for raw sardines only below Cooking 15 when cooking to 99', () => {
        expect(sardinesNeeded(0, true)).toEqual({ least: 2, want: 11 });
        expect(sardinesNeeded(1000, true)).toEqual({ least: 1, want: 7 });
        expect(sardinesNeeded(xpForLevel(15), true)).toEqual({ least: 0, want: 0 });
        expect(sardinesNeeded(0, false)).toEqual({ least: 0, want: 0 });
        expect(sardineCoins(11)).toBe(165);
        const kit = { 309: 1, 314: 598, 946: 1, 1511: 1, 590: 1, 1351: 1 };
        expect(lumbridgeKitLack(pack(kit), FISHING_LEFT, 0, 0, true)).toEqual({
            rod: false, feathers: 0, knife: false, log: false, sardines: 11,
        });
        expect(lumbridgeKitLack(pack({ ...kit, 327: 2 }), FISHING_LEFT, 0, 0, true)).toBeUndefined();
        expect(lumbridgeKitLack(pack(kit), FISHING_LEFT, 0, xpForLevel(15), true)).toBeUndefined();
    });

    test('the cooks take an axe and a tinderbox, and the axe gives the log of the knife reset', () => {
        const at30 = xpForLevel(30), kit = { 309: 1, 314: 598, 946: 1 };
        expect(lumbridgeKitLack(pack(kit), FISHING_LEFT, 0, at30, true)).toEqual({ rod: false, feathers: 0, knife: false, log: false, axe: true, tinderbox: true });
        expect(lumbridgeKitLack(pack({ ...kit, 590: 1, 1357: 1 }), FISHING_LEFT, 0, at30, true)).toBeUndefined();
        // At Cooking 99 no fire is lit, and the knife reset still takes its log.
        expect(lumbridgeKitLack(pack(kit), FISHING_LEFT, 0, xpForLevel(99), true)).toEqual({ rod: false, feathers: 0, knife: false, log: true });
        // The last raw fish of the pack need a fire and nothing for the rod.
        expect(lumbridgeKitLack(pack({ 1351: 1 }), 0, 0, at30, true)).toEqual({ rod: false, feathers: 0, knife: false, log: false, tinderbox: true });
    });

    test('lumbridgeFinishDrops drops cooked food before the rod when the pack is full', () => {
        const rod = { id: 309, slot: 0 }, salmon = { id: 329, slot: 5 }, trout = { id: 333, slot: 3 }, raw = { id: 335, slot: 9 };
        expect(lumbridgeFinishDrops([rod, trout, salmon], 0)).toEqual([5]);
        expect(lumbridgeFinishDrops([rod, trout], 0)).toEqual([3]);
        expect(lumbridgeFinishDrops([rod, salmon, raw], 0)).toEqual([9]);
        expect(lumbridgeFinishDrops([rod, trout, salmon], 1)).toEqual([]);
        expect(lumbridgeFinishDrops([rod], 0)).toEqual([0]);
    });
});

describe('Gerrant', () => {
    const stops: (() => void)[] = [];
    afterAll(() => { for (const stop of stops) stop(); });

    /** The feathers of a kit from Fishing 74, and the least with which the row goes on. */
    const WANT = 598, LEAST = 572;
    const BANK = { x: 3092, z: 3243, level: 0 };
    let accounts = 0;

    /**
     * An account at Port Sarim with a knife and a log, and Gerrant's shelf as the server plays a tick (World.ts cycle):
     * the buys of another player, the buys of the account, the count that the client sees, and then one feather comes
     * back. `answer` is the ticks from a buy to its effect, and `fish` the raw trout in the pack.
     */
    const atShop = ({ feathers = 1_000, coins = 20_000, rods = 5, rival = false, answer = 1, fish = 0, cooking = 33, sardines = 200, tools = false, runes = 1_000, rod = false, late = 0 } = {}) => {
        let tick = 0, opened = 0, shopOpen = false, trade = false, bankOpen = false;
        const listeners = new Set<() => void>(), walks: string[] = [], buys: { at: number; id: number; n: number }[] = [];
        const player = { worldX: 3029, worldZ: 3217, level: 0 };
        const inv = [{ slot: 0, id: 995, name: 'Coins', count: coins }, { slot: 1, id: 946, name: 'Knife', count: 1 }, { slot: 2, id: 1511, name: 'Logs', count: 1 },
            ...(tools ? [{ slot: 3, id: 590, name: 'Tinderbox', count: 1 }, { slot: 4, id: 1351, name: 'Bronze axe', count: 1 }] : []),
            ...(rod ? [{ slot: tools ? 5 : 3, id: 309, name: 'Fly fishing rod', count: 1 }] : []),
            ...Array.from({ length: fish }, (_, i) => ({ slot: (tools ? 5 : 3) + i, id: 335, name: 'Raw trout', count: 1 }))];
        const stock: Record<number, number> = { 309: rods, 314: feathers, 327: sardines, 554: runes, 556: runes };
        // The client reads the price of a full shelf at each count (StateCollector.ts), and the server takes the real one.
        const seen = [
            { slot: 2, id: 309, name: 'Fly fishing rod', count: rods, buyPrice: 5 },
            { slot: 6, id: 314, name: 'Feather', count: feathers, buyPrice: 2 },
            { slot: 8, id: 327, name: 'Raw sardine', count: sardines, buyPrice: 10 },
        ];
        const bettys = [{ slot: 0, id: 554, name: 'Fire rune', count: runes, buyPrice: 4 }, { slot: 2, id: 556, name: 'Air rune', count: runes, buyPrice: 4 }];
        const shelves = () => (player.worldZ > 3_250 ? bettys : seen);
        const price = (id: number) => (id === 309 ? 5 : id === 327 ? 10 : id > 550 ? 4 : 2 + Math.min(10, Math.floor((1_000 - stock[314]!) / 50)));
        const buy = (id: number) => {
            const have = inv.find(i => i.id === id), cost = price(id);
            if (stock[id]! < 1 || inv[0]!.count < cost || ((!have || id === 327) && inv.length >= 28)) return;
            stock[id]!--;
            inv[0]!.count -= cost;
            if (have && id !== 327) have.count++;
            else inv.push({ slot: inv.length, id, name: [...seen, ...bettys].find(r => r.id === id)!.name, count: 1 });
        };
        const timer = setInterval(() => {
            tick++;
            if (rival) stock[314] = 0;
            for (const b of buys.filter(b => b.at <= tick)) {
                buys.splice(buys.indexOf(b), 1);
                for (let i = 0; i < b.n; i++) buy(b.id);
            }
            for (const row of [...seen, ...bettys]) row.count = stock[row.id]!;
            if (stock[314]! < 1_000) stock[314]!++;
            if (trade) { trade = false; shopOpen = true; opened = tick; }
            for (const cb of [...listeners]) cb();
        }, 1);
        stops.push(() => clearInterval(timer));
        const gerrant = { index: 7, id: 558, name: 'Gerrant', x: 3014, z: 3224, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] };
        const xp: Record<string, number> = { Fishing: xpForLevel(74), Cooking: xpForLevel(cooking) };
        const skills = [{ name: 'Fishing', level: 74, baseLevel: 74, experience: xp.Fishing }, { name: 'Cooking', level: cooking, baseLevel: cooking, experience: xp.Cooking }, { name: 'Hitpoints', level: 75, baseLevel: 75, experience: 0 }];
        const s: any = {
            name: `RiverKit${++accounts}`, tick: () => tick, ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            bankView: () => null,
            bot: { openBank: async () => { bankOpen = true; return { success: true }; } },
            direct: async (a: { type: string; slot?: number; amount?: number }) => {
                if (a.type === 'closeModal') shopOpen = bankOpen = false;
                if (a.type === 'shopBuy') buys.push({ at: tick + answer, id: shelves().find(r => r.slot === a.slot)!.id, n: a.amount! });
            },
            sdk: {
                getState: () => ({ tick, player, skills, inventory: inv, nearbyNpcs: [gerrant], nearbyLocs: [], bank: { isOpen: bankOpen, items: [] }, shop: { isOpen: shopOpen, shopItems: shopOpen && tick >= opened + late ? shelves() : [] } }),
                getInventory: () => inv,
                getSkill: (name: string) => (name === 'Fishing' ? { level: 74, baseLevel: 74 } : name === 'Cooking' ? { level: cooking, baseLevel: cooking } : { level: 75, baseLevel: 75 }),
                getSkillXp: (name: string) => xp[name] ?? 0,
                findNearbyNpc: () => gerrant,
                sendInteractNpc: async () => { trade = true; return { success: true }; },
            },
        };
        /** One login of the kit-only step or of the fish row: the line that the row runner reads, and the logged-in ticks. */
        const login = async (step: 'kit' | 'row' = 'kit', stop = () => false, env: Record<string, string> = {}) => {
            const from = tick;
            const out = await runLumbridgeFlyCooking(s, {
                skill: 'fishing', method: 'staged', handling: 'drop', args: ['fly', '4000', '4000'],
                env: { FISH_BANK: 'lumbridge', FISH_COOK_99: '1', ...(step === 'kit' ? { FISH_KIT_ONLY: '3109/3167' } : {}), ...env },
                deps: {
                    walkTargetPersist: async (_: unknown, to: { x: number; z: number }) => { walks.push(`${to.x},${to.z}`); player.worldX = to.x; player.worldZ = to.z; return { ok: true }; },
                    nearestBanks: () => [BANK],
                },
            } as any, stop);
            shopOpen = bankOpen = false;
            return { line: `RESULT ${out.ok ? 'ok' : 'fail'} ${out.resultLine}`, ticks: tick - from };
        };
        /** The world runs on while the account is logged out. */
        const offline = (ticks: number) => {
            stock[309] = Math.min(5, stock[309]! + Math.floor(ticks / 100));
            stock[314] = rival ? 0 : Math.min(1_000, stock[314]! + ticks);
        };
        /** The step as the row runner plays it (plan-row-live.ts runStep): a new login after each wait that the line asks for. */
        const play = async (step: 'kit' | 'row' = 'kit') => {
            const logins = [await login(step)];
            for (;;) {
                const wait = shouldWaitOffline(logins.at(-1)!.line, logins.length - 1, logins.at(-2)?.line);
                if (wait === null) return logins;
                offline(wait);
                logins.push(await login(step));
            }
        };
        return { login, offline, play, walks, held: (id: number) => inv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0) };
    };

    test('a kit-only run buys the rod and the feathers, and goes to no bank with the coins in the pack', async () => {
        const w = atShop({ coins: 5_000 });
        const { line, ticks } = await w.login();
        expect(line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(w.held(309)).toBe(1);
        expect(w.held(314)).toBe(WANT);
        expect(ticks).toBeLessThan(30);
        expect(w.walks).toEqual(['3014,3224']);
    });

    // Lundail's shelf held 62 airs in hosted run 52701808460, seed 25: the next rows then walked the way of each teleport.
    test('the coins for the runes of Betty pay the price of her low shelf', () => {
        // Her shelf held 150 of 1,000, and 137 air runes cost 3,288 coins.
        expect(bettyRuneCoins(137)).toBeGreaterThanOrEqual(3288);
    });

    test('a kit-only run buys the runes that the next rows lack at Betty, on the way from Gerrant', async () => {
        const w = atShop({ coins: 8_000 });
        const { line, ticks } = await w.login('kit', undefined, { FISH_KIT_RUNES: '556:137,554:16' });
        expect(line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect([w.held(556), w.held(554), w.held(314)]).toEqual([137, 16, WANT]);
        expect(ticks).toBeLessThan(40);
        expect(w.walks).toEqual(['3014,3224', '3013,3258']);
    });

    test('an empty shelf at Betty gives what it has and does not stop the row', async () => {
        const w = atShop({ runes: 40 });
        const { line, ticks } = await w.login('kit', undefined, { FISH_KIT_RUNES: '556:137' });
        expect(line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(w.held(556)).toBeGreaterThan(20);
        expect(w.held(556)).toBeLessThan(137);
        expect(ticks).toBeLessThan(40);
    });

    test('a short purse keeps the coins of the next rows, buys what the rest pays, and does not stop the row', async () => {
        const gerrant = atShop({ coins: 20_000 });
        await gerrant.login();
        const kit = 20_000 - gerrant.held(995);
        const some = atShop({ coins: kit + BETTY_KEEP_COINS + 300 });
        expect((await some.login('kit', undefined, { FISH_KIT_RUNES: '556:137' })).line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(some.held(556)).toBeGreaterThan(20);
        expect(some.held(556)).toBeLessThan(137);
        expect(some.held(995)).toBeGreaterThanOrEqual(BETTY_KEEP_COINS);
        // With no coins to spare the row goes the old way: no walk to Betty.
        const none = atShop({ coins: kit + BETTY_KEEP_COINS });
        expect((await none.login('kit', undefined, { FISH_KIT_RUNES: '556:137' })).line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect([none.held(556), none.held(995)]).toEqual([0, BETTY_KEEP_COINS]);
        expect(none.walks).toEqual(['3014,3224']);
    });

    test('the runes that a purse pays follow the price of the shelf', () => {
        expect(bettyRunesFor(137, 3288, 150)).toBe(137);
        expect(bettyRunesFor(137, 1200, 150)).toBe(50);
        expect(bettyRunesFor(137, 1200, 1000)).toBe(137);
        expect(bettyRunesFor(137, 0, 1000)).toBe(0);
    });

    test.each([598, 300, 1, 0])('a dear shelf of %i feathers is one logged-out wait until it is full, before the run buys', async feathers => {
        const w = atShop({ feathers });
        const first = await w.login();
        // The feathers come back at one a tick, and a logged-out tick costs no board.
        expect(first.ticks).toBeLessThan(20);
        const wait = parseWaitOffline(first.line);
        expect(w.held(314)).toBe(0);
        expect(wait).toBeGreaterThan(1_000 - feathers - 20);
        expect(wait).toBeLessThanOrEqual(1_000 - feathers);
        // The wait is no safe stop: a second start at once finds the same shelf.
        expect(safeStop(first.line)).toBe(false);
        w.offline(wait!);
        const purse = w.held(995), second = await w.login();
        expect(second.line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(parseWaitOffline(second.line)).toBeNull();
        expect(second.ticks).toBeLessThan(30);
        expect(purse - w.held(995)).toBeLessThan(gerrantCoins(WANT, false) + 100);
        expect(w.held(314)).toBeGreaterThanOrEqual(LEAST);
    });

    test('a full shelf whose items come after the interface is no empty shelf', async () => {
        const w = atShop({ rod: true, late: 2 });
        const { line } = await w.login();
        expect(parseWaitOffline(line)).toBeNull();
        expect(line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(w.held(314)).toBe(WANT);
    });

    test('after the last wait a shortfall that costs fewer ticks than a relog is bought in game, and no tick goes to spare feathers', async () => {
        const short = atShop({ feathers: 550 });
        for (const _ of [1, 2]) expect(parseWaitOffline((await short.login()).line)).not.toBeNull();
        const first = await short.login();
        expect(first.line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(short.held(314)).toBeGreaterThanOrEqual(LEAST);
        expect(short.held(314)).toBeLessThan(LEAST + 5);
        const enough = atShop({ feathers: 575 });
        for (const _ of [1, 2]) expect(parseWaitOffline((await enough.login()).line)).not.toBeNull();
        const { line, ticks } = await enough.login();
        expect(line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(ticks).toBeLessThan(30);
        expect(enough.held(314)).toBeLessThan(WANT);
    });

    test('a kit-only run ends ok after two waits for a shelf that another player keeps empty, and names what is left', async () => {
        const logins = await atShop({ feathers: 0, rival: true }).play();
        expect(logins.map(l => parseWaitOffline(l.line) !== null)).toEqual([true, true, false]);
        const end = logins[2]!.line;
        expect(end).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(end).toContain(`unmet=Gerrant's shelf is short after 2 waits, still short {"rod":false,"feathers":598}`);
        expect(isContestedWait(end)).toBe(false);
        for (const l of logins) expect(l.ticks).toBeLessThan(12);
    });

    test('the fish row waits for that shelf as a contested one: the same line again does not end its logins', async () => {
        const logins = await atShop({ feathers: 0, rival: true, tools: true }).play('row');
        expect(logins).toHaveLength(OFFLINE_CONTESTED_MAX_RERUNS + 1);
        expect(logins.every(l => l.line.startsWith('RESULT fail lumbridge_fly ') && isContestedWait(l.line))).toBe(true);
    });

    test('coins buy no more only when they do not pay for the rest on a full shelf', async () => {
        const poor = await atShop({ coins: 600, tools: true }).login('row');
        expect(poor.line).toMatch(/failure=next acquisition: \d coins buy no more at Gerrant, still short \{"rod":false,"feathers":\d+\}/);
        expect(parseWaitOffline(poor.line)).toBeNull();
        // The row of a kit-only run needs no feather, so the run goes on without them.
        const kit = await atShop({ coins: 600 }).login();
        expect(kit.line).toMatch(/^RESULT ok lumbridge_kit ok=true .* unmet=\d coins buy no more at Gerrant/);
        // 5,000 coins pay for the kit on a full shelf, and an empty one costs 12 a feather: the coins stay until it is full enough.
        const w = atShop({ feathers: 450, coins: 5_000 });
        const first = await w.login();
        const wait = parseWaitOffline(first.line)!;
        expect(first.ticks).toBeLessThan(20);
        expect(wait).toBeGreaterThan(WANT - 450);
        w.offline(wait);
        expect((await w.login()).line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(w.held(314)).toBeGreaterThanOrEqual(LEAST);
    });

    test('a rod that is out of stock is a wait of its 100 ticks', async () => {
        const w = atShop({ rods: 0 });
        const logins = await w.play();
        expect(logins.map(l => parseWaitOffline(l.line))).toEqual([100, null]);
        expect(logins[0]!.line).toContain('still short {"rod":true,"feathers":0}');
        expect(logins[1]!.line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(w.held(309)).toBe(1);
    });

    test('a full pack goes to the bank first, and is named when the bank takes nothing', async () => {
        const w = atShop({ fish: 23, tools: true });
        const { line } = await w.login('row');
        expect(w.walks).toEqual([`${BANK.x},${BANK.z}`, '3014,3224']);
        expect(line).toContain('failure=next acquisition: the pack has no slot for the goods of Gerrant, still short {"rod":true,"feathers":598}');
        expect(parseWaitOffline(line)).toBeNull();
    });

    test('a late answer is waited for, and is named when none comes', async () => {
        const late = atShop({ answer: 6 });
        expect((await late.login()).line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(late.held(314)).toBeGreaterThanOrEqual(WANT);
        const none = await atShop({ answer: 1_000, tools: true }).login('row');
        expect(none.line).toContain('failure=next acquisition: a buy at Gerrant showed no result in 4 ticks, 3 times, still short {"rod":true,"feathers":598}');
        expect(none.ticks).toBeLessThan(40);
    });

    test('a run that is stopped gives the line of a safe stop, so the same step goes on after it', async () => {
        const { line } = await atShop({ coins: 5_000 }).login('kit', () => true);
        expect(line).toStartWith('RESULT fail ');
        expect(safeStop(line), line).toBe(true);
    });

    test('below Cooking 15 a kit-only run also buys raw sardines up to free pack slots', async () => {
        const full = atShop({ cooking: 1, coins: 5_000 });
        const first = await full.login('kit');
        expect(first.line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(full.held(309)).toBe(1);
        expect(full.held(314)).toBe(WANT);
        expect(full.held(327)).toBe(11);
        // 3 base items + 18 trout = 21 occupied (7 free); rod + feathers take 2, leaving 5 slots for sardines.
        const tight = atShop({ cooking: 1, coins: 5_000, fish: 18 });
        const second = await tight.login('kit');
        expect(second.line).toStartWith('RESULT ok lumbridge_kit ok=true');
        expect(tight.held(309)).toBe(1);
        expect(tight.held(314)).toBe(WANT);
        expect(tight.held(327)).toBe(5);
    });
});

describe('the box of a level', () => {
    /** A click that lands `lands` ticks after it, or that long after the box closes. The box is open from tick `from` to `to`. */
    const world = (from: number, to: number, lands: number) => {
        let tick = 0, held = 0, closes = 0;
        const listeners = new Set<() => void>();
        const open = () => tick >= from && tick < to && closes === 0;
        const timer = setInterval(() => { tick++; if (open()) held++; for (const cb of [...listeners]) cb(); }, 1);
        const s: any = {
            name: 'LevelBoxFixture', tick: () => tick, ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            direct: async (a: { type: string }) => { if (a.type === 'closeModal') closes++; },
            sdk: { getState: () => ({ tick, dialog: { isOpen: open() } }) },
        };
        return { s, landed: () => !open() && tick >= lands + held, end: () => { clearInterval(timer); return { tick, closes }; } };
    };

    test('is closed once when it opens after the click, so the click lands and no wait runs out', async () => {
        const w = world(1, 1_000, 6);
        await waitPastLevelBox(w.s, w.landed, 32);
        const { tick, closes } = w.end();
        expect(closes).toBe(1);
        expect(tick).toBeLessThan(12);
    });

    test('of the action before the click is left to the click, which closes it', async () => {
        const w = world(0, 1, 6);
        await waitPastLevelBox(w.s, w.landed, 32);
        expect(w.end().closes).toBe(0);
    });
});

test('only FISH_BANK=lumbridge starts the river loop', () => {
    const src = readFileSync(join(import.meta.dir, '../src/gather/fishing.ts'), 'utf8');
    expect(src.split('return runLumbridgeFlyCooking(').length).toBe(2);
    expect(src).toContain(`if (rawMethod === 'fly' && resolveSetting(cfg, 'FISH_BANK') === 'lumbridge') return runLumbridgeFlyCooking(s, cfg, stop);`);
});

describe('the fires beside the river', () => {
    const WATER = 3239, open = (x: number, _z: number) => x > WATER;
    const TREE = { id: 1286, name: 'Dead tree', x: 3243, z: 3242 }, STUMP = 1341, FIRE = 2732;

    test('the trees of the map stand within 4 steps of each stand of the river', () => {
        const map = readFileSync(join(import.meta.dir, '../../../vendor/rs-sdk/server/content/maps/m50_50.jm2'), 'utf8').split('==== LOC ====')[1]!.split('====')[0]!;
        const trees = [...map.matchAll(/^0 (\d+) (\d+): (1286|1282)\b/gm)].map(m => ({ x: 3200 + Number(m[1]), z: 3200 + Number(m[2]) }));
        expect(trees).toContainEqual({ x: TREE.x, z: TREE.z });
        for (const [x, z] of [[3240, 3241], [3240, 3242], [3240, 3243], [3240, 3244], [3239, 3251], [3239, 3252]] as const) {
            expect(Math.min(...trees.map(t => Math.max(Math.abs(t.x - x), Math.abs(t.z - z)))), `${x},${z}`).toBeLessThanOrEqual(4);
        }
    });

    test('a fire on the stand itself costs no step, and a tile that refuses is passed over', () => {
        const me = { x: 3240, z: 3243 }, spot = { x: 3239, z: 3243 };
        expect(planFireTile({ me, spot, blocked: (x, z) => !open(x, z), after: l => l.x - me.x })).toEqual({ ...me, land: { x: 3241, z: 3243 } });
        const next = planFireTile({ me, spot, blocked: (x, z) => !open(x, z) || (x === me.x && z === me.z) })!;
        expect(Math.max(Math.abs(next.x - me.x), Math.abs(next.z - me.z))).toBe(1);
        // The way past the tree of the next log decides between two tiles.
        expect(planFireTile({ me, spot, radius: 6, blocked: (x, z) => !open(x, z) || (x === me.x && z === me.z), after: l => Math.abs(l.x - 3246) * 9 })!.land.x).toBeGreaterThanOrEqual(3245);
    });

    /** The river with one tree. A fire burns `life` ticks, a chop takes 4, a cook 2, and a light misses `misses` rolls first.
     *  With `levels` each log gives a Woodcutting level, and its box comes one tick later and holds each action. */
    const river = ({ raw = 20, food = 0, log = false, life = 110, misses = 1, burning = 0, felled = false, levels = false } = {}) => {
        let tick = 0, box = false, boxAt = -1, stumpUntil = felled ? 40 : 0, busy: { at: number; run: () => void; delay?: boolean } | undefined;
        const listeners = new Set<() => void>(), player = { worldX: 3240, worldZ: 3243, level: 0, runEnergy: 100 };
        const fires: { x: number; z: number; until: number }[] = burning ? [{ x: 3242, z: 3244, until: burning }] : [];
        const pack: number[] = [946, 995, 590, 1351, ...(log ? [1511] : []), ...Array(food).fill(329), ...Array(raw).fill(335)];
        const slots: (number | undefined)[] = Array.from({ length: 28 }, (_, i) => pack[i]);
        const seen = { lit: 0, chopped: 0, refused: 0 };
        let xp = xpForLevel(99) - raw * 1750;
        const add = (id: number) => { const at = slots.indexOf(undefined); if (at < 0) return false; slots[at] = id; return true; };
        const act = (ticks: number, run: () => void, delay = false) => { busy = { at: tick + ticks, run, delay }; };
        const timer = setInterval(() => {
            tick++;
            if (tick === boxAt) box = true;
            if (box && busy) busy.at++;
            if (busy && busy.at <= tick) { const { run } = busy; busy = undefined; run(); }
            for (const cb of [...listeners]) cb();
        }, 1);
        const tree = () => (tick < stumpUntil ? { ...TREE, id: STUMP, name: 'Tree stump', optionsWithIndex: [] } : { ...TREE, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] });
        const locs = () => [tree(), ...fires.filter(f => f.until > tick).map(f => ({ id: FIRE, name: 'Fire', x: f.x, z: f.z, optionsWithIndex: [] }))]
            .map(l => ({ ...l, level: 0, reachable: true, distance: Math.max(Math.abs(l.x - player.worldX), Math.abs(l.z - player.worldZ)) }));
        const inv = () => slots.flatMap((id, slot) => (id === undefined ? [] : [{ slot, id, name: String(id), count: 1, optionsWithIndex: [] }]));
        const light = (slot: number, left: number) => act(4, () => {
            if (left > 0) return light(slot, left - 1);
            fires.push({ x: player.worldX, z: player.worldZ, until: tick + life });
            seen.lit++;
            player.worldX += open(player.worldX - 1, player.worldZ) ? -1 : 1;
        });
        const skill = (name: string) => ({ name, level: 99, baseLevel: name === 'Cooking' ? 98 : 99, experience: 0 });
        const s: any = {
            name: 'RiverFireFixture', tick: () => tick, ended: new Promise(() => {}), bankView: () => [],
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            direct: async (a: any) => {
                if (a.type === 'closeModal') box = false;
                if (a.type === 'walkTo') act(1, () => { player.worldX = a.x; player.worldZ = a.z; });
                if (a.type === 'dropItem') slots[a.slot] = undefined;
                // The server ignores a click in the p_delay of a cook.
                if (busy?.delay) return;
                if (a.type === 'useItemOnItem' && slots[a.sourceSlot] === 590) { slots[a.targetSlot] = undefined; light(a.targetSlot, misses); }
                if (a.type === 'useItemOnLoc') {
                    if (!fires.some(f => f.x === a.x && f.z === a.z && f.until > tick) || slots[a.itemSlot] !== 335) return;
                    act(2, () => { slots[a.itemSlot] = 333; xp += 1750; }, true);
                }
            },
            sdk: {
                getState: () => ({ tick, player, skills: ['Fishing', 'Cooking', 'Hitpoints'].map(skill), equipment: [], inventory: inv(), nearbyNpcs: [], nearbyLocs: locs(), gameMessages: [], dialog: { isOpen: box }, bank: { isOpen: false, items: [] }, shop: { isOpen: false, shopItems: [] } }),
                getInventory: inv, getSkill: skill, getSkillXp: (name: string) => (name === 'Cooking' ? xp : xpForLevel(99)),
                findPath: (x: number, z: number) => ({ success: true, reachedDestination: true, waypoints: [{ x, z }] }),
                sendInteractLoc: async (x: number, z: number) => act(4, () => {
                    if (tick < stumpUntil || x !== TREE.x || z !== TREE.z) return;
                    if (!add(1511)) { seen.refused++; return; }
                    player.worldX = TREE.x - 1; player.worldZ = TREE.z;
                    seen.chopped++;
                    if (levels) boxAt = tick + 1;
                    stumpUntil = tick + 120;
                }),
            },
        };
        const play = async () => {
            const out = await runLumbridgeFlyCooking(s, {
                skill: 'fishing', method: 'staged', handling: 'drop', args: ['fly', '4000', '900'], env: { FISH_BANK: 'lumbridge', FISH_COOK_99: '1' },
                deps: { walkTargetPersist: async () => ({ ok: true }), nearestBanks: () => [] },
            } as any, () => false);
            clearInterval(timer);
            return { ...out, ...seen, ticks: tick };
        };
        return { play };
    };

    test('a run that starts again beside a dead fire with a full pack and no log chops one, lights it and cooks', async () => {
        const out = await river({ raw: 20, food: 4 }).play();
        expect(out.resultLine).toContain('ok=true level=99 cooking=');
        expect(out).toMatchObject({ ok: true, lit: 1, chopped: 1, refused: 0 });
        expect(out.resultLine).toContain('cooked=20 burnt=0 loads=1 fires=1');
    });

    test('a run that starts again beside a burning fire cooks on it, and lights the next one when it dies', async () => {
        const out = await river({ raw: 20, burning: 30 }).play();
        expect(out).toMatchObject({ ok: true, lit: 1, chopped: 1 });
        // The fire dies in a cook at each of these ticks, and no light waits for a click that the server ignored.
        for (const burning of [31, 32, 33]) {
            const { ok, lit, ticks } = await river({ raw: 20, burning, log: true }).play();
            expect({ ok, lit }, String(burning)).toEqual({ ok: true, lit: 1 });
            expect(ticks, String(burning)).toBeLessThan(60);
        }
        expect((await river({ raw: 5, burning: 90 }).play())).toMatchObject({ ok: true, lit: 0, chopped: 0 });
    });

    test('the box of a Woodcutting level does not hold the light of the log that gave it', async () => {
        const plain = await river({ raw: 20 }).play(), boxed = await river({ raw: 20, levels: true }).play();
        expect(boxed).toMatchObject({ ok: true, lit: 1, chopped: 1 });
        expect(boxed.ticks - plain.ticks).toBeLessThanOrEqual(6);
    });

    test('the log of the pack lights the fire, also after misses, and a felled tree is waited for', async () => {
        expect(await river({ log: true, misses: 4 }).play()).toMatchObject({ ok: true, lit: 1, chopped: 0 });
        expect(await river({ felled: true }).play()).toMatchObject({ ok: true, lit: 1, chopped: 1 });
    });
});
