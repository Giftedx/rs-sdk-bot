// Shared 5-per-tick direct-action bursting, 25x XP level-up resilience, and fast batch banking helpers.
import {
    BANK_BATCH_MAX,
    decomposeBankPresets,
    depositBatchFast,
    directLocRouted,
    ensureBankOpen,
    fastBankWaitUntil,
    isInstantBankAmount,
    pickNearestDirectBankLoc,
    pickNearestDirectBankerNpc,
    tryOpenBankerNpc,
    withdrawBatchFast,
    type FastBankSession,
} from '../../../core/src/bank-trip';
import { waitTicks, waitUntil } from '../../../core/src/ticks';

export const USER_EVENT_CAP = 5;

const tickEventUsage = new WeakMap<object, { tick: number; used: number }>();

export function noteUserEvent(s: any, count = 1): void {
    if (!s || typeof s !== 'object' || typeof s.tick !== 'function') return;
    const t = s.tick();
    const cur = tickEventUsage.get(s);
    if (cur && cur.tick === t) cur.used += count;
    else tickEventUsage.set(s, { tick: t, used: count });
}

export async function reserveUserEvents(s: any, needed: number): Promise<void> {
    if (!s || typeof s !== 'object' || typeof s.tick !== 'function' || needed <= 0) return;
    const t = s.tick();
    const cur = tickEventUsage.get(s);
    if (cur && cur.tick === t && cur.used + needed > USER_EVENT_CAP) {
        await waitUntil(s, () => s.tick() > t, { timeoutTicks: 2 });
    }
    noteUserEvent(s, needed);
}

export { pickNearestDirectBankerNpc, tryOpenBankerNpc };

export interface BankDepositRequest {
    id: number;
    amount?: number;
    name?: string | RegExp;
}

export interface BankWithdrawRequest {
    id: number;
    amount: number;
    name?: string | RegExp;
    asNote?: boolean;
    fillAllIfFreeSlotsMatch?: boolean;
}

type InvRow = { slot: number; id: number; name: string; count: number };
type BankRow = { slot: number; id: number; name: string; count: number };

export function hasDirectChannel(s: any): boolean {
    if (typeof s?.direct !== 'function') return false;
    if (typeof s?.client?.collectBotState === 'function') return true;
    if (typeof s?.sdk?.sendUseItemOnItem !== 'function' && typeof s?.bot?.withdrawItem !== 'function') return true;
    return s?.directBurst === true;
}

export function isDialogOpen(st: any): boolean {
    return Boolean((st?.dialog?.isOpen && !st?.trade?.isOpen) || st?.modalOpen);
}

export function countInvId(inv: readonly InvRow[] | undefined, id: number): number {
    if (!Array.isArray(inv)) return 0;
    let total = 0;
    for (let i = 0; i < inv.length; i++) {
        if (inv[i]!.id === id) total += inv[i]!.count;
    }
    return total;
}

const lastDismissTick = new WeakMap<object, number>();

// Dismisses open modal/level-up dialogs; defaults to draining queued dialogs unless waitForClose is false or maxAttempts <= 1.
export async function dismissDialogs(s: any, stop?: () => boolean, maxAttempts = 64, options?: { waitForClose?: boolean }): Promise<void> {
    const waitForClose = options?.waitForClose ?? maxAttempts > 1;
    for (let i = 0; i < maxAttempts && !(stop?.()); i++) {
        const st = s.sdk?.getState?.();
        if (!isDialogOpen(st)) return;
        const sentTick = typeof s.tick === 'function' ? s.tick() : 0;
        if (typeof s.direct === 'function') {
            if (!waitForClose && typeof s.tick === 'function' && lastDismissTick.get(s) === sentTick) return;
            await reserveUserEvents(s, 1);
            await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
            if (typeof s.tick === 'function') lastDismissTick.set(s, sentTick);
            if (!waitForClose) return;
        } else if (typeof s.bot?.closeInterface === 'function') {
            noteUserEvent(s, 1);
            await s.bot.closeInterface().catch(() => undefined);
        } else {
            return;
        }
        if (!isDialogOpen(s.sdk?.getState?.())) return;
        if (typeof s.tick === 'function') {
            await waitUntil(s, () => Boolean(stop?.()) || !isDialogOpen(s.sdk?.getState?.()) || s.tick() > sentTick, {
                timeoutTicks: 2,
            });
        }
    }
}

