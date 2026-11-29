// Reusable 5-per-tick USER_EVENT burst primitives (NetworkPlayer.ts:70, ClientGameProtCategory.USER_EVENT.limit = 5).
import { waitTicks, waitUntil } from './ticks';

export const USER_EVENT_CAP = 5;

export type DirectAction = { type: string; [k: string]: unknown };

export interface BurstInventoryItem {
    id: number;
    slot: number;
    count: number;
    name?: string;
}

export interface BurstSession {
    tick(): number;
    sdk: {
        getState(): any;
        getInventory?(): readonly BurstInventoryItem[];
    };
    onTick(cb: () => void): () => void;
    direct(action: DirectAction): Promise<unknown>;
    ended?: Promise<{ reason: string }>;
}

const LEVEL_UP_RE = /^(?:@dbl@)?Congratulations, you just advanced\b/i;

function dialogHasLevelUpText(st: any): boolean {
    for (const entry of st?.recentDialogs ?? []) {
        const text = Array.isArray(entry?.text) ? entry.text.join(' ').trim() : String(entry?.text ?? '').trim();
        if (LEVEL_UP_RE.test(text)) return true;
    }
    const dlg = st?.dialog;
    if (!dlg) return false;
    if (typeof dlg.text === 'string' && LEVEL_UP_RE.test(dlg.text.trim())) return true;
    for (const comp of dlg.allComponents ?? []) {
        if (typeof comp?.text === 'string' && LEVEL_UP_RE.test(comp.text.trim())) return true;
    }
    return false;
}

// True when the current chat dialog is a level-up banner (not a quest/skill choice dialog).
export function isLevelUpDialog(st: any): boolean {
    if (!st?.dialog?.isOpen) return false;
    if ((st.dialog.options?.length ?? 0) > 1) return false;
    return dialogHasLevelUpText(st);
}

// True when a blocking modal or dialog is open (excluding bank/shop/trade/ge service windows).
export function hasBlockingModal(st: any, options: { dismissLevelUp?: boolean; dismissModal?: boolean } = {}): boolean {
    if (!st) return false;
    const serviceOpen = !!(st.bank?.isOpen || st.shop?.isOpen || st.trade?.isOpen || st.ge?.isOpen);
    if (options.dismissModal) {
        if (st.dialog?.isOpen) return true;
        return !!st.modalOpen && !serviceOpen;
    }
    if (options.dismissLevelUp !== false && !serviceOpen && isLevelUpDialog(st)) return true;
    return false;
}

function readInventory(s: BurstSession): readonly BurstInventoryItem[] {
    if (typeof s.sdk.getInventory === 'function') return s.sdk.getInventory() ?? [];
    const inv = s.sdk.getState()?.inventory;
    return Array.isArray(inv) ? inv : [];
}

function clampCap(cap: number | undefined): number {
    if (cap === undefined) return USER_EVENT_CAP;
    return Math.max(1, Math.min(USER_EVENT_CAP, Math.floor(cap)));
}

async function defaultWaitTick(s: BurstSession): Promise<void> {
    await waitTicks(s, 1);
}

export interface BurstDirectOptions {
    cap?: number;
    dismissLevelUp?: boolean;
    dismissModal?: boolean;
    stop?: () => boolean;
    waitTick?: (s: BurstSession) => Promise<void>;
}

// Dispatches arbitrary s.direct actions in chunks bounded by USER_EVENT_CAP (5/tick).
// When a level-up dialog or blocking modal is open, prepends closeModal (1 USER_EVENT slot)
// and leaves up to (cap - 1) slots for actions on that tick.
export async function burstDirect(
    s: BurstSession,
    actions: readonly DirectAction[],
    options: BurstDirectOptions = {},
): Promise<{ sent: number; ticks: number; dismissed: number }> {
    const start = s.tick();
    if (!actions.length) return { sent: 0, ticks: 0, dismissed: 0 };
    const cap = clampCap(options.cap);
    const waitTick = options.waitTick ?? defaultWaitTick;
    let index = 0, sent = 0, dismissed = 0;
    while (index < actions.length && !options.stop?.()) {
        const st = s.sdk.getState();
        const needsClose = hasBlockingModal(st, {
            dismissLevelUp: options.dismissLevelUp ?? true,
            dismissModal: options.dismissModal ?? false,
        });
        const budget = needsClose ? Math.max(0, cap - 1) : cap;
        const slice = budget > 0 ? actions.slice(index, index + budget) : [];
        const tickPacketList: DirectAction[] = needsClose
            ? [{ type: 'closeModal', reason: 'SDK' }, ...slice]
            : [...slice];
        if (!tickPacketList.length) break;
        await Promise.all(tickPacketList.map(a => Promise.resolve(s.direct(a)).catch(() => undefined)));
        if (needsClose) dismissed++;
        sent += slice.length;
        index += slice.length;
        if (index < actions.length && !options.stop?.()) await waitTick(s);
    }
    return { sent, ticks: s.tick() - start, dismissed };
}

