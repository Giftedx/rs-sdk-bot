import { expect, test } from 'bun:test';
import { unequipAll, type QuestPrepHandle } from '../src/quest/prep-utils';

const COINS = 995, TROUT = 333, AIR = 556, SALMON = 329, SAPPHIRE = 1607, WATER = 555, AXE = 1357, BODY = 1121, TOAD = 2875, ARROW = 882;
const STACKS = new Set([COINS, AIR, WATER, ARROW]);
const times = (id: number, n: number) => Array.from({ length: n }, () => id);
/** The pack in which thieve-knights leaves the account: 28 slots. */
const KNIGHT_PACK = [COINS, ...times(TROUT, 22), AIR, SALMON, SAPPHIRE, SAPPHIRE, WATER];

/** An account with the rule of the server (equip.rs2 unequip): a worn piece comes off only with the bank closed and into a free slot. */
function account(pack: number[], worn: number[], o: { open?: boolean; at?: { x: number; z: number }; lost?: number } = {}) {
    let tick = 0, lost = o.lost ?? 0, inv = [...pack], opened = 0;
    const at = o.at ?? { x: 2655, z: 3283 };
    let gear = worn.map((id, slot) => ({ id, slot, name: `Item ${id}`, count: 1 }));
    const bank = new Map<number, number>(), listeners = new Set<() => void>();
    const items = () => inv.map((id, slot) => ({ id, slot, name: `Item ${id}`, count: 1 }));
    const banked = () => [...bank].map(([id, count], slot) => ({ id, slot, name: `Item ${id}`, count }));
    const deposit = (id: number) => { bank.set(id, (bank.get(id) ?? 0) + inv.filter(i => i === id).length); inv = inv.filter(i => i !== id); };
    let isOpen = o.open ?? true;
    const state = () => ({
        player: { worldX: at.x, worldZ: at.z, level: 0 }, inventory: items(), equipment: gear, nearbyLocs: [], nearbyNpcs: [], dialog: { isOpen: false },
        bank: { isOpen, items: banked() }, modalOpen: isOpen, interface: { isOpen },
    });
    const passes = () => { tick++; for (const cb of [...listeners]) cb(); };
    const q = {
        s: {
            name: 'unequip-room', client: { objType: (id: number) => ({ stackable: STACKS.has(id) }) }, tick: () => tick, ended: new Promise(() => undefined),
            onTick: (cb: () => void) => { listeners.add(cb); const t = setInterval(passes, 0); return () => { clearInterval(t); listeners.delete(cb); }; },
            bankObservation: () => isOpen ? { items: banked(), generation: tick, at: tick } : undefined,
            sdk: {
                getState: state, getInventory: items, getEquipment: () => gear,
                sendUseEquipmentItem: async (slot: number) => {
                    const piece = gear.find(g => g.slot === slot);
                    if (lost > 0) lost--;
                    else if (piece && !isOpen && (inv.length < 28 || STACKS.has(piece.id) && inv.includes(piece.id))) {
                        gear = gear.filter(g => g !== piece);
                        if (!(STACKS.has(piece.id) && inv.includes(piece.id))) inv.push(piece.id);
                    }
                    return { success: true };
                },
            },
            bot: {
                openBank: async () => { isOpen = true; opened++; return { success: true, message: '' }; },
                depositItem: async (i: { id: number }) => { deposit(i.id); return { success: true }; },
            },
            direct: async (a: { type: string; slot?: number }) => {
                if (a.type === 'closeModal') isOpen = false;
                if (a.type === 'bankDeposit') { const id = inv[a.slot!]; if (id !== undefined) deposit(id); }
                return { success: true };
            },
        },
        st: state, pos: () => state().player, inv: items, has: (id: number) => inv.includes(id), lvl: () => 0, cheb: (x: number, z: number) => Math.max(Math.abs(x - at.x), Math.abs(z - at.z)),
        guard: async () => undefined, walk: async () => undefined, travel: async () => { throw Error('travelled'); },
        waitTicks: async () => passes(), waitUntil: async (p: () => boolean, n = 5) => { for (let i = 0; i < n && !p(); i++) passes(); return p(); },
        fail: async (m: string) => { throw Error(m); },
    } as unknown as QuestPrepHandle;
    return { q, worn: () => gear.map(g => g.id), pack: () => inv, bank, isOpen: () => isOpen, opened: () => opened, lose: (n: number) => { lost = n; } };
}

