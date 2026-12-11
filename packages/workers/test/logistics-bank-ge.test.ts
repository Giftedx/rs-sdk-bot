import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { runBankAll, type BankAllResult, type BankAllWalk } from '../src/logistics/bank-all';
import { runGeClear, type GeOfferView } from '../src/logistics/ge-clear';

type Item = { id: number; count: number; slot: number };
const AWAY = { worldX: 3000, worldZ: 3000, level: 0 };
const quiet = () => {};

// A tick every millisecond, so a wait whose condition never holds ends on its tick budget.
const ticking = () => {
    let tick = 0;
    return { tick: () => tick, onTick: (cb: () => void) => { const t = setInterval(() => { tick++; cb(); }, 1); return () => clearInterval(t); } };
};

function bankAllSession(): Session {
    return { ...ticking(), sdk: { getState: () => ({ player: AWAY }), getInventory: () => [], getEquipment: () => [] } } as unknown as Session;
}

function recordingWalk(calls: { to: unknown; stop?: () => boolean }[]): BankAllWalk {
    return async (to, stop) => { calls.push({ to, stop }); return { ok: false, reason: 'aborted', detail: 'stop requested' }; };
}

test('bank-all does not leave for the bank when a stop is already requested', async () => {
    const walks: { to: unknown; stop?: () => boolean }[] = [];
    const r = await runBankAll(bankAllSession(), undefined, { stop: () => true, log: quiet, walk: recordingWalk(walks) });
    expect(r.detail).toBe('stop requested');
    expect(r.ok).toBe(false);
    expect(walks).toEqual([]);
});

test('bank-all gives the walk its stop check, so a stop during travel ends the walk', async () => {
    const walks: { to: unknown; stop?: () => boolean }[] = [];
    let stopped = false;
    await runBankAll(bankAllSession(), undefined, { stop: () => stopped, log: quiet, walk: recordingWalk(walks) });
    expect(walks.length).toBe(1);
    expect(walks[0]!.stop?.()).toBe(false);
    stopped = true;
    expect(walks[0]!.stop?.()).toBe(true);
});

type GeWorld = { inv: Item[]; offers: GeOfferView[]; calls: string[]; geOpens: boolean };

function geSession(w: GeWorld): Session {
    const sdk = {
        getState: () => ({ player: AWAY }),
        getGEState: () => ({ offers: w.offers }),
        getInventory: () => w.inv,
    };
    const bot = {
        openGE: async () => { w.calls.push('openGE'); return w.geOpens ? { success: true } : { success: false, reason: 'not_near' }; },
        cancelGEOffer: async () => ({ success: true }),
        closeInterface: async () => { w.calls.push('close'); },
        // The server collects only what fits: coins need a free slot unless a coin stack exists, a noted return one slot.
        collectGEOffer: async (id: number) => {
            w.calls.push(`collect ${id}`);
            const o = w.offers.find(x => x.id === id)!;
            const coinStack = w.inv.find(i => i.id === 995);
            const need = (o.items > 0 ? 1 : 0) + (o.coins > 0 && !coinStack ? 1 : 0);
            if (28 - w.inv.length < need) return { success: true };
            if (o.coins > 0) { if (coinStack) coinStack.count += o.coins; else w.inv.push({ id: 995, count: o.coins, slot: w.inv.length }); }
            if (o.items > 0) w.inv.push({ id: o.item + 1, count: o.items, slot: w.inv.length });
            w.offers = w.offers.map(x => x.id === id ? { ...x, items: 0, coins: 0 } : x);
            return { success: true };
        },
    };
    return { ...ticking(), sdk, bot } as unknown as Session;
}

const fullPack = (): Item[] => Array.from({ length: 28 }, (_, slot) => ({ id: 1511, count: 1, slot }));
const sold = (o: Partial<GeOfferView>): GeOfferView => ({ id: 3, item: 1515, name: 'Yew logs', side: 'sell', state: 'completed', items: 0, coins: 0, quantity: 100, filled: 100, ...o });

function fakeBankAll(w: GeWorld) {
    return (async () => {
        w.calls.push('bankAll');
        w.inv = [];
        return { ok: true, detail: 'bank-all faked', walked: false, packDeposited: 1, wornRemoved: 0, bankItems: 1 } satisfies BankAllResult;
    }) as unknown as typeof runBankAll;
}

test('ge-clear banks a full pack before it collects a return that needs a slot', async () => {
    const w: GeWorld = { inv: fullPack(), offers: [sold({ coins: 5_000 })], calls: [], geOpens: true };
    const r = await runGeClear(geSession(w), { log: quiet, bankAll: fakeBankAll(w) });
    expect(r.detail).not.toContain('offers left');
    expect(r.ok).toBe(true);
    expect(r.coinsCollected).toBe(5_000);
    expect(w.calls.indexOf('bankAll')).toBeGreaterThanOrEqual(0);
    expect(w.calls.indexOf('bankAll')).toBeLessThan(w.calls.indexOf('collect 3'));
    expect(w.offers[0]).toMatchObject({ items: 0, coins: 0 });
});

test('ge-clear does not bank first when the return fits the pack', async () => {
    const inv = fullPack().slice(0, 27);
    const w: GeWorld = { inv, offers: [sold({ coins: 5_000 })], calls: [], geOpens: true };
    const r = await runGeClear(geSession(w), { log: quiet, bankAll: fakeBankAll(w) });
    expect(r.ok).toBe(true);
    expect(w.calls.filter(c => c === 'bankAll').length).toBe(1);
    expect(w.calls.indexOf('collect 3')).toBeLessThan(w.calls.indexOf('bankAll'));
});

test('ge-clear does not walk to the GE when a stop is already requested', async () => {
    const w: GeWorld = { inv: [], offers: [], calls: [], geOpens: false };
    const walks: { to: unknown; stop?: () => boolean }[] = [];
    const r = await runGeClear(geSession(w), { stop: () => true, log: quiet, walk: recordingWalk(walks), bankAll: fakeBankAll(w) });
    expect(r.detail).toBe('stop requested');
    expect(walks).toEqual([]);
});

test('ge-clear gives the walk to the GE its stop check', async () => {
    const w: GeWorld = { inv: [], offers: [], calls: [], geOpens: false };
    const walks: { to: unknown; stop?: () => boolean }[] = [];
    let stopped = false;
    await runGeClear(geSession(w), { stop: () => stopped, log: quiet, walk: recordingWalk(walks), bankAll: fakeBankAll(w) });
    expect(walks.length).toBe(1);
    stopped = true;
    expect(walks[0]!.stop?.()).toBe(true);
});
