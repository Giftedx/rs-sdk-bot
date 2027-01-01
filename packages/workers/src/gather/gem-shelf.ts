// Crafting 99 at the gem trader of Al Kharid: a buyer takes uncut emeralds off the shelf and cuts them, and a helper puts new ones on it.
//
// Server rules (code-read, vendor/rs-sdk/server):
// - shop.rs2 buy_item / sell_item: one click moves up to 10 units in the same tick. alkharid.inv stocks 1 uncut emerald and 1 uncut sapphire,
//   and the price falls 3% of the cost for each unit over that.
// - Player.ts ironmanShopBuy: a unit at 90% of its normal price or less counts as a shop saving. An uncut emerald costs 50, 48 and 47 gp with
//   1, 2 and 3 units on the shelf, so none of these counts. The fourth does. SHELF_MAX keeps the helper below it.
// - uncut_gem.rs2: one use of the chisel cuts one gem with no delay, and ClientGameProtCategory.ts takes 5 user packets in one tick.
// - Player.isComponentVisible: the pack is out of reach while the shop is open. OpNpcHandler closes the shop at once (clearPendingAction), so a
//   click on the trader lets the cuts of the same tick through. The next cut cancels that click, and the last click of a tick opens the shop.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { waitTicks } from '../../../core/src/ticks';
import { xpForLevel } from '../../../core/src/xp-curve';
import { readIronmanShopSaving } from '../market/ironman-shop-guard';

export const CHISEL = 1755, UNCUT_EMERALD = 1621, UNCUT_SAPPHIRE = 1623, EMERALD = 1605, SAPPHIRE = 1607;
export const UNCUT_EMERALD_NOTE = 1622, UNCUT_SAPPHIRE_NOTE = 1624;
export const GEM_TRADER = /^gem trader$/i, GEM_TRADER_AT = { x: 3287, z: 3211 } as const;
export const EMERALD_LEVEL = 27, SAPPHIRE_LEVEL = 20, EMERALD_XP = 1687.5, SAPPHIRE_XP = 1250;
/** The most units of one uncut gem on the shelf at which no buy counts as a shop saving. */
export const SHELF_MAX = 3;
/** The server ends Iron Man status over 1,000 gp of shop savings. Any saving here means that other players fill the shelf. */
export const SAVING_STOP_GP = 200;
/**
 * Below this XP almost each beat of 3 emeralds brings a level, and its message keeps the shop shut for a tick. The buyer then fills the pack
 * first and cuts it in one go, because a cut closes the message itself.
 */
export const HOARD_XP = 72_000;
const COINS = 995, PACKETS = 5, UNCUT_PRICE = 51, IN_VIEW = 12;

export type GemAction =
    | { readonly do: 'buy'; readonly id: number; readonly amount: 1 | 5 }
    /** `nth` is the unit whose slot the click names: an earlier sale of the same tick empties the slots before it. */
    | { readonly do: 'sell'; readonly id: number; readonly amount: 1 | 5 | 10; readonly nth: number }
    | { readonly do: 'cut'; readonly id: number; readonly nth: number }
    | { readonly do: 'trader' };

export interface BuyerView {
    readonly open: boolean;
    readonly shelf: Readonly<Record<number, number>>;
    readonly held: Readonly<Record<number, number>>;
    readonly free: number;
    readonly coins: number;
    readonly level: number;
    readonly xp: number;
    /** Gems of earlier buy clicks that are not in the pack yet. */
    readonly coming: number;
}

const n = (r: Readonly<Record<number, number>>, id: number): number => r[id] ?? 0;
const gemFor = (level: number): { id: number; cut: number; xp: number } => level >= EMERALD_LEVEL
    ? { id: UNCUT_EMERALD, cut: EMERALD, xp: EMERALD_XP }
    : { id: UNCUT_SAPPHIRE, cut: SAPPHIRE, xp: SAPPHIRE_XP };
