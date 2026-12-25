import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BANK_BATCH_MAX } from '../../core/src/bank-trip';
import { runMarketBankProfile } from '../src/market/bank-runner';
import { bankFare as marketBankFare } from '../src/market/walk';
import { bankFare as logisticsBankFare } from '../src/logistics/walk';
import { runPreservedWine } from '../src/logistics/hub-bank';
import { withdrawExactKit } from '../src/logistics/specialist-supply';
import { runOpenFastTradeSession } from '../src/logistics/trade-fast';
import {
    TRADE_CONFIRM_ACCEPT,
    TRADE_MAIN_ACCEPT,
    TRADE_OFFER_INV,
    fastDualTrade,
    fastServeTrade,
    fastTradeSession,
    partnerStatusInactive,
    performFleetTransfer,
    type FleetTradeProgress,
} from '../src/logistics/trade-helpers';

function makeTickWorld(opts: {
    bankItems?: { slot: number; id: number; name: string; count: number }[];
    inv?: { slot: number; id: number; name: string; count: number }[];
    bankOpen?: boolean;
    player?: { worldX: number; worldZ: number; level: number; isDead?: boolean; lifeId?: number; respawnCount?: number };
    objType?: (id: number) => { stackable: boolean; certtemplate?: number; certlink?: number };
} = {}) {
    let tick = 0, generation = 1, bankOpen = opts.bankOpen ?? false;
    const bankItems = (opts.bankItems ?? []).map(i => ({ ...i }));
    const inv = (opts.inv ?? []).map(i => ({ ...i }));
    const directLog: { tick: number; action: any }[] = [];
    const botWithdraws: { id: number; amount: number }[] = [];
    const botDeposits: { id: number; amount: number }[] = [];
    let openBankCalls = 0;
    const listeners = new Set<() => void>();
    const inbox: any[] = [];
    const player = opts.player ?? { worldX: 3185, worldZ: 3436, level: 0, isDead: false, lifeId: 1, respawnCount: 0 };

    const s: any = {
        name: 'TestBot',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        bankObservation: () => (bankOpen ? { generation, at: 1000 + tick, items: bankItems.map(i => ({ id: i.id, name: i.name, count: i.count })) } : null),
        client: {
            objType: opts.objType ?? (() => ({ stackable: false, certtemplate: -1, certlink: -1 })),
        },
        direct: async (a: any) => {
            directLog.push({ tick, action: a });
            inbox.push(a);
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inGame: true,
                player,
                inventory: inv.map(i => ({ ...i })),
                equipment: [],
                bank: { isOpen: bankOpen, noteMode: false, items: bankItems.map(i => ({ ...i })) },
                dialog: { isOpen: false, options: [] },
                interface: { isOpen: false },
                skills: [{ name: 'Hitpoints', level: 50, baseLevel: 50, experience: 100000 }, { name: 'Cooking', level: 40, baseLevel: 40, experience: 40000 }],
                nearbyNpcs: [],
                nearbyLocs: [],
                nearbyPlayers: [],
                gameMessages: [],
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getEquipment: () => [],
            getSkill: (n: string) => n === 'Cooking' ? { level: 40, baseLevel: 40 } : { level: 50, baseLevel: 50 },
            getSkillXp: () => 40000,
            getStateAge: () => 0,
            sendCloseModal: async () => { bankOpen = false; return { success: true }; },
            sendUseItemOnItem: async (srcSlot: number, dstSlot: number) => {
                // Wine mixing: grapes 1987 + jug of water 1937 -> unfermented wine 1995.
                const a = inv.find(i => i.slot === srcSlot);
                const b = inv.find(i => i.slot === dstSlot);
                if (a && b) {
                    inv.splice(inv.indexOf(a), 1);
                    inv.splice(inv.indexOf(b), 1);
                    inv.push({ slot: 0, id: 1995, name: 'Unfermented wine', count: 1 });
                }
                return { success: true };
            },
        },
        bot: {
            openBank: async () => { openBankCalls++; bankOpen = true; generation++; return { success: true }; },
            closeBank: async () => { bankOpen = false; return { success: true }; },
            dismissBlockingUI: async () => ({ success: true }),
            withdrawItem: async (row: any, n: number, o?: { asNote?: boolean }) => {
                const target = bankItems.find(b => b.id === row.id);
                if (!target || target.count < n) return { success: false };
                botWithdraws.push({ id: row.id, amount: n });
                target.count -= n;
                if (target.count <= 0) bankItems.splice(bankItems.indexOf(target), 1);
                const outId = o?.asNote ? row.id + 1 : row.id;
                inv.push({ slot: inv.length, id: outId, name: row.name, count: n });
                generation++;
                return { success: true };
            },
            depositItem: async (item: any, n: number) => {
                const idx = inv.findIndex(i => i.id === item.id);
                if (idx < 0) return { success: false };
                const row = inv[idx]!;
                const amt = n === -1 ? row.count : Math.min(n, row.count);
                botDeposits.push({ id: row.id, amount: amt });
                row.count -= amt;
                if (row.count <= 0) inv.splice(idx, 1);
                const bRow = bankItems.find(b => b.id === row.id);
                if (bRow) bRow.count += amt;
                else bankItems.push({ slot: bankItems.length, id: row.id, name: row.name, count: amt });
                generation++;
                return { success: true };
            },
        },
    };

    const flushTick = () => {
        tick++;
        let changedBank = false;
        for (const a of inbox.splice(0, BANK_BATCH_MAX)) {
            if (a.type === 'bankWithdraw') {
                const row = bankItems.find(b => b.slot === a.slot);
                if (row && row.count > 0) {
                    const amt = a.amount === -1 ? row.count : Math.min(a.amount, row.count);
                    row.count -= amt;
                    if (row.count <= 0) bankItems.splice(bankItems.indexOf(row), 1);
                    const existing = inv.find(i => i.id === row.id && (opts.objType?.(row.id).stackable ?? false));
                    if (existing) existing.count += amt;
                    else inv.push({ slot: inv.length, id: row.id, name: row.name, count: amt });
                    changedBank = true;
                }
            } else if (a.type === 'bankDeposit') {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) {
                    const row = inv[idx]!;
                    const amt = a.amount === -1 ? row.count : Math.min(a.amount, row.count);
                    row.count -= amt;
                    if (row.count <= 0) inv.splice(idx, 1);
                    const bRow = bankItems.find(b => b.id === row.id);
                    if (bRow) bRow.count += amt;
                    else bankItems.push({ slot: bankItems.length, id: row.id, name: row.name, count: amt });
                    changedBank = true;
                }
            }
        }
        if (changedBank) generation++;
        for (const cb of [...listeners]) cb();
    };

    const run = async <T>(p: Promise<T>, maxTicks = 30): Promise<T> => {
        let done = false;
        void p.finally(() => { done = true; });
        for (let i = 0; i < maxTicks && !done; i++) {
            for (let m = 0; m < 6; m++) await Promise.resolve();
            if (done) break;
            flushTick();
        }
        return p;
    };

    return { s, bankItems, inv, directLog, botWithdraws, botDeposits, getOpenBankCalls: () => openBankCalls, flushTick, run };
}