export interface DropSlotsOptions {
    cap?: number;
    dismissLevelUp?: boolean;
    dismissModal?: boolean;
    stop?: () => boolean;
    maxTicks?: number;
    waitForSettle?: boolean;
    timeoutTicks?: number;
    waitTick?: (s: BurstSession) => Promise<void>;
}

// Drops inventory slots at up to USER_EVENT_CAP (5) slots per tick.
// Accepts either an explicit list of slot numbers or a live item predicate re-evaluated each tick.
export async function dropSlotsFast(
    s: BurstSession,
    target: readonly number[] | ((item: BurstInventoryItem) => boolean),
    options: DropSlotsOptions = {},
): Promise<{ sent: number; droppedSlots: number; ticks: number; dismissed: number }> {
    const start = s.tick();
    const cap = clampCap(options.cap);
    const dismissLevelUp = options.dismissLevelUp ?? true;
    const dismissModal = options.dismissModal ?? true;
    const waitTick = options.waitTick ?? defaultWaitTick;

    if (Array.isArray(target)) {
        const seen = new Set<number>();
        const slots: number[] = [];
        for (let i = 0; i < target.length; i++) {
            const slot = target[i]!;
            if (Number.isInteger(slot) && slot >= 0 && slot < 28 && !seen.has(slot)) {
                seen.add(slot);
                slots.push(slot);
            }
        }
        if (!slots.length) return { sent: 0, droppedSlots: 0, ticks: 0, dismissed: 0 };
        const res = await burstDirect(
            s,
            slots.map(slot => ({ type: 'dropItem', slot, reason: 'SDK' })),
            { cap, dismissLevelUp, dismissModal, stop: options.stop, waitTick },
        );
        if (options.waitForSettle && !options.stop?.()) {
            const dropSet = new Set(slots);
            await waitUntil(s, () => !!options.stop?.() || !readInventory(s).some(it => dropSet.has(it.slot)), {
                timeoutTicks: options.timeoutTicks ?? 6,
            });
        }
        return { sent: res.sent, droppedSlots: res.sent, ticks: s.tick() - start, dismissed: res.dismissed };
    }

    const predicate = target as (item: BurstInventoryItem) => boolean;
    const maxTicks = Math.max(1, options.maxTicks ?? 16);
    let sent = 0, dismissed = 0, ticksDone = 0;
    const beforeMatching = readInventory(s).filter(predicate).length;
    if (beforeMatching === 0) return { sent: 0, droppedSlots: 0, ticks: 0, dismissed: 0 };

    while (ticksDone < maxTicks && !options.stop?.()) {
        const matching = readInventory(s).filter(predicate);
        if (!matching.length) break;
        const st = s.sdk.getState();
        const needsClose = hasBlockingModal(st, { dismissLevelUp, dismissModal });
        const budget = needsClose ? Math.max(0, cap - 1) : cap;
        const chunk = budget > 0 ? matching.slice(0, budget) : [];
        const acts: DirectAction[] = [];
        if (needsClose) acts.push({ type: 'closeModal', reason: 'SDK' });
        for (let i = 0; i < chunk.length; i++) acts.push({ type: 'dropItem', slot: chunk[i]!.slot, reason: 'SDK' });
        if (!acts.length) break;
        await Promise.all(acts.map(a => Promise.resolve(s.direct(a)).catch(() => undefined)));
        if (needsClose) dismissed++;
        sent += chunk.length;
        ticksDone++;
        await waitTick(s);
    }
    const afterMatching = readInventory(s).filter(predicate).length;
    return {
        sent,
        droppedSlots: Math.max(0, beforeMatching - afterMatching),
        ticks: s.tick() - start,
        dismissed,
    };
}

export interface UseItemPair {
    sourceSlot: number;
    targetSlot: number;
}

export interface UseItemOnItemSpec {
    sourceId: number;
    targetId: number;
    count?: number;
}

export interface UseItemOnItemBurstOptions {
    cap?: number;
    dismissLevelUp?: boolean;
    dismissModal?: boolean;
    stop?: () => boolean;
    waitTick?: (s: BurstSession) => Promise<void>;
}

