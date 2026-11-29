// Shared 5-per-tick direct-action bursting, 25x XP level-up resilience, and fast batch banking helpers.
import {
    BANK_BATCH_MAX,
    depositBatchFast,
    ensureBankOpen,
    isInstantBankAmount,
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

// Dismisses open modal/level-up dialogs outside an active burst (before banking or loc interaction).
export async function dismissDialogs(s: any, stop?: () => boolean, maxAttempts = 64): Promise<void> {
    for (let i = 0; i < maxAttempts && !(stop?.()); i++) {
        const st = s.sdk?.getState?.();
        if (!isDialogOpen(st)) return;
        const sentTick = typeof s.tick === 'function' ? s.tick() : 0;
        if (typeof s.direct === 'function') {
            await reserveUserEvents(s, 1);
            await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => undefined);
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
        const instantReqs: { id: number; amount: number }[] = [];
        const customReqs: BankDepositRequest[] = [];
        for (const req of requests) {
            const amount = req.amount ?? -1;
            if (isInstantBankAmount(amount)) instantReqs.push({ id: req.id, amount });
            else customReqs.push(req);
        }

        if (instantReqs.length) {
            await reserveUserEvents(s, Math.min(BANK_BATCH_MAX, instantReqs.length));
            const fastRes = await depositBatchFast(s as FastBankSession, instantReqs, waitPred, {
                timeoutTicks: opts.timeoutTicks ?? 6,
            });
            for (const [k, v] of Object.entries(fastRes.deposited)) {
                const id = Number(k);
                deposited[id] = (deposited[id] ?? 0) + v;
            }
            if (!fastRes.ok) {
                return { ok: false, deposited, ticks: s.tick() - start };
            }
        }

        for (const req of customReqs) {
            const cur = invNow().find(i => i.id === req.id);
            if (!cur) continue;
            const before = countInvId(invNow(), req.id);
            if (typeof s.bot?.depositItem === 'function') {
                await s.bot.depositItem(cur, req.amount!);
            } else {
                const oneRes = await depositBatchFast(
                    s as FastBankSession,
                    [{ id: req.id, amount: req.amount! }],
                    waitPred,
                    { timeoutTicks: opts.timeoutTicks ?? 6 },
                );
                if (!oneRes.ok) return { ok: false, deposited, ticks: s.tick() - start };
            }
            const after = countInvId(invNow(), req.id);
            deposited[req.id] = (deposited[req.id] ?? 0) + Math.max(0, before - after);
        }

        // Strict verification for full (-1) deposits: ensure no lingering slots remain.
        for (const req of instantReqs) {
            if (req.amount === -1 && countInvId(invNow(), req.id) > 0) {
                const cur = invNow().find(i => i.id === req.id);
                if (cur && typeof s.bot?.depositItem === 'function') {
                    const before = countInvId(invNow(), req.id);
                    await s.bot.depositItem(cur, -1);
                    const after = countInvId(invNow(), req.id);
                    deposited[req.id] = (deposited[req.id] ?? 0) + Math.max(0, before - after);
                }
                if (countInvId(invNow(), req.id) > 0) {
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
        // Group consecutive requests by desired noteMode (default false).
        let idx = 0;
        while (idx < requests.length) {
            const wantNote = requests[idx]!.asNote ?? false;
            const noteOk = await ensureBankNoteMode(s, wantNote);
            if (!noteOk && typeof s.bot?.withdrawItem === 'function') {
                const req = requests[idx++]!;
                const row = bankRows().find(r => r.id === req.id);
                if (!row || row.count <= 0) return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
                const before = countInvId(invNow(), req.id);
                await s.bot.withdrawItem(row, req.amount, { asNote: wantNote });
                const after = countInvId(invNow(), req.id);
                withdrawn[req.id] = (withdrawn[req.id] ?? 0) + Math.max(0, after - before);
                continue;
            }

            const instantGroup: { id: number; amount: number }[] = [];
            const customGroup: BankWithdrawRequest[] = [];
            let remFree = freeSlots();
            while (idx < requests.length && (requests[idx]!.asNote ?? false) === wantNote) {
                const req = requests[idx]!;
                idx++;
                if (req.amount === 0) continue;
                let effectiveAmount = req.amount;
                if (
                    !wantNote
                    && req.fillAllIfFreeSlotsMatch
                    && !isInstantBankAmount(effectiveAmount)
                    && effectiveAmount >= remFree
                    && remFree > 0
                ) {
                    effectiveAmount = -1;
                }
                if (isInstantBankAmount(effectiveAmount)) {
                    instantGroup.push({ id: req.id, amount: effectiveAmount });
                    remFree = Math.max(0, remFree - (effectiveAmount === -1 ? remFree : effectiveAmount));
                } else {
                    customGroup.push(req);
                    remFree = Math.max(0, remFree - req.amount);
                }
            }

            if (instantGroup.length) {
                await reserveUserEvents(s, Math.min(BANK_BATCH_MAX, instantGroup.length));
                const res = await withdrawBatchFast(s as FastBankSession, instantGroup, waitPred, {
                    timeoutTicks: opts.timeoutTicks ?? 6,
                });
                for (const [k, v] of Object.entries(res.withdrawn)) {
                    const id = Number(k);
                    withdrawn[id] = (withdrawn[id] ?? 0) + v;
                }
                if (!res.ok) {
                    return { ok: false, withdrawn, ticks: s.tick() - start, ...(res.missing !== undefined ? { missing: res.missing } : {}) };
                }
            }

            for (const req of customGroup) {
                const row = bankRows().find(r => r.id === req.id);
                if (!row || row.count <= 0) {
                    return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
                }
                const before = countInvId(invNow(), req.id);
                if (typeof s.bot?.withdrawItem === 'function') {
                    await reserveUserEvents(s, 1);
                    await s.bot.withdrawItem(row, req.amount, { asNote: wantNote });
                } else {
                    await reserveUserEvents(s, 1);
                    const oneRes = await withdrawBatchFast(
                        s as FastBankSession,
                        [{ id: req.id, amount: req.amount }],
                        waitPred,
                        { timeoutTicks: opts.timeoutTicks ?? 6 },
                    );
                    if (!oneRes.ok) {
                        return { ok: false, withdrawn, ticks: s.tick() - start, ...(oneRes.missing !== undefined ? { missing: oneRes.missing } : {}) };
                    }
                }
                const after = countInvId(invNow(), req.id);
                withdrawn[req.id] = (withdrawn[req.id] ?? 0) + Math.max(0, after - before);
            }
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