test('bank-runner batches instant {1,5,10} tool+input withdrawals via withdrawBatchFast and preserves custom fallback', async () => {
    const w = makeTickWorld({
        bankItems: [
            { slot: 0, id: 1755, name: 'Chisel', count: 1 },
            { slot: 1, id: 1623, name: 'Uncut sapphire', count: 10 },
            { slot: 2, id: 1621, name: 'Uncut emerald', count: 7 },
        ],
        player: { worldX: 3185, worldZ: 3436, level: 0 },
    });
    const res = await w.run(runMarketBankProfile(w.s, {
        family: 'crafting',
        recipe: 'gems',
        target: 1,
        batch: 1,
        cap: 50,
        returnTicks: 5,
        members: false,
    }, {
        inputs: { 1623: 5, 1621: 3 },
        tools: [1755],
        outputs: [],
        bank: { x: 3185, z: 3436, level: 0 },
        site: { x: 3185, z: 3436, level: 0 },
        run: async () => {
            // Consume inputs
            w.inv.splice(w.inv.findIndex(i => i.id === 1623), 1);
            w.inv.splice(w.inv.findIndex(i => i.id === 1621), 1);
        },
    }));
    expect(res.ok).toBe(true);
    // Chisel (1) + Uncut sapphire (5) batched via s.direct; custom 3 fell back safely to bot.withdrawItem.
    expect(w.directLog.filter(d => d.action.type === 'bankWithdraw').map(d => d.action.amount)).toEqual([1, 5]);
    expect(w.botWithdraws).toEqual([{ id: 1621, amount: 3 }]);
});