/** Dismisses a single open dialog/modal on the current tick without waiting for state refresh. */
export async function dismissDialogSameTick(s: any, stop?: () => boolean): Promise<void> {
    await dismissDialogs(s, stop, 1, { waitForClose: false });
}

// Sends up to maxPerTick (<= 5 USER_EVENT/tick) item-on-item actions in one tick.
// OPHELDU calls clearPendingAction() -> closeModal() synchronously on packet #1, so level-up dialogs
// never consume a USER_EVENT slot during the burst.
export async function burstUseItemOnItem(
    s: any,
    pairs: readonly { sourceSlot: number; targetSlot: number }[],
    maxPerTick = USER_EVENT_CAP,
): Promise<number> {
    const cap = Math.max(1, Math.min(USER_EVENT_CAP, maxPerTick));
    const batch = pairs.slice(0, cap);
    if (!batch.length) return 0;
    await reserveUserEvents(s, batch.length);
    const sentTick = s.tick();
    await Promise.all(
        batch.map(p => s.direct({
            type: 'useItemOnItem',
            sourceSlot: p.sourceSlot,
            targetSlot: p.targetSlot,
            reason: 'SDK',
        }).catch(() => undefined)),
    );
    await waitUntil(s, () => s.tick() > sentTick, { timeoutTicks: 2 });
    return batch.length;
}

// Sends up to maxPerTick (<= 5 USER_EVENT/tick) inventory item actions (e.g. herb cleaning, burying) in one tick.
// OPHELD1/OPHELD5 calls clearPendingAction() -> closeModal() synchronously when a level-up modal is open.
export async function burstUseInventoryItem(
    s: any,
    slots: readonly number[],
    optionIndex = 1,
    maxPerTick = USER_EVENT_CAP,
): Promise<number> {
    const cap = Math.max(1, Math.min(USER_EVENT_CAP, maxPerTick));
    const batch = slots.slice(0, cap);
    if (!batch.length) return 0;
    await reserveUserEvents(s, batch.length);
    const sentTick = s.tick();
    await Promise.all(
        batch.map(slot => s.direct({
            type: 'useInventoryItem',
            slot,
            optionIndex,
            reason: 'SDK',
        }).catch(() => undefined)),
    );
    await waitUntil(s, () => s.tick() > sentTick, { timeoutTicks: 2 });
    return batch.length;
}

export async function ensureFreshBankOpen(
    s: any,
    opts: { waitObservation?: boolean; stop?: () => boolean; timeoutTicks?: number } = {},
): Promise<{ ok: boolean; opened: boolean; message?: string }> {
    const beforeGen = typeof s.bankObservation === 'function' ? (s.bankObservation()?.generation ?? 0) : 0;
    const res = await ensureBankOpen(s as FastBankSession);
    if (!res.ok) return res;
    const timeoutTicks = opts.timeoutTicks ?? 5;
    if (opts.waitObservation || (s.sdk.getState()?.bank?.items?.length ?? 0) === 0) {
        await waitUntil(
            s,
            () => Boolean(opts.stop?.())
                || (Boolean(s.sdk.getState()?.bank?.isOpen)
                    && ((s.sdk.getState()?.bank?.items?.length ?? 0) > 0
                        || (typeof s.bankObservation === 'function' && (s.bankObservation()?.generation ?? 0) > beforeGen))),
            { timeoutTicks },
        );
    }
    return res;
}

