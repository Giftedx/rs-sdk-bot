// Magic 1 to 99 of an Iron Man account that holds the coins of the Ardougne knights: no trade, no helper account, no
// Wilderness. The rows before this one train Thieving and earn the coins (plan-stages.ts, cut 'magic-board').
// 1. The Ardougne bank gives the coins and the runes of the tutorial. Two ships go to Port Sarim.
// 2. One round trip to Varrock buys the staff of earth, which pays all the earth runes, and a bronze set. The set has a
//    magic penalty, so more casts splash. A splash gives the XP of the spell and leaves the target open to the next cast.
// 3. Betty in Port Sarim sells the body and water runes. The price rises 1% for each unit that is gone, and a unit comes
//    back each 10 ticks. So the account buys to a fixed depth, waits logged out, and buys again.
// 4. The ships go back to Ardougne. Curse at the caged animals of the zoo, who cannot reach the account.
// Each part starts from what the account holds, so a new login after a lost connection goes on where the last one ended.
// Usage: bun scripts/iron-magic-specialist.ts <account>
// Env: CAP (default 14795): the board ticks over all logins at which the run stops, 6 for each login after the first.
//   DONE_TICKS: the board ticks of the rows before this one, when no clock file exists (default 0).
//   SHELF_WAIT (default 27000): the logged-out ticks at the shelves, 3 hours. After them the account buys at any price, if
//   its coins pay all that is still short. If not, it goes on with cheap visits.
//   SHELF_WAIT_MAX (default 42000): the logged-out ticks of one start of the script. After them the script stops with the
//   coins in the pack. A later start goes on from there, and the board clock stands still in between.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { accountOf, finish, getWorld, openBot, relogSession } from '../packages/core/src/bot';
import { disembark, sail } from '../packages/core/src/boat';
import { ensureBankOpen, type FastBankSession, walkFromBank, withdrawBatchFast } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import { countById } from '../packages/core/src/inventory-count';
import { hasIronmanLossGate } from '../packages/core/src/ironman-loss-gate';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { offlineClock } from '../packages/core/src/wait-offline';
import { goTo, sessionWalker, walkPath } from '../packages/core/src/walk';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { DRAYNOR_ENTRY } from '../packages/workers/src/agility/entry';
import { openShopNpc } from '../packages/workers/src/bank-artisan/amulet-trip';
import { runSplash, SPLASH_SITES } from '../packages/workers/src/combat/magic';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { keepRunOn, regionOf, RELOG_TICKS } from './iron-fishing-specialist';

const ID = { coins: 995, water: 555, air: 556, earth: 557, mind: 558, body: 559, staff: 1385, helm: 1155, platebody: 1117, ironLegs: 1067, kite: 1189 } as const;
const RUNES = [ID.air, ID.mind, ID.water, ID.earth, ID.body] as const;
type Spot = { x: number; z: number };
const ARDOUGNE_BANK: Spot = { x: 2655, z: 3283 }, BARNABY: Spot = { x: 2683, z: 3275 }, MUSA_DOCK: Spot = { x: 2954, z: 3147 };
/** The decks that the two ships back stop at (captain_barnaby.rs2, customs_officer.rs2). */
const BRIMHAVEN_DECK: Spot = { x: 2775, z: 3234 }, SARIM_DECK: Spot = { x: 3032, z: 3217 };
const BETTY = { npc: /^betty$/i, name: 'Betty', at: { x: 3013, z: 3258 } }, AUBURY = { npc: /^aubury$/i, name: 'Aubury', at: { x: 3253, z: 3401 } };
type RuneShop = { npc: RegExp; name: string; at: Spot };
const ZOO = SPLASH_SITES.zoo!.tile, ZOO_NORTH: Spot = { x: 2608, z: 3296 };
/** South between the cages of the monkeys and the wolves to the casting tile. */
const ZOO_WALK = [{ x: 2605, z: 3290, tol: 1 }, { x: 2605, z: 3286, tol: 1 }, { x: 2608, z: 3283, tol: 1 }, { x: 2609, z: 3277, tol: 1 }, { x: 2609, z: 3272, tol: 0 }, { ...ZOO, tol: 0 }];
/** The full shelf of each shop (port_sarim.inv, varrock.inv). */
const BASE: Readonly<Record<string, Readonly<Record<number, number>>>> = { Betty: { [ID.water]: 1_000, [ID.body]: 1_000 }, Aubury: { [ID.water]: 2_000, [ID.body]: 1_000 } };
/** The one-piece purchases of the round trip, in the order of the way. Only the staff is worth a stop of the run. */
export const GEAR: readonly { npc: RegExp; name: string; at: Spot; ids: readonly number[] }[] = [
    { npc: /^cassie$/i, name: 'Cassie', at: { x: 2979, z: 3382 }, ids: [ID.kite] },
    { npc: /^peksa$/i, name: 'Peksa', at: { x: 3076, z: 3428 }, ids: [ID.helm] },
    { npc: /^zaff$/i, name: 'Zaff', at: { x: 3203, z: 3432 }, ids: [ID.staff] },
    { npc: /^horvik$/i, name: 'Horvik', at: { x: 3229, z: 3437 }, ids: [ID.platebody, ID.ironLegs] },
];
/** The units below a full shelf at which a visit stops: the last one costs 3.5 times the base price. */
export const SHELF_DEPTH = 250;
/** The same for a visit after a logged-out wait. A visit costs about 14 ticks, and a coin of the knights 0.08 ticks. */
export const WAIT_DEPTH = 150;
/** Ticks until a rune shop gets one unit of a rune back (port_sarim.inv). */
export const UNIT_TICKS = 10;
/** The Magic XP of a mean cast at the zoo, and its water runes: nearly all casts are Curse, the others Weaken. */
export const XP_PER_CAST = 680, WATER_PER_CAST = 2.22;
/** Casts to buy above the mean: a second trip for runes costs about 900 ticks. */
export const SPARE_CASTS = 25;
/** The coins that no shelf gets: two ships to the zoo, two back and two more after one more purchase. */
export const SHIP_COINS = 180;

