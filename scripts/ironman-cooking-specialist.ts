// Iron Man, new account to 99 Cooking with no supply from another player.
// 1. Pickpocket men in Lumbridge for the two boat fares (60 coins).
// 2. Sail Port Sarim, Musa Point, Brimhaven, Ardougne. Pickpocket warriors, guards and knights for the fish money.
// 3. Bank the coins in Ardougne and die there: the respawn in Lumbridge is far shorter than the two boats back.
// 4. Take the coins from the Draynor bank, chop normal logs beside Gerrant's shop, and cook his raw sardines on a fire
//    inside the shop. Each sardine is 40 XP before the 25x rate at level 1 (cooking_generic.dbrow raw_sardine).
// Usage: bun scripts/ironman-cooking-specialist.ts <account> [FROM=full|ardougne|cook] [CAP=7000]
import { existsSync } from 'node:fs';
import { ensureBankOpen } from '../packages/core/src/bank-trip';
import { hasIronmanLossGate } from '../packages/core/src/ironman-loss-gate';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { navigateWorld, restockAtBank } from '../packages/workers/src/shared/specialist-common';
import {
    chebDist, closeWithin, dismissModalsAndDialogs, finish, itemQty, logoutSession, openBot, sailBrimhavenToArdougne,
    skipTutorialFast, waitTicks, walkWaypointsSafe,
} from './gathering-specialist-lib';
import { runArdougneStunRelogThieving } from './thieving-specialist';

export const COINS = 995, AXE = 1351, TINDERBOX = 590, LOGS = 1511;
export const RAW_SARDINE = 327, SARDINE = 325, BURNT_FISH = 369;
export const XP_99 = 998_458;
/** Two fares of 30 coins (sailors.rs2, customs_officer.rs2). */
export const BOAT_COINS = 60;
const SHOP = { x: 3014, z: 3223 };
const ARDOUGNE_BANK = { x: 2655, z: 3283, level: 0 };
const DRAYNOR_BANK = { x: 3092, z: 3245, level: 0 };
const KEEP = new Set([COINS, AXE, TINDERBOX, LOGS]);
const USER_EVENTS = 5;

/** Coins for the fish that the remaining XP needs: about 306 coins for 28 fish at a full shelf of 200, and `spare` fish that burn. */
export const sardineCoins = (xp: number, spare = 25): number => Math.ceil((Math.max(0, XP_99 - xp) / 1000 + spare) * 11.2);

/** The buy clicks for `want` fish: chunks of 10, 5 and 1, at most `events` in one tick. */
export function buyChunks(want: number, events = USER_EVENTS): (10 | 5 | 1)[] {
    const out: (10 | 5 | 1)[] = [];
    for (const c of [10, 5, 1] as const) while (want >= c && out.length < events) { out.push(c); want -= c; }
    return out;
}