test('withdrawExactKit batches instant kit items + depositAllInventory via direct while keeping custom fallback', async () => {
    const w = makeTickWorld({
        inv: [
            { slot: 0, id: 1511, name: 'Logs', count: 1 },
            { slot: 1, id: 317, name: 'Raw shrimps', count: 1 },
        ],
        bankItems: [
            { slot: 0, id: 1755, name: 'Chisel', count: 1 },
            { slot: 1, id: 563, name: 'Law rune', count: 10 },
            { slot: 2, id: 556, name: 'Air rune', count: 20 },
            { slot: 3, id: 554, name: 'Fire rune', count: 20 },
        ],
        objType: id => ({ stackable: [563, 556, 554].includes(id), certtemplate: -1, certlink: -1 }),
    });
    const kit = [
        { id: 1755, name: 'Chisel', count: 1, stackable: false },
        { id: 563, name: 'Law rune', count: 5, stackable: true },
        { id: 556, name: 'Air rune', count: 10, stackable: true },
        { id: 554, name: 'Fire rune', count: 12, stackable: true },
    ];
    const out = await w.run(withdrawExactKit(w.s, kit, { x: 3185, z: 3436, level: 0 }, () => false));
    expect(out.length).toBe(4);
    expect(w.directLog.filter(d => d.action.type === 'bankDeposit').length).toBe(2);
    expect(w.directLog.filter(d => d.action.type === 'bankWithdraw').map(d => d.action.amount)).toEqual([1, 5, 10]);
    expect(w.botWithdraws).toEqual([{ id: 554, amount: 12 }]);
});

test('market and logistics bankFare use ensureBankOpen and withdrawBatchFast for instant 10-coin toll', async () => {
    for (const fareFn of [marketBankFare, logisticsBankFare]) {
        const w = makeTickWorld({
            bankOpen: true,
            bankItems: [{ slot: 0, id: 995, name: 'Coins', count: 500 }],
            objType: id => ({ stackable: id === 995 }),
        });
        const res = await w.run(fareFn(w.s, 10, async () => ({ ok: true, ticks: 0 })));
        expect(res.ok).toBe(true);
        expect(w.getOpenBankCalls()).toBe(0); // ensureBankOpen skipped redundant openBank
        expect(w.directLog.map(d => d.action)).toEqual([{ type: 'bankWithdraw', slot: 0, amount: 10, reason: 'SDK' }]);
        expect(w.botWithdraws).toEqual([]);
    }
});

test('runPreservedWine withdraws both grapes and water in a single tick via withdrawBatchFast', async () => {
    const w = makeTickWorld({
        bankItems: [
            { slot: 0, id: 1987, name: 'Grapes', count: 10 },
            { slot: 1, id: 1937, name: 'Jug of water', count: 10 },
        ],
    });
    const res = await w.run(runPreservedWine(w.s, { maximum: 1, cap: 50, reserve: 0 }), 50);
    expect(res.ok).toBe(true);
    expect(res.made).toBe(1);
    expect(res.noted).toBe(1);
    // Both grapes (1) and water (1) sent in the same tick via direct!
    const fastWithdraws = w.directLog.filter(d => d.action.type === 'bankWithdraw');
    expect(fastWithdraws.length).toBe(2);
    expect(fastWithdraws[0]!.tick).toBe(fastWithdraws[1]!.tick);
});