/** Gems that still miss for `goal`. Below Emerald level one sapphire at a time. */
export const gemsLeft = (v: Pick<BuyerView, 'level' | 'xp'>, goal = xpForLevel(99)): number =>
    v.level < EMERALD_LEVEL ? Math.ceil((xpForLevel(EMERALD_LEVEL) - v.xp) / SAPPHIRE_XP) : Math.ceil((goal - v.xp) / EMERALD_XP);

/**
 * What the buyer sends this tick: at most 5 packets. The beat is 2 ticks. With the shop open it buys what the shelf shows, closes the shop and
 * cuts. With the shop shut it cuts and opens the shop, and the helper fills the shelf. Each buy click takes one unit, so the coins of the
 * clicks show at the next tick and the shop guard can prove that no unit was a saving (ironman-shop-guard.ts settle). For the same reason a
 * sale goes out only when no buy is on its way.
 */
export function buyerPlan(v: BuyerView, goal = xpForLevel(99)): GemAction[] {
    if (v.xp >= goal) return [];
    const gem = gemFor(v.level), uncut = n(v.held, gem.id), want = gemsLeft(v, goal), last = uncut >= want;
    const cuts = (count: number): GemAction[] => Array.from({ length: Math.max(0, Math.min(count, uncut, want)) }, (_, nth) => ({ do: 'cut', id: gem.id, nth }));
    // One gem stays back: only a cut after the click on the trader keeps the shop shut, and without one the next tick is lost.
    const hoard = gem.id === UNCUT_EMERALD && v.xp < HOARD_XP;
    if (!v.open && hoard && !last) return uncut ? cuts(PACKETS) : [{ do: 'trader' }];
    if (!v.open) return last ? cuts(PACKETS) : [...cuts(Math.min(PACKETS - 1, uncut - 1)), { do: 'trader' }];
    if (last) return [{ do: 'trader' }, ...cuts(PACKETS - 1)];
    const ready = n(v.held, EMERALD) + n(v.held, SAPPHIRE);
    if (ready > 0 && v.coming === 0 && (v.free < SHELF_MAX || v.coins < SHELF_MAX * UNCUT_PRICE)) {
        const sells: GemAction[] = [];
        for (const id of [EMERALD, SAPPHIRE]) for (let nth = 0; nth < n(v.held, id) && sells.length < 3; nth += 10) sells.push({ do: 'sell', id, amount: n(v.held, id) - nth > 5 ? 10 : n(v.held, id) - nth > 1 ? 5 : 1, nth });
        return sells;
    }
    // More than SHELF_MAX units come from another player. Their price counts as a saving, so the buyer waits until the helper took them.
    const shown = n(v.shelf, gem.id) - v.coming;
    const buys = shown > SHELF_MAX ? 0 : Math.max(0, Math.min(shown, v.free, Math.floor(v.coins / (gem.id === UNCUT_SAPPHIRE ? UNCUT_PRICE / 2 : UNCUT_PRICE)), want - uncut));
    const buy = Array.from({ length: buys }, (): GemAction => ({ do: 'buy', id: gem.id, amount: 1 }));
    // The gems of this tick's buys are in the pack at the next tick, so with a buy the last gem may go. With nothing to cut the shop stays open.
    if (hoard) return buy.length || v.coming || (v.free >= SHELF_MAX && v.coins >= SHELF_MAX * UNCUT_PRICE) || !uncut ? buy : [{ do: 'trader' }, ...cuts(PACKETS - 1)];
    const count = Math.min(PACKETS - 1 - buys, buys ? uncut : uncut - 1);
    return count > 0 ? [...buy, { do: 'trader' }, ...cuts(count)] : buy;
}

export interface HelperView {
    readonly open: boolean;
    readonly shelf: Readonly<Record<number, number>>;
    /** Uncut gems of the helper, with the notes. */
    readonly stock: Readonly<Record<number, number>>;
    /** Units that were sold or bought by an earlier click and do not show in the pack yet. */
    readonly pending: Readonly<Record<number, number>>;
    /** The buyer stands at the trader. */
    readonly buyer: boolean;
}