export async function ensureBankNoteMode(s: any, asNote: boolean): Promise<boolean> {
    const current = Boolean(s.sdk.getState()?.bank?.noteMode);
    if (current === asNote) return true;
    if (!hasDirectChannel(s)) return false;
    await reserveUserEvents(s, 1);
    // bank_main:com_93 (5386) sets noted mode; bank_main:com_94 (5387) sets item mode.
    await s.direct({ type: 'clickComponent', componentId: asNote ? 5386 : 5387, reason: 'SDK' }).catch(() => undefined);
    return waitUntil(s, () => Boolean(s.sdk.getState()?.bank?.noteMode) === asNote, { timeoutTicks: 4 });
}

export async function depositItemsBatchFast(
    s: any,
    requests: readonly BankDepositRequest[],
    opts: { timeoutTicks?: number; stop?: () => boolean } = {},
): Promise<{ ok: boolean; deposited: Record<number, number>; ticks: number }> {
    const start = s.tick();
    const deposited: Record<number, number> = {};
    if (!requests.length) return { ok: true, deposited, ticks: 0 };

    const invNow = (): InvRow[] => s.sdk.getState()?.inventory ?? [];
    const waitPred = (pred: () => boolean, timeout: number) =>
        waitUntil(s, () => pred() || Boolean(opts.stop?.()), { timeoutTicks: timeout });

    if (hasDirectChannel(s)) {
        const fullDepositIds: number[] = [];
        const pendingInstant: { id: number; amount: number; packets: number }[] = [];
        const flushInstantDeposits = async (): Promise<{ ok: false; deposited: Record<number, number>; ticks: number } | null> => {
            while (pendingInstant.length > 0) {
                const chunk: { id: number; amount: number }[] = [];
                let pktCount = 0;
                while (pendingInstant.length > 0 && pktCount + pendingInstant[0]!.packets <= BANK_BATCH_MAX) {
                    const next = pendingInstant.shift()!;
                    chunk.push({ id: next.id, amount: next.amount });
                    pktCount += next.packets;
                }
                if (chunk.length === 0) {
                    const next = pendingInstant.shift()!;
                    chunk.push({ id: next.id, amount: next.amount });
                    pktCount = Math.min(BANK_BATCH_MAX, next.packets);
                }
                await reserveUserEvents(s, pktCount);
                const sentTick = s.tick();
                const fastRes = await depositBatchFast(s as FastBankSession, chunk, waitPred, {
                    timeoutTicks: opts.timeoutTicks ?? 6,
                });
                for (const [k, v] of Object.entries(fastRes.deposited)) {
                    const id = Number(k);
                    deposited[id] = (deposited[id] ?? 0) + v;
                }
                if (!fastRes.ok) {
                    return { ok: false, deposited, ticks: s.tick() - start };
                }
                if (pendingInstant.length > 0 && !opts.stop?.() && s.tick() === sentTick) {
                    await waitUntil(s, () => Boolean(opts.stop?.()) || s.tick() > sentTick, { timeoutTicks: 2 });
                }
            }
            return null;
        };

        const remOwned = new Map<number, number>();
        for (const row of invNow()) remOwned.set(row.id, (remOwned.get(row.id) ?? 0) + row.count);

        for (const req of requests) {
            const amount = req.amount ?? -1;
            if (amount === 0) continue;
            const owned = remOwned.get(req.id) ?? 0;
            if (owned <= 0) continue;
            if (amount === -1 || amount >= owned) {
                if (amount === -1) fullDepositIds.push(req.id);
                pendingInstant.push({ id: req.id, amount: -1, packets: 1 });
                remOwned.set(req.id, 0);
                continue;
            }
            const decomposed = isInstantBankAmount(amount) ? [amount] : decomposeBankPresets(amount, BANK_BATCH_MAX);
            if (decomposed !== null) {
                pendingInstant.push({ id: req.id, amount, packets: decomposed.length });
                remOwned.set(req.id, Math.max(0, owned - amount));
                continue;
            }
            const flushErr = await flushInstantDeposits();
            if (flushErr) return flushErr;
            const cur = invNow().find(i => i.id === req.id);
            if (!cur) continue;
            const before = countInvId(invNow(), req.id);
            if (typeof s.bot?.depositItem === 'function') {
                await reserveUserEvents(s, 1);
                await s.bot.depositItem(cur, amount);
            } else {
                await reserveUserEvents(s, 1);
                const oneRes = await depositBatchFast(
                    s as FastBankSession,
                    [{ id: req.id, amount }],
                    waitPred,
                    { timeoutTicks: opts.timeoutTicks ?? 6 },
                );
                if (!oneRes.ok) return { ok: false, deposited, ticks: s.tick() - start };
            }
            const after = countInvId(invNow(), req.id);
            deposited[req.id] = (deposited[req.id] ?? 0) + Math.max(0, before - after);
            remOwned.set(req.id, after);
        }

        const flushErr = await flushInstantDeposits();
        if (flushErr) return flushErr;

        // Strict verification for full (-1) deposits: ensure no lingering slots remain.
        for (const id of fullDepositIds) {
            if (countInvId(invNow(), id) > 0) {
                const cur = invNow().find(i => i.id === id);
                if (cur && typeof s.bot?.depositItem === 'function') {
                    const before = countInvId(invNow(), id);
                    await s.bot.depositItem(cur, -1);
                    const after = countInvId(invNow(), id);
                    deposited[id] = (deposited[id] ?? 0) + Math.max(0, before - after);
                }
                if (countInvId(invNow(), id) > 0) {
                    return { ok: false, deposited, ticks: s.tick() - start };
                }
            }
        }

        return { ok: true, deposited, ticks: s.tick() - start };
    }

    // Legacy mock fallback using s.bot.depositItem.
    for (const req of requests) {
        if (opts.stop?.()) return { ok: false, deposited, ticks: s.tick() - start };
        const cur = invNow().find(i => i.id === req.id);
        if (!cur) continue;
        const before = countInvId(invNow(), req.id);
        await s.bot.depositItem(cur, req.amount ?? -1);
        const after = countInvId(invNow(), req.id);
        deposited[req.id] = (deposited[req.id] ?? 0) + Math.max(0, before - after);
        if (opts.stop?.()) return { ok: false, deposited, ticks: s.tick() - start };
    }
    return { ok: true, deposited, ticks: s.tick() - start };
}

