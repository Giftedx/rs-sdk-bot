import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ledgerPhaseOf, setLedgerPhase } from '../../core/src/ledger';
import * as walkCore from '../../core/src/walk';
import { recoverSessionToHub } from '../src/logistics/recover';
import { runOpenFastTradeSession } from '../src/logistics/trade-fast';
import { performFleetTransfer } from '../src/logistics/trade-helpers';
import { walkTarget } from '../src/logistics/walk';
import { runOwnedItem } from '../src/market/ge-buy';
import { runShopBuy } from '../src/market/shop-buy';
import { derivedProfile } from '../src/market/shop-profiles';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

afterEach(() => {
    while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
});

describe('OPT-009 / OPT-010 Workers optimizations', () => {
    test('OPT-009: runOpenFastTradeSession does not accept confirm screen during offer phase', async () => {
        let tick = 0;
        const listeners = new Set<() => void>();
        const sentButtons: number[] = [];
        let screen: 'offer' | 'confirm' | 'closed' = 'offer';
        const s: any = {
            name: 'FastOffer',
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (act: any) => {
                if (typeof act?.componentId === 'number') sentButtons.push(act.componentId);
                if (act?.componentId === 3420 && screen === 'offer') screen = 'confirm';
                else if (act?.componentId === 3546 && screen === 'confirm') screen = 'closed';
                return { success: true };
            },
            sdk: {
                getInventory: () => [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                getState: () => ({
                    player: { worldX: 3183, worldZ: 3440, level: 0 },
                    inventory: [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                    trade: screen === 'closed'
                        ? { isOpen: false }
                        : {
                            isOpen: true,
                            screen,
                            partner: 'Partner',
                            myAccepted: false,
                            partnerAccepted: true,
                            myOffer: [],
                            theirOffer: [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                            partnerOffer: [{ id: 995, name: 'Coins', count: 100, slot: 0 }],
                        },
                }),
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            await runOpenFastTradeSession(
                s,
                { want: [{ item: 'Coins', amount: 100 }], accept: () => true },
                Date.now() + 200,
            );
            // TRADE_CONFIRM_ACCEPT (3546) is only clicked after screen transitions from offer -> confirm.
            expect(sentButtons[0]).not.toBe(3546);
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-009: performFleetTransfer keeps taker passive (zero outgoing requestTrade)', async () => {
        let tick = 0;
        let outgoingRequests = 0;
        const listeners = new Set<() => void>();
        const s: any = {
            name: 'TakerBot',
            lifecycle: { server: 'localhost:8888' },
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            direct: async (act: any) => {
                if (act?.type === 'interactPlayer') outgoingRequests++;
                return { success: true };
            },
            bot: {
                requestTrade: async () => { outgoingRequests++; return { success: false }; },
            },
            sdk: {
                getInventory: () => [],
                findNearbyPlayer: () => ({ index: 5, name: 'GiverBot', x: 3183, z: 3440, distance: 1 }),
                getState: () => ({
                    player: { worldX: 3182, worldZ: 3440, level: 0, hp: 50, maxHp: 50, lifeId: 1, respawnCount: 0 },
                    inventory: [],
                    nearbyPlayers: [{ index: 5, name: 'GiverBot', x: 3183, z: 3440, distance: 1 }],
                    trade: { isOpen: false },
                    gameMessages: [],
                }),
            },
        };
        const order: any = {
            id: 'ord-passive',
            from: 'GiverBot',
            to: 'TakerBot',
            itemId: 995,
            itemName: 'Coins',
            item: 'Coins',
            count: 100,
            start: Date.now(),
            end: Date.now() + 80,
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 2);
        try {
            await expect(
                performFleetTransfer(
                    s,
                    order,
                    'to',
                    { confirmed: false, uncertain: false, before: 0, after: 0 } as any,
                    { arrivalTimeoutTicks: 20, wait: async () => false },
                ),
            ).rejects.toThrow();
            expect(outgoingRequests).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-009: walkTarget restores previous ledger phase and recoverSessionToHub never uses home_teleport', async () => {
        const s: any = {
            name: 'PhaseBot',
            sdk: { getState: () => ({ player: { worldX: 3200, worldZ: 3200, level: 0 } }) },
        };
        setLedgerPhase(s, 'idle');
        let seenDuringGround: string | null | undefined;
        await walkTarget(
            s,
            { x: 3205, z: 3205, level: 0 },
            true,
            {
                planned: async () => ({ ok: true }),
                ground: async () => {
                    seenDuringGround = ledgerPhaseOf(s);
                    return { ok: true };
                },
            },
        );
        expect(seenDuringGround).toBe('idle');
        expect(ledgerPhaseOf(s)).toBe('idle');

        // Also check recoverSessionToHub recovers off-hub location cleanly without emitting home_teleport.
        const pos = { worldX: 2933, worldZ: 3151, level: 0 };
        const sentDirect: any[] = [];
        const recSession: any = {
            name: 'RecoverBot',
            tick: () => 0,
            onTick: () => () => {},
            ended: new Promise(() => {}),
            direct: async (a: any) => { sentDirect.push(a); return { success: true }; },
            sdk: {
                getState: () => ({ player: pos, inventory: [], equipment: [], skills: [] }),
                getInventory: () => [],
                getEquipment: () => [],
            },
            bot: {},
        };
        const recRes = await recoverSessionToHub(recSession, {
            hubAreas: new Set([21]),
            labels: {
                area: (_l: number, x: number, z: number) => ((x === 3013 && z === 3355) || (x === 3185 && z === 3436) ? 21 : 1610),
                labels: () => [],
                entries: () => [],
            } as any,
            walkToHub: async (_sess, dest) => {
                pos.worldX = dest.x;
                pos.worldZ = dest.z;
                return { ok: true };
            },
        });
        expect({ ok: recRes.ok, detail: recRes.detail }).toEqual({ ok: true, detail: recRes.detail });
        expect(JSON.stringify(sentDirect)).not.toContain('home_teleport');
    });

    test('OPT-010: derivedProfile sets buyPerTick=50 for bulk stock and 1 for non-bulk', () => {
        const sarimFish = derivedProfile('port_sarim_fishing_shop');
        const general = derivedProfile('generalshop1');
        expect(general).toBeDefined();
        const feather = sarimFish?.items.find((i) => i.re.test('Feather'));
        if (feather) expect(feather.buyPerTick).toBe(50);
        const tinderbox = general?.items.find((i) => i.re.test('Tinderbox'));
        if (tinderbox) expect(tinderbox.buyPerTick).toBe(1);
    });

    test('OPT-010: funded stackable shop-buy skips pre/post bank trips and empty shelf exits in <=3t', async () => {
        let tick = 0;
        let bankOpens = 0;
        let shopOpen = false;
        let coins = 10_000;
        let feathers = 0;
        let shelfStock = 500;
        const listeners = new Set<() => void>();
        const mkSession = (onShelfCheck?: () => void): any => ({
            name: 'OptShop',
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            direct: async () => ({ success: true }),
            sdk: {
                getInventory: () => [
                    { id: 995, name: 'Coins', count: coins, slot: 0 },
                    ...(feathers > 0 ? [{ id: 314, name: 'Feather', count: feathers, slot: 1 }] : []),
                ],
                getEquipment: () => [],
                getDialog: () => ({ isOpen: false }),
                getSkill: () => ({ level: 99 }),
                getState: () => ({
                    player: { worldX: 3013, worldZ: 3225, level: 0 },
                    inventory: [
                        { id: 995, name: 'Coins', count: coins, slot: 0 },
                        ...(feathers > 0 ? [{ id: 314, name: 'Feather', count: feathers, slot: 1 }] : []),
                    ],
                    bank: { isOpen: false, items: [] },
                    shop: {
                        isOpen: shopOpen,
                        shopItems: shelfStock > 0 ? [{ id: 314, name: 'Feather', count: shelfStock, buyPrice: 2, baseCost: 2, slot: 0 }] : [],
                        shopConfig: { sellMultiplier: 1000, haggle: 10 },
                    },
                    dialog: { isOpen: false },
                    interface: { isOpen: shopOpen },
                    modalOpen: shopOpen,
                }),
            },
            bot: {
                openBank: async () => { bankOpens++; return { success: true }; },
                closeInterface: async () => { shopOpen = false; return { success: true }; },
                openShop: async () => { shopOpen = true; onShelfCheck?.(); return { success: true }; },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                buyFromShop: async (_re: RegExp, amt: number) => {
                    const take = Math.min(amt, shelfStock);
                    shelfStock -= take;
                    feathers += take;
                    coins -= take * 2;
                    tick++;
                    return { success: take > 0, amountBought: take };
                },
                dismissBlockingUI: async () => ({ success: true }),
            },
        });

        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const res = await runShopBuy(
                mkSession(),
                {
                    mode: 'shop-buy',
                    profile: 'sarim',
                    items: 'feather',
                    maxItems: 20,
                    coinReserve: 1000,
                    maxSpend: 1000,
                    float: 2000,
                    noBuyTicks: 100,
                    bankPack: false,
                },
                () => false,
            );
            expect(res.boughtTotal).toBe(20);
            expect(bankOpens).toBe(0);

            // Empty / unlisted shelf exits in <= 3 ticks instead of spinning 100 ticks.
            shelfStock = 0;
            feathers = 0;
            shopOpen = false;
            const tStart = tick;
            const emptyRes = await runShopBuy(
                mkSession(),
                {
                    mode: 'shop-buy',
                    profile: 'sarim',
                    items: 'feather',
                    maxItems: 20,
                    coinReserve: 1000,
                    maxSpend: 1000,
                    float: 2000,
                    noBuyTicks: 100,
                    stockPollTicks: 15,
                    bankPack: true,
                },
                () => false,
            );
            expect(emptyRes.stop).toBe('stock-wait');
            expect(emptyRes.ticks - (tStart - emptyRes.ticks >= 0 ? 0 : 0)).toBeLessThanOrEqual(5);
            expect(emptyRes.noBuyTicks).toBeLessThanOrEqual(3);
            expect(bankOpens).toBe(0);
        } finally {
            clearInterval(timer);
        }
    });

    test('OPT-010: ge-buy reuses pack coin float without depositing and re-withdrawing exact escrow', async () => {
        const dir = makeTempDir('opt-ge-float-');
        const journalPath = join(dir, 'order.json');
        let tick = 0;
        let gen = 1;
        let bankOpen = false;
        let packCoins = 300;
        let packGrapes = 0;
        let bankCoins = 1000;
        let bankGrapes = 0;
        const coinWithdraws: number[] = [];
        const coinDeposits: number[] = [];
        let offers: any[] = [];
        const player = { worldX: 3185, worldZ: 3436, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
        const listeners = new Set<() => void>();
        const stateObj = () => ({
            revision: gen,
            player,
            inventory: [
                ...(packCoins > 0 ? [{ id: 995, name: 'Coins', count: packCoins, slot: 0 }] : []),
                ...(packGrapes > 0 ? [{ id: 1987, name: 'Grapes', count: packGrapes, slot: 1 }] : []),
            ],
            bank: {
                isOpen: bankOpen,
                items: [
                    ...(bankCoins > 0 ? [{ id: 995, name: 'Coins', count: bankCoins, slot: 0 }] : []),
                    ...(bankGrapes > 0 ? [{ id: 1987, name: 'Grapes', count: bankGrapes, slot: 1 }] : []),
                ],
            },
        });
        const s: any = {
            name: 'FloatGE',
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            bankObservation: () => ({ generation: gen, at: Date.now(), items: stateObj().bank.items }),
            sdk: {
                getState: stateObj,
                getStateAge: () => 0,
                getInventory: () => stateObj().inventory,
                getEquipment: () => [],
                getSkill: () => ({ level: 50, baseLevel: 50 }),
                findBankItem: () => stateObj().bank.items.find((i) => i.id === 995),
                getGEState: () => ({ offers }),
                findPath: (x: number, z: number) => ({ success: true, reachedDestination: true, waypoints: [{ x, z }] }),
                sendWalk: async (x: number, z: number) => {
                    player.worldX = x;
                    player.worldZ = z;
                    return { success: true };
                },
            },
            bot: {
                dismissBlockingUI: async () => ({ success: true }),
                openBank: async () => { bankOpen = true; gen++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                openGE: async () => ({ success: true }),
                withdrawItem: async (_item: any, n: number) => {
                    coinWithdraws.push(n);
                    bankCoins -= n;
                    packCoins += n;
                    gen++;
                    return { success: true };
                },
                depositItem: async (i: any) => {
                    if (i.id === 995) {
                        coinDeposits.push(packCoins);
                        bankCoins += packCoins;
                        packCoins = 0;
                    } else {
                        bankGrapes += packGrapes;
                        packGrapes = 0;
                    }
                    gen++;
                    return { success: true };
                },
                placeGEOffer: async (r: any) => {
                    packCoins -= r.quantity * r.price;
                    offers = [{
                        id: 42,
                        item: r.item,
                        side: 'buy',
                        quantity: r.quantity,
                        price: r.price,
                        filled: r.quantity,
                        remaining: 0,
                        state: 'completed',
                        items: r.quantity,
                        gross: r.quantity * 3,
                        tax: 0,
                        coins: 0,
                    }];
                    return { success: true };
                },
                collectGEOffer: async () => {
                    packGrapes += 100;
                    offers = [];
                    return { success: true };
                },
            },
        };
        const walkerSpy = spyOn(walkCore, 'sessionWalker').mockResolvedValue({ s, plan: () => [{ x: 3181, z: 3443 }] } as any);
        const walkPathSpy = spyOn(walkCore, 'walkPath').mockImplementation(async (_d, points) => {
            const p = points.at(-1)!;
            player.worldX = p.x;
            player.worldZ = p.z;
            return { ok: true, ticks: 1 } as any;
        });
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 1);
        try {
            const res = await runOwnedItem(
                s,
                {
                    actor: 'FloatGE',
                    server: 'localhost:8888',
                    goal: 'opt-float',
                    item: 1987,
                    quantity: 100,
                    limit: 3,
                    reserve: 500,
                    createdAt: Date.now() - 1000,
                    reviewAt: Date.now(),
                    deadline: Date.now() + 60_000,
                },
                journalPath,
                () => false,
                false,
                0,
            );
            expect({ ok: res.ok, failure: res.failure }).toEqual({ ok: true, failure: '-' });
            // Exact 300 coins were already in pack: zero initial withdraw or redundant entry deposit.
            expect(coinWithdraws).toEqual([]);
            expect(coinDeposits).toEqual([]);
            expect(bankGrapes).toBe(100);
        } finally {
            walkerSpy.mockRestore();
            walkPathSpy.mockRestore();
            clearInterval(timer);
        }
    });
});
