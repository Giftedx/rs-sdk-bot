// The staff of fire for the alchemy row, bought in Varrock with the coins of the row's own stock: noted willow longbows
// and iron platebodies go to the general store, and Zaff sells the staff on the way back to the bank. The smithing row
// before it ends at the Varrock west bank. The knight farm for the same coins and the Magic Guild visit for the staff
// took 304 and 297 ticks live (MoreHaggis, DeadHaggis plan-46), and 381 on the bench.
import { withdrawManyFast } from '../../../core/src/bank-fast';
import { ensureBankOpen, walkFromBank } from '../../../core/src/bank-trip';
import { finish, openBot } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { certId } from '../../../core/src/obj-pack';
import { stopFilePaths } from '../../../core/src/practice-paths';
import { waitUntil } from '../../../core/src/ticks';
import { withdrawFastOrBot } from '../combat/tick-combat';
import { isStopFilePresent } from '../stop';
import { SELF_FUND_ALCH_ITEMS, SELF_FUND_FIRE_STAVES, alchBowReserve } from './lundail-shelf';
import { PROFILES } from './preflight';
import { shopUnitPrice } from './shop-price';
import { storeTrip } from './spare-alch';

const COINS = 995, STAFF_OF_FIRE = 1387;
/** varrock.npc generalshopkeeper2: shop_buy_multiplier 400, shop_delta 30. */
const STORE = { npc: /^shop (keeper|assistant)$/i, spot: { x: 3217, z: 3414 }, buy: 400, delta: 30 };
/** Zaff's dearer staff: 1,500 coins and 2% for the one sold before it. */
export const ZAFF_STAFF_COINS = 1_530;
/** The item costs (willow_longbow, iron_platebody) and what a High Alchemy cast on one leaves over its nature rune. */
const COST: Readonly<Record<number, number>> = { 847: 320, 1115: 560 };
const NATURE_COINS = 45;
/** Store units past which the price is at its floor of a tenth. */
const SALE_MAX = 11;

const salePrice = (id: number, stock: number) => shopUnitPrice(COST[id]!, STORE.buy, STORE.delta, stock, 0);

/** The item to sell next: the one whose store price is nearest to what High Alchemy would pay for it. */
export function nextSale(held: (id: number) => number, stock: (id: number) => number): number | undefined {
    const gain = (i: { id: number; alchGp: number }) => salePrice(i.id, stock(i.id)) - (i.alchGp - NATURE_COINS);
    return SELF_FUND_ALCH_ITEMS.filter(i => held(i.id) > 0).sort((a, b) => gain(b) - gain(a))[0]?.id;
}

/** The units of each item that bring `coins` from an empty store shelf, or null when the stock does not reach it. */
export function salePlan(own: (id: number) => number, coins: number): Record<number, number> | null {
    const sold: Record<number, number> = {};
    for (let got = 0; got < coins;) {
        const id = nextSale(i => (sold[i] ?? 0) < SALE_MAX ? own(i) - (sold[i] ?? 0) : 0, i => sold[i] ?? 0);
        if (id === undefined) return null;
        got += salePrice(id, sold[id] ?? 0);
        sold[id] = (sold[id] ?? 0) + 1;
    }
    return sold;
}

/** The floor price of a willow longbow at the store: a tenth of 320 coins, from the eleventh unit on. */
export const BOW_FLOOR_COINS = 32;
const WILLOW_LONGBOW = 847;
/**
 * The willow longbows kept for the dragon camp: Dargaud pays 160 coins for the first and more than the store's floor for 40.
 * They buy the ranging armour, 100 better arrows and a refill. Without that armour a Ranged 87 camp shot 35 arrows a kill
 * against 12 to 16 and ran out (practice route, seed 9).
 */
export const CAMP_BOWS_KEPT = 60;
/** The owned willow longbows that Lowe's arrows may cost. */
export function spareBows(owned: number, alch?: Parameters<typeof alchBowReserve>[0]): number {
    // Dargaud can spend the entire camp allowance before the trip to Lundail.
    return Math.max(0, owned - CAMP_BOWS_KEPT - (alch ? alchBowReserve(alch) : 0));
}
/** The willow longbows to sell for `short` coins, priced at the floor. The store takes any number of notes. */
export const bowsForCoins = (short: number, owned: number): number => Math.min(owned, Math.ceil(Math.max(0, short) / BOW_FLOOR_COINS));

/** Sells every held willow longbow note at the Varrock general store, 5 clicks of 10 a tick. */
export async function sellBowNotes(s: Session, stop: () => boolean = () => false): Promise<{ sold: number; coins: number; ticks: number }> {
    const start = s.tick(), note = certId(WILLOW_LONGBOW);
    const { over, held, walk } = storeTrip(s, stop);
    const bows = held(note), coins = held(COINS);
    if (!bows) return { sold: 0, coins: 0, ticks: 0 };
    await walk(STORE.spot, 3);
    if (!(await s.bot.openShop(STORE.npc)).success) return { sold: 0, coins: 0, ticks: s.tick() - start };
    try {
        for (let idle = 0; held(note) > 0 && idle < 4 && !over();) {
            const before = held(note), slot = s.sdk.getInventory().find(i => i.id === note)!.slot;
            await Promise.all(Array.from({ length: Math.min(5, Math.ceil(before / 10)) }, () => s.direct({ type: 'shopSell', slot, amount: 10, reason: 'SDK' })));
            await waitUntil(s, () => held(note) < before, { timeoutTicks: 2 });
            idle = held(note) < before ? 0 : idle + 1;
        }
    } finally { await s.bot.closeShop(); }
    return { sold: bows - held(note), coins: held(COINS) - coins, ticks: s.tick() - start };
}