export async function withdrawItemsBatchFast(
    s: any,
    requests: readonly BankWithdrawRequest[],
    opts: { timeoutTicks?: number; stop?: () => boolean } = {},
): Promise<{ ok: boolean; withdrawn: Record<number, number>; ticks: number; missing?: number }> {
    const start = s.tick();
    const withdrawn: Record<number, number> = {};
    if (!requests.length) return { ok: true, withdrawn, ticks: 0 };

    const invNow = (): InvRow[] => s.sdk.getState()?.inventory ?? [];
    const bankRows = (): BankRow[] => s.sdk.getState()?.bank?.items ?? [];
    const freeSlots = (): number => Math.max(0, 28 - invNow().length);
    const waitPred = (pred: () => boolean, timeout: number) =>
        waitUntil(s, () => pred() || Boolean(opts.stop?.()), { timeoutTicks: timeout });

    if (hasDirectChannel(s)) {
        // Group consecutive requests by desired noteMode (default false) while preserving strict FIFO order
        // and folding noteMode toggles (5386/5387) into batch #1 ahead of up to BANK_BATCH_MAX - 1 withdraws.
        let idx = 0;
        while (idx < requests.length) {
            const wantNote = requests[idx]!.asNote ?? false;
            let needNoteToggle = typeof s.sdk.getState()?.bank?.noteMode === 'boolean'
                && s.sdk.getState().bank.noteMode !== wantNote;
            let remFree = freeSlots();
            const remBank = new Map<number, number>();
            for (const row of bankRows()) {
                if (row.count > 0 && !remBank.has(row.id)) remBank.set(row.id, row.count);
            }
            const pendingInstant: { id: number; amount: number }[] = [];
            const flushInstantWithdraws = async (): Promise<{ ok: false; withdrawn: Record<number, number>; ticks: number; missing?: number } | null> => {
                while (pendingInstant.length > 0) {
                    const toggleNow = needNoteToggle
                        && typeof s.sdk.getState()?.bank?.noteMode === 'boolean'
                        && s.sdk.getState().bank.noteMode !== wantNote;
                    const maxWithdraws = BANK_BATCH_MAX - (toggleNow ? 1 : 0);
                    const chunk = pendingInstant.splice(0, maxWithdraws);
                    await reserveUserEvents(s, chunk.length + (toggleNow ? 1 : 0));
                    const sentTick = s.tick();
                    const res = await withdrawBatchFast(s as FastBankSession, chunk, waitPred, {
                        timeoutTicks: opts.timeoutTicks ?? 6,
                        asNote: wantNote,
                    });
                    for (const [k, v] of Object.entries(res.withdrawn)) {
                        const id = Number(k);
                        withdrawn[id] = (withdrawn[id] ?? 0) + v;
                    }
                    if (!res.ok) {
                        return {
                            ok: false,
                            withdrawn,
                            ticks: s.tick() - start,
                            ...(res.missing !== undefined ? { missing: res.missing } : {}),
                        };
                    }
                    if (toggleNow) needNoteToggle = false;
                    if (!opts.stop?.() && s.tick() === sentTick) {
                        await waitUntil(s, () => Boolean(opts.stop?.()) || s.tick() > sentTick, { timeoutTicks: 2 });
                    }
                }
                return null;
            };

            while (idx < requests.length && (requests[idx]!.asNote ?? false) === wantNote) {
                const req = requests[idx]!;
                idx++;
                if (req.amount === 0) continue;
                const bankAvail = remBank.get(req.id) ?? 0;
                let effectiveAmount = req.amount;
                if (
                    !wantNote
                    && req.fillAllIfFreeSlotsMatch
                    && !isInstantBankAmount(effectiveAmount)
                    && effectiveAmount >= remFree
                    && remFree > 0
                ) {
                    effectiveAmount = -1;
                } else if (!isInstantBankAmount(effectiveAmount) && bankAvail > 0 && effectiveAmount >= bankAvail) {
                    effectiveAmount = -1;
                }
                const packets = isInstantBankAmount(effectiveAmount)
                    ? [effectiveAmount]
                    : decomposeBankPresets(effectiveAmount, BANK_BATCH_MAX);
                if (packets !== null) {
                    for (const amt of packets) pendingInstant.push({ id: req.id, amount: amt });
                    if (!wantNote) {
                        remFree = Math.max(0, remFree - (effectiveAmount === -1 ? remFree : effectiveAmount));
                    }
                    if (bankAvail > 0) {
                        const usedBank = effectiveAmount === -1 ? bankAvail : Math.min(effectiveAmount, bankAvail);
                        remBank.set(req.id, Math.max(0, bankAvail - usedBank));
                    }
                    continue;
                }

                // Non-preset amount needing >5 packets (Withdraw-X p_countdialog): flush earlier instant packets first.
                const flushErr = await flushInstantWithdraws();
                if (flushErr) return flushErr;
                const row = bankRows().find(r => r.id === req.id);
                if (!row || row.count <= 0) {
                    return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
                }
                if (typeof s.bot?.withdrawItem === 'function') {
                    if (needNoteToggle) {
                        await ensureBankNoteMode(s, wantNote);
                        needNoteToggle = false;
                    }
                    const before = countInvId(invNow(), req.id);
                    await reserveUserEvents(s, 1);
                    await s.bot.withdrawItem(row, req.amount, { asNote: wantNote });
                    const after = countInvId(invNow(), req.id);
                    withdrawn[req.id] = (withdrawn[req.id] ?? 0) + Math.max(0, after - before);
                } else {
                    const toggleNow = needNoteToggle
                        && typeof s.sdk.getState()?.bank?.noteMode === 'boolean'
                        && s.sdk.getState().bank.noteMode !== wantNote;
                    await reserveUserEvents(s, 1 + (toggleNow ? 1 : 0));
                    const oneRes = await withdrawBatchFast(
                        s as FastBankSession,
                        [{ id: req.id, amount: req.amount }],
                        waitPred,
                        { timeoutTicks: opts.timeoutTicks ?? 6, asNote: wantNote },
                    );
                    for (const [k, v] of Object.entries(oneRes.withdrawn)) {
                        const id = Number(k);
                        withdrawn[id] = (withdrawn[id] ?? 0) + v;
                    }
                    if (!oneRes.ok) {
                        return {
                            ok: false,
                            withdrawn,
                            ticks: s.tick() - start,
                            ...(oneRes.missing !== undefined ? { missing: oneRes.missing } : {}),
                        };
                    }
                    if (toggleNow) needNoteToggle = false;
                }
                remFree = freeSlots();
                remBank.clear();
                for (const r of bankRows()) {
                    if (r.count > 0 && !remBank.has(r.id)) remBank.set(r.id, r.count);
                }
            }

            const flushErr = await flushInstantWithdraws();
            if (flushErr) return flushErr;
        }
        return { ok: true, withdrawn, ticks: s.tick() - start };
    }

    // Legacy mock fallback using s.bot.withdrawItem.
    for (const req of requests) {
        if (opts.stop?.()) return { ok: false, withdrawn, ticks: s.tick() - start };
        if (req.amount === 0) continue;
        const row = bankRows().find(r => r.id === req.id);
        const target = row ?? req.name;
        if (!target) return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
        const before = countInvId(invNow(), req.id);
        await s.bot.withdrawItem(target, req.amount, { asNote: req.asNote ?? false });
        const after = countInvId(invNow(), req.id);
        withdrawn[req.id] = (withdrawn[req.id] ?? 0) + Math.max(0, after - before);
        if (opts.stop?.()) return { ok: false, withdrawn, ticks: s.tick() - start };
    }
    return { ok: true, withdrawn, ticks: s.tick() - start };
}

