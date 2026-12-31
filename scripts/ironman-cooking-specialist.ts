// Iron Man, new account to 99 Cooking with no supply from another player.
// 1. Pickpocket men in Lumbridge for 60 coins. They pay the two boat fares.
// 2. Sail Port Sarim, Musa Point, Brimhaven, Ardougne. Pickpocket warriors, guards and knights for the fish money.
//    The food comes from the Baker's stall, 8 cakes at first and one at a time between the pockets (baker-tuck.ts).
// 3. Sail back to Port Sarim with the coins.
// 4. Chop normal logs beside Gerrant's shop, and cook his raw sardines on a fire inside the shop. Each sardine is 40 XP before the 25x rate at level 1 (cooking_generic.dbrow raw_sardine).
// Usage: bun scripts/ironman-cooking-specialist.ts <account> [FROM=full|ardougne|cook] [CAP=7000]
import { existsSync } from 'node:fs';
import { disembark, sail } from '../packages/core/src/boat';
import { hasIronmanLossGate } from '../packages/core/src/ironman-loss-gate';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { restockAtBank } from '../packages/workers/src/shared/specialist-common';
import {
    BAKER_TUCK_TILE, bakerEastSight, bakerSeesTile, guardSeesTuck, stealAtBakerTuck, tuckStall, type TuckLoc,
} from '../packages/workers/src/gather/baker-tuck';
import type { BakerNpc } from '../packages/workers/src/gather/stall-sight';
import {
    chebDist, closeWithin, finish, foodBitesCount, itemQty, logoutSession, openBot,
    skipTutorialFast, waitTicks, walkWaypointsSafe,
} from './gathering-specialist-lib';
import { runArdougneStunRelogThieving } from './thieving-specialist';

export const COINS = 995, AXE = 1351, TINDERBOX = 590, LOGS = 1511;
export const RAW_SARDINE = 327, SARDINE = 325, BURNT_FISH = 369;
export const XP_99 = 998_458;
export const BREAD = 2309, SHRIMPS = 315;
/** Two fares of 30 coins, there or back (sailors.rs2, customs_officer.rs2). */
export const BOAT_COINS = 60;
/** The bank of a new account holds 25 coins (tutorial.rs2 tutorial_complete). They pay the rest of the fares when the pockets of Lumbridge took the health first. */
const BANK_COINS = 25;
const DRAYNOR_BANK = { x: 3092, z: 3245, level: 0 };
const SHOP = { x: 3014, z: 3223 };
/** Tiles inside the shop with no table, shelf, barrel or wall decoration (m47_50.jm2): a fire can stand on each. */
const FIRE_TILES = [[3015, 3223], [3016, 3223], [3015, 3224], [3016, 3224], [3015, 3225], [3014, 3224], [3014, 3223]] as const;
const KEEP = new Set([COINS, AXE, TINDERBOX, LOGS, BREAD, SHRIMPS]);
const SAILOR = [/^yes please/i], CUSTOMS = [/journey on this ship/i, /search away/i, /^ok\.?$/i];
const USER_EVENTS = 5;

/** Coins for the fish that the remaining XP needs: about 306 coins for 28 fish at a full shelf of 200, and `spare` fish that burn. */
export const sardineCoins = (xp: number, spare = 25): number => Math.ceil((Math.max(0, XP_99 - xp) / 1000 + spare) * 11.2);

/** The buy clicks for `want` fish: chunks of 10, 5 and 1, at most `events` in one tick. The last click rounds up when single fish would need more clicks: the server stops at a full pack or the last coin (shop.rs2 buy_item). */
export function buyChunks(want: number, events = USER_EVENTS): (10 | 5 | 1)[] {
    const out: (10 | 5 | 1)[] = [];
    while (want > 0 && out.length < events) {
        const last = out.length === events - 1;
        const c = want >= 10 || (last && want > 5) ? 10 : want >= 5 || (last && want > 1) ? 5 : 1;
        out.push(c);
        want -= c;
    }
    return out;
}

