// Clears an account's Grand Exchange offers into its bank: cancel each open offer (a buy returns its coins, a sell its
// items), collect every offer that holds items or coins, then bank the whole pack (bank-all). The GE stands next to
// Varrock West bank (market/ge-common.ts GE_EXCHANGE_SPOT 3181,3443).
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import type { Tile } from '../../../core/src/world';
import { BANK_ALL_DEFAULT, runBankAll, type BankAllResult, type BankAllWalk } from './bank-all';
import { walkTarget } from './walk';
import { countById } from '../../../core/src/inventory-count';

export const GE_SPOT: Tile = { x: 3181, z: 3443, level: 0 };
const PACK_SLOTS = 28;

export type GeOfferView = { id: number; item: number; name: string; side: 'buy' | 'sell'; state: 'open' | 'completed' | 'cancelled'; items: number; coins: number; quantity: number; filled: number };
export type GeClearResult = { ok: boolean; detail: string; offers: number; cancelled: number; collected: number; coinsCollected: number; itemsCollected: number; bank?: BankAllResult };

// The steps a set of offers needs: open offers to cancel, then offers with a balance to collect.
export function geClearPlan(offers: readonly GeOfferView[]): { cancel: number[]; collect: number[] } {
    return {
        cancel: offers.filter(o => o.state === 'open').map(o => o.id),
        collect: offers.filter(o => o.state !== 'open' && (o.items > 0 || o.coins > 0)).map(o => o.id),
    };
}

export async function runGeClear(s: Session, options: { stop?: () => boolean; log?: (line: string) => void; target?: Tile; walk?: BankAllWalk; bankAll?: typeof runBankAll } = {}): Promise<GeClearResult> {
    const bankAll = options.bankAll ?? runBankAll;
    const walkTo = (to: Tile) => (options.walk ?? ((t, stop) => walkTarget(s, t, false, undefined, stop ? { stop } : undefined)))(to, options.stop);
    const log = options.log ?? console.log;
    const res: GeClearResult = { ok: false, detail: '', offers: 0, cancelled: 0, collected: 0, coinsCollected: 0, itemsCollected: 0 };
    const fail = (detail: string) => { const r = { ...res, detail }; log(`GE_CLEAR ${JSON.stringify(r)}`); return r; };
    const offers = (): GeOfferView[] => (s.sdk.getGEState()?.offers ?? []) as GeOfferView[];
    const coins = () => countById(s.sdk.getInventory(), 995);
    const bankPack = () => bankAll(s, options.target ?? BANK_ALL_DEFAULT, { stop: options.stop, log, ...(options.walk ? { walk: options.walk } : {}) });
    // Null when the GE is open, else the reason it is not.
    const openGe = async (): Promise<string | null> => {
        let opened = await s.bot.openGE(15_000);
        if (!opened.success) {
            if (options.stop?.()) return 'stop requested';
            const walk = await walkTo(GE_SPOT);
            if (options.stop?.()) return 'stop requested';
            if (!walk.ok) return `walk to the GE failed: ${JSON.stringify(walk)}`;
            opened = await s.bot.openGE(15_000);
            if (!opened.success) return `GE did not open: ${opened.message ?? opened.reason ?? 'unknown'}`;
        }
        await waitUntil(s, () => !!s.sdk.getGEState(), { timeoutTicks: 10 });
        return null;
    };

    const notOpen = await openGe();
    if (notOpen) return fail(notOpen);
    const first = offers();
    res.offers = first.length;
    log(`GE_OFFERS ${JSON.stringify(first.map(o => ({ id: o.id, side: o.side, name: o.name, state: o.state, filled: o.filled, quantity: o.quantity, items: o.items, coins: o.coins })))}`);

    for (const id of geClearPlan(first).cancel) {
        if (options.stop?.()) return fail('stop requested');
        const r = await s.bot.cancelGEOffer(id, 15_000);
        if (!r.success) return fail(`cancel ${id} failed: ${r.message ?? r.reason ?? 'unknown'}`);
        await waitUntil(s, () => offers().find(o => o.id === id)?.state !== 'open', { timeoutTicks: 10 });
        res.cancelled++;
    }
    // The exchange keeps a return that does not fit the pack (sdk MARKET.md), so bank the pack first when the offer's
    // coins and noted items need more free slots than it has.
    const freeSlots = () => PACK_SLOTS - s.sdk.getInventory().length;
    const slotsFor = (o: GeOfferView) => (o.items > 0 ? 1 : 0) + (o.coins > 0 && coins() === 0 ? 1 : 0);
    for (const id of geClearPlan(offers()).collect) {
        if (options.stop?.()) return fail('stop requested');
        const due = offers().find(o => o.id === id);
        if (due && freeSlots() < slotsFor(due)) {
            await s.bot.closeInterface().catch(() => undefined);
            const bank = await bankPack();
            if (!bank.ok) return fail(`pack has no room for offer ${id} and banking failed: ${bank.detail}`);
            const notOpen = await openGe();
            if (notOpen) return fail(notOpen);
        }
        const before = offers().find(o => o.id === id), coinsBefore = coins();
        // Notes keep a large sell return to one pack slot; an item with no note form is collected plain.
        let r = await s.bot.collectGEOffer(id, true, 15_000);
        if (!r.success && r.reason === 'no_control') r = await s.bot.collectGEOffer(id, false, 15_000);
        if (!r.success) return fail(`collect ${id} failed: ${r.message ?? r.reason ?? 'unknown'}`);
        await waitUntil(s, () => { const o = offers().find(x => x.id === id); return !o || (o.items === 0 && o.coins === 0); }, { timeoutTicks: 10 });
        res.collected++;
        res.itemsCollected += before?.items ?? 0;
        res.coinsCollected += Math.max(0, coins() - coinsBefore);
    }
    const left = geClearPlan(offers());
    await s.bot.closeInterface().catch(() => undefined);
    if (left.cancel.length || left.collect.length) return fail(`offers left: open ${left.cancel.length}, to collect ${left.collect.length}`);

    // Bank everything the GE returned (and anything else carried), then read the whole bank.
    res.bank = await bankPack();
    res.ok = res.bank.ok;
    res.detail = `ge-clear offers=${res.offers} cancelled=${res.cancelled} collected=${res.collected} coins=${res.coinsCollected} items=${res.itemsCollected}; ${res.bank.detail}`;
    log(`GE_CLEAR ${JSON.stringify({ ...res, bank: undefined })}`);
    return res;
}