export async function tryDirectBankOpen(
    s: any,
    targetBank: { x: number; z: number; level?: number },
    opts: { boundsRadius?: number; rangeRadius?: number; requireObservation?: boolean; stop?: () => boolean; timeoutTicks?: number } = {},
): Promise<boolean> {
    if (!hasDirectChannel(s)) return false;
    const state = () => s.sdk.getState();
    const requireObs = opts.requireObservation !== false && typeof s.bankObservation === 'function';
    const bankTarget = { x: targetBank.x, z: targetBank.z, level: targetBank.level ?? 0 };
    // walkCloseBank does not wait for the close, so the bank the player leaves still reads open for a tick.
    // From this far no booth or banker of the target is in reach: the caller walks first.
    const at = state()?.player;
    const reach = Math.max(opts.rangeRadius ?? 14, 14) + (opts.boundsRadius ?? 2);
    if (at && ((at.level ?? 0) !== bankTarget.level
        || Math.max(Math.abs(at.worldX - bankTarget.x), Math.abs(at.worldZ - bankTarget.z)) > reach)) return false;
    if (state()?.bank?.isOpen && (!requireObs || s.bankObservation?.())) return true;
    if (await tryOpenBankerNpc(s as FastBankSession, {
        targetBank: bankTarget,
        boundsRadius: Math.max(opts.boundsRadius ?? 2, 3),
        maxDistance: 2,
        requireObservation: requireObs,
        waitUntilFn: (pred, ticks) => waitUntil(s, () => Boolean(opts.stop?.()) || pred(), { timeoutTicks: ticks }),
        timeoutTicks: Math.min(opts.timeoutTicks ?? 20, 4),
        stop: opts.stop,
    })) {
        return true;
    }
    if (typeof s.sdk?.sendInteractLoc !== 'function') return false;
    const directLoc = pickNearestDirectBankLoc<{
        id: number;
        name: string;
        x: number;
        z: number;
        level: number;
        distance: number;
        reachable?: boolean;
        optionsWithIndex?: readonly { text: string; opIndex: number }[];
    }>(
        state()?.nearbyLocs,
        bankTarget,
        state()?.player,
        { boundsRadius: opts.boundsRadius ?? 2, rangeRadius: opts.rangeRadius ?? 14 },
    );
    if (!directLoc) return false;
    const genBefore = requireObs ? (s.bankObservation?.()?.generation ?? -1) : -1;
    const reply = await s.sdk.sendInteractLoc(directLoc.loc.x, directLoc.loc.z, directLoc.loc.id, directLoc.op.opIndex);
    if (!reply?.success || !directLocRouted(reply)) return false;
    const ready = () =>
        Boolean(state()?.bank?.isOpen)
        && (!requireObs || ((s.bankObservation?.()?.generation ?? -1) > genBefore && Boolean(s.bankObservation?.())));
    await waitUntil(s, () => Boolean(opts.stop?.()) || ready(), { timeoutTicks: opts.timeoutTicks ?? 20 });
    return ready();
}

