// Tick-burst trade handshake engine (5 USER_EVENT/tick, eager offer/accept/confirm, zero-waste bailout).
import type { Session } from '../../../core/src/inprocess';
import { USER_EVENT_CAP, hasBlockingModal } from '../../../core/src/tick-burst';
import { waitTicks } from '../../../core/src/ticks';
import type { ServeTradesResult, TradeItem, TradeResult } from '../../../../vendor/rs-sdk/sdk/types';

export const TRADE_OFFER_INV = 3322;
export const TRADE_MAIN_ACCEPT = 3420;
export const TRADE_CONFIRM_ACCEPT = 3546;

export interface FastTradeGiveSpec {
    item: string | RegExp;
    amount?: number;
}

export interface FastTradeOptions {
    give?: readonly FastTradeGiveSpec[];
    want?: readonly FastTradeGiveSpec[];
    accept?: (offer: TradeItem[]) => boolean;
    requestTimeoutMs?: number;
    timeoutMs?: number;
    rejectAfterMs?: number;
    retryOnBusy?: boolean;
    reRequestTicks?: number;
    busyRetryTicks?: number;
    until?: () => boolean;
    now?: () => number;
}

export interface FastServeOptions {
    from?: string | RegExp;
    give?: readonly FastTradeGiveSpec[];
    want?: readonly FastTradeGiveSpec[];
    accept?: (offer: TradeItem[]) => boolean;
    maxTrades?: number;
    tradeTimeoutMs?: number;
    timeoutMs?: number;
    rejectAfterMs?: number;
    proactive?: boolean;
    proactiveAfterTicks?: number;
    onTrade?: (result: TradeResult) => void;
    until?: () => boolean;
    now?: () => number;
}

const EMPTY_TRADE = { isOpen: false, screen: null, partner: null, myOffer: [], theirOffer: [], myAccepted: false, partnerAccepted: false };
const readTrade = (s: Session) => (typeof s.sdk.getTradeState === 'function' ? s.sdk.getTradeState() : s.sdk.getState()?.trade) ?? EMPTY_TRADE;
const readInventory = (s: Session) => (typeof s.sdk.getInventory === 'function' ? s.sdk.getInventory() : s.sdk.getState()?.inventory) ?? [];

export function hasFastTradeDirect(s: unknown): boolean {
    if (!s || typeof s !== 'object') return false;
    const f = s as Partial<Session>;
    return typeof f.direct === 'function' && typeof f.onTick === 'function' && typeof f.tick === 'function' && typeof f.sdk?.getState === 'function';
}

function matchesItem(pattern: string | RegExp, name: string): boolean {
    if (typeof pattern === 'string') return name.toLowerCase().includes(pattern.toLowerCase());
    pattern.lastIndex = 0;
    return pattern.test(name);
}

function matchesPlayer(pattern: string | RegExp | undefined, name: string): boolean {
    if (!pattern) return true;
    if (typeof pattern === 'string') return name.toLowerCase() === pattern.toLowerCase();
    pattern.lastIndex = 0;
    return pattern.test(name);
}

function invCountsById(items: readonly { id: number; name: string; count: number }[] | undefined): Map<number, { name: string; count: number }> {
    const map = new Map<number, { name: string; count: number }>();
    if (!Array.isArray(items)) return map;
    for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const prev = map.get(item.id);
        if (prev) prev.count += item.count;
        else map.set(item.id, { name: item.name, count: item.count });
    }
    return map;
}

function diffInventories(
    before: Map<number, { name: string; count: number }>,
    after: Map<number, { name: string; count: number }>,
): { gained: TradeItem[]; lost: TradeItem[] } {
    const gained: TradeItem[] = [];
    const lost: TradeItem[] = [];
    for (const [id, b] of before) {
        const aCount = after.get(id)?.count ?? 0;
        if (aCount < b.count) lost.push({ id, name: b.name, count: b.count - aCount, slot: -1 });
    }
    for (const [id, a] of after) {
        const bCount = before.get(id)?.count ?? 0;
        if (a.count > bCount) gained.push({ id, name: a.name, count: a.count - bCount, slot: -1 });
    }
    return { gained, lost };
}