type Item = { id: number; slot: number };
/** One cooking tick: the raw fish to use and up to 4 cooked or burnt fish to drop before it, so a drop costs no tick. */
export function cookTick(inv: readonly Item[], lastSlot: number, events = USER_EVENTS): { raw?: number; drops: number[] } {
    const raws = inv.filter(i => i.id === RAW_SARDINE).map(i => i.slot);
    const raw = raws.find(slot => slot !== lastSlot) ?? raws[0];
    const drops = inv.filter(i => i.id === SARDINE || i.id === BURNT_FISH).map(i => i.slot).slice(0, raw === undefined ? events : events - 1);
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
        if (!standing || now > had || s.tick() - since > 40) {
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
            const burnt = inv.filter(i => i.id === BURNT_FISH).length;
            if (burnt > burntSeen) use.burnt += burnt - burntSeen;
            burntSeen = burnt;
            const { raw, drops } = cookTick(inv, t - lastCook <= 3 ? lastSlot : -1);
            const f = fire(), logs = itemQty(s, LOGS);
            if (!f && !logs) {
                use.chop += await chopLogs(s, round, o.stop);
                await toShop();
                continue;
            }
            if (!near(s, SHOP, 6)) { await toShop(); continue; }
            if (st?.shop?.isOpen) {
                const row = st.shop.shopItems.find((i: { id: number; count: number }) => i.id === RAW_SARDINE);
                const free = 28 - inv.length;
                if (raw === undefined && row && free > 0) {
                    const coins = itemQty(s, COINS);
                    if (coins < 13) throw Error(`out of coins at ${cookXp(s)} XP`);
                    if (row.count > 0) {
                        for (const amount of buyChunks(Math.min(free, row.count, Math.floor(coins / 13)))) {
                            await s.direct({ type: 'shopBuy', slot: row.slot, amount, reason: 'SDK' });
                        }
                        await waitUntil(s, () => itemQty(s, COINS) < coins || o.stop(), { timeoutTicks: 4 });
                    } else await waitTicks(s, 1);
                    use.shop += s.tick() - t;
                    use.trips++;
                    continue;
                }
            }
            if (raw === undefined) {
                for (const slot of drops) await s.direct({ type: 'dropItem', slot, reason: 'SDK' });
                const left = inv.filter(i => i.id === SARDINE || i.id === BURNT_FISH).length - drops.length;
                if (left <= 0 && t - lastTrade >= 4) {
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
            if (!f) {
                if (t - lastLight >= 14) {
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
                lastCook = t;
                lastSlot = raw;
                for (const slot of drops) await s.direct({ type: 'dropItem', slot, reason: 'SDK' });
                await s.direct({ type: 'useItemOnLoc', itemSlot: raw, x: f.x, z: f.z, locId: f.id, reason: 'SDK' });
            }
            await waitTicks(s, 1);
            use.cook++;
        }
    } finally {
        off?.();
    }
    return use;
}

/** Talks to the Port Sarim seaman, pays 30 coins and leaves the ship at Musa Point. */
async function sailToKaramja(s: Session, stop: () => boolean): Promise<void> {
    const landed = () => { const p = pos(s); return !!p && p.level === 1 && chebDist({ x: 2956, z: 3143 }, { x: p.worldX, z: p.worldZ }) <= 8; };
    for (let i = 0; i < 90 && !stop() && !landed(); i++) {
        const d = s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            const yes = d.options.find(x => /^yes please/i.test(x.text));
            await s.direct({ type: 'clickDialogOption', optionIndex: yes?.index ?? 0, reason: 'SDK' });
        } else if (!d?.isOpen && i % 15 === 0) await s.bot.talkTo(/^(seaman|captain tobias)/i);
        await waitTicks(s, 1);
    }
    for (let i = 0; i < 20 && !stop() && pos(s)?.level !== 0; i++) {
        const plank = s.sdk.findNearbyLoc(/^gangplank$/i);
        const d = s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        else if (plank && i % 4 === 0) await s.bot.interactLoc(plank, 'Cross');
        await waitTicks(s, 1);
    }
    if (pos(s)?.level !== 0 || (pos(s)?.worldX ?? 9999) > 2965) throw Error('Port Sarim to Musa Point sailing failed');
}

/** Banks every coin in Ardougne, then loses a fight with a knight. The respawn is in Lumbridge with full run energy. */
async function bankAndRespawn(s: Session, stop: () => boolean): Promise<void> {
    await navigateWorld(s, ARDOUGNE_BANK.x, ARDOUGNE_BANK.z, 0, 120);
    for (let i = 0; i < 6 && !stop() && itemQty(s, COINS) > 0; i++) {
        await ensureBankOpen(s);
        const coins = s.sdk.getInventory().find(x => x.id === COINS);
        if (coins && s.sdk.getState()?.bank?.isOpen) await s.bot.depositItem(coins, -1);
        await waitTicks(s, 1);
    }
    if (itemQty(s, COINS) > 0) throw Error('the coins are not in the bank');
    await s.bot.closeBank();
    const inLumbridge = () => near(s, { x: 3222, z: 3219 }, 12);
    for (let i = 0; i < 400 && !stop() && !inLumbridge(); i++) {
        const st = s.sdk.getState();
        const foe = (st?.nearbyNpcs ?? []).filter(n => /^(knight of ardougne|guard)$/i.test(n.name) && n.reachable !== false).sort((a, b) => a.distance - b.distance)[0];
        const op = foe?.optionsWithIndex.find((x: { text: string }) => /^attack$/i.test(x.text))?.opIndex;
        if (!st?.player?.combat?.inCombat && i % 5 === 0) {
            if (foe && op !== undefined) await s.direct({ type: 'interactNpc', npcIndex: foe.index, optionIndex: op, reason: 'SDK' });
            else await s.bot.walkTo(2661, 3306, 3);
        }
        await waitTicks(s, 1);
    }
    if (!inLumbridge()) throw Error('no respawn in Lumbridge');
}

if (import.meta.main) {
    // The route holds nothing of value when it fights, and it must lose that fight.
    for (const guard of ['EAT_GUARD', 'FLEE_GUARD', 'PRAYER_GUARD', 'DEATH_RECOVERY']) process.env[guard] ??= '0';
    // Stalls pay no coins. The levels up to 55 come from pockets, which do.
    process.env.THIEVING_STALLS ??= '0';
    const args = process.argv.slice(2);
    const account = args.find(a => !a.includes('='));
    if (!account) throw Error('usage: bun scripts/ironman-cooking-specialist.ts <account> [FROM=full|ardougne|cook] [CAP=7000]');
    const setting = (key: string, fallback: string) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? process.env[key] ?? fallback;
    const from = setting('FROM', 'full'), cap = Number(setting('CAP', '7000'));
    let stopFlag = false, stopReason = '', token = 1, relogging = false, dying = false, done = 0;
    const open = async (): Promise<Session> => {
        const mine = token;
        return openBot(account, {
            onStop: async (_s, why) => { if (mine === token && !(dying && why === 'died')) { stopReason ||= why; stopFlag = true; } },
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
    const thieve = async (enough: (s: Session) => boolean) => {
        const r = await runArdougneStunRelogThieving({ main, cap, initialTicks: elapsed(), isStopped: () => stopFlag, relogSession, enough });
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
            await thieve(s => itemQty(s, COINS) >= BOAT_COINS);
            phase('fares');
            await walkWaypointsSafe(main, [[3225, 3240, 3], [3180, 3258, 3], [3100, 3285, 3], [3060, 3265, 3], [3047, 3237, 3], [3029, 3217, 3]], stop);
            await sailToKaramja(main, stop);
            await walkWaypointsSafe(main, [[2920, 3160, 5], [2850, 3175, 5], [2800, 3200, 5], [2774, 3228, 3]], stop);
            await sailBrimhavenToArdougne(main, stop);
            await walkWaypointsSafe(main, [[2654, 3296, 3]], stop);
            phase('ardougne');
        }
        if (from !== 'cook') {
            const need = Number(setting('COINS', String(sardineCoins(cookXp(main)))));
            await thieve(s => itemQty(s, COINS) >= need);
            phase('coins');
            // The death ends the session (open.ts), so the route goes on in a new one.
            dying = true;
            await bankAndRespawn(main, stop);
            done = elapsed() + 1;
            main = await relogSession(main);
            start = main.tick();
            dying = false;
            phase('respawn');
            await dismissModalsAndDialogs(main, stop);
            await walkWaypointsSafe(main, [[3225, 3240, 3], [3180, 3258, 3], [3108, 3288, 3], [3104, 3252, 3], [DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2]], stop);
            await restockAtBank(main, DRAYNOR_BANK, COINS, need, KEEP, stop, main.tick() + 60);
            if (itemQty(main, COINS) < need) throw Error(`coins missing after the bank: ${itemQty(main, COINS)} of ${need}`);
            phase('draynor');
            await walkWaypointsSafe(main, [[3092, 3250, 1], [3060, 3265, 3], [3047, 3237, 3], [3029, 3217, 3], [3014, 3217, 1]], stop);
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
