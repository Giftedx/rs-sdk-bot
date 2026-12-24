import { describe, expect, test } from 'bun:test';
import { installShopTradeResend, TRADE_DROPPED_TICKS, tradeClickDropped } from '../src/shop-open';

function shop(opts: { opensOnClick: number; dialog?: boolean; keeperGone?: boolean }) {
    let tick = 100;
    const clicks: number[] = [];
    const listeners = new Set<() => void>();
    const state = {
        player: { worldX: 3013, worldZ: 3204, level: 0 },
        shop: { isOpen: false },
        dialog: { isOpen: opts.dialog === true },
        nearbyNpcs: opts.keeperGone ? [] : [{ index: 436, name: 'Wydin', x: 3012, z: 3206, reachable: true }],
    };
    class Sdk {
        getState() { return state; }
        async sendInteractNpc(npc: number, _option = 1) {
            clicks.push(npc);
            if (clicks.length >= opts.opensOnClick) state.shop.isOpen = true;
            return { success: true, message: '' };
        }
    }
    const sdk = new Sdk();
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };
    const bot = {
        async openShop() {
            await sdk.sendInteractNpc(436, 3);
            for (let i = 0; i < 25 && !state.shop.isOpen; i++) { step(); await Promise.resolve(); }
            return { success: state.shop.isOpen, message: '' };
        },
    };
    const s = { sdk, bot, tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } };
    installShopTradeResend(s as never);
    return { s, sdk, clicks, listeners, ticks: () => tick - 100 };
}

describe('a dropped Trade click is sent again (route chain 51583938254 seed 12)', () => {
    test('the shop opens on the second click after a few still ticks', async () => {
        const run = shop({ opensOnClick: 2 });
        expect((await run.s.bot.openShop()).success).toBe(true);
        expect(run.clicks).toEqual([436, 436]);
        expect(run.ticks()).toBeLessThanOrEqual(TRADE_DROPPED_TICKS + 1);
        expect(run.listeners.size).toBe(0);
        expect(Object.hasOwn(run.sdk, 'sendInteractNpc')).toBe(false);
    });

    test('a shop that opens at once gets one click', async () => {
        const run = shop({ opensOnClick: 1 });
        await run.s.bot.openShop();
        expect(run.clicks).toEqual([436]);
    });

    test('an open dialog or a keeper out of view gets no second click', async () => {
        for (const opts of [{ opensOnClick: 9, dialog: true }, { opensOnClick: 9, keeperGone: true }]) {
            const run = shop(opts);
            expect((await run.s.bot.openShop()).success).toBe(false);
            expect(run.clicks).toEqual([436]);
        }
    });

    test('a walking player waits, and the resends have an end', () => {
        expect(tradeClickDropped(110, { sentAt: 100, movedAt: 109, resent: 0 }, false)).toBe(false);
        expect(tradeClickDropped(113, { sentAt: 100, movedAt: 109, resent: 0 }, false)).toBe(true);
        expect(tradeClickDropped(200, { sentAt: 100, movedAt: 109, resent: 4 }, false)).toBe(false);
    });
});