function offerShortfall(expected: readonly TradeItem[], actual: readonly TradeItem[]): TradeItem[] {
    const actualById = new Map<number, number>();
    for (let i = 0; i < actual.length; i++) {
        const item = actual[i]!;
        actualById.set(item.id, (actualById.get(item.id) ?? 0) + item.count);
    }
    const missing: TradeItem[] = [];
    for (let i = 0; i < expected.length; i++) {
        const exp = expected[i]!;
        const have = actualById.get(exp.id) ?? 0;
        if (have < exp.count) missing.push({ ...exp, count: exp.count - have });
    }
    return missing;
}

function buildAcceptPolicy(want: readonly FastTradeGiveSpec[] | undefined, accept: ((offer: TradeItem[]) => boolean) | undefined): (offer: TradeItem[]) => boolean {
    if (accept) return accept;
    if (!want?.length) return () => true;
    return offer => {
        for (let i = 0; i < want.length; i++) {
            const spec = want[i]!;
            const need = spec.amount ?? 1;
            let have = 0;
            for (let k = 0; k < offer.length; k++) {
                const o = offer[k]!;
                if (matchesItem(spec.item, o.name)) have += o.count;
            }
            if (have < need) return false;
        }
        return true;
    };
}

function maxObsId(s: Session): number {
    const msgs = s.sdk.getState()?.gameMessages ?? [];
    let max = 0;
    for (let i = 0; i < msgs.length; i++) {
        const id = msgs[i]?.observationId ?? 0;
        if (id > max) max = id;
    }
    return max;
}

function findGameMsg(s: Session, baselineObsId: number, startTick: number, re: RegExp): string | null {
    const msgs = s.sdk.getState()?.gameMessages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i]!;
        const fresh = m.observationId !== undefined ? m.observationId > baselineObsId : (m.tick ?? 0) >= startTick;
        if (fresh && re.test(m.text)) return m.text;
    }
    return null;
}

type PlannedOfferOp =
    | { kind: 'button'; slot: number; optionIndex: 1 | 2 | 3 | 4 }
    | { kind: 'custom'; slot: number; amount: number };

function planOfferStep(
    inv: readonly { id: number; name: string; count: number; slot: number }[],
    myOffer: readonly TradeItem[],
    give: readonly FastTradeGiveSpec[],
): { ops: PlannedOfferOp[]; allComplete: boolean } {
    if (!give.length) return { ops: [], allComplete: true };
    const usedSlots = new Set<number>();
    const ops: PlannedOfferOp[] = [];
    let allComplete = true;

    for (let gIdx = 0; gIdx < give.length; gIdx++) {
        const spec = give[gIdx]!;
        const targetAmount = spec.amount ?? 1;
        let offered = 0;
        for (let i = 0; i < myOffer.length; i++) {
            if (matchesItem(spec.item, myOffer[i]!.name)) offered += myOffer[i]!.count;
        }
        if (targetAmount !== -1 && offered >= targetAmount) continue;
        let remaining = targetAmount === -1 ? Infinity : targetAmount - offered;

        for (let i = 0; i < inv.length && remaining > 0; i++) {
            const row = inv[i]!;
            if (usedSlots.has(row.slot) || !matchesItem(spec.item, row.name)) continue;
            usedSlots.add(row.slot);
            if (remaining === Infinity || row.count <= remaining) {
                ops.push({ kind: 'button', slot: row.slot, optionIndex: 4 });
                if (remaining !== Infinity) remaining -= row.count;
            } else if (remaining === 1 || remaining === 5 || remaining === 10) {
                ops.push({ kind: 'button', slot: row.slot, optionIndex: remaining === 1 ? 1 : remaining === 5 ? 2 : 3 });
                remaining = 0;
            } else {
                ops.push({ kind: 'custom', slot: row.slot, amount: remaining });
                remaining = 0;
            }
        }
        if (remaining > 0 && remaining !== Infinity) allComplete = false;
        if (targetAmount === -1 && inv.some(r => !usedSlots.has(r.slot) && matchesItem(spec.item, r.name))) allComplete = false;
    }

    return { ops, allComplete };
}