function makeDualTradePair() {
    let tick = 0;
    const listenersA = new Set<() => void>(), listenersB = new Set<() => void>();
    const inboxA: any[] = [], inboxB: any[] = [];
    let msgObsId = 0;
    const msgsA: any[] = [], msgsB: any[] = [];
    const invA = [
        { slot: 0, id: 385, name: 'Shark', count: 1 },
        { slot: 1, id: 379, name: 'Lobster', count: 1 },
        { slot: 2, id: 563, name: 'Law rune', count: 10 },
    ];
    const invB: { slot: number; id: number; name: string; count: number }[] = [];
    let tradeState: {
        open: boolean;
        screen: 'offer' | 'confirm';
        offerA: any[];
        offerB: any[];
        accA: boolean;
        accB: boolean;
        reqA: boolean;
        reqB: boolean;
    } = { open: false, screen: 'offer', offerA: [], offerB: [], accA: false, accB: false, reqA: false, reqB: false };

    const makePeer = (name: string, partnerName: string, inv: typeof invA, msgs: any[], inbox: any[], listeners: Set<() => void>, isA: boolean): any => ({
        name,
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        direct: async (a: any) => { inbox.push(a); return { success: true }; },
        sdk: {
            getState: () => ({
                player: { worldX: isA ? 3185 : 3186, worldZ: 3436, level: 0 },
                inventory: inv.map(i => ({ ...i })),
                nearbyPlayers: [{ name: partnerName, index: isA ? 2 : 1, distance: 1, x: isA ? 3186 : 3185, z: 3436 }],
                gameMessages: [...msgs],
                dialog: { isOpen: false, options: [] },
                modalOpen: tradeState.open,
                trade: {
                    isOpen: tradeState.open,
                    screen: tradeState.open ? tradeState.screen : 'offer',
                    partner: tradeState.open ? partnerName : null,
                    myOffer: isA ? tradeState.offerA : tradeState.offerB,
                    theirOffer: isA ? tradeState.offerB : tradeState.offerA,
                    myAccepted: isA ? tradeState.accA : tradeState.accB,
                    partnerAccepted: isA ? tradeState.accB : tradeState.accA,
                },
            }),
            getInventory: () => inv.map(i => ({ ...i })),
            getTradeState: () => ({
                isOpen: tradeState.open,
                screen: tradeState.open ? tradeState.screen : 'offer',
                partner: tradeState.open ? partnerName : null,
                myOffer: isA ? tradeState.offerA : tradeState.offerB,
                theirOffer: isA ? tradeState.offerB : tradeState.offerA,
                myAccepted: isA ? tradeState.accA : tradeState.accB,
                partnerAccepted: isA ? tradeState.accB : tradeState.accA,
            }),
        },
        bot: {
            trade: async () => { throw Error('should use fast path'); },
            serveTrades: async () => { throw Error('should use fast path'); },
        },
    });

    const a = makePeer('Giver', 'Taker', invA, msgsA, inboxA, listenersA, true);
    const b = makePeer('Taker', 'Giver', invB, msgsB, inboxB, listenersB, false);

    const processActions = (acts: any[], isA: boolean) => {
        const myInv = isA ? invA : invB;
        const myOffer = isA ? tradeState.offerA : tradeState.offerB;
        for (const act of acts.splice(0, 5)) {
            if (act.type === 'interactPlayer') {
                if (isA) tradeState.reqA = true;
                else tradeState.reqB = true;
                const targetMsgs = isA ? msgsB : msgsA;
                targetMsgs.push({ type: 4, sender: isA ? 'Giver' : 'Taker', text: 'wishes to trade with you.', observationId: ++msgObsId, tick });
                if (tradeState.reqA && tradeState.reqB && !tradeState.open) {
                    tradeState.open = true;
                    tradeState.screen = 'offer';
                    tradeState.accA = false;
                    tradeState.accB = false;
                }
            } else if (act.type === 'clickComponentWithOption' && act.componentId === TRADE_OFFER_INV && tradeState.open && tradeState.screen === 'offer') {
                const idx = myInv.findIndex(i => i.slot === act.slot);
                if (idx >= 0) {
                    const [removed] = myInv.splice(idx, 1);
                    myOffer.push({ ...removed! });
                    tradeState.accA = false;
                    tradeState.accB = false;
                }
            } else if (act.type === 'clickComponent' && act.componentId === TRADE_MAIN_ACCEPT && tradeState.open && tradeState.screen === 'offer') {
                if (isA) tradeState.accA = true; else tradeState.accB = true;
                if (tradeState.accA && tradeState.accB) {
                    tradeState.screen = 'confirm';
                    tradeState.accA = false;
                    tradeState.accB = false;
                }
            } else if (act.type === 'clickComponent' && act.componentId === TRADE_CONFIRM_ACCEPT && tradeState.open && tradeState.screen === 'confirm') {
                if (isA) tradeState.accA = true; else tradeState.accB = true;
                if (tradeState.accA && tradeState.accB) {
                    invB.push(...tradeState.offerA.map((it, idx) => ({ ...it, slot: idx })));
                    invA.push(...tradeState.offerB.map((it, idx) => ({ ...it, slot: invA.length + idx })));
                    tradeState.open = false;
                    tradeState.offerA = [];
                    tradeState.offerB = [];
                    msgsA.push({ type: 0, sender: '', text: 'Accepted trade.', observationId: ++msgObsId, tick });
                    msgsB.push({ type: 0, sender: '', text: 'Accepted trade.', observationId: ++msgObsId, tick });
                }
            } else if (act.type === 'closeModal' && tradeState.open) {
                tradeState.open = false;
                invA.push(...tradeState.offerA);
                invB.push(...tradeState.offerB);
                tradeState.offerA = [];
                tradeState.offerB = [];
                msgsA.push({ type: 0, sender: '', text: 'Other player declined trade.', observationId: ++msgObsId, tick });
                msgsB.push({ type: 0, sender: '', text: 'Other player declined trade.', observationId: ++msgObsId, tick });
            }
        }
    };

    const step = () => {
        tick++;
        processActions(inboxA, true);
        processActions(inboxB, false);
        for (const cb of [...listenersA]) cb();
        for (const cb of [...listenersB]) cb();
    };

    return { a, b, invA, invB, msgsA, step, getTick: () => tick, tradeState };
}