export interface TurnaroundWithdrawReq {
    id: number;
    amount: number;
    fillAllIfFreeSlotsMatch?: boolean;
}

/** Execute [deposits..., withdraws..., optional closeModal] in one tick when <= BANK_BATCH_MAX instant packets fit. */
export async function trySingleTickBankTurnaround(
    s: any,
    opts: {
        depositIds: readonly number[];
        withdraws: readonly TurnaroundWithdrawReq[];
        closeBank: boolean;
        isStackable?: (id: number) => boolean;
        stop?: () => boolean;
        timeoutTicks?: number;
    },
): Promise<'ok' | 'fallback' | 'failed'> {
    if (!hasDirectChannel(s)) return 'fallback';
    const st = s.sdk?.getState?.();
    if (!st?.bank?.isOpen || st.bank.noteMode === true) return 'fallback';
    const curInv: InvRow[] = st.inventory ?? [];
    const curBank: BankRow[] = st.bank.items ?? [];
    const byId = new Map<number, BankRow>();
    for (let k = 0; k < curBank.length; k++) {
        const row = curBank[k]!;
        if (row.count > 0 && !byId.has(row.id)) byId.set(row.id, row);
    }

    const withdrawTotals = new Map<number, number>();
    for (const req of opts.withdraws) {
        if (req.amount > 0) withdrawTotals.set(req.id, (withdrawTotals.get(req.id) ?? 0) + req.amount);
    }

    const actions: { type: string; [k: string]: unknown }[] = [];
    const depSet = new Set<number>();
    const keptOverlap = new Map<number, number>();
    for (const id of opts.depositIds) {
        if (depSet.has(id) || keptOverlap.has(id) || id === 995) continue;
        const row = curInv.find(r => r.id === id && r.count > 0);
        if (!row) continue;
        const curHeld = countInvId(curInv, id);
        const wantTotal = withdrawTotals.get(id);
        const stack = opts.isStackable?.(id) ?? false;
        if (wantTotal !== undefined && !stack && curHeld <= wantTotal) {
            keptOverlap.set(id, curHeld);
            continue;
        }
        depSet.add(id);
        actions.push({ type: 'bankDeposit', slot: row.slot, amount: -1, reason: 'SDK' });
    }

    let freedSlots = 0;
    const heldKept = new Map<number, number>();
    for (const row of curInv) {
        if (depSet.has(row.id)) freedSlots++;
        else if (row.count > 0) heldKept.set(row.id, (heldKept.get(row.id) ?? 0) + row.count);
    }
    let remFree = Math.max(0, 28 - curInv.length + freedSlots);
    const expectedMin = new Map<number, number>();
    const keptCredit = new Map(keptOverlap);

    for (let i = 0; i < opts.withdraws.length; i++) {
        const req = opts.withdraws[i]!;
        if (req.amount <= 0) continue;
        const beforeKept = heldKept.get(req.id) ?? 0;
        const credit = Math.min(req.amount, keptCredit.get(req.id) ?? 0);
        if (credit > 0) keptCredit.set(req.id, (keptCredit.get(req.id) ?? 0) - credit);
        const netWant = req.amount - credit;
        if (netWant === 0) {
            expectedMin.set(req.id, Math.max(expectedMin.get(req.id) ?? 0, beforeKept));
            continue;
        }
        const bankRow = byId.get(req.id);
        if (!bankRow || bankRow.count < netWant) return 'fallback';
        const stack = opts.isStackable?.(req.id) ?? false;
        const slotCost = stack ? (beforeKept > 0 ? 0 : 1) : netWant;
        if (slotCost > remFree) return 'fallback';
        let effectiveAmount = netWant;
        if (!stack && req.fillAllIfFreeSlotsMatch && !isInstantBankAmount(netWant) && netWant === remFree && remFree > 0) {
            effectiveAmount = -1;
        } else if (!isInstantBankAmount(netWant) && netWant >= bankRow.count) {
            effectiveAmount = -1;
        }
        const pkts = isInstantBankAmount(effectiveAmount) ? [effectiveAmount] : decomposeBankPresets(effectiveAmount, BANK_BATCH_MAX);
        if (!pkts) return 'fallback';
        for (const amt of pkts) {
            actions.push({ type: 'bankWithdraw', slot: bankRow.slot, amount: amt, reason: 'SDK' });
        }
        remFree -= slotCost;
        heldKept.set(req.id, beforeKept + netWant);
        expectedMin.set(req.id, (expectedMin.get(req.id) ?? beforeKept) + netWant);
        byId.set(req.id, { ...bankRow, count: bankRow.count - netWant });
    }

    if (!opts.closeBank && [...depSet].some(id => expectedMin.has(id))) return 'fallback';
    if (opts.closeBank) actions.push({ type: 'closeModal', reason: 'SDK' });
    if (actions.length === 0) return 'ok';
    if (actions.length > BANK_BATCH_MAX) return 'fallback';

    const depOnlyIds = [...depSet].filter(id => !expectedMin.has(id));
    await reserveUserEvents(s, actions.length);
    await Promise.all(actions.map(a => s.direct(a).catch(() => undefined)));
    const settled = await waitUntil(
        s,
        () => {
            if (opts.stop?.()) return true;
            const live = s.sdk.getState();
            if (opts.closeBank && live?.bank?.isOpen) return false;
            const invAfter = live?.inventory ?? [];
            for (const id of depOnlyIds) {
                if (countInvId(invAfter, id) > 0) return false;
            }
            for (const [id, min] of expectedMin) {
                const count = countInvId(invAfter, id);
                if (depSet.has(id) ? count !== min : count < min) return false;
            }
            return true;
        },
        { timeoutTicks: opts.timeoutTicks ?? 8 },
    );
    if (!settled || opts.stop?.()) return 'failed';
    const liveAfter = s.sdk.getState();
    const invAfter = liveAfter?.inventory ?? [];
    const ok =
        (!opts.closeBank || !liveAfter?.bank?.isOpen)
        && depOnlyIds.every(id => countInvId(invAfter, id) === 0)
        && [...expectedMin].every(([id, min]) => {
            const count = countInvId(invAfter, id);
            return depSet.has(id) ? count === min : count >= min;
        });
    return ok ? 'ok' : 'failed';
}