function classifyClosed(
    s: Session,
    msgBaseline: number,
    startTick: number,
    partner: string | undefined,
    invBefore: Map<number, { name: string; count: number }>,
    offers: { mine: TradeItem[]; theirs: TradeItem[] },
): TradeResult | null {
    const declined = findGameMsg(s, msgBaseline, startTick, /declined trade/i);
    const noSpace = findGameMsg(s, msgBaseline, startTick, /enough inventory space/i);
    const accepted = findGameMsg(s, msgBaseline, startTick, /^Accepted trade\.$/i);
    const invNow = invCountsById(s.sdk.getState()?.inventory);
    const { gained, lost } = diffInventories(invBefore, invNow);

    const mineLeft = offers.mine.length > 0 && offerShortfall(offers.mine, lost).length === 0;
    const theirsArrived = offers.theirs.length > 0 && offerShortfall(offers.theirs, gained).length === 0;
    if (accepted || (mineLeft && (offers.theirs.length === 0 || theirsArrived)) || (offers.mine.length === 0 && theirsArrived)) {
        const possiblyDropped = accepted ? offerShortfall(offers.theirs, gained) : [];
        return {
            success: true,
            message: `Trade completed with ${partner ?? 'partner'}`,
            partner,
            gave: lost,
            received: gained,
            ...(possiblyDropped.length ? { possiblyDropped } : {}),
        };
    }
    if (noSpace) return { success: false, message: noSpace, partner, gave: [], received: [], reason: 'no_space' };
    if (declined) return { success: false, message: declined, partner, gave: [], received: [], reason: 'declined' };
    return null;
}

