// A Trade click that the server drops is sent again while the SDK still waits for the shop.
//
// A keeper walks about. An NPC is reached from a side tile only, so a keeper that steps to a diagonal tile ends the
// player's walk and the server drops the click without a message. BotActions.openShop sends Trade once and waits 10 s:
// route chain 51583938254 seed 12 stood 23 ticks at 3013,3204 beside Wydin at 3012,3206 and the row failed. This
// wrapper serves every openShop caller, so no worker needs a retry of its own for it.
import type { SessionCore } from './session-types';

/** Ticks without a step, a shop or a dialog after which a Trade click counts as dropped. */
export const TRADE_DROPPED_TICKS = 4;
export const TRADE_RESENDS = 4;

export interface TradeWait {
    /** Tick of the last Trade click. */
    sentAt: number;
    /** Tick of the last step of the player. */
    movedAt: number;
    resent: number;
}

/** True when the Trade click got no answer from the server and is due again. */
export function tradeClickDropped(tick: number, wait: TradeWait, busy: boolean): boolean {
    return !busy && wait.resent < TRADE_RESENDS && tick - Math.max(wait.sentAt, wait.movedAt) >= TRADE_DROPPED_TICKS;
}

export function installShopTradeResend(s: Pick<SessionCore, 'sdk' | 'bot' | 'tick' | 'onTick'>): void {
    const open = s.bot.openShop;
    const send = s.sdk.sendInteractNpc;
    if (typeof open !== 'function' || typeof send !== 'function') return;
    s.bot.openShop = async function (this: unknown, ...args: Parameters<typeof open>) {
        let click: { npc: number; option: number } | null = null;
        let at = '';
        const wait: TradeWait = { sentAt: 0, movedAt: 0, resent: 0 };
        // openShop sends Trade with sendInteractNpc: the click to repeat is read there.
        const own = Object.getOwnPropertyDescriptor(s.sdk, 'sendInteractNpc');
        const recorder: typeof send = (npc, option = 1) => {
            click = { npc, option };
            wait.sentAt = s.tick();
            return send.call(s.sdk, npc, option);
        };
        s.sdk.sendInteractNpc = recorder;
        const stop = s.onTick(() => {
            const state = s.sdk.getState();
            const me = state?.player;
            if (!click || !state || !me) return;
            const here = `${me.worldX},${me.worldZ},${me.level}`;
            if (here !== at) { at = here; wait.movedAt = s.tick(); }
            const { npc, option } = click;
            const busy = state.shop?.isOpen === true || state.dialog?.isOpen === true;
            if (!tradeClickDropped(s.tick(), wait, busy)) return;
            const keeper = state.nearbyNpcs.find(n => n.index === npc);
            if (!keeper || keeper.reachable === false) return;
            wait.sentAt = s.tick();
            wait.resent++;
            console.log(`SHOP_TRADE_RESENT ${JSON.stringify({ npc: keeper.name, keeper: [keeper.x, keeper.z], at: here, resent: wait.resent })}`);
            void send.call(s.sdk, npc, option).catch(() => {});
        });
        try {
            return await open.apply(s.bot, args);
        } finally {
            stop();
            if (s.sdk.sendInteractNpc === recorder) {
                if (own) Object.defineProperty(s.sdk, 'sendInteractNpc', own);
                else delete (s.sdk as { sendInteractNpc?: unknown }).sendInteractNpc;
            }
        }
    };
}
