// Shared bank-entry staging helper: optional travel to a target bank, safe modal dismissal,
// bank open, unrelated-pack deposit, and verified tool/fare/supply withdrawal.
import {
    ensureBankOpen,
    fastBankWaitUntil,
    hasFastBankDirect,
    isInstantBankAmount,
    withdrawBatchFast,
} from '../../../core/src/bank-trip';
import { accountOf, getWorld } from '../../../core/src/bot';
import { depositObserved, depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';

export interface BankStageTile {
    readonly x: number;
    readonly z: number;
    readonly level: number;
}

export interface BankStageRequirement {
    readonly id: number;
    readonly amount: number;
    readonly minAmount?: number;
    readonly reserve?: number;
    readonly asNote?: boolean;
    readonly label?: string;
}

export interface StageAtBankOptions {
    readonly bankTile?: BankStageTile;
    readonly tolerance?: number;
    readonly travel?: (tile: BankStageTile) => Promise<void>;
    readonly keepIds?: ReadonlySet<number>;
    readonly keepItem?: (item: { id: number; name: string; count: number; slot: number }) => boolean;
    readonly depositUnrelated?: boolean;
    readonly requireItems?: readonly BankStageRequirement[];
    readonly closeAfter?: boolean;
    readonly stop?: () => boolean;
    readonly openTimeoutTicks?: number;
    readonly withdrawTimeoutTicks?: number;
    readonly label?: string;
}

export interface StageAtBankResult {
    readonly depositedCount: number;
    readonly withdrawn: Readonly<Record<number, number>>;
}

function invCount(s: Session, id: number): number {
    let total = 0;
    for (const row of s.sdk.getInventory()) {
        if (row.id === id) total += row.count;
    }
    return total;
}

function bankStockCount(s: Session, id: number): number {
    const items = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
    let total = 0;
    for (const row of items) {
        if (row.id === id) total += row.count;
    }
    return total;
}

export async function ensureSessionBankOpen(
    s: Session,
    stop: () => boolean = () => false,
    timeoutTicks = 15,
    label = 'bank staging',
): Promise<void> {
    const st = () => s.sdk.getState();
    if (st()?.bank?.isOpen && (!s.bankObservation || !!s.bankObservation())) return;
    if (st()?.dialog?.isOpen || st()?.interface?.isOpen) {
        await s.direct?.({ type: 'closeModal', reason: label });
        await waitUntil(s, () => stop() || (!st()?.dialog?.isOpen && !st()?.interface?.isOpen), { timeoutTicks: 8 });
    }
    if (stop()) throw Error(`${label}: stopped before openBank`);
    const gen = s.bankObservation?.()?.generation ?? -1;
    if (hasFastBankDirect(s)) {
        const res = await ensureBankOpen(s, {
            waitUntilFn: fastBankWaitUntil(s),
            timeoutTicks,
            requireObservation: !!s.bankObservation,
        });
        if (!res.ok) throw Error(`${label}: bank did not open`);
        return;
    }
    const opened = await s.bot.openBank();
    if (!opened.success) throw Error(`${label}: openBank failed`);
    const ok = await waitUntil(
        s,
        () => stop() || (!!st()?.bank?.isOpen && (!s.bankObservation || (s.bankObservation()?.generation ?? -1) > gen)),
        { timeoutTicks },
    );
    if (!ok || !st()?.bank?.isOpen) throw Error(`${label}: bank did not open`);
}

export async function closeSessionBank(s: Session, stop: () => boolean = () => false, timeoutTicks = 10): Promise<void> {
    if (!s.sdk.getState()?.bank?.isOpen) return;
    await s.bot.closeBank();
    let closed = await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: Math.min(2, timeoutTicks) });
    if (!closed && !stop() && typeof s.direct === 'function') {
        await s.direct({ type: 'closeModal', reason: 'bank staging close' });
        closed = await waitUntil(s, () => stop() || !s.sdk.getState()?.bank?.isOpen, { timeoutTicks });
    }
    if (!closed && !stop()) throw Error('bank close unobserved');
}

/**
 * Travels to `bankTile` if needed, opens the bank, deposits non-retained items, withdraws missing
 * required supplies/tools/fare, and optionally closes the bank.
 */