test('a full pack at an open bank gives up one slot, and the worn axe comes off', async () => {
    const a = account(KNIGHT_PACK, [AXE]);
    await unequipAll(a.q);
    expect(a.worn()).toEqual([]);
    expect(a.pack()).toContain(AXE);
    // One slot was short, so one slot went to the bank: the trout stay.
    expect([...a.bank.values()].reduce((x, n) => x + n, 0)).toBe(1);
    expect(a.pack().filter(i => i === TROUT)).toHaveLength(22);
    expect(a.isOpen()).toBe(true);
});

test('what the caller laid out stays in the pack, and an item that no bank takes frees no slot', async () => {
    const a = account([COINS, TOAD, AIR, ...times(TROUT, 23), SAPPHIRE, SAPPHIRE], [AXE, BODY]);
    await unequipAll(a.q, { keep: new Set([COINS, AIR, SAPPHIRE]) });
    expect(a.worn()).toEqual([]);
    expect([...a.bank.keys()]).toEqual([TROUT]);
    const kept = account([COINS, ...times(TROUT, 27)], [AXE]);
    await expect(unequipAll(kept.q, { keep: new Set([COINS, TROUT]) })).rejects.toThrow('unequipAll: 1 worn, 0 free');
    expect(kept.bank.size).toBe(0);
});

test('a pack with room, and arrows that join their stack, cost no deposit', async () => {
    const room = account([COINS, TROUT], [AXE, BODY]);
    await unequipAll(room.q);
    expect([room.worn(), room.bank.size]).toEqual([[], 0]);
    const arrows = account([ARROW, ...times(TROUT, 27)], [ARROW]);
    await unequipAll(arrows.q);
    expect([arrows.worn(), arrows.bank.size]).toEqual([[], 0]);
    // One slot short for the axe: the stack that the worn arrows join stays in the pack.
    const both = account([ARROW, ...times(TROUT, 27)], [ARROW, AXE]);
    await unequipAll(both.q);
    expect([both.worn(), [...both.bank.keys()]]).toEqual([[], [TROUT]]);
});

test('a closed bank in reach opens for the deposit and is closed again; the bank that the caller names counts as in reach', async () => {
    const near = account(KNIGHT_PACK, [AXE], { open: false });
    await unequipAll(near.q);
    expect([near.worn(), near.isOpen(), near.opened()]).toEqual([[], false, 1]);
    const far = account(KNIGHT_PACK, [AXE], { open: false, at: { x: 3000, z: 9560 } });
    await unequipAll(far.q, { open: () => far.q.s.bot.openBank() });
    expect([far.worn(), far.isOpen()]).toEqual([[], false]);
});

test('with no bank in reach it fails at once and names the cause', async () => {
    const a = account(KNIGHT_PACK, [AXE], { open: false, at: { x: 3000, z: 9560 } });
    await expect(unequipAll(a.q)).rejects.toThrow('unequipAll: 1 worn, 0 free slots and no bank in reach');
    expect([a.worn(), a.opened()]).toEqual([[AXE], 0]);
});

test('a lost click is sent again, and a piece that stays on fails here', async () => {
    const a = account([COINS], [AXE]);
    a.lose(1);
    await unequipAll(a.q);
    expect(a.worn()).toEqual([]);
    const stuck = account([COINS], [AXE]);
    stuck.lose(99);
    await expect(unequipAll(stuck.q)).rejects.toThrow(`unequipAll: still worn: Item ${AXE}`);
});