/** What the helper sends this tick. The shelf never holds more than SHELF_MAX units of what the helper sold. */
export function helperPlan(v: HelperView): GemAction[] {
    if (!v.open) return [{ do: 'trader' }];
    const out: GemAction[] = [];
    for (const id of [UNCUT_SAPPHIRE, UNCUT_EMERALD]) {
        const shown = n(v.shelf, id), over = shown - SHELF_MAX;
        // Another player filled the shelf: the helper takes the units that would count against the buyer.
        if (over > 0) { out.push({ do: 'buy', id, amount: over >= 5 ? 5 : 1 }); continue; }
        if (!v.buyer) continue;
        const most = Math.min((id === UNCUT_SAPPHIRE ? 1 : SHELF_MAX) - shown - n(v.pending, id), n(v.stock, id));
        for (let k = 0; k < most; k++) out.push({ do: 'sell', id, amount: 1, nth: 0 });
    }
    return out.slice(0, PACKETS);
}

type Stop = () => boolean;
const send = (s: Session, a: Record<string, unknown>) => void s.direct({ ...a, reason: 'SDK' } as never).catch(() => undefined);
const shelfOf = (s: Session): Record<number, number> => Object.fromEntries((s.sdk.getState()?.shop?.shopItems ?? []).map(i => [i.id, i.count]));
const held = (s: Session, id: number): number => countById(s.sdk.getInventory(), id);

/** Send the actions of one tick, in order. `noteOf` gives the item in the pack that a sale takes. */
function play(s: Session, actions: readonly GemAction[], noteOf: (id: number) => number = id => id): void {
    const st = s.sdk.getState(), pack = s.sdk.getInventory();
    for (const a of actions) {
        if (a.do === 'trader') {
            const npc = st?.nearbyNpcs.filter(q => GEM_TRADER.test(q.name)).sort((p, q) => p.distance - q.distance)[0];
            const op = npc?.optionsWithIndex.find(o => /^trade$/i.test(o.text))?.opIndex;
            if (npc && op !== undefined) send(s, { type: 'interactNpc', npcIndex: npc.index, optionIndex: op });
        } else if (a.do === 'cut') {
            const chisel = pack.find(i => i.id === CHISEL)?.slot, gem = pack.filter(i => i.id === a.id)[a.nth]?.slot;
            if (chisel !== undefined && gem !== undefined) send(s, { type: 'useItemOnItem', sourceSlot: chisel, targetSlot: gem });
        } else if (a.do === 'buy') {
            const slot = st?.shop?.shopItems.find(i => i.id === a.id)?.slot;
            if (slot !== undefined) send(s, { type: 'shopBuy', slot, amount: a.amount });
        } else {
            const slot = pack.find(i => i.id === noteOf(a.id))?.slot ?? pack.filter(i => i.id === a.id)[a.nth]?.slot;
            if (slot !== undefined) send(s, { type: 'shopSell', slot, amount: a.amount });
        }
    }
}

