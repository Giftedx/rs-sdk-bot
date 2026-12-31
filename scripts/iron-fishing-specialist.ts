// Fishing 1 to 99 of a new Iron Man account that nobody helps: no trade, no helper account, no Grand Exchange.
// 1. Eight normal logs west of Lumbridge give Firemaking 30, and a lump of swamp tar comes from the swamp on the way.
// 2. Port Sarim: the tutorial runes pay for the fly rod, the flour and two ships. The tar and the flour, warmed on the last
//    fire, are the swamp paste that Sea Slug takes.
// 3. A knife lies on the way through Karamja. Sea Slug gives 179,375 Fishing XP: level 74, which opens the Fishing Guild.
// 4. The harpoon of Port Sarim, or the one that lies in the guild, catches tuna and swordfish.
//    They pay for the feathers in the guild shop.
// 5. Fly fishing with the knife reset at the river beside the guild, one roll each 3 ticks, to 99.
// Usage: bun scripts/iron-fishing-specialist.ts <account>   Env: CAP (default 4600 ticks)
import { existsSync } from 'node:fs';
import { finish, getWorld, openBot, accountOf } from '../packages/core/src/bot';
import { disembark, sail } from '../packages/core/src/boat';
import { countById } from '../packages/core/src/inventory-count';
import type { Session } from '../packages/core/src/inprocess';
import { attachOwnKillLootGuard } from '../packages/core/src/loot/own-kill';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { goTo } from '../packages/core/src/walk';
import { tileKnownBlocked } from '../packages/core/src/world';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { DRAYNOR_ENTRY } from '../packages/workers/src/agility/entry';
import { openShopNpc } from '../packages/workers/src/bank-artisan/amulet-trip';
import { createFishingDriver, runStagedFishing } from '../packages/workers/src/gather/fishing';
import { dropSlotsBurst } from '../packages/workers/src/gather/knife-reset';
import { lightRiverFire } from '../packages/workers/src/gather/river-fire';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { runSeaSlugQuest } from './generated/quest-seaslug';
import { SKILL_MULTI3_MAKE1_A, skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';
import { chop, LUMBRIDGE_WEST_TREES } from './route/fm-unlock';

const ID = {
    coins: 995, axe: 1351, tinderbox: 590, logs: 1511, knife: 946, tar: 1939, flour: 1933, rawPaste: 1940, paste: 1941,
    rod: 309, feather: 314, harpoon: 311, bread: 2309, net: 303, rawTuna: 359, rawSwordfish: 371, pot: 1931,
} as const;
const RUNES = [556, 558, 555, 557, 559] as const;
/** The tar piles nearest to the way from the trees to the road; the next one serves when another player took one. */
const TARS = [{ x: 3164, z: 3187 }, { x: 3171, z: 3191 }, { x: 3171, z: 3177 }, { x: 3164, z: 3169 }, { x: 3179, z: 3190 }];
const ROAD_LOGS = { x: 3089, z: 3266 };
/** From the swamp to the road logs, clear of the jail guards and the dark wizards of Draynor, who attack a new account. */
const NORTH_ROAD = [{ x: 3150, z: 3240, tol: 3 }, { x: 3140, z: 3263, tol: 2 }, { x: 3128, z: 3264, tol: 3 }, { x: 3104, z: 3262, tol: 2 }, { x: ROAD_LOGS.x, z: ROAD_LOGS.z, tol: 1 }];
const BETTY = { x: 3013, z: 3258 }, GERRANT = { x: 3013, z: 3225 }, WYDIN = { x: 3014, z: 3207 };
const KNIFE_SPAWN = { x: 2903, z: 3148 };
/** Five coin spawns, 18 coins, south of the Brimhaven dock (maps/m43_49.jm2). */
const BRIMHAVEN_COINS = [{ x: 2768, z: 3198 }, { x: 2767, z: 3199 }, { x: 2765, z: 3198 }, { x: 2767, z: 3197 }, { x: 2772, z: 3197 }];
const HARPOON_SPAWN = { x: 2605, z: 3396 }, ROACHEY = { x: 2597, z: 3400 }, DOCK = { x: 2604, z: 3416 };
const RIVER = { x: 2566, z: 3370 };
/** Logs that Firemaking 30 burns, and those that stay for the knife. */
export const BURN_LOGS = 8, KNIFE_LOGS = 2;
/** The fly fishing XP that one feather gives, a little below the mean of levels 75 to 99 (measured 1,479). */
export const XP_PER_FEATHER = 1_450;

/** What the shop asks for the next `count` feathers with `stock` on the shelf (shop.rs2 calc_shop_value, base 2, delta 1%). */
export function featherCost(count: number, stock: number, base = 1_500): number {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += Math.floor(2 * Math.max(100, 1000 + 10 * Math.max(-1000, Math.min(5000, base - (stock - i)))) / 1000);
    return sum;
}
/** What the guild shop pays for `count` raw fish of one kind (70% of the value, 1% less for each one on the shelf). */
export function saleValue(count: number, value: number, shelf = 0): number {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += Math.floor(value * Math.max(100, 700 - 10 * (shelf + i)) / 1000);
    return sum;
}
/** The feathers that `coins` buy. */
export function feathersFor(coins: number, stock: number): number {
    let n = 0;
    while (n < stock && featherCost(n + 1, stock) <= coins) n++;
    return n;
}
/** The feathers still to buy for 99 from `xp` with `held` in the pack. */
export const feathersShort = (xp: number, held: number): number => Math.max(0, Math.ceil((xpForLevel(99) - xp) / XP_PER_FEATHER) + 6 - held);

export async function runIronFishing(s: Session, stop: () => boolean, cap: number): Promise<string> {
    const t0 = s.tick();
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const slot = (id: number) => inv().find(i => i.id === id)?.slot;
    const xp = () => s.sdk.getSkillXp('Fishing') ?? 0;
    const level = (name: string) => s.sdk.getSkill(name)?.baseLevel ?? 1;
    const pos = () => s.sdk.getState()!.player!;
    const mark = (step: string) => console.log(`IRON_FISH ${JSON.stringify({ step, tick: s.tick() - t0, at: `${pos().worldX},${pos().worldZ}`, energy: pos().runEnergy, coins: held(ID.coins), fishing: level('Fishing'), xp: xp() })}`);
    const live = () => { if (stop()) throw Error('stopped'); };
    const go = async (to: { x: number; z: number }, what: string) => {
        live();
        const r = await goTo(s, await getWorld(), { ...to, level: 0 }, accountOf(s), { legTimeoutTicks: 150 });
        if (!r.ok) throw Error(`${what}: ${r.detail ?? r.reason}`);
    };
    const via = (points: readonly { x: number; z: number; tol: number }[]) => walkWaypointsSafe(s, points.map(p => [p.x, p.z, p.tol] as [number, number, number]), stop);
    const take = async (id: number, at: { x: number; z: number }, need = true, waitFor = 12) => {
        const before = held(id);
        for (let i = 0; i < waitFor && held(id) <= before; i++) {
            live();
            const g = (s.sdk.getState()?.groundItems ?? []).find((o: { id: number; x: number; z: number }) => o.id === id && Math.abs(o.x - at.x) <= 2 && Math.abs(o.z - at.z) <= 2);
            if (!g) { if (!need && i > 1) return false; await waitTicks(s, 1); continue; }
            await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await waitUntil(s, () => held(id) > before, { timeoutTicks: 6 });
        }
        if (held(id) <= before && need) throw Error(`no item ${id} at ${at.x},${at.z}`);
        return held(id) > before;
    };
    const dropAll = async (keep: ReadonlySet<number>) => {
        const slots = inv().filter(i => !keep.has(i.id)).map(i => i.slot);
        await dropSlotsBurst(a => s.direct(a), slots, { perTick: 5, step: () => waitTicks(s, 1).then(() => undefined) });
    };
    const shelf = (id: number) => (s.sdk.getState()?.shop?.shopItems ?? []).find((i: { id: number }) => i.id === id);
    const sell = async (ids: readonly number[]) => {
        for (let round = 0; round < 12 && ids.some(id => held(id) > 0); round++) {
            live();
            const before = inv().length + ids.reduce((n, id) => n + held(id), 0);
            const rows = ids.filter(id => held(id) > 0);
            await Promise.all(rows.slice(0, 5).map(id => s.direct({ type: 'shopSell', slot: slot(id)!, amount: 10, reason: 'SDK' })));
            await waitUntil(s, () => inv().length + ids.reduce((n, id) => n + held(id), 0) !== before, { timeoutTicks: 3 });
        }
    };
    const buy = async (id: number, count: number, what: string) => {
        const goal = held(id) + count;
        for (let tries = 0; tries < 6 && held(id) < goal; tries++) {
            live();
            const row = shelf(id);
            if (!row) throw Error(`${what}: not on the shelf`);
            const had = held(id);
            await s.direct({ type: 'shopBuy', slot: row.slot, amount: 1, reason: 'SDK' });
            await waitUntil(s, () => held(id) > had, { timeoutTicks: 3 });
        }
        if (held(id) < goal) throw Error(`${what}: not bought, coins ${held(ID.coins)}`);
    };

    const runOn = () => ((s.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
    let runClick = -10;
    s.onTick(() => {
        if (runOn() || s.tick() - runClick < 3 || (s.sdk.getState()?.player?.runEnergy ?? 0) < 5) return;
        runClick = s.tick();
        void s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
    });

    // 1. Firemaking 30 and the tar.
    await skipTutorialFast(s, stop);
    await dropAll(new Set([ID.axe, ID.tinderbox, ID.bread, ID.net, ...RUNES]));
    mark('start');
    await go(LUMBRIDGE_WEST_TREES, 'trees');
    await chop(s, BURN_LOGS);
    mark('chopped');
    const refused = new Set<string>();
    const fireAt = (x: number, z: number) => (s.sdk.getState()?.nearbyLocs ?? []).find(l => /^fire$/i.test(l.name) && l.x === x && l.z === z);
    /** Lights one log on the nearest free tile. The fire moves the player one tile west, which is the next tile. */
    const light = async (): Promise<boolean> => !!await lightRiverFire(s, {
        log: ID.logs, over: stop, fireAt, refused, lightTicks: 30,
        tile: (me, plane) => {
            const locs = s.sdk.getState()?.nearbyLocs ?? [];
            const free: { x: number; z: number; d: number }[] = [];
            for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
                const x = me.x + dx, z = me.z + dz;
                if (refused.has(`${x},${z}`) || tileKnownBlocked(plane, x, z) || locs.some(l => l.x === x && l.z === z)) continue;
                free.push({ x, z, d: Math.max(Math.abs(dx), Math.abs(dz)) + (dx > 0 ? 0.5 : 0) });
            }
            return free.sort((q, r) => q.d - r.d)[0];
        },
    });
    for (let n = 1; n < BURN_LOGS; n++) if (!await light()) throw Error(`log ${n} did not burn`);
    mark('burned');
    // The last log to burn lights the fire of the paste in Port Sarim.
    for (const at of [...TARS, ...TARS]) {
        if (held(ID.tar)) break;
        await go(at, 'swamp tar');
        await take(ID.tar, at, false);
    }
    if (!held(ID.tar)) throw Error('no swamp tar');
    mark('tar');

    // 2. Port Sarim.
    await via(NORTH_ROAD);
    for (let n = 0; n < KNIFE_LOGS; n++) await take(ID.logs, ROAD_LOGS, false);
    // Another player can hold the two logs: one tree of Draynor then gives the log of the knife.
    if (held(ID.logs) < 2) await chop(s, 2);
    mark('road logs');
    await via([{ x: 3060, z: 3265, tol: 3 }]);
    await go(BETTY, 'Betty');
    await openShopNpc(s, /^betty$/i, 'Betty');
    await sell(RUNES);
    await s.direct({ type: 'closeShop', reason: 'SDK' });
    mark('runes sold');
    await go(GERRANT, 'Gerrant');
    await openShopNpc(s, /^gerrant$/i, 'Gerrant');
    await sell([ID.net]);
    await buy(ID.rod, 1, 'fly rod');
    // A harpoon of 5 coins saves the walk to the one that lies in the guild. The two ships take 60, and the flour 12 less what the bread brings.
    if (held(ID.coins) >= 2 * DRAYNOR_ENTRY.fare + 5 + (held(ID.bread) > 0 ? 3 : 12) && (shelf(ID.harpoon)?.count ?? 0) > 0) await buy(ID.harpoon, 1, 'harpoon');
    await s.direct({ type: 'closeShop', reason: 'SDK' });
    await go(WYDIN, 'Wydin');
    await openShopNpc(s, /^wydin$/i, 'Wydin');
    await sell([ID.bread]);
    await buy(ID.flour, 1, 'flour');
    await s.direct({ type: 'closeShop', reason: 'SDK' });
    mark('flour');
    for (let tries = 0; tries < 4 && !held(ID.rawPaste); tries++) {
        await s.direct({ type: 'useItemOnItem', sourceSlot: slot(ID.tar)!, targetSlot: slot(ID.flour)!, reason: 'SDK' });
        await waitUntil(s, () => held(ID.rawPaste) > 0, { timeoutTicks: 2 });
    }
    if (!held(ID.rawPaste)) throw Error('no raw paste');
    await via([{ x: 3027, z: 3217, tol: 0 }]);
    const fire = () => (s.sdk.getState()?.nearbyLocs ?? []).filter(l => /^fire$/i.test(l.name) && l.distance <= 6)[0];
    if (!fire() && !await light()) throw Error('no fire for the paste');
    for (let tries = 0; tries < 4 && !held(ID.paste); tries++) {
        const f = fire();
        if (!f) throw Error('no fire for the paste');
        await s.direct({ type: 'useItemOnLoc', itemSlot: slot(ID.rawPaste)!, x: f.x, z: f.z, locId: f.id, reason: 'SDK' });
        await waitUntil(s, () => held(ID.paste) > 0, { timeoutTicks: 8 });
    }
    if (!held(ID.paste)) throw Error('no swamp paste');
    if (level('Firemaking') < 30) throw Error(`Firemaking ${level('Firemaking')}`);
    mark('paste');

    // 3. The ships, the knife and Sea Slug.
    const ship = async (npc: RegExp, choices: RegExp[], deck: { x: number; z: number }, what: string) => {
        const r = await sail(s, { npc, choices, deck, stop, retryTicks: 1 });
        if (!r.ok) throw Error(`${what}: ${r.detail}`);
        const g = await disembark(s, { stop, attempts: 6, missTicks: 1 });
        if (!g.ok) throw Error(`${what} gangplank: ${g.detail}`);
        mark(what);
    };
    await via([DRAYNOR_ENTRY.dock]);
    await ship(/^(seaman|captain tobias)/i, [/^yes please/i], DRAYNOR_ENTRY.musaDeck, 'Karamja');
    await go(KNIFE_SPAWN, 'knife');
    // Another player can hold the knife: it comes back, and no other knife is nearer.
    await take(ID.knife, KNIFE_SPAWN, true, 200);
    mark('knife');
    if (held(ID.coins) < DRAYNOR_ENTRY.fare) {
        for (const at of BRIMHAVEN_COINS) {
            if (held(ID.coins) >= DRAYNOR_ENTRY.fare) break;
            await go(at, 'coin spawns');
            await take(ID.coins, at, false);
        }
        mark('coin spawns');
    }
    await go({ x: 2774, z: 3228 }, 'Brimhaven dock');
    await ship(/^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], DRAYNOR_ENTRY.ardougneDeck, 'Ardougne');
    await via([{ x: 2716, z: 3302, tol: 2 }]);
    mark('Caroline');
    if (!await runSeaSlugQuest(s, { keepAlive: true, eatAt: 0, stop, cap: 900 })) throw Error('Sea Slug did not finish');
    mark('Sea Slug');

    // 4. Feathers from the harpoon catch.
    const keep = new Set<number>([ID.coins, ID.knife, ID.logs, ID.rod, ID.feather, ID.harpoon]);
    await dropAll(keep);
    if (!held(ID.harpoon)) {
        await go(HARPOON_SPAWN, 'guild harpoon');
        await take(ID.harpoon, HARPOON_SPAWN, true, 200);
        mark('harpoon');
    }
    const driver = createFishingDriver(s, stop);
    const fish = [ID.rawSwordfish, ID.rawTuna];
    const left = () => cap - (s.tick() - t0);
    const shelves = { feathers: 1_500, swordfish: 0, tuna: 0, tick: s.tick() };
    // The shop puts one feather back each tick (fishing_guild.inv); the raw fish leave the shelf much slower. 30 ticks of margin.
    const feathersNow = () => Math.min(1_500, shelves.feathers + Math.max(0, s.tick() - shelves.tick - 30));
    for (let trip = 1; feathersShort(xp(), held(ID.feather)) > 0; trip++) {
        if (trip > 8) throw Error('eight loads of fish did not pay the feathers');
        await go(DOCK, 'guild dock');
        // A load ends when it pays the feathers that are short, or when the pack is full. The fish shelves count as the last visit left them.
        const short = () => featherCost(feathersShort(xp(), held(ID.feather)), feathersNow()) - held(ID.coins)
            - saleValue(held(ID.rawSwordfish), 200, shelves.swordfish) - saleValue(held(ID.rawTuna), 100, shelves.tuna);
        while (inv().length < 28 && short() > 0) {
            await runStagedFishing(driver, {
                method: 'harpoon', amount: Math.max(1, Math.min(Math.floor(short() / 140), 28 - inv().length)), cap: Math.max(50, left()),
                maxAttempts: 1500, progressTicks: 200, xpRate: 25, knife: { make1: SKILL_MULTI3_MAKE1_A },
            });
        }
        mark(`load ${trip}`);
        await go(ROACHEY, 'Roachey');
        await openShopNpc(s, /^roachey$/i, 'Roachey');
        await sell(fish);
        for (let round = 0; round < 40; round++) {
            live();
            const row = shelf(ID.feather);
            const n = Math.min(feathersShort(xp(), held(ID.feather)), feathersFor(held(ID.coins), row?.count ?? 0));
            if (!row || n < 1) break;
            const had = held(ID.feather), clicks: number[] = [];
            for (let rest = n; rest > 0 && clicks.length < 5;) { const c = rest >= 10 ? 10 : rest >= 5 ? 5 : 1; clicks.push(c); rest -= c; }
            await Promise.all(clicks.map(amount => s.direct({ type: 'shopBuy', slot: row.slot, amount, reason: 'SDK' })));
            await waitUntil(s, () => held(ID.feather) > had, { timeoutTicks: 3 });
        }
        shelves.feathers = shelf(ID.feather)?.count ?? shelves.feathers;
        shelves.tick = s.tick();
        shelves.swordfish = shelf(ID.rawSwordfish)?.count ?? 0;
        shelves.tuna = shelf(ID.rawTuna)?.count ?? 0;
        await s.direct({ type: 'closeShop', reason: 'SDK' });
        mark(`feathers ${held(ID.feather)}`);
    }

    // 5. The river. When the feathers end short of 99, the harpoon does the rest in the guild.
    await dropAll(new Set([ID.coins, ID.knife, ID.logs, ID.rod, ID.feather, ID.harpoon]));
    await go(RIVER, 'river');
    mark('river');
    const last = (method: 'fly' | 'harpoon') => runStagedFishing(driver, {
        method, amount: 3000, untilLevel: 99, cap: Math.max(200, left()), maxAttempts: 2500, progressTicks: 420, xpRate: 25,
        knife: { make1: SKILL_MULTI3_MAKE1_A, drop: true },
    });
    try {
        await last('fly');
    } catch (error) {
        if (!/bait exhausted/.test(String(error))) throw error;
        mark('no feathers');
        await go(DOCK, 'guild dock');
        await last('harpoon');
    }
    mark('99');
    console.log(`IRON_FISH_LOGS ${held(ID.logs)}`);
    return `level=${level('Fishing')} xp=${xp()} ticks=${s.tick() - t0} feathersLeft=${held(ID.feather)}`;
}

if (import.meta.main) {
    const account = process.argv[2];
    if (!account) throw Error('usage: bun scripts/iron-fishing-specialist.ts <account>');
    const cap = Number(process.env.CAP ?? 4600);
    let stopFlag = false;
    const s = await openBot(account, { onStop: async () => { stopFlag = true; } });
    // The two guards of a solo run: only spawns and own piles from the ground, and no shop buy that ends the status.
    attachOwnKillLootGuard(s);
    const offShop = attachIronmanShopGuard(s, { account: s.name });
    const start = s.tick();
    const stop = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || s.tick() - start >= cap;
    let ok = false, detail = '';
    try {
        detail = await runIronFishing(s, stop, cap);
        ok = /^level=99\b/.test(detail);
    } catch (error) {
        const p = s.sdk.getState()?.player;
        detail = `${String(error)} at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${s.tick() - start}`;
    } finally {
        offShop();
    }
    await finish([s], ok, detail);
}
