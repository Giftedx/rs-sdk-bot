// Fly fishing at the Lumbridge river with the cooks on the permanent fire (FISH_BANK=lumbridge). Practice proves the
// loop (extra:fish-cook-lumbridge-fire); these tests hold its choices, and the shop states that practice does not have.
import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gerrantCoins, lumbridgeKitLack, lumbridgeLoad, parseKitAlso, parseKitOnly, pickLumbridgeFishSpot, runLumbridgeFlyCooking, waitPastLevelBox } from '../src/gather/fishing';
import { xpForLevel } from '../../core/src/xp-curve';
import { safeStop } from '../../../scripts/route/retry-safe-stop';

const FISHING_LEFT = xpForLevel(99) - xpForLevel(74), COOKING_LEFT = xpForLevel(99) - xpForLevel(33);

describe('the choice of a river spot', () => {
    const spot = (index: number, x: number, z: number) => ({ index, id: 329, name: 'Fishing spot', x, z, distance: 1, reachable: true, optionsWithIndex: [{ opIndex: 1, text: 'Lure' }, { opIndex: 3, text: 'Bait' }] });
    const state = (worldX: number, worldZ: number, spots: ReturnType<typeof spot>[]): any => ({ player: { worldX, worldZ, level: 0 }, nearbyNpcs: spots, inventory: [], skills: [] });
    const steps = (from: { x: number; z: number }) => (s: { x: number; z: number }) => Math.max(Math.abs(s.x + 1 - from.x), Math.abs(s.z - from.z));

    test('counts the way to the fire while fish go there: from the middle of the river the south school wins', () => {
        const north = spot(1, 3238, 3251), south = spot(2, 3239, 3242);
        const at = state(3240, 3247, [north, south]);
        expect(pickLumbridgeFishSpot(at, steps({ x: 3240, z: 3247 }), true)?.index).toBe(2);
        expect(pickLumbridgeFishSpot(at, steps({ x: 3240, z: 3247 }), false)?.index).toBe(1);
    });

    test('stays at the spot beside the account when a move costs more steps than it saves', () => {
        const north = spot(1, 3238, 3252), south = spot(2, 3239, 3241);
        expect(pickLumbridgeFishSpot(state(3239, 3252, [north, south]), steps({ x: 3239, z: 3252 }), true)?.index).toBe(1);
    });

    test('takes a spot of no other water, and none without a way', () => {
        const other = spot(3, 3104, 3424), south = spot(2, 3239, 3242);
        expect(pickLumbridgeFishSpot(state(3240, 3247, [other]), () => 5, true)).toBeUndefined();
        expect(pickLumbridgeFishSpot(state(3240, 3247, [south]), () => null, true)).toBeUndefined();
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

    test('the price of the feathers rises by one coin each 50, up to 12', () => {
        expect(gerrantCoins(50, false)).toBe(100);
        expect(gerrantCoins(600, true)).toBe(4_455);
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
});

describe('Gerrant', () => {
    const stops: (() => void)[] = [];
    afterAll(() => { for (const stop of stops) stop(); });

    /** An account at Port Sarim with a knife and a log, and a shop with `shelf` feathers. */
    const atShop = (shelf: number, coins: number) => {
        let tick = 0, open = false;
        const listeners = new Set<() => void>(), walks: string[] = [];
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        stops.push(() => clearInterval(timer));
        const player = { worldX: 3029, worldZ: 3217, level: 0 };
        const inv = [{ slot: 0, id: 995, name: 'Coins', count: coins }, { slot: 1, id: 946, name: 'Knife', count: 1 }, { slot: 2, id: 1511, name: 'Logs', count: 1 }];
        const shop = [{ slot: 2, id: 309, name: 'Fly fishing rod', count: 5, buyPrice: 5 }, { slot: 6, id: 314, name: 'Feather', count: shelf, buyPrice: 2 }];
        const gerrant = { index: 7, id: 558, name: 'Gerrant', x: 3014, z: 3224, distance: 1, optionsWithIndex: [{ opIndex: 3, text: 'Trade' }] };
        const xp: Record<string, number> = { Fishing: xpForLevel(74), Cooking: xpForLevel(33) };
        const skills = [{ name: 'Fishing', level: 74, baseLevel: 74, experience: xp.Fishing }, { name: 'Hitpoints', level: 75, baseLevel: 75, experience: 0 }];
        const s: any = {
            name: 'RiverKitFixture', tick: () => tick, ended: new Promise(() => {}),
            onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
            bankView: () => null,
            direct: async (a: { type: string; slot?: number; amount?: number }) => {
                if (a.type === 'closeModal') open = false;
                if (a.type !== 'shopBuy') return;
                const row = shop.find(r => r.slot === a.slot)!, n = Math.min(a.amount!, row.count, Math.floor(inv[0]!.count / row.buyPrice));
                if (n <= 0) return;
                row.count -= n;
                inv[0]!.count -= n * row.buyPrice;
                const have = inv.find(i => i.id === row.id);
                if (have) have.count += n;
                else inv.push({ slot: inv.length, id: row.id, name: row.name, count: n });
            },
            sdk: {
                getState: () => ({ tick, player, skills, inventory: inv, nearbyNpcs: [gerrant], nearbyLocs: [], shop: { isOpen: open, shopItems: shop } }),
                getInventory: () => inv,
                getSkill: (name: string) => (name === 'Fishing' ? { level: 74, baseLevel: 74 } : name === 'Cooking' ? { level: 33, baseLevel: 33 } : { level: 75, baseLevel: 75 }),
                getSkillXp: (name: string) => xp[name] ?? 0,
                findNearbyNpc: () => gerrant,
                sendInteractNpc: async () => { open = true; return { success: true }; },
            },
        };
        const run = (stop = () => false) => runLumbridgeFlyCooking(s, {
            skill: 'fishing', method: 'staged', handling: 'drop', args: ['fly', '4000', '4000'],
            env: { FISH_BANK: 'lumbridge', FISH_COOK_99: '1', FISH_KIT_ONLY: '3109/3167' },
            deps: { walkTargetPersist: async (_: unknown, to: { x: number; z: number }) => { walks.push(`${to.x},${to.z}`); player.worldX = to.x; player.worldZ = to.z; return { ok: true }; } },
        } as any, stop);
        return { run, walks, held: (id: number) => inv.find(i => i.id === id)?.count ?? 0 };
    };

    test('a kit-only run buys the rod and the feathers, and goes to no bank with the coins in the pack', async () => {
        const w = atShop(1_000, 5_000);
        const out = await w.run();
        expect(out.ok, out.detail).toBe(true);
        expect(out.resultLine).toStartWith('lumbridge_kit ok=true');
        expect(w.held(309)).toBe(1);
        expect(w.held(314)).toBe(598);
        expect(w.walks).toEqual(['3014,3224']);
    });

    test('a drained shelf is a logged-out wait of one tick for each feather that is missing', async () => {
        const w = atShop(200, 5_000);
        const out = await w.run();
        expect(out.ok).toBe(false);
        expect(w.held(314)).toBe(200);
        expect(out.resultLine).toContain('(wait_offline=398)');
        // The next login buys only the rest.
        expect(lumbridgeKitLack(w.held, FISHING_LEFT)).toEqual({ rod: false, feathers: 398, knife: false, log: false });
        // The wait is no safe stop: a second start at once finds the same shelf.
        expect(safeStop(`RESULT fail ${out.resultLine}`)).toBe(false);
    });

    test('a run that is stopped gives the line of a safe stop, so the same step goes on after it', async () => {
        const out = await atShop(1_000, 5_000).run(() => true);
        expect(out.ok).toBe(false);
        expect(safeStop(`RESULT fail ${out.resultLine}`), out.resultLine).toBe(true);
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