const COOK_KIT = new Set([COINS, AXE, TINDERBOX, LOGS, RAW_SARDINE]);
type Item = { id: number; slot: number };
/** One cooking tick: the raw fish to use and up to 4 cooked or burnt fish to drop before it, so a drop costs no tick. */
export function cookTick(inv: readonly Item[], lastSlot: number, events = USER_EVENTS): { raw?: number; drops: number[] } {
    const raws = inv.filter(i => i.id === RAW_SARDINE).map(i => i.slot);
    const raw = raws.find(slot => slot !== lastSlot) ?? raws[0];
    const drops = inv.filter(i => !COOK_KIT.has(i.id)).map(i => i.slot).slice(0, raw === undefined ? events : events - 1);
    return { raw, drops };
}

export interface CookOptions { stop: () => boolean; gap?: number; round?: number }

const pos = (s: Session) => s.sdk.getState()?.player;
const near = (s: Session, at: { x: number; z: number }, tol: number) => {
    const p = pos(s);
    return !!p && p.level === 0 && chebDist(at, { x: p.worldX, z: p.worldZ }) <= tol;
};
const slotOf = (s: Session, id: number) => s.sdk.getInventory().find(i => i.id === id)?.slot;
const cookXp = (s: Session) => s.sdk.getSkillXp('Cooking') ?? 0;

async function chopLogs(s: Session, want: number, stop: () => boolean): Promise<number> {
    const t0 = s.tick();
    const goal = itemQty(s, LOGS) + Math.min(want, 28 - s.sdk.getInventory().length);
    let target = '', since = 0, had = itemQty(s, LOGS);
    while (!stop() && itemQty(s, LOGS) < goal) {
        const st = s.sdk.getState();
        const trees = (st?.nearbyLocs ?? [])
            .filter(l => /^tree$/i.test(l.name) && l.optionsWithIndex.some((o: { text: string }) => /^chop/i.test(o.text)) && chebDist(l, SHOP) <= 24)
            .sort((a, b) => a.distance - b.distance);
        const now = itemQty(s, LOGS);
        const standing = trees.some(l => `${l.x},${l.z}` === target);
        // A level-up window ends the chop.
        const dialog = s.sdk.getDialog()?.isOpen === true;
        if (dialog) await s.direct({ type: 'closeModal', reason: 'SDK' });
        if (!standing || now > had || dialog || s.tick() - since > 40) {
            had = now;
            const tree = trees.find(l => (l as { reachable?: boolean }).reachable !== false) ?? trees[0];
            if (tree) {
                target = `${tree.x},${tree.z}`;
                since = s.tick();
                const op = tree.optionsWithIndex.find((o: { text: string }) => /^chop/i.test(o.text))!.opIndex;
                await s.direct({ type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: op, reason: 'SDK' });
            } else if (!near(s, { x: 3006, z: 3225 }, 6)) await walkWaypointsSafe(s, [[3009, 3218, 1], [3006, 3224, 2]], stop);
        }
        await waitTicks(s, 1);
    }
    return s.tick() - t0;
}