export async function stageAtBank(s: Session, opts: StageAtBankOptions): Promise<StageAtBankResult> {
    const stop = opts.stop ?? (() => false);
    const label = opts.label ?? 'bank staging';
    if (opts.bankTile) {
        const tol = opts.tolerance ?? 3;
        const p = s.sdk.getState()?.player;
        const near = !!p && p.level === opts.bankTile.level
            && Math.max(Math.abs(p.worldX - opts.bankTile.x), Math.abs(p.worldZ - opts.bankTile.z)) <= tol;
        if (!near) {
            if (opts.travel) {
                await opts.travel(opts.bankTile);
            } else {
                const world = await getWorld();
                const res = await goTo(s, world, opts.bankTile, accountOf(s));
                if (!res.ok) throw Error(`${label}: route to bank failed: ${res.detail ?? res.reason ?? 'unreachable'}`);
            }
        }
    }

    await ensureSessionBankOpen(s, stop, opts.openTimeoutTicks ?? 15, label);

    let depositedCount = 0;
    if (opts.depositUnrelated !== false) {
        const keep = (item: { id: number; name: string; count: number; slot: number }) =>
            Boolean(opts.keepIds?.has(item.id) || opts.keepItem?.(item));
        if (s.bankObservation) {
            depositedCount = await depositPack(s, item => keep({ ...item, count: 1, slot: 0 }));
        } else {
            for (const id of new Set(s.sdk.getInventory().filter(i => !keep(i)).map(i => i.id))) {
                if (stop()) break;
                const row = s.sdk.getInventory().find(i => i.id === id && !keep(i));
                if (!row) continue;
                await s.bot.depositItem(row, -1);
                depositedCount++;
            }
        }
    }

    const withdrawn: Record<number, number> = {};
    const withdrawTimeout = opts.withdrawTimeoutTicks ?? 15;
    const reqs = opts.requireItems ?? [];
    const missingBatch: { id: number; amount: number; asNote: boolean; label: string }[] = [];

    for (const req of reqs) {
        const held = invCount(s, req.id);
        if (held >= req.amount) continue;
        const minTarget = req.minAmount ?? req.amount;
        const reserve = req.reserve ?? 0;
        const avail = Math.max(0, bankStockCount(s, req.id) - reserve);
        const want = Math.min(req.amount - held, avail);
        if (held + want < minTarget || want <= 0) {
            const name = req.label ?? `item ${req.id}`;
            throw Error(`next acquisition: ${name} (${req.id}) needs ${minTarget - held}, bank holds ${avail}`);
        }
        missingBatch.push({ id: req.id, amount: want, asNote: req.asNote === true, label: req.label ?? `item ${req.id}` });
    }

    if (missingBatch.length > 0) {
        const canBatch = hasFastBankDirect(s)
            && !!s.bankObservation
            && missingBatch.every(m => isInstantBankAmount(m.amount));
        if (canBatch) {
            const batchRes = await withdrawBatchFast(
                s,
                missingBatch.map(m => ({ id: m.id, amount: m.amount, asNote: m.asNote })),
                fastBankWaitUntil(s),
                { timeoutTicks: withdrawTimeout, asNote: false },
            );
            if (!batchRes.ok) {
                throw Error(`${label}: withdraw batch failed`);
            }
            for (const m of missingBatch) withdrawn[m.id] = m.amount;
        } else {
            for (const m of missingBatch) {
                if (stop()) break;
                const bankItems = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [];
                const row = bankItems.find(i => i.id === m.id);
                if (!row) throw Error(`next acquisition: ${m.label} (${m.id}) missing from bank`);
                const sdkRow = s.sdk.getState()?.bank?.items?.find(i => i.id === m.id);
                const before = invCount(s, m.id);
                const wr = await s.bot.withdrawItem(sdkRow ?? (row as Parameters<Session['bot']['withdrawItem']>[0]), m.amount, { asNote: m.asNote });
                if (!wr.success) throw Error(`${label}: withdraw ${m.label} (${m.id}) refused`);
                const ok = await waitUntil(s, () => stop() || invCount(s, m.id) >= before + m.amount, { timeoutTicks: withdrawTimeout });
                if (!ok || invCount(s, m.id) < before + m.amount) {
                    throw Error(`${label}: withdraw ${m.label} (${m.id}) unobserved`);
                }
                withdrawn[m.id] = m.amount;
            }
        }
    }

    if (opts.closeAfter) {
        await closeSessionBank(s, stop);
    }

    return { depositedCount, withdrawn };
}

export async function depositItemSafe(s: Session, item: { id: number; name: string; count: number; slot: number }): Promise<void> {
    if (s.bankObservation) {
        await depositObserved(s, item);
        return;
    }
    const live = s.sdk.getInventory().find(i => i.id === item.id && i.slot === item.slot);
    await s.bot.depositItem(live ?? (item as Parameters<Session['bot']['depositItem']>[0]), -1);
}