// 1/2 = public chat, 3/7 = private message; the SDK's own trade code has the same rule (isServerMessageAfter).
test.each([1, 2, 3, 7])('"Accepted trade." as chat type %i does not make a closed trade a done one', async type => {
    const pair = makeDualTradePair();
    pair.tradeState.open = true;
    pair.tradeState.offerA = [{ id: 1511, name: 'Logs', count: 1 }];
    const run = runOpenFastTradeSession(pair.a, {}, Infinity);
    pair.tradeState.open = false;
    pair.msgsA.push({ type, sender: 'Liar', text: 'Accepted trade.', observationId: 100, tick: 1 });
    let result: Awaited<typeof run> | undefined;
    void run.then(r => { result = r; });
    for (let i = 0; i < 6 && !result; i++) {
        for (let m = 0; m < 6; m++) await Promise.resolve();
        pair.step();
    }
    expect(await run).toMatchObject({ success: false, reason: 'declined' });
});

test('fastDualTrade completes multi-item offer+accept+confirm burst in <= 4 ticks', async () => {
    const pair = makeDualTradePair();
    const run = fastDualTrade(pair.a, pair.b, {
        give: [
            { item: /^Shark$/i, amount: 1 },
            { item: /^Lobster$/i, amount: 1 },
            { item: /^Law rune$/i, amount: 10 },
        ],
        acceptTaker: offer => offer.length === 3,
    });
    let done = false;
    void run.finally(() => { done = true; });
    for (let i = 0; i < 12 && !done; i++) {
        for (let m = 0; m < 6; m++) await Promise.resolve();
        if (done) break;
        pair.step();
    }
    const { giverResult, takerResult } = await run;
    expect(giverResult.success).toBe(true);
    expect(takerResult.success).toBe(true);
    expect(pair.invA.length).toBe(0);
    expect(pair.invB.length).toBe(3);
    expect(pair.getTick()).toBeLessThanOrEqual(4);
});

test('fastServeTrade and performFleetTransfer bail out in 1 tick on gone() with zero waitForTradeRequest block', async () => {
    let tick = 0, gone = false;
    const listeners = new Set<() => void>();
    const s: any = {
        name: 'Giver',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        direct: async () => ({ success: true }),
        sdk: {
            getInventory: () => [{ id: 385, name: 'Shark', count: 5, slot: 0 }],
            getState: () => ({
                inventory: [{ id: 385, name: 'Shark', count: 5, slot: 0 }],
                nearbyPlayers: [],
                gameMessages: [],
                dialog: { isOpen: false, options: [] },
                trade: { isOpen: false, screen: 'offer', partner: null, myOffer: [], theirOffer: [], myAccepted: false, partnerAccepted: false },
            }),
            getTradeState: () => s.sdk.getState().trade,
        },
        bot: { serveTrades: async () => { throw Error('should not call blocking bot.serveTrades'); } },
    };

    const progress: FleetTradeProgress = { uncertain: false, count: 0 };
    const order = { id: 'o-bail', server: 'live', from: 'Giver', to: 'Taker', item: 'Shark', count: 5, start: 0, end: 60_000 };
    const p = performFleetTransfer(s, order, 'from', progress, { gone: () => gone, now: () => 0 });
    await Promise.resolve();
    gone = true;
    tick++;
    for (const cb of [...listeners]) cb();
    await expect(p).rejects.toThrow('partner failed: no trade');
    expect(tick).toBe(1);
    expect(progress.uncertain).toBe(false);

    // fastServeTrade also reports reason: 'until' in 1 tick.
    let stopServe = false;
    const serveP = fastServeTrade(s, { from: 'Taker', until: () => stopServe, timeoutMs: 60_000, now: () => 0 });
    await Promise.resolve();
    stopServe = true;
    tick++;
    for (const cb of [...listeners]) cb();
    expect((await serveP).reason).toBe('until');
});