/** Cooks Gerrant's sardines to 99. Returns the ticks by activity. */
export async function cookSardines(s: Session, o: CookOptions): Promise<Record<string, number>> {
    const gap = o.gap ?? 3, round = o.round ?? 8;
    const use = { chop: 0, light: 0, shop: 0, cook: 0, walk: 0, trips: 0, fires: 0, burnt: 0 };
    const bad = new Set<string>(), gaps: Record<number, number> = {};
    let lightLogs = 0, lastXp = cookXp(s), lastXpTick = -99;
    let lastCook = -99, lastSlot = -1, lastTrade = -99, lastLight = -99, burntSeen = 0;
    const off = hasIronmanLossGate(s.client) ? attachIronmanShopGuard(s, { account: s.name }) : undefined;
    const fire = () => (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => /^fire$/i.test(l.name) && chebDist(l, SHOP) <= 6).sort((a, b) => a.distance - b.distance)[0];
    const toShop = async () => {
        const t = s.tick();
        await walkWaypointsSafe(s, [[3014, 3218, 1], [SHOP.x, SHOP.z, 0]], o.stop);
        use.walk += s.tick() - t;
    };
    try {
        while (!o.stop() && cookXp(s) < XP_99) {
            const t = s.tick(), st = s.sdk.getState(), inv = s.sdk.getInventory();
            if (cookXp(s) > lastXp) {
                const d = Math.min(20, t - lastXpTick);
                gaps[d] = (gaps[d] ?? 0) + 1;
                lastXp = cookXp(s);
                lastXpTick = t;
            }
            const burnt = inv.filter(i => i.id === BURNT_FISH).length;
            if (burnt > burntSeen) use.burnt += burnt - burntSeen;
            burntSeen = burnt;
            const { raw, drops } = cookTick(inv, t - lastCook <= 3 ? lastSlot : -1);
            const f = fire(), logs = itemQty(s, LOGS);
            // The log leaves the pack at the first try to light it and lies under the player until it burns.
            const p0 = pos(s);
            const lying = lastLight > 0 && !f ? st?.groundItems.find(g => g.id === LOGS && g.x === p0?.worldX && g.z === p0?.worldZ) : undefined;
            if (lying) {
                if (t - lastLight >= 14) {
                    const op = lying.optionsWithIndex?.find((o: { text: string }) => /^light$/i.test(o.text))?.opIndex ?? 4;
                    lastLight = t;
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    await s.direct({ type: 'interactGroundItem', x: lying.x, z: lying.z, itemId: LOGS, optionIndex: op, reason: 'SDK' });
                }
                await waitTicks(s, 1);
                use.light++;
                if (fire()) lastLight = -99;
                continue;
            }
            if (!f && lastLight > 0 && t - lastLight <= 3) { await waitTicks(s, 1); use.light++; if (fire()) lastLight = -99; continue; }
            if (!f && !logs) {
                lastLight = -99;
                use.chop += await chopLogs(s, round, o.stop);
                await toShop();
                continue;
            }
            if (!near(s, SHOP, 6)) { await toShop(); continue; }
            const raws = itemQty(s, RAW_SARDINE), coins = itemQty(s, COINS);
            const cookNow = async () => {
                lastCook = t;
                lastSlot = raw!;
                await s.direct({ type: 'useItemOnLoc', itemSlot: raw!, x: f!.x, z: f!.z, locId: f!.id, reason: 'SDK' });
            };
            if (st?.shop?.isOpen) {
                const row = st.shop.shopItems.find((i: { id: number; count: number }) => i.id === RAW_SARDINE);
                // With no log left, `round` slots stay free: the next logs go there while the fish wait.
                const free = 28 - inv.length - (logs ? 0 : round);
                const wait = raws <= 1 && !!row && row.count === 0;
                if (raws <= 1 && row && row.count > 0 && free > 0) {
                    if (coins < 13) throw Error(`out of coins at ${cookXp(s)} XP`);
                    use.trips++;
                    // Three buys, the close and the cook of the fish that stayed are the five clicks of one tick.
                    for (const amount of buyChunks(Math.min(free, row.count, Math.floor(coins / 13)), USER_EVENTS - 2)) {
                        await s.direct({ type: 'shopBuy', slot: row.slot, amount, reason: 'SDK' });
                    }
                }
                if (!wait) {
                    // The server refuses an item on a fire or a log while the shop hides the inventory (OpLocUHandler isComponentVisible).
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    if (raw !== undefined && f && s.tick() === t) await cookNow();
                }
                if (s.tick() === t) await waitTicks(s, 1);
                use.shop += s.tick() - t;
                continue;
            }
            // One fish stays: its slot is known before the bought fish show, so it cooks in the tick of the purchase.
            if (raws <= 1 && t - lastCook >= gap && (f || logs) && coins >= 13) {
                for (const slot of drops) await s.direct({ type: 'dropItem', slot, reason: 'SDK' });
                if (t - lastTrade >= 4) {
                    const npc = st?.nearbyNpcs.find(n => /^gerrant$/i.test(n.name));
                    const op = npc?.optionsWithIndex.find((x: { text: string }) => /^trade$/i.test(x.text))?.opIndex;
                    if (npc && op !== undefined) {
                        lastTrade = t;
                        await s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op, reason: 'SDK' });
                    }
                }
                await waitTicks(s, 1);
                use.shop++;
                continue;
            }
            if (raw === undefined) { await waitTicks(s, 1); use.shop++; continue; }
            // The server refuses each click while a fish cooks (cook_item p_delay).
            if (!f && t - lastCook < gap) { await waitTicks(s, 1); use.cook++; continue; }
            if (!f) {
                const p = pos(s)!;
                const fires = (st?.nearbyLocs ?? []).filter(l => /^fire$/i.test(l.name));
                const clear = FIRE_TILES.filter(([x, z]) => !bad.has(`${x},${z}`) && !fires.some(l => l.x === x && l.z === z));
                if (!clear.length) throw Error(`no tile for a fire, refused: ${[...bad].join(' ')}`);
                if (lastLight < 0 && !clear.some(([x, z]) => x === p.worldX && z === p.worldZ)) {
                    const [x, z] = clear.sort((a, b) => chebDist({ x: a[0], z: a[1] }, { x: p.worldX, z: p.worldZ }) - chebDist({ x: b[0], z: b[1] }, { x: p.worldX, z: p.worldZ }))[0]!;
                    await walkWaypointsSafe(s, [[x, z, 0]], o.stop);
                    if (s.tick() === t) await waitTicks(s, 1);
                    use.light += s.tick() - t;
                    if (pos(s)?.worldX !== x || pos(s)?.worldZ !== z) await s.bot.walkTo(x, z, 0);
                    continue;
                }
                if (lastLight > 0 && logs === lightLogs) {
                    // The server took no log: this tile holds something that refuses a fire (area_allow_loc_add).
                    bad.add(`${p.worldX},${p.worldZ}`);
                    console.log(`WARN fire refused at ${p.worldX},${p.worldZ}: ${(st?.gameMessages ?? []).slice(-3).map((m: { text: string }) => m.text).join(' / ')}`);
                    lastLight = -99;
                    continue;
                }
                {
                    lightLogs = logs;
                    const box = slotOf(s, TINDERBOX), log = slotOf(s, LOGS);
                    if (box === undefined || log === undefined) throw Error('no tinderbox or log for the fire');
                    lastLight = t;
                    use.fires++;
                    await s.direct({ type: 'useItemOnItem', sourceSlot: box, targetSlot: log, reason: 'SDK' });
                }
                await waitTicks(s, 1);
                use.light++;
                if (fire()) lastLight = -99;
                continue;
            }
            if (t - lastCook >= gap) {
                for (const slot of drops) await s.direct({ type: 'dropItem', slot, reason: 'SDK' });
                await cookNow();
            }
            await waitTicks(s, 1);
            use.cook++;
        }
    } finally {
        console.log(`COOK_GAPS ${JSON.stringify(gaps)}`);
        off?.();
    }
    return use;
}