export async function runOpenFastTradeSession(
    s: Session,
    options: { give?: readonly FastTradeGiveSpec[]; want?: readonly FastTradeGiveSpec[]; accept?: (offer: TradeItem[]) => boolean; rejectAfterMs?: number; now?: () => number },
    deadlineMs: number,
): Promise<TradeResult> {
    const now = options.now ?? Date.now;
    const acceptFn = buildAcceptPolicy(options.want, options.accept);
    const rejectDeadline = options.rejectAfterMs !== undefined ? now() + options.rejectAfterMs : Infinity;
    const st0 = s.sdk.getState();
    const t0 = readTrade(s);
    const partner = t0.partner ?? undefined;
    const invBefore = invCountsById(st0?.inventory);
    const msgBaseline = maxObsId(s);
    const startTick = s.tick();
    const offers = { mine: [...(t0.myOffer ?? [])], theirs: [...(t0.theirOffer ?? [])] };
    let sawConfirm = t0.isOpen && t0.screen === 'confirm';
    let closedTicks = 0;
    let lastOfferAcceptTick = -1;
    let lastConfirmAcceptTick = -1;

    const declineAndClassify = async (message: string, reason: TradeResult['reason']): Promise<TradeResult> => {
        if (readTrade(s).isOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
            await waitTicks(s, 1);
        }
        const settled = classifyClosed(s, msgBaseline, startTick, partner, invBefore, offers);
        if (settled) return settled;
        return { success: false, message, partner, gave: [], received: [], reason };
    };

    while (now() < deadlineMs) {
        const trade = readTrade(s);
        if (!trade.isOpen) {
            const immediate = classifyClosed(s, msgBaseline, startTick, partner, invBefore, offers);
            if (immediate) return immediate;
            closedTicks++;
            if (closedTicks >= 3 || (sawConfirm && closedTicks >= 2)) {
                return { success: false, message: 'Trade screen closed before completion', partner, gave: [], received: [], reason: 'declined' };
            }
            await waitTicks(s, 1);
            continue;
        }
        closedTicks = 0;
        offers.mine = trade.myOffer;
        offers.theirs = trade.theirOffer;

        if (trade.screen === 'confirm') {
            sawConfirm = true;
            if (!acceptFn(trade.theirOffer)) {
                return declineAndClassify("Partner's final offer does not satisfy requirements - declined", 'want_not_met');
            }
            if (!trade.myAccepted && s.tick() !== lastConfirmAcceptTick) {
                lastConfirmAcceptTick = s.tick();
                await s.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }).catch(() => undefined);
            }
            await waitTicks(s, 1);
            continue;
        }

        const theirOk = acceptFn(trade.theirOffer);
        if (!theirOk && now() >= rejectDeadline) {
            return declineAndClassify(`Partner's offer still unacceptable after ${options.rejectAfterMs}ms - declined`, 'want_not_met');
        }

        const inv = readInventory(s);
        const plan = planOfferStep(inv, trade.myOffer, options.give ?? []);
        const firstCustom = plan.ops.find((op): op is Extract<PlannedOfferOp, { kind: 'custom' }> => op.kind === 'custom');
        if (firstCustom && typeof s.sdk.sendOfferItem === 'function') {
            await s.sdk.sendOfferItem(firstCustom.slot, firstCustom.amount).catch(() => undefined);
            await waitTicks(s, 1);
            continue;
        }

        const buttonOps = plan.ops.filter((op): op is Extract<PlannedOfferOp, { kind: 'button' }> => op.kind === 'button');
        const maxButtons = plan.allComplete && theirOk && !trade.myAccepted && buttonOps.length <= 4 ? 4 : USER_EVENT_CAP;
        const chosen = buttonOps.slice(0, maxButtons);
        const allOfferedNow = plan.allComplete && chosen.length === buttonOps.length;
        const acts: Promise<unknown>[] = chosen.map(op =>
            s.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: op.optionIndex, slot: op.slot, reason: 'SDK' }).catch(() => undefined),
        );

        const canAcceptNow = allOfferedNow && theirOk && !trade.myAccepted && chosen.length <= 4 && s.tick() !== lastOfferAcceptTick;
        if (canAcceptNow) {
            lastOfferAcceptTick = s.tick();
            acts.push(s.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }).catch(() => undefined));
            if (chosen.length <= 3 && trade.partnerAccepted) {
                lastConfirmAcceptTick = s.tick();
                acts.push(s.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }).catch(() => undefined));
            }
        }
        if (acts.length) await Promise.all(acts);
        await waitTicks(s, 1);
    }

    return declineAndClassify('Trade timed out', 'timeout');
}

