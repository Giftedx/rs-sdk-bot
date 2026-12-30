import { describe, expect, test } from 'bun:test';
import { attachOwnKillLootGuard } from '../../core/src/loot';
import { waitUntil } from '../../core/src/ticks';
import { freeSlotPlan, OverflowPiles, takeGiven, watchQuestOverflow, type PackItem } from '../src/quest/overflow-pickup';

// Nulodion's room (nulodion.rs2:22-23 gives notes 3 and mould 4); 385 is a shark.
const AT = { x: 3011, z: 3453, level: 0 };
const NOTES = 3, MOULD = 4, SHARK = 385;
const pile = (id: number, x = AT.x, z = AT.z) => ({ id, x, z, count: 1 });

describe('OverflowPiles', () => {
    // Baseline read, then the player stands still on AT while a talk is armed.
    const ready = (o: OverflowPiles, before: ReturnType<typeof pile>[] = []) => {
        o.observe(before, 100, AT, 0);
        o.arm(101);
        o.observe(before, 101, AT, 0);
    };

    test('names a pile that a give drops on the player tile while the pack is full', () => {
        const o = new OverflowPiles();
        ready(o);
        o.observe([pile(NOTES), pile(MOULD)], 104, AT, 0);
        expect(o.pending([pile(NOTES), pile(MOULD)]).map(p => p.id)).toEqual([NOTES, MOULD]);
    });

    test('names every copy of a non-stackable give', () => {
        const o = new OverflowPiles();
        ready(o);
        const six = Array.from({ length: 6 }, () => pile(14));
        o.observe(six, 104, AT, 0);
        expect(o.pending(six)).toEqual([{ id: 14, x: AT.x, z: AT.z, count: 1 }]);
    });

    test('refuses a public pile that lay on the tile before the talk, and a new pile of the same item there', () => {
        const o = new OverflowPiles();
        // Another player's revealed drop: on the tile at the baseline read.
        ready(o, [pile(NOTES)]);
        o.observe([pile(NOTES), pile(NOTES), pile(MOULD)], 104, AT, 0);
        // A pickup takes the first notes pile on the tile, which can be the public one: only the mould is taken.
        expect(o.pending([pile(NOTES), pile(NOTES), pile(MOULD)]).map(p => p.id)).toEqual([MOULD]);
    });

    test('refuses a pile that comes while the pack has room', () => {
        const o = new OverflowPiles();
        ready(o);
        o.observe([pile(NOTES)], 104, AT, 1);
        expect(o.pending([pile(NOTES)])).toEqual([]);
    });

    test('refuses a pile on another tile', () => {
        const o = new OverflowPiles();
        ready(o);
        const beside = pile(NOTES, AT.x + 1, AT.z);
        o.observe([beside], 104, AT, 0);
        expect(o.pending([beside])).toEqual([]);
    });

    test('refuses a pile when no talk or loc op is armed', () => {
        const o = new OverflowPiles();
        o.observe([], 100, AT, 0);
        o.observe([], 101, AT, 0);
        o.observe([pile(NOTES)], 104, AT, 0);
        expect(o.pending([pile(NOTES)])).toEqual([]);
    });

    test('names a tile for the loot guard only while armed and standing still', () => {
        const o = new OverflowPiles();
        expect(o.observe([], 100, AT, 0)).toBeUndefined();
        expect(o.observe([], 101, AT, 0)).toBeUndefined();
        o.arm(102, 5);
        expect(o.observe([], 102, AT, 0)).toEqual(AT);
        // The same tile is named once per arm.
        expect(o.observe([], 103, AT, 0)).toBeUndefined();
        o.arm(104, 5);
        expect(o.observe([], 104, { ...AT, x: AT.x + 1 }, 0)).toBeUndefined();
        expect(o.observe([], 105, { ...AT, x: AT.x + 1 }, 0)).toEqual({ ...AT, x: AT.x + 1 });
        expect(o.observe([], 120, AT, 0)).toBeUndefined();
        expect(o.observe([], 121, AT, 0)).toBeUndefined();
    });

    test('refuses a pile after the armed window ends', () => {
        const o = new OverflowPiles();
        o.observe([], 100, AT, 0);
        o.arm(101, 5);
        o.observe([], 101, AT, 0);
        o.observe([pile(NOTES)], 107, AT, 0);
        expect(o.pending([pile(NOTES)])).toEqual([]);
    });

    test('refuses a pile on the tile the player just walked onto', () => {
        const o = new OverflowPiles();
        o.observe([], 100, { ...AT, x: AT.x + 2 }, 0);
        o.arm(101);
        // First tick on AT: the walk ended this tick, so AT is not yet a give tile.
        o.observe([pile(NOTES)], 101, AT, 0);
        expect(o.pending([pile(NOTES)])).toEqual([]);
    });

    test('the first read is a baseline: a pile under the player then is never taken', () => {
        const o = new OverflowPiles();
        o.arm(100);
        o.observe([pile(NOTES)], 100, AT, 0);
        o.observe([pile(NOTES)], 101, AT, 0);
        expect(o.pending([pile(NOTES)])).toEqual([]);
    });

    test('release leaves an item on the floor', () => {
        const o = new OverflowPiles();
        ready(o);
        o.observe([pile(14), pile(MOULD)], 104, AT, 0);
        o.release(new Set([14]));
        expect(o.pending([pile(14), pile(MOULD)]).map(p => p.id)).toEqual([MOULD]);
    });
});