/** Buy, cut and sell at the trader until `goal` XP. Throws when a shop saving shows that the status is at risk. */
export async function runGemBuyer(s: Session, account: string, o: { stop: Stop; goal?: number; trace?: (l: string) => void }): Promise<{ ticks: number; cut: number; bought: number }> {
    const goal = o.goal ?? xpForLevel(99), begin = s.tick(), xp = () => s.sdk.getSkillXp('Crafting') ?? 0;
    const saved = readIronmanShopSaving(account);
    let cut = 0, bought = 0, before = held(s, UNCUT_EMERALD) + held(s, UNCUT_SAPPHIRE) + held(s, EMERALD) + held(s, SAPPHIRE);
    let clicks: number[] = [];
    while (!o.stop() && xp() < goal) {
        const saving = readIronmanShopSaving(account) - saved;
        if (saving > SAVING_STOP_GP) throw Error(`shop saving ${saving} gp: another player fills the shelf, so the run stops before Iron Man status is at risk`);
        // A cut keeps the number of gems in the pack, a buy adds to it, and a sale goes out only when no buy is on its way.
        const have = held(s, UNCUT_EMERALD) + held(s, UNCUT_SAPPHIRE) + held(s, EMERALD) + held(s, SAPPHIRE);
        const came = Math.max(0, have - before);
        bought += came;
        before = have;
        clicks = clicks.slice(came).filter(tick => s.tick() - tick < 3);
        const view: BuyerView = {
            open: !!s.sdk.getState()?.shop?.isOpen, shelf: shelfOf(s), held: Object.fromEntries([UNCUT_EMERALD, UNCUT_SAPPHIRE, EMERALD, SAPPHIRE].map(id => [id, held(s, id)])),
            free: 28 - s.sdk.getInventory().length, coins: held(s, COINS), level: s.sdk.getSkill('Crafting')?.baseLevel ?? 1, xp: xp(), coming: clicks.length,
        };
        const plan = buyerPlan(view, goal);
        cut += plan.filter(a => a.do === 'cut').length;
        for (const a of plan) if (a.do === 'buy') clicks.push(s.tick());
        o.trace?.(`GEMS t=${s.tick() - begin} xp=${view.xp} uncut=${view.held[UNCUT_EMERALD]} coming=${view.coming} cut=${view.held[EMERALD]} coins=${view.coins} shelf=${view.shelf[UNCUT_EMERALD] ?? '-'} plan=${plan.map(a => a.do === 'trader' ? 'T' : a.do === 'cut' ? 'c' : `${a.do}${a.amount}`).join(',')}`);
        play(s, plan);
        await waitTicks(s, 1);
    }
    return { ticks: s.tick() - begin, cut, bought };
}

/** Keep the shelf filled for `buyer` until `stop`. */
export async function runGemHelper(s: Session, buyer: string, o: { stop: Stop; trace?: (l: string) => void }): Promise<{ sold: number }> {
    const stockOf = (id: number, note: number) => held(s, id) + held(s, note);
    const notes: Readonly<Record<number, number>> = { [UNCUT_EMERALD]: UNCUT_EMERALD_NOTE, [UNCUT_SAPPHIRE]: UNCUT_SAPPHIRE_NOTE };
    const ids = [UNCUT_EMERALD, UNCUT_SAPPHIRE] as const;
    /** Sales that do not show in the pack yet, oldest first. */
    const open: Record<number, number[]> = { [UNCUT_EMERALD]: [], [UNCUT_SAPPHIRE]: [] };
    const before: Record<number, number> = {};
    let sold = 0;
    while (!o.stop()) {
        const st = s.sdk.getState(), now = s.tick();
        const stock = Object.fromEntries(ids.map(id => [id, stockOf(id, notes[id]!)]));
        for (const id of ids) {
            const gone = Math.max(0, (before[id] ?? stock[id]!) - stock[id]!);
            sold += gone;
            // A click that shows no change after 5 ticks was refused.
            open[id] = open[id]!.slice(gone).filter(tick => now - tick < 5);
            before[id] = stock[id]!;
        }
        const pending = Object.fromEntries(ids.map(id => [id, open[id]!.length]));
        const near = (st?.nearbyPlayers ?? []).some(p => p.name.toLowerCase() === buyer.toLowerCase() && p.distance <= IN_VIEW);
        const plan = helperPlan({ open: !!st?.shop?.isOpen, shelf: shelfOf(s), stock, pending, buyer: near });
        for (const a of plan) if (a.do === 'sell') open[a.id]!.push(now);
        o.trace?.(`SHELF t=${now} near=${near} stock=${stock[UNCUT_EMERALD]} pending=${pending[UNCUT_EMERALD]} shelf=${shelfOf(s)[UNCUT_EMERALD] ?? '-'} plan=${plan.map(a => a.do === 'trader' ? 'T' : a.do === 'cut' ? 'c' : `${a.do}${a.amount}`).join(',')}`);
        play(s, plan, id => notes[id] ?? id);
        await waitTicks(s, 1);
    }
    return { sold };
}