test('partnerStatusInactive detects stopped, exited, stale, and out-of-range partners', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tick-partner-'));
    try {
        const practice = join(dir, '.practice');
        const statusDir = join(practice, 'status');
        require('node:fs').mkdirSync(statusDir, { recursive: true });

        // Unknown when absent
        expect(partnerStatusInactive('Ghost', 'live', dir)).toBe(false);

        // Exited (result present)
        writeFileSync(join(statusDir, 'Exited.json'), JSON.stringify({ name: 'Exited', server: 'live', at: Date.now(), result: 'ok' }));
        expect(partnerStatusInactive('Exited', 'live', dir)).toBe(true);

        // Stale heartbeat
        writeFileSync(join(statusDir, 'Stale.json'), JSON.stringify({ name: 'Stale', server: 'live', at: Date.now() - 120_000 }));
        expect(partnerStatusInactive('Stale', 'live', dir)).toBe(true);

        // Active & near
        writeFileSync(join(statusDir, 'Near.json'), JSON.stringify({ name: 'Near', server: 'live', at: Date.now(), pos: { x: 2654, z: 3283, level: 0 } }));
        expect(partnerStatusInactive('Near', 'live', dir, { near: { x: 2654, z: 3283, maxDist: 10 } })).toBe(false);

        // Active but walked far away
        expect(partnerStatusInactive('Near', 'live', dir, { near: { x: 3185, z: 3436, maxDist: 10 } })).toBe(true);

        // Stop file present
        writeFileSync(join(practice, 'stop-Near'), 'stop');
        expect(partnerStatusInactive('Near', 'live', dir)).toBe(true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('fastTradeSession declines on confirm screen if partner offer switches unexpectedly', async () => {
    let tick = 0;
    const inv: any[] = [];
    const sent: any[] = [];
    const listeners = new Set<() => void>();
    let screen: 'offer' | 'confirm' = 'offer';
    let open = true;
    let theirOffer = [{ id: 995, name: 'Coins', count: 5000, slot: 0 }];
    const s: any = {
        name: 'Taker',
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            sent.push(a);
            if (a.type === 'clickComponent' && a.componentId === TRADE_MAIN_ACCEPT) {
                // Simulate offer switch just as confirm screen opens!
                screen = 'confirm';
                theirOffer = [{ id: 995, name: 'Coins', count: 1, slot: 0 }];
            } else if (a.type === 'closeModal') {
                open = false;
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                inventory: inv,
                nearbyPlayers: [{ name: 'Giver', index: 1, distance: 1 }],
                gameMessages: [],
                trade: { isOpen: open, screen, partner: 'Giver', myOffer: [], theirOffer, myAccepted: false, partnerAccepted: false },
            }),
            getInventory: () => inv,
            getTradeState: () => s.sdk.getState().trade,
        },
    };
    const p = fastTradeSession(s, 'Giver', {
        accept: offer => offer.length === 1 && offer[0]!.id === 995 && offer[0]!.count === 5000,
        now: () => 0,
    });
    for (let i = 0; i < 6; i++) {
        await Promise.resolve();
        tick++;
        for (const cb of [...listeners]) cb();
    }
    const res = await p;
    expect(res.success).toBe(false);
    expect(res.reason).toBe('want_not_met');
    expect(sent.some(a => a.type === 'closeModal')).toBe(true);
    expect(sent.some(a => a.componentId === TRADE_CONFIRM_ACCEPT)).toBe(false);
});
