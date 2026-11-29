import { expect, test } from 'bun:test';
import {
    USER_EVENT_CAP,
    burstDirect,
    dropSlotsFast,
    hasBlockingModal,
    isLevelUpDialog,
    useItemOnItemBurst,
    type BurstInventoryItem,
    type BurstSession,
} from '../src/tick-burst';

function makeBurstHarness(initial: {
    inv?: BurstInventoryItem[];
    dialogOpen?: boolean;
    levelUp?: boolean;
    modalOpen?: boolean;
    bankOpen?: boolean;
} = {}) {
    let tick = 0;
    let dialogOpen = initial.dialogOpen ?? false;
    let levelUp = initial.levelUp ?? false;
    let modalOpen = initial.modalOpen ?? false;
    const bankOpen = initial.bankOpen ?? false;
    const inv: BurstInventoryItem[] = (initial.inv ?? []).map(i => ({ ...i }));
    const inbox: { tick: number; action: any }[] = [];
    const perTickExecuted: { tick: number; types: string[]; actions: any[] }[] = [];
    const listeners = new Set<() => void>();

    const s: BurstSession = {
        tick: () => tick,
        sdk: {
            getState: () => ({
                inventory: inv.map(i => ({ ...i })),
                dialog: dialogOpen ? { isOpen: true, options: [] } : { isOpen: false, options: [] },
                recentDialogs: levelUp ? [{ tick, text: ['Congratulations, you just advanced a Fletching level.'] }] : [],
                modalOpen,
                bank: { isOpen: bankOpen },
            }),
            getInventory: () => inv.map(i => ({ ...i })),
        },
        onTick: cb => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        direct: async a => {
            inbox.push({ tick, action: a });
            return { success: true };
        },
    };

    const flushTick = () => {
        tick++;
        // Server processes at most USER_EVENT_CAP (5) USER_EVENT packets per tick (NetworkPlayer.ts:70).
        const batch = inbox.splice(0, USER_EVENT_CAP);
        const types: string[] = [];
        const actions: any[] = [];
        for (const entry of batch) {
            const a = entry.action;
            types.push(a.type);
            actions.push(a);
            if (a.type === 'closeModal') {
                dialogOpen = false;
                levelUp = false;
                modalOpen = false;
            } else if (a.type === 'dropItem' && !dialogOpen && !modalOpen && !bankOpen) {
                const idx = inv.findIndex(i => i.slot === a.slot);
                if (idx >= 0) inv.splice(idx, 1);
            }
        }
        perTickExecuted.push({ tick, types, actions });
        for (const cb of [...listeners]) cb();
    };

    const stepUntilDone = async (p: Promise<any>, maxTicks = 20) => {
        let done = false;
        void p.finally(() => { done = true; });
        for (let i = 0; i < maxTicks && !done; i++) {
            await new Promise<void>(r => setImmediate(r));
            if (done) break;
            flushTick();
        }
        const res = await p;
        if (inbox.length) flushTick();
        return res;
    };

    return {
        s,
        inv,
        inbox,
        perTickExecuted,
        setLevelUp: (open: boolean) => { dialogOpen = open; levelUp = open; },
        setModal: (open: boolean) => { modalOpen = open; },
        flushTick,
        stepUntilDone,
    };
}

test('USER_EVENT_CAP is 5 and burstDirect batches at most 5 packets/tick with level-up closeModal budgeting', async () => {
    expect(USER_EVENT_CAP).toBe(5);
    const h = makeBurstHarness({ dialogOpen: true, levelUp: true });
    expect(isLevelUpDialog(h.s.sdk.getState())).toBe(true);
    expect(hasBlockingModal(h.s.sdk.getState())).toBe(true);

    const actions = Array.from({ length: 11 }, (_, i) => ({ type: 'dropItem', slot: i, reason: 'SDK' }));
    const res = await h.stepUntilDone(burstDirect(h.s, actions));
    expect(res).toEqual({ sent: 11, ticks: 2, dismissed: 1 });
    // Tick 1: closeModal + 4 actions = 5 (never 6); Tick 2: 5 actions; Tick 3: 2 actions.
    expect(h.perTickExecuted.map(t => t.types)).toEqual([
        ['closeModal', 'dropItem', 'dropItem', 'dropItem', 'dropItem'],
        ['dropItem', 'dropItem', 'dropItem', 'dropItem', 'dropItem'],
        ['dropItem', 'dropItem'],
    ]);
    expect(h.inbox.length).toBe(0);
});

test('hasBlockingModal ignores bank/shop/trade service windows unless dialog is open', () => {
    const bankOpen = makeBurstHarness({ modalOpen: true, bankOpen: true });
    expect(hasBlockingModal(bankOpen.s.sdk.getState(), { dismissModal: true })).toBe(false);
    const strayModal = makeBurstHarness({ modalOpen: true, bankOpen: false });
    expect(hasBlockingModal(strayModal.s.sdk.getState(), { dismissModal: true })).toBe(true);
});

test('dropSlotsFast drops live matching slots at 5/tick while preserving protected slots and dismissing modals', async () => {
    const inv: BurstInventoryItem[] = [
        { id: 303, slot: 0, count: 1, name: 'Small fishing net' },
        ...Array.from({ length: 7 }, (_, i) => ({ id: 317, slot: i + 1, count: 1, name: 'Raw shrimps' })),
    ];
    const h = makeBurstHarness({ inv, dialogOpen: true, levelUp: true });
    const res = await h.stepUntilDone(dropSlotsFast(h.s, item => item.id === 317));
    expect(res.droppedSlots).toBe(7);
    expect(res.dismissed).toBe(1);
    expect(h.inv.map(i => i.id)).toEqual([303]);
    // Tick 1: closeModal + 4 drops = 5; Tick 2: remaining 3 drops.
    expect(h.perTickExecuted[0]!.types).toEqual(['closeModal', 'dropItem', 'dropItem', 'dropItem', 'dropItem']);
    expect(h.perTickExecuted[1]!.types).toEqual(['dropItem', 'dropItem', 'dropItem']);
});

test('useItemOnItemBurst packs 5 pairs/tick for stackables and tool+slots and budgets closeModal on level-up', async () => {
    const inv: BurstInventoryItem[] = [
        { id: 52, slot: 0, count: 100, name: 'Arrow shaft' },
        { id: 314, slot: 1, count: 100, name: 'Feather' },
    ];
    const h = makeBurstHarness({ inv });
    const res = await h.stepUntilDone(useItemOnItemBurst(h.s, { sourceId: 52, targetId: 314, count: 9 }));
    expect(res.sent).toBe(9);
    expect(h.perTickExecuted.map(t => t.types.length)).toEqual([5, 4]);

    // Tool + 6 unstackable slots with level-up modal open on tick 0 -> 1 closeModal + 4 pairs on tick 1, 2 pairs on tick 2.
    const h2 = makeBurstHarness({
        inv: [
            { id: 946, slot: 0, count: 1, name: 'Knife' },
            ...Array.from({ length: 6 }, (_, i) => ({ id: 1511, slot: i + 1, count: 1, name: 'Logs' })),
        ],
        dialogOpen: true,
        levelUp: true,
    });
    const res2 = await h2.stepUntilDone(useItemOnItemBurst(h2.s, { sourceId: 946, targetId: 1511, count: 6 }));
    expect(res2.sent).toBe(6);
    expect(res2.dismissed).toBe(1);
    expect(h2.perTickExecuted[0]!.types).toEqual(['closeModal', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem', 'useItemOnItem']);
    expect(h2.perTickExecuted[1]!.types).toEqual(['useItemOnItem', 'useItemOnItem']);
});