/** What a rune shop asks for one unit at `stock` (shop.rs2 calc_shop_value, delta 1%). */
export const runePrice = (cost: number, base: number, stock: number): number =>
    Math.floor(cost * Math.max(100, 1000 + 10 * Math.max(-1000, Math.min(500, base - stock))) / 1000);
/** The units of one rune that a visit buys: down to `depth` below the full shelf, and no more than `coins` pay. */
export function visitBuy(o: { cost: number; base: number; stock: number; want: number; coins: number; depth: number }): number {
    let n = 0, paid = 0;
    while (n < o.want && o.stock - n > Math.max(0, o.base - o.depth)) {
        paid += runePrice(o.cost, o.base, o.stock - n);
        if (paid > o.coins) break;
        n++;
    }
    return n;
}
/** True when the coins pay for all that is still short at the price of the shelves now. */
export function rushPays(lines: readonly { cost: number; base: number; stock: number; want: number }[], coins: number): boolean {
    let left = coins;
    for (const line of lines) {
        if (visitBuy({ ...line, coins: left, depth: line.base }) < line.want) return false;
        for (let n = 0; n < line.want; n++) left -= runePrice(line.cost, line.base, line.stock - n);
    }
    return true;
}
/** The body and water runes still to buy for 99 with the staff of earth worn. */
export function runesShort(xp: number, held: { water: number; body: number }): { water: number; body: number } {
    const left = Math.max(0, xpForLevel(99) - xp), casts = left && Math.ceil(left / XP_PER_CAST) + SPARE_CASTS;
    return { water: Math.max(0, Math.ceil(casts * WATER_PER_CAST) - held.water), body: Math.max(0, casts - held.body) };
}
/** The logged-out ticks before the next visit: until the shelf holds what is still short, or its full depth. */
export const shelfWait = (short: { water: number; body: number }, depth = WAIT_DEPTH): number =>
    Math.max(100, Math.min(depth, Math.max(short.water, short.body)) * UNIT_TICKS);