// Tick-burst single-trade initiator/acceptor: checks `until()` every tick, re-requests every 3 ticks,
// retries busy after 2 ticks, and executes offer/accept/confirm in 5/tick bursts.
export async function fastTradeSession(
    s: Session,
    target: string | RegExp,
    options: FastTradeOptions = {},
): Promise<TradeResult> {
    const now = options.now ?? Date.now;
    const requestTimeoutMs = options.requestTimeoutMs ?? 8_000;
    const timeoutMs = options.timeoutMs ?? 60_000;
    const reRequestTicks = Math.max(1, options.reRequestTicks ?? 3);
    const busyRetryTicks = Math.max(1, options.busyRetryTicks ?? 2);

    if (options.until?.()) {
        return { success: false, message: 'Trade cancelled before start', gave: [], received: [], reason: 'declined' };
    }

    const existing = readTrade(s);
    if (existing.isOpen) {
        if (!existing.partner || matchesPlayer(target, existing.partner)) {
            return runOpenFastTradeSession(s, options, now() + timeoutMs);
        }
        await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
    }

    const resolvePlayer = () => (s.sdk.getState()?.nearbyPlayers ?? []).find(p => matchesPlayer(target, p.name)) ?? null;
    let player = resolvePlayer();
    if (!player) {
        return { success: false, message: `Player not found nearby: ${target}`, gave: [], received: [], reason: 'player_not_found' };
    }

    const reqDeadline = now() + requestTimeoutMs;
    let msgBaseline = maxObsId(s);
    let lastReqTick = -Infinity;
    let busyUntilTick = -Infinity;

    while (now() < reqDeadline && !options.until?.()) {
        const trade = readTrade(s);
        if (trade.isOpen) {
            if (trade.partner && !matchesPlayer(target, trade.partner)) {
                await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
                await waitTicks(s, 1);
                continue;
            }
            if (!trade.partner) {
                await waitTicks(s, 1);
                continue;
            }
            return runOpenFastTradeSession(s, options, now() + timeoutMs);
        }

        if (findGameMsg(s, msgBaseline, 0, /is busy at the moment\./i)) {
            if (!options.retryOnBusy) {
                return { success: false, message: `${player.name} is busy at the moment`, gave: [], received: [], reason: 'busy' };
            }
            msgBaseline = maxObsId(s);
            busyUntilTick = s.tick() + busyRetryTicks;
        }

        const current = resolvePlayer();
        if (current) player = current;

        if (s.tick() >= busyUntilTick && s.tick() - lastReqTick >= reRequestTicks) {
            const st = s.sdk.getState();
            const acts: Promise<unknown>[] = [];
            if (hasBlockingModal(st, { dismissModal: true })) {
                acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined));
            }
            acts.push(s.direct({ type: 'interactPlayer', playerIndex: player.index, optionIndex: 4, reason: 'SDK' }).catch(() => undefined));
            msgBaseline = maxObsId(s);
            lastReqTick = s.tick();
            await Promise.all(acts);
        }

        await waitTicks(s, 1);
    }

    if (options.until?.()) {
        return { success: false, message: 'Trade cancelled while waiting for partner', gave: [], received: [], reason: 'declined' };
    }
    return { success: false, message: `No response to trade request from ${player.name}`, gave: [], received: [], reason: 'no_response' };
}