const nearVarrock = (p: { x: number; z: number; level: number } | undefined) => !!p && p.level === 0 && p.x >= 3170 && p.x <= 3290 && p.z >= 3370 && p.z <= 3500;

/** The Varrock visit pays: the account stands in Varrock without a staff, and its coins and stock reach `coins`. */
export function stockStaffWanted(o: { pos?: { x: number; z: number; level: number }; own: (id: number) => number; coins: number }): boolean {
    return nearVarrock(o.pos) && !SELF_FUND_FIRE_STAVES.some(id => o.own(id) > 0)
        && (o.own(COINS) >= o.coins || salePlan(o.own, o.coins - o.own(COINS)) !== null);
}

/** `empty`: the account had the coins and Zaff had no staff. */
export interface StockStaff { ok: boolean; sold: Record<number, number>; coins: number; ticks: number; empty?: boolean }

/**
 * The end text of the visit. The runner waits logged out for a shelf that a failure names (plan-row-live.ts shelfWait), and
 * takes the word "coins" for a lack of coins. Zaff gets a staff each 1,000 ticks (varrock.inv); the Magic Guild is 489 ticks away.
 */
export const staffDetail = (r: StockStaff): string => r.empty ? `no Staff of fire at Zaff after ${r.ticks} ticks` : JSON.stringify(r);

/** Sells stock until the pack holds `coins`, then buys the staff at Zaff. The next step banks what is left. */
export async function runStockStaff(s: Session, coins: number, stop: () => boolean = () => false): Promise<StockStaff> {
    const start = s.tick(), zaff = PROFILES.zaff!;
    const { over, held, walk } = storeTrip(s, stop);
    // The row bought the staff at the counter after a wait for the restock (shelf-buy.ts), and plays this step again.
    if (held(STAFF_OF_FIRE) > 0) return { ok: true, sold: {}, coins: held(COINS), ticks: 0 };
    if (!s.sdk.getState()?.bank.isOpen) await walk(zaff.bankSpot!, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop: over })).ok || over()) throw Error('Stock staff bank unavailable');
    await depositPack(s, i => i.id === COINS);
    const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
    const banked = countById(rows, COINS);
    if (banked && !(await withdrawFastOrBot(s, [{ id: COINS, amount: banked }])).ok) throw Error('Stock staff coins short');
    // The live shelf can hold other players' bows, so take the most units that a sale can use.
    const notes = held(COINS) >= coins ? [] : SELF_FUND_ALCH_ITEMS.map(i => ({ id: i.id, amount: Math.min(3 * SALE_MAX, countById(rows, i.id)) })).filter(n => n.amount > 0);
    if (notes.length && !(await withdrawManyFast(s, notes, { asNote: true })).ok) throw Error('Stock staff notes short');
    const sold: Record<number, number> = {};
    if (notes.length) {
        await walkFromBank(s, () => walk(STORE.spot, 3));
        if (!(await s.bot.openShop(STORE.npc)).success) throw Error('Varrock general store did not open');
        try {
            while (held(COINS) < coins && !over()) {
                const shelf = s.sdk.getState()?.shop.shopItems ?? [];
                const id = nextSale(i => held(certId(i)), i => countById(shelf, i));
                if (id === undefined) break;
                const before = held(COINS);
                if (!(await s.bot.sellToShop(s.sdk.getInventory().find(i => i.id === certId(id))!, 1)).success) break;
                await waitUntil(s, () => held(COINS) > before, { timeoutTicks: 5 });
                sold[id] = (sold[id] ?? 0) + 1;
            }
        } finally { await s.bot.closeShop(); }
        await walk(zaff.npcSpot!, 3);
    } else await walkFromBank(s, () => walk(zaff.npcSpot!, 3));
    let empty = false;
    if (held(COINS) >= ZAFF_STAFF_COINS && !over() && (await s.bot.openShop(zaff.npc)).success) {
        try {
            const items = s.sdk.getState()?.shop.shopItems ?? [], row = items.find(i => i.id === STAFF_OF_FIRE && i.count > 0);
            empty = items.length > 0 && !row;
            if (row) {
                await s.bot.buyFromShop(row, 1);
                await waitUntil(s, () => held(STAFF_OF_FIRE) > 0, { timeoutTicks: 8 });
            }
        } finally { await s.bot.closeShop(); }
    }
    return { ok: held(STAFF_OF_FIRE) > 0, sold, coins: held(COINS), ticks: s.tick() - start, ...(empty ? { empty } : {}) };
}

/** `argv` comes from the entry script: a live row runs it in process, where this file's process.argv is the row's own. */
export async function runStockStaffCli(argv: readonly string[]) {
    const account = argv[0], coins = Number(argv[1]);
    if (!account || !Number.isSafeInteger(coins) || coins < ZAFF_STAFF_COINS) throw Error(`Usage: bun scripts/route/stock-staff.ts <account> <coins, at least ${ZAFF_STAFF_COINS}>`);
    const holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Stock staff owner stop before login');
    const s = await openBot(account);
    let detail: string, ok = false;
    try {
        const r = await runStockStaff(s, coins, () => isStopFilePresent(account, holds));
        ok = r.ok;
        detail = staffDetail(r);
    } catch (e) { detail = String(e); }
    return await finish([s], ok, 'stock-staff ' + detail);
}