async function boat(s: Session, npc: RegExp, choices: RegExp[], deck: { x: number; z: number }, stop: () => boolean): Promise<void> {
    const trip = await sail(s, { npc, choices, deck, stop });
    if (!trip.ok) throw Error(`boat of ${npc.source}: ${trip.detail}`);
    const ground = await disembark(s, { stop });
    if (!ground.ok) throw Error(`gangplank of ${npc.source}: ${ground.detail}`);
}

/** Steals `count` cakes, loaves or slices from the tucked tile of the east baker's stall, where no guard sees the thief. */
async function stealCakes(s: Session, count: number, stop: () => boolean, ticks = count * 14 + 20): Promise<boolean> {
    const t0 = s.tick(), before = foodBitesCount(s);
    let stolen = 0;
    try {
        await stealAtBakerTuck(s, {
            done: () => stop() || stolen >= count,
            deadline: s.tick() + ticks,
            maxWatched: count > 1 ? 30 : 3,
            onSteal: () => { stolen++; },
            walkTo: t => walkWaypointsSafe(s, [[2662, 3305, 2], [t.x, t.z, 1]], stop),
        });
    } catch (e) { console.log(`WARN cakes: ${String((e as Error)?.message ?? e).slice(0, 120)}`); }
    console.log(`CAKES bites=${before}->${foodBitesCount(s)} stolen=${stolen} coins=${itemQty(s, COINS)} ticks=${s.tick() - t0}`);
    return s.tick() !== t0;
}