// Dispatches useItemOnItem pairs in 5-per-tick USER_EVENT bursts with level-up/modal protection.
export async function useItemOnItemBurst(
    s: BurstSession,
    target: readonly UseItemPair[] | UseItemOnItemSpec,
    options: UseItemOnItemBurstOptions = {},
): Promise<{ sent: number; ticks: number; dismissed: number }> {
    const start = s.tick();
    const cap = clampCap(options.cap);
    const dismissLevelUp = options.dismissLevelUp ?? true;
    const dismissModal = options.dismissModal ?? false;
    const waitTick = options.waitTick ?? defaultWaitTick;

    if (Array.isArray(target)) {
        const actions: DirectAction[] = [];
        for (let i = 0; i < target.length; i++) {
            const pair = target[i]!;
            if (Number.isInteger(pair.sourceSlot) && pair.sourceSlot >= 0 && Number.isInteger(pair.targetSlot) && pair.targetSlot >= 0) {
                actions.push({ type: 'useItemOnItem', sourceSlot: pair.sourceSlot, targetSlot: pair.targetSlot, reason: 'SDK' });
            }
        }
        return burstDirect(s, actions, { cap, dismissLevelUp, dismissModal, stop: options.stop, waitTick });
    }

    const spec = target as UseItemOnItemSpec;
    const wanted = Math.max(0, Math.floor(spec.count ?? 28));
    if (wanted === 0) return { sent: 0, ticks: 0, dismissed: 0 };

    let sent = 0, dismissed = 0;
    const maxTicks = Math.max(1, Math.ceil(wanted / Math.max(1, cap - 1)) + 4);
    for (let round = 0; sent < wanted && round < maxTicks && !options.stop?.(); round++) {
        const inv = readInventory(s);
        const sources = inv.filter(i => i.id === spec.sourceId);
        const targets = inv.filter(i => i.id === spec.targetId);
        if (!sources.length || !targets.length) break;

        const st = s.sdk.getState();
        const needsClose = hasBlockingModal(st, { dismissLevelUp, dismissModal });
        const budget = needsClose ? Math.max(0, cap - 1) : cap;
        const limit = Math.min(budget, wanted - sent);
        const acts: DirectAction[] = [];
        if (needsClose) acts.push({ type: 'closeModal', reason: 'SDK' });

        let batchSent = 0;
        if (sources.length === 1 && targets.length === 1) {
            // Both stackable (or 1+1): repeat the same slot pair up to `limit` per tick.
            const src = sources[0]!, dst = targets[0]!;
            if (src.slot !== dst.slot) {
                for (let k = 0; k < limit; k++) {
                    acts.push({ type: 'useItemOnItem', sourceSlot: src.slot, targetSlot: dst.slot, reason: 'SDK' });
                    batchSent++;
                }
            }
        } else if (sources.length === 1) {
            // Tool + multiple target slots (e.g., chisel/knife/needle + items).
            const src = sources[0]!;
            for (let k = 0; k < targets.length && batchSent < limit; k++) {
                if (targets[k]!.slot === src.slot) continue;
                acts.push({ type: 'useItemOnItem', sourceSlot: src.slot, targetSlot: targets[k]!.slot, reason: 'SDK' });
                batchSent++;
            }
        } else if (targets.length === 1) {
            // Multiple source slots + single tool/target stack.
            const dst = targets[0]!;
            for (let k = 0; k < sources.length && batchSent < limit; k++) {
                if (sources[k]!.slot === dst.slot) continue;
                acts.push({ type: 'useItemOnItem', sourceSlot: sources[k]!.slot, targetSlot: dst.slot, reason: 'SDK' });
                batchSent++;
            }
        } else {
            // Pair distinct source & target slots 1:1 (e.g., herbs + vials of water).
            const count = Math.min(limit, sources.length, targets.length);
            for (let k = 0; k < count; k++) {
                if (sources[k]!.slot === targets[k]!.slot) continue;
                acts.push({ type: 'useItemOnItem', sourceSlot: sources[k]!.slot, targetSlot: targets[k]!.slot, reason: 'SDK' });
                batchSent++;
            }
        }
        if (!acts.length) break;
        await Promise.all(acts.map(a => Promise.resolve(s.direct(a)).catch(() => undefined)));
        if (needsClose) dismissed++;
        sent += batchSent;
        if (sent < wanted && !options.stop?.()) await waitTick(s);
        if (batchSent === 0 && !needsClose) break;
    }
    return { sent, ticks: s.tick() - start, dismissed };
}