describe('freeSlotPlan', () => {
    const eat = [{ text: 'Eat', opIndex: 1 }];
    const pack: PackItem[] = [
        { id: 379, slot: 0, name: 'Lobster', optionsWithIndex: eat },
        { id: SHARK, slot: 1, name: 'Shark', optionsWithIndex: eat },
        { id: SHARK, slot: 2, name: 'Shark', optionsWithIndex: eat },
        { id: 1511, slot: 3, name: 'Logs' },
        { id: 2970, slot: 4, name: 'Mort myre fungus', optionsWithIndex: eat },
    ];
    test('eats the most plentiful quest food', () => {
        expect(freeSlotPlan(pack, { food: [379, SHARK] })).toEqual({ kind: 'eat', id: SHARK, slot: 1, opIndex: 1 });
    });
    test('keeps reserved food and food that is not on the quest list', () => {
        expect(freeSlotPlan(pack, { food: [379, SHARK], reserved: { [SHARK]: 2, 379: 1 } })).toBeNull();
        expect(freeSlotPlan(pack, { food: [379, SHARK], reserved: { [SHARK]: 1, 379: 1 } })).toEqual({ kind: 'eat', id: SHARK, slot: 1, opIndex: 1 });
    });
    test('never drops a non-food item: a later plan row can need an ore or a log', () => {
        const ore: PackItem[] = [{ id: 1511, slot: 0, name: 'Logs' }, { id: 440, slot: 1, name: 'Iron ore' }, { id: 1617, slot: 2, name: 'Uncut diamond' }];
        expect(freeSlotPlan(ore, { food: [SHARK] })).toBeNull();
        expect(freeSlotPlan(ore, { food: [SHARK], healed: true })).toBeNull();
    });
    test('drops the food at full hitpoints: a meal heals nothing and waits out the last one', () => {
        expect(freeSlotPlan(pack, { food: [379, SHARK], healed: true })).toEqual({ kind: 'drop', id: SHARK, slot: 1 });
    });
    test('never frees the slot with an item the overflow holds or the caller keeps', () => {
        expect(freeSlotPlan(pack, { food: [SHARK], floor: new Set([SHARK]), keep: new Set([1511]) })).toBeNull();
    });
});

// A pack of 28 with one shark per slot past the given items, and a server that drops a give that does not fit.
function world(opts: { guard?: boolean; publicPile?: boolean; hp?: number; eatDelay?: boolean } = {}) {
    let tick = 100, eatDelay = -1;
    const skills = [{ name: 'Hitpoints', level: opts.hp ?? 80, baseLevel: 97 }];
    const listeners = new Set<() => void>();
    const inventory: any[] = Array.from({ length: 28 }, (_, slot) => ({ id: SHARK, slot, count: 1, name: 'Shark', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] }));
    const groundItems: any[] = opts.publicPile ? [pile(MOULD)] : [];
    const player = { name: 'HaggisIron', worldX: AT.x, worldZ: AT.z, level: 0, combat: { targetType: 'none', targetIndex: -1 } };
    const sent: any[] = [];
    const give = (id: number) => {
        if (inventory.length < 28) inventory.push({ id, slot: [...Array(28).keys()].find(i => !inventory.some(x => x.slot === i))!, count: 1, name: String(id) });
        else groundItems.push(pile(id, player.worldX, player.worldZ));
    };
    const client: any = {
        executeBotAction(a: any) {
            sent.push(a);
            // consume.rs2: a meal inside the last one's 3 ticks does nothing.
            if (a.type === 'useInventoryItem' && !(opts.eatDelay && eatDelay >= tick)) {
                inventory.splice(inventory.findIndex(i => i.slot === a.slot), 1);
                eatDelay = tick + 2;
            }
            if (a.type === 'dropItem') {
                const [item] = inventory.splice(inventory.findIndex(i => i.slot === a.slot), 1);
                groundItems.push(pile(item.id));
            }
            if (a.type === 'pickupItem') {
                const i = groundItems.findIndex(g => g.id === a.itemId && g.x === a.x && g.z === a.z);
                if (i >= 0 && inventory.length < 28) { groundItems.splice(i, 1); give(a.itemId); }
            }
            return { success: true };
        },
    };
    const s: any = {
        name: 'HaggisIron', client,
        tick: () => tick,
        sdk: { getState: () => ({ tick, player, skills, inventory: [...inventory], groundItems: [...groundItems], nearbyNpcs: [], nearbyPlayers: [] }) },
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: (a: any) => Promise.resolve(s.client.executeBotAction(a)),
    };
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };
    const arrive = (x: number, z: number) => { player.worldX = x; player.worldZ = z; };
    if (opts.guard) attachOwnKillLootGuard(s, { guard: undefined, log: () => {} });
    return { s, step, give, arrive, inventory, groundItems, sent };
}