if (import.meta.main) {
    // The pockets eat at their own line, as in thieving-specialist.ts. The Hitpoints floor of the session stays on.
    for (const guard of ['EAT_GUARD', 'FLEE_GUARD', 'PRAYER_GUARD']) process.env[guard] ??= '0';
    // Stalls pay no coins. The levels up to 55 come from pockets, which do.
    process.env.THIEVING_STALLS ??= '0';
    const args = process.argv.slice(2);
    const account = args.find(a => !a.includes('='));
    if (!account) throw Error('usage: bun scripts/ironman-cooking-specialist.ts <account> [FROM=full|ardougne|cook] [CAP=7000]');
    const setting = (key: string, fallback: string) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? process.env[key] ?? fallback;
    const from = setting('FROM', 'full'), cap = Number(setting('CAP', '7000'));
    let stopFlag = false, stopReason = '', token = 1, relogging = false, done = 0;
    const open = async (): Promise<Session> => {
        const mine = token;
        return openBot(account, {
            onStop: async (_s, why) => { if (mine === token) { stopReason ||= why; stopFlag = true; } },
            onSessionEnd: async (sess, detail) => { if (!relogging) await finish([sess], false, `unexpected end: ${detail}`); },
        });
    };
    let main = await open(), start = main.tick();
    const elapsed = () => done + Math.max(0, main.tick() - start);
    const stop = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;
    const relogSession = async (cur: Session): Promise<Session> => {
        relogging = true;
        try {
            const out = await logoutSession(cur);
            if (out !== 'logged-out' && out !== 'disconnected') throw Error(`relog logout failed: ${out}`);
            await closeWithin([cur], 5000);
            token++;
            for (let tries = 0; ; tries++) {
                try { return await open(); } catch (e) {
                    if (tries >= 3 || !/already logged in|try again|econnreset|timeout/i.test(String(e))) throw e;
                    await Bun.sleep(100);
                }
            }
        } finally { relogging = false; }
    };
    let loads = 0, nextCake = 0;
    const firstLoad = Number(setting('CAKES', '8'));
    // The stall is bare for 8 ticks after a theft. The thief takes one cake when it shows near him and no guard or baker
    // sees the tucked tile, and picks pockets in the time between.
    const stealFood = async (s: Session, halt: () => boolean) => {
        const st = s.sdk.getState(), p = st?.player;
        if (!p || !st) return false;
        if (!loads++) return stealCakes(s, firstLoad, halt);
        const bites = foodBitesCount(s), d = chebDist(BAKER_TUCK_TILE, { x: p.worldX, z: p.worldZ });
        if (s.sdk.getInventory().length >= 27) return false;
        if (bites === 0 && p.hp <= 6) return stealCakes(s, 2, halt);
        const npcs = st.nearbyNpcs as unknown as BakerNpc[];
        if (elapsed() < nextCake || d > (bites <= 2 ? 14 : 5) || !tuckStall(st.nearbyLocs as unknown as TuckLoc[])
            || guardSeesTuck(npcs, bakerEastSight) || bakerSeesTile(BAKER_TUCK_TILE, npcs, bakerEastSight)) return false;
        const got = await stealCakes(s, 1, halt, 16);
        nextCake = elapsed() + 8;
        return got;
    };
    const thieve = async (enough: (s: Session) => boolean, food: boolean) => {
        const r = await runArdougneStunRelogThieving({ main, cap, initialTicks: elapsed(), isStopped: () => stopFlag, relogSession, enough, refill: food ? stealFood : undefined, noStallFood: true, refillBites: 8 });
        main = r.session; done = r.totalTicks; start = main.tick();
        console.log(`THIEVE coins=${itemQty(main, COINS)} level=${r.finalLevel} relogs=${r.relogs} stuns=${r.stuns} attempts=${r.attempts}`);
    };
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} coins=${itemQty(main, COINS)} hp=${pos(main)?.hp}`);
    let ok = false, detail = '';
    try {
        if (from === 'full') {
            await skipTutorialFast(main, stop);
            for (const i of main.sdk.getInventory().filter(x => !KEEP.has(x.id))) await main.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
            phase('tutorial');
            await thieve(s => itemQty(s, COINS) >= BOAT_COINS || (itemQty(s, COINS) >= BOAT_COINS - BANK_COINS && foodBitesCount(s) === 0 && (pos(s)?.hp ?? 10) <= 5), false);
            phase('fares');
            await walkWaypointsSafe(main, [[3225, 3240, 3], [3180, 3258, 3], [3108, 3288, 3]], stop);
            if (itemQty(main, COINS) < BOAT_COINS) {
                await walkWaypointsSafe(main, [[3104, 3252, 3], [3093, 3245, 1]], stop);
                await restockAtBank(main, DRAYNOR_BANK, COINS, itemQty(main, COINS) + BANK_COINS, KEEP, stop, main.tick() + 30);
                phase('draynor');
                await walkWaypointsSafe(main, [[3092, 3250, 1]], stop);
            }
            await walkWaypointsSafe(main, [[3060, 3265, 3], [3047, 3237, 3], [3029, 3217, 3]], stop);
            await boat(main, /^(seaman|captain tobias)/i, SAILOR, { x: 2956, z: 3143 }, stop);
            await walkWaypointsSafe(main, [[2920, 3160, 5], [2850, 3175, 5], [2800, 3200, 5], [2774, 3228, 3]], stop);
            await boat(main, /^customs officer$/i, CUSTOMS, { x: 2683, z: 3268 }, stop);
            await walkWaypointsSafe(main, [[2654, 3296, 3]], stop);
            phase('ardougne');
        }
        if (from !== 'cook') {
            const need = Number(setting('COINS', String(sardineCoins(cookXp(main)) + BOAT_COINS)));
            await thieve(s => itemQty(s, COINS) >= need, true);
            phase('coins');
            await walkWaypointsSafe(main, [[2679, 3275, 3]], stop);
            await boat(main, /^captain barnaby$/i, SAILOR, { x: 2775, z: 3234 }, stop);
            await walkWaypointsSafe(main, [[2774, 3228, 3], [2800, 3200, 5], [2850, 3175, 5], [2920, 3160, 5], [2956, 3146, 3]], stop);
            await boat(main, /^customs officer$/i, CUSTOMS, { x: 3032, z: 3217 }, stop);
            for (const i of main.sdk.getInventory().filter(x => ![COINS, AXE, TINDERBOX, LOGS].includes(x.id)).slice(0, USER_EVENTS)) await main.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
            phase('sarim');
        }
        const t0 = main.tick();
        const use = await cookSardines(main, { stop, gap: Number(setting('COOK_GAP', '3')), round: Number(setting('LOG_ROUND', '8')) });
        console.log(`COOK ticks=${main.tick() - t0} ${Object.entries(use).map(([k, v]) => `${k}=${v}`).join(' ')}`);
        ok = cookXp(main) >= XP_99;
    } catch (e) { detail = String((e as Error)?.stack ?? e).slice(0, 400); }
    const p = pos(main);
    await finish([main], ok, `level=${main.sdk.getSkill('Cooking')?.baseLevel} xp=${cookXp(main)} totalTicks=${elapsed()} coins=${itemQty(main, COINS)} at=${p?.worldX},${p?.worldZ},${p?.level} ${detail}${stopReason ? ` stop=${stopReason}` : ''}`);
}