/** Opens the account, plays the route to 99 or to the board cap, and ends the login. */
export async function playIronMagic(account: string, opened: (s: Session) => void = () => {}): Promise<void> {
    const cap = Number(process.env.CAP ?? 14_795), maxWait = Number(process.env.SHELF_WAIT ?? 27_000), lastWait = Number(process.env.SHELF_WAIT_MAX ?? 42_000);
    const clockFile = `.practice/iron-magic-${account.toLowerCase()}.json`;
    let stopFlag = false, over = false, paused = false, waitedHere = 0;
    let s = await openBot(account, {
        onStop: async () => { stopFlag = true; },
        onSessionEnd: async (sess, why) => { if (!over) await finish([sess], false, `the login ended: ${why}`); },
    });
    let saved: { ticks: number; waited: number } | undefined;
    try { saved = JSON.parse(readFileSync(clockFile, 'utf8')); } catch { /* the first login has no file */ }
    let base = (saved?.ticks ?? Number(process.env.DONE_TICKS ?? 0)) + RELOG_TICKS, start = s.tick(), waited = saved?.waited ?? 0;
    const elapsed = () => base + s.tick() - start;
    const keepClock = () => { try { mkdirSync('.practice', { recursive: true }); writeFileSync(clockFile, JSON.stringify({ ticks: elapsed(), waited })); } catch (error) { console.log(`WARN clock not saved: ${String(error)}`); } };
    let unbind = () => {};
    const bind = async () => {
        // The two guards of a solo run: only own piles from the ground, and no shop buy that ends the status.
        attachOwnKillLootGuard(s);
        if (hasIronmanLossGate(s.client)) attachIronmanShopGuard(s, { account: s.name });
        await waitUntil(s, () => !!s.sdk.getState()?.player, { timeoutTicks: 20 });
        const offRun = keepRunOn(s), offClock = s.onTick(() => { if ((s.tick() - start) % 25 === 0) keepClock(); });
        unbind = () => { offRun(); offClock(); };
        opened(s);
    };
    await bind();
    const stop = () => stopFlag || over || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;

    const pos = () => s.sdk.getState()!.player!;
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => countById(inv(), id);
    const worn = (id: number) => (s.sdk.getEquipment?.() ?? s.sdk.getState()?.equipment ?? []).some((e: { id: number }) => e.id === id);
    const xp = () => s.sdk.getSkillXp('Magic') ?? 0;
    const level = () => s.sdk.getSkill('Magic')?.baseLevel ?? 1;
    const short = () => runesShort(xp(), { water: held(ID.water), body: held(ID.body) });
    const mark = (step: string) => console.log(`IRON_MAGIC ${JSON.stringify({ step, tick: elapsed(), waited, hp: pos().hp, at: `${pos().worldX},${pos().worldZ}`, energy: pos().runEnergy, coins: held(ID.coins), water: held(ID.water), body: held(ID.body), magic: level(), xp: xp() })}`);
    const live = () => { if (stop()) throw Error('stopped'); };
    const go = async (to: Spot, what: string) => {
        live();
        const walk = async () => goTo(s, await getWorld(), { ...to, level: 0 }, accountOf(s), { legTimeoutTicks: 150 });
        let r = await walk();
        // The danger guard closes a road for an account that lost hitpoints: one comes back each 100 ticks.
        for (let rests = 0; !r.ok && /no route/.test(String(r.detail)) && pos().hp < 10 && rests < 9; rests++) {
            const hp = pos().hp;
            console.log(`WARN IRON_MAGIC_REST ${what}: hp ${hp}, ${r.detail}`);
            await waitUntil(s, () => pos().hp > hp, { timeoutTicks: 110 });
            r = await walk();
        }
        if (!r.ok) throw Error(`${what}: ${r.detail ?? r.reason}`);
    };
    const ship = async (npc: RegExp, choices: RegExp[], deck: Spot, what: string) => {
        const r = await sail(s, { npc, choices, deck, stop, retryTicks: 1 });
        if (!r.ok) throw Error(`${what}: ${r.detail}`);
        const g = await disembark(s, { stop, attempts: 6, missTicks: 1 });
        if (!g.ok) throw Error(`${what} gangplank: ${g.detail}`);
        mark(what);
    };
    /**
     * The last tiles go by fixed points: the danger guard closes the zoo for 10 hitpoints, because it does not know that
     * the wolves and the scorpions are in cages.
     */
    const toZoo = async () => {
        const at = () => Math.max(Math.abs(pos().worldX - ZOO.x), Math.abs(pos().worldZ - ZOO.z));
        if (at() > 12) await go(ZOO_NORTH, 'zoo');
        if (at() > 0) await walkPath(await sessionWalker(s), ZOO_WALK.map(q => ({ ...q })), { maxTicks: 60, stop });
        if (at() > 0) throw Error(`zoo: at ${pos().worldX},${pos().worldZ}`);
    };
    const shelf = (id: number) => (s.sdk.getState()?.shop?.shopItems ?? []).find((i: { id: number }) => i.id === id);
    const closeShop = async () => { await s.direct({ type: 'closeShop', reason: 'SDK' }); await waitUntil(s, () => !s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 3 }); };
    /** Buys `n` of one line, five clicks a tick. Another player, a guard or an empty purse can end it early. */
    const buy = async (id: number, n: number) => {
        const goal = held(id) + n;
        for (let quiet = 0; quiet < 3 && held(id) < goal && !stop();) {
            const row = shelf(id), had = held(id);
            if (!row || row.count < 1) break;
            const clicks: number[] = [];
            for (let rest = goal - had; rest > 0 && clicks.length < 5;) { const c = rest >= 10 ? 10 : rest >= 5 ? 5 : 1; clicks.push(c); rest -= c; }
            await Promise.all(clicks.map(amount => s.direct({ type: 'shopBuy', slot: row.slot, amount, reason: 'SDK' })));
            await waitUntil(s, () => held(id) > had, { timeoutTicks: 3 });
            quiet = held(id) > had ? 0 : quiet + 1;
        }
    };
    const wear = async (id: number) => {
        for (let tries = 0; tries < 3 && !worn(id) && held(id) > 0; tries++) {
            const item = inv().find(i => i.id === id)!, op = item.optionsWithIndex?.find(o => /^(wield|wear)$/i.test(o.text));
            if (!op) return;
            await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op.opIndex, reason: 'SDK' });
            await waitUntil(s, () => worn(id), { timeoutTicks: 3 });
        }
    };
    /**
     * One visit at a rune shop. The runes with the longest way to go come first when the coins are short. `rush` buys below
     * the depth, but only if the coins then reach for all that is short.
     */
    const visit = async (shop: RuneShop, shelfDepth: number, rush = false) => {
        await openShopNpc(s, shop.npc, shop.name);
        await waitUntil(s, () => !!shelf(ID.body), { timeoutTicks: 3 });
        const need = short(), line = (id: number, cost: number, want: number) => ({ cost, base: BASE[shop.name]![id]!, stock: shelf(id)?.count ?? 0, want });
        const deep = rush && rushPays([line(ID.body, 3, need.body), line(ID.water, 4, need.water)], held(ID.coins) - SHIP_COINS);
        const depth = deep ? 1_000 : shelfDepth;
        for (const [id, cost] of [[ID.body, 3], [ID.water, 4]] as const) {
            const row = shelf(id), want = short()[id === ID.body ? 'body' : 'water'];
            if (!row || want < 1) continue;
            const n = visitBuy({ cost, base: BASE[shop.name]![id]!, stock: row.count, want, coins: held(ID.coins) - SHIP_COINS, depth });
            console.log(`IRON_MAGIC_SHELF ${JSON.stringify({ shop: shop.name, rune: id, stock: row.count, want, buy: n, tick: elapsed(), waited })}`);
            if (n > 0) await buy(id, n);
        }
        await closeShop();
        mark(`${shop.name} visit`);
    };
    const waitLoggedOut = async (ticks: number) => {
        const clock = offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => s.tick() });
        if (!clock) { await waitTicks(s, ticks); return; }
        const before = s, at = elapsed();
        unbind();
        s = await relogSession(before, { beforeLogin: () => clock.wait(Math.max(0, ticks - clock.elapsed())) });
        base = at + RELOG_TICKS;
        start = 0;
        waited += ticks;
        waitedHere += ticks;
        await bind();
        keepClock();
    };

    /** The coins and the runes out of the Ardougne bank, then the two ships to Port Sarim. */
    const leaveArdougne = async () => {
        if (pos().level === 1) await disembark(s, { stop, attempts: 6, missTicks: 1 });
        if (regionOf(pos().worldX, pos().worldZ) === 'west') {
            await go(ARDOUGNE_BANK, 'Ardougne bank');
            // A click in the first ticks of a session can be lost. From this tile the banker is in reach over the counter.
            if (s.tick() < 4) await waitTicks(s, 4 - s.tick());
            const open = await ensureBankOpen(s as unknown as FastBankSession, { targetBank: ARDOUGNE_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 20, stop });
            if (!open.ok) throw Error(`bank: ${open.message}`);
            const wants = [ID.coins, ...RUNES].map(id => ({ id, amount: countById(s.sdk.getState()?.bank?.items ?? [], id) })).filter(r => r.amount > 0);
            if (wants.length) await withdrawBatchFast(s as unknown as FastBankSession, wants.map(r => ({ id: r.id, amount: -1 })));
            await waitUntil(s, () => wants.every(r => held(r.id) >= r.amount), { timeoutTicks: 6 });
            mark('bank');
            await walkFromBank(s, () => go(BARNABY, 'Ardougne dock'));
            await ship(/^captain barnaby$/i, [/^yes please/i], BRIMHAVEN_DECK, 'Brimhaven');
        }
        if (regionOf(pos().worldX, pos().worldZ) === 'karamja') {
            await go(MUSA_DOCK, 'Musa Point dock');
            await ship(/^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], SARIM_DECK, 'Port Sarim');
        }
    };
    const shopRound = async () => {
        // Runes bought now come back on the shelf during the round trip.
        if (held(ID.water) + held(ID.body) < SHELF_DEPTH) { await go(BETTY.at, 'Betty'); await visit(BETTY, SHELF_DEPTH); }
        for (const stopAt of GEAR) {
            if (stopAt.ids.every(id => worn(id) || held(id) > 0)) continue;
            await go(stopAt.at, stopAt.name);
            await openShopNpc(s, stopAt.npc, stopAt.name);
            for (const id of stopAt.ids) if (!worn(id) && !held(id) && (shelf(id)?.count ?? 0) > 0) await buy(id, 1);
            await closeShop();
            for (const id of stopAt.ids) await wear(id);
            mark(stopAt.name);
        }
        // Zaff gets a staff back each 1,000 ticks. The wait is logged out.
        for (let tries = 0; !worn(ID.staff); tries++) {
            if (tries >= 6) throw Error('no staff of earth');
            const zaff = GEAR.find(g => g.ids.includes(ID.staff))!;
            await waitLoggedOut(1_000);
            await go(zaff.at, zaff.name);
            await openShopNpc(s, zaff.npc, zaff.name);
            await buy(ID.staff, 1);
            await closeShop();
            await wear(ID.staff);
        }
        await go(AUBURY.at, 'Aubury');
        await visit(AUBURY, SHELF_DEPTH);
    };
    /** No cast of Curse is left in the pack. */
    const dry = () => held(ID.body) < 1 || held(ID.water) < 2;
    const inArdougne = () => regionOf(pos().worldX, pos().worldZ) === 'west';
    const enough = () => { const n = short(); return n.water + n.body === 0; };
    const buyRunes = async () => {
        await go(BETTY.at, 'Betty');
        for (let visits = 0; ; visits++) {
            const before = held(ID.water) + held(ID.body);
            await visit(BETTY, visits ? WAIT_DEPTH : SHELF_DEPTH, waited >= maxWait);
            if (enough() || held(ID.coins) < SHIP_COINS + 24) return;
            if (waitedHere >= lastWait) {
                paused = true;
                throw Error(`paused, the rune shelf stays low: water ${held(ID.water)} body ${held(ID.body)} coins ${held(ID.coins)}. Start the script again later`);
            }
            if (visits > 60) throw Error(`the shelf stays empty: water ${held(ID.water)} body ${held(ID.body)}`);
            const got = held(ID.water) + held(ID.body) - before;
            console.log(`IRON_MAGIC_WAIT ${JSON.stringify({ got, short: short(), ticks: shelfWait(short()) })}`);
            live();
            await waitLoggedOut(shelfWait(short()));
        }
    };

    const run = async (): Promise<string> => {
        mark('start');
        if (!worn(ID.staff)) await wear(ID.staff);
        // A login that ended at the zoo goes on there while it has runes.
        if (!worn(ID.staff) || dry()) await leaveArdougne();
        if (!worn(ID.staff)) await shopRound();
        for (let trip = 0; level() < 99; trip++) {
            live();
            if (dry() || (!enough() && !inArdougne())) {
                if (held(ID.coins) >= SHIP_COINS + 24) await buyRunes();
                if (dry()) throw Error(`no coins for runes at Magic ${level()}`);
            }
            await toZoo();
            mark('zoo');
            const r = await runSplash(s, { target: 99, cap: Math.max(50, cap - elapsed()), stop, site: SPLASH_SITES.zoo });
            console.log(`IRON_MAGIC_CASTS ${JSON.stringify(r)}`);
            mark('cast');
            if (r.casts < 1 && trip > 3) throw Error(`no casts at the zoo: ${r.stop} ${r.quiet}`);
        }
        return `level=${level()} xp=${xp()} ticks=${elapsed()} waited=${waited} coins=${held(ID.coins)} water=${held(ID.water)} body=${held(ID.body)}`;
    };
    let ok = false, detail = '';
    // Each part starts from what the account holds, so a click that failed costs a few ticks and not the run.
    for (let tries = 1; !ok && !paused && tries <= 4 && !stop(); tries++) {
        try {
            detail = await run();
            ok = /^level=99\b/.test(detail);
        } catch (error) {
            const p = s.sdk.getState()?.player;
            detail = `${String(error)} at=${p?.worldX},${p?.worldZ},${p?.level} hp=${p?.hp} magic=${level()} ticks=${elapsed()}`;
            console.log(`WARN IRON_MAGIC_TRY ${tries}: ${detail}`);
            await waitTicks(s, 2);
        }
    }
    over = true;
    unbind();
    keepClock();
    await finish([s], ok, detail);
}

if (import.meta.main) {
    const account = process.argv[2];
    if (!account) throw Error('usage: bun scripts/iron-magic-specialist.ts <account>');
    await playIronMagic(account);
}