// Steps ticks while `p` runs.
async function pumped<T>(w: { step(): void }, p: Promise<T>): Promise<T> {
    let done = false;
    const out = p.finally(() => { done = true; });
    for (let i = 0; i < 200 && !done; i++) { await new Promise(r => setTimeout(r, 0)); if (!done) w.step(); }
    return out;
}

describe('watchQuestOverflow', () => {
    test('eats a shark per pile and takes the notes and the mould back (the Nulodion talk loop)', async () => {
        const w = world();
        const lines: string[] = [];
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: l => lines.push(l) });
        o.arm(60);
        w.step(); w.step();
        w.give(NOTES); w.give(MOULD);
        w.step();
        expect(o.pending().map(p => p.id)).toEqual([NOTES, MOULD]);
        expect(await pumped(w, o.recover('nulodion'))).toBe(2);
        expect(w.inventory.filter(i => i.id === NOTES || i.id === MOULD)).toHaveLength(2);
        expect(w.groundItems).toEqual([]);
        expect(w.sent.filter(a => a.type === 'useInventoryItem')).toHaveLength(2);
        expect(lines.filter(l => l.startsWith('QUEST_OVERFLOW_PICKUP'))).toHaveLength(2);
        o.stop();
    });

    test('an eat inside the last meal\'s 3 ticks goes again', async () => {
        const w = world({ eatDelay: true });
        const lines: string[] = [];
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: l => lines.push(l) });
        o.arm(60);
        w.step(); w.step();
        w.give(NOTES); w.give(MOULD);
        w.step();
        expect(await pumped(w, o.recover('nulodion'))).toBe(2);
        expect(lines.some(l => l.startsWith('QUEST_OVERFLOW_STUCK'))).toBe(false);
        o.stop();
    });

    test('at full hitpoints it drops sharks and leaves them on the floor', async () => {
        const w = world({ hp: 97 });
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: () => {} });
        o.arm(60);
        w.step(); w.step();
        w.give(NOTES); w.give(MOULD);
        w.step();
        expect(await pumped(w, o.recover('nulodion'))).toBe(2);
        expect(w.sent.filter(a => a.type === 'dropItem')).toHaveLength(2);
        expect(w.sent.filter(a => a.type === 'useInventoryItem')).toHaveLength(0);
        expect(w.groundItems.map(g => g.id)).toEqual([SHARK, SHARK]);
        expect(o.pending()).toEqual([]);
        o.stop();
    });

    test('under the Iron Man loot guard the overflow is taken and the public pile is not', async () => {
        const before = process.env.IRONMAN_ELIGIBLE;
        process.env.IRONMAN_ELIGIBLE = '1';
        try {
            const w = world({ guard: true, publicPile: true });
            const o = watchQuestOverflow(w.s, { food: [SHARK], log: () => {} });
            o.arm(60);
            w.step(); w.step();
            w.give(NOTES); w.give(MOULD);
            w.step();
            expect(o.pending().map(p => p.id)).toEqual([NOTES]);
            expect(await pumped(w, o.recover('nulodion'))).toBe(1);
            expect(w.inventory.some(i => i.id === NOTES)).toBe(true);
            // Both moulds stay: the public one lay there first, and a pickup could take either.
            expect(w.groundItems.filter(g => g.id === MOULD)).toHaveLength(2);
            expect(w.sent.some(a => a.type === 'pickupItem' && a.itemId === MOULD)).toBe(false);
            // The guard itself refuses a direct pickup of the mould tile too.
            const r = await w.s.direct({ type: 'pickupItem', x: AT.x, z: AT.z, itemId: MOULD, reason: 'SDK' });
            expect(r.success).toBe(false);
            o.stop();
        } finally {
            if (before === undefined) delete process.env.IRONMAN_ELIGIBLE; else process.env.IRONMAN_ELIGIBLE = before;
        }
    });

    test('with no spare food it keeps the ores and logs, logs the pack and leaves the overflow', async () => {
        const w = world();
        w.inventory.forEach((i, n) => { Object.assign(i, n === 27 ? { id: 1511, name: 'Logs' } : { id: 440, name: 'Iron ore' }); delete i.optionsWithIndex; });
        const lines: string[] = [];
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: l => lines.push(l) });
        o.arm(60);
        w.step(); w.step();
        w.give(NOTES); w.give(MOULD);
        w.step();
        expect(await pumped(w, o.recover('nulodion'))).toBe(0);
        expect(w.sent).toEqual([]);
        expect(w.inventory.filter(i => i.id === 440)).toHaveLength(27);
        expect(w.inventory.some(i => i.id === 1511)).toBe(true);
        const stuck = lines.find(l => l.startsWith('QUEST_OVERFLOW_STUCK'))!;
        expect(stuck).toContain('440 Iron ore x1');
        expect(stuck).toContain('1511 Logs x1');
        o.stop();
    });

    // eadgar_troll_thistle.rs2:2-7 gives the thistle with inv_add, in the tick in which the player arrives. A run that
    // went on after a stop had a full pack, and each of its picks dropped one more thistle.
    test('one pick of the troll thistle with a full pack puts the thistle in the pack', async () => {
        const THISTLE = 3262;
        for (const full of [true, false]) {
            const w = world({ hp: 97 });
            if (!full) w.inventory.pop();
            const o = watchQuestOverflow(w.s, { food: [SHARK], log: () => {} });
            w.step(); w.step();
            const got = () => w.inventory.some(i => i.id === THISTLE);
            const q = {
                overflow: o,
                takeOverflow: async (label: string) => { await o.recover(label); },
                waitUntil: (f: () => boolean, ticks: number) => waitUntil(w.s, f, { timeoutTicks: ticks }),
            };
            let picks = 0;
            const pick = () => { picks++; w.arrive(AT.x + 3, AT.z + 1); w.give(THISTLE); };
            expect(await pumped(w, takeGiven(q, 'thistle', pick, got, 15))).toBe(true);
            expect(picks).toBe(1);
            expect(w.groundItems.filter(g => g.id === THISTLE)).toEqual([]);
            expect(w.sent.filter(a => a.type === 'dropItem')).toHaveLength(full ? 1 : 0);
            o.stop();
        }
        // No food to spare: the op would only drop the item, so it is not sent.
        const w = world();
        for (const i of w.inventory) { i.id = 1265; i.name = 'Bronze pickaxe'; delete i.optionsWithIndex; }
        const lines: string[] = [];
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: l => lines.push(l) });
        const q = { overflow: o, takeOverflow: async () => {}, waitUntil: (f: () => boolean, ticks: number) => waitUntil(w.s, f, { timeoutTicks: ticks }) };
        let picks = 0;
        expect(await pumped(w, takeGiven(q, 'thistle', () => { picks++; }, () => false, 15))).toBe(false);
        expect([picks, lines.filter(l => l.startsWith('QUEST_OVERFLOW_STUCK')).length]).toEqual([0, 1]);
        o.stop();
    });

    test('makes room for the three parts of the weather vane in a pack with one free slot', async () => {
        const w = world();
        w.inventory.pop();
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: () => {} });
        expect(await pumped(w, o.makeRoom('vane parts', 3))).toBe(true);
        expect(28 - w.inventory.length).toBe(3);
        o.stop();
    });

    test('a pack full of meals gets the bananas of the monkey child and then his talisman', async () => {
        const BANANA = 1963, TALISMAN = 4023, w = world({ eatDelay: true });
        // A banana is food too: the reserve keeps the five for the child.
        const o = watchQuestOverflow(w.s, { food: [SHARK, BANANA], reserved: () => ({ [BANANA]: 5 }), log: () => {} });
        expect(await pumped(w, o.makeRoom('bananas', 5))).toBe(true);
        for (let i = 0; i < 5; i++) w.give(BANANA);
        expect(await pumped(w, o.makeRoom('child toy'))).toBe(true);
        w.give(TALISMAN);
        expect([BANANA, TALISMAN].map(id => w.inventory.filter(i => i.id === id).length)).toEqual([5, 1]);
        expect(w.groundItems).toEqual([]);
        o.stop();
    });

    test('takes nothing and reports when no slot can be freed', async () => {
        const w = world();
        for (const i of w.inventory) { i.id = 1265; i.name = 'Bronze pickaxe'; delete i.optionsWithIndex; }
        const lines: string[] = [];
        const o = watchQuestOverflow(w.s, { food: [SHARK], log: l => lines.push(l) });
        o.arm(60);
        w.step(); w.step();
        w.give(NOTES);
        w.step();
        expect(await pumped(w, o.recover('nulodion'))).toBe(0);
        expect(lines.some(l => l.startsWith('QUEST_OVERFLOW_STUCK'))).toBe(true);
        expect(w.sent).toEqual([]);
        o.stop();
    });
});