// Tick-burst trade server: evaluates `until()` every tick (never blocks 15 s in waitForTradeRequest),
// dismisses stray dialogs so it never appears busy, replies on the request tick, and optionally primes
// an adjacent matching partner.
export async function fastServeTrade(
    s: Session,
    options: FastServeOptions = {},
): Promise<ServeTradesResult> {
    const now = options.now ?? Date.now;
    const timeoutMs = options.timeoutMs ?? 600_000;
    const tradeTimeoutMs = options.tradeTimeoutMs ?? 60_000;
    const proactiveAfterTicks = options.proactiveAfterTicks ?? 2;
    const deadline = now() + timeoutMs;
    const trades: TradeResult[] = [];
    const completed = () => trades.filter(t => t.success).length;
    let lastReqObsId = maxObsId(s);
    let lastReplyTick = -Infinity;
    let visibleSinceTick: number | undefined;

    while (true) {
        if (options.until?.()) {
            return { success: true, message: `Stop condition met after ${completed()} completed trade(s) (${trades.length} session(s))`, trades, reason: 'until' };
        }
        if (options.maxTrades !== undefined && completed() >= options.maxTrades) {
            return { success: true, message: `Completed ${completed()} trade(s) (${trades.length} session(s))`, trades, reason: 'max_trades' };
        }
        const remaining = deadline - now();
        if (remaining <= 0) {
            return { success: true, message: `Serving window ended after ${completed()} completed trade(s) (${trades.length} session(s))`, trades, reason: 'timeout' };
        }

        const trade = readTrade(s);
        if (trade.isOpen) {
            if (trade.partner && !matchesPlayer(options.from, trade.partner)) {
                await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
                await waitTicks(s, 1);
                continue;
            }
            if (!trade.partner) {
                await waitTicks(s, 1);
                continue;
            }
            const res = await runOpenFastTradeSession(
                s,
                { give: options.give, want: options.want, accept: options.accept, rejectAfterMs: options.rejectAfterMs, now },
                now() + Math.min(tradeTimeoutMs, Math.max(1, deadline - now())),
            );
            trades.push(res);
            options.onTrade?.(res);
            lastReqObsId = maxObsId(s);
            visibleSinceTick = undefined;
            continue;
        }

        const st = s.sdk.getState();
        const msgs = st?.gameMessages ?? [];
        const nearby: readonly { name: string; index: number; distance: number }[] = st?.nearbyPlayers ?? [];
        const reqMsg = [...msgs].reverse().find(m =>
            (m.type === 4 || /wishes to trade with you\./i.test(m.text))
            && m.sender && matchesPlayer(options.from, m.sender)
            && ((m.observationId !== undefined && m.observationId > lastReqObsId) || s.tick() - (m.tick ?? -999) <= 2),
        );

        const acts: Promise<unknown>[] = [];
        if (hasBlockingModal(st, { dismissModal: true })) {
            acts.push(s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined));
        }

        if (reqMsg?.sender) {
            const p = nearby.find(n => n.name.toLowerCase() === reqMsg.sender!.toLowerCase());
            if (p && s.tick() - lastReplyTick >= 2) {
                lastReqObsId = Math.max(lastReqObsId, reqMsg.observationId ?? 0);
                lastReplyTick = s.tick();
                acts.push(s.direct({ type: 'interactPlayer', playerIndex: p.index, optionIndex: 4, reason: 'SDK' }).catch(() => undefined));
            }
        } else if (options.proactive && options.from) {
            const target = nearby.find(n => matchesPlayer(options.from, n.name));
            if (target && target.distance <= 2) {
                visibleSinceTick ??= s.tick();
                if (s.tick() - visibleSinceTick >= proactiveAfterTicks && s.tick() - lastReplyTick >= 3) {
                    lastReplyTick = s.tick();
                    acts.push(s.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 4, reason: 'SDK' }).catch(() => undefined));
                }
            } else {
                visibleSinceTick = undefined;
            }
        }

        if (acts.length) await Promise.all(acts);
        await waitTicks(s, 1);
    }
}

// Synchronized dual-session trade when both giver and taker live in the same process.
export async function fastDualTrade(
    giver: Session,
    taker: Session,
    options: {
        give?: readonly FastTradeGiveSpec[];
        acceptGiver?: (offer: TradeItem[]) => boolean;
        acceptTaker?: (offer: TradeItem[]) => boolean;
        timeoutMs?: number;
        stop?: () => boolean;
        now?: () => number;
    } = {},
): Promise<{ giverResult: TradeResult; takerResult: TradeResult }> {
    const gOpts: FastServeOptions = {
        from: taker.name,
        give: options.give,
        accept: options.acceptGiver ?? (o => o.length === 0),
        maxTrades: 1,
        proactive: true,
        proactiveAfterTicks: 0,
        timeoutMs: options.timeoutMs ?? 30_000,
        tradeTimeoutMs: options.timeoutMs ?? 30_000,
        until: options.stop,
        now: options.now,
    };
    const tOpts: FastTradeOptions = {
        accept: options.acceptTaker ?? (() => true),
        requestTimeoutMs: options.timeoutMs ?? 30_000,
        timeoutMs: options.timeoutMs ?? 30_000,
        retryOnBusy: true,
        reRequestTicks: 2,
        busyRetryTicks: 1,
        until: options.stop,
        now: options.now,
    };
    const [served, taken] = await Promise.all([
        fastServeTrade(giver, gOpts),
        fastTradeSession(taker, giver.name, tOpts),
    ]);
    const giverResult = served.trades.find(t => t.success) ?? served.trades.at(-1) ?? {
        success: false,
        message: served.message,
        partner: taker.name,
        gave: [],
        received: [],
        reason: 'no_response',
    };
    return { giverResult, takerResult: taken };
}
