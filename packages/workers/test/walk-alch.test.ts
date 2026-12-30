import { expect, test } from 'bun:test';
import { sessionWalker } from '../../core/src/walk';
import { startWalkAlch } from '../src/bank-artisan/magic';

const NATURE = 561, BOW_NOTE = 848, COINS = 995, FIRE_STAFF = 1387;

function session(o: { natures?: number; notes?: number; coins?: number; filler?: number; magic?: number; staff?: boolean; takes?: boolean } = {}) {
    const pack = new Map<number, number>([[NATURE, o.natures ?? 5], [BOW_NOTE, o.notes ?? 5], [COINS, o.coins ?? 100]]);
    const sent: { type: string; slot?: number }[] = [];
    const inventory = () => [
        ...[...pack].filter(([, n]) => n > 0).map(([id, count]) => ({ id, count })),
        ...Array.from({ length: o.filler ?? 0 }, () => ({ id: 1511, count: 1 })),
    ].map((i, slot) => ({ ...i, name: '', slot }));
    const s = {
        sdk: {
            getInventory: inventory,
            getState: () => ({ equipment: o.staff === false ? [] : [{ id: FIRE_STAFF, count: 1, slot: 3 }], player: { worldX: 3200, worldZ: 3200, level: 0 } }),
            getSkill: () => ({ level: o.magic ?? 90, baseLevel: o.magic ?? 90 }),
        },
        onTick: () => () => {},
        direct: async (a: { type: string; slot?: number }) => {
            sent.push(a);
            if (o.takes !== false) { pack.set(NATURE, pack.get(NATURE)! - 1); pack.set(BOW_NOTE, pack.get(BOW_NOTE)! - 1); }
            return { success: true };
        },
    };
    return { s: s as any, sent, noteSlot: () => inventory().find(i => i.id === BOW_NOTE)?.slot };
}

test('a walk casts High Alchemy on the noted bows and stops at the count', async () => {
    const w = session();
    const slot = w.noteSlot();
    const alch = startWalkAlch(w.s, { items: ['iron_platebody', 'willow_longbow'], max: 2 });
    const walk = await sessionWalker(w.s, { noFareFloat: true });
    expect(walk.weave!(5)).toBe(0);
    expect(walk.weave!(10)).toBe(5);
    expect(w.sent).toEqual([expect.objectContaining({ type: 'spellOnItem', slot })]);
    expect(walk.weave!(10)).toBe(5);
    expect(walk.weave!(10)).toBe(0);
    expect(alch.stop()).toBe(2);
    expect(walk.weave).toBeUndefined();
    expect((await sessionWalker(w.s, { noFareFloat: true })).weave).toBeUndefined();
});

test('a walk casts nothing without the runes, the staff, the level or a slot for the coins', async () => {
    for (const o of [{ natures: 0 }, { notes: 0 }, { staff: false }, { magic: 54 }, { magic: 99 }, { coins: 0, filler: 26 }]) {
        const w = session(o);
        startWalkAlch(w.s, { items: ['willow_longbow'], max: 9 });
        expect((await sessionWalker(w.s, { noFareFloat: true })).weave!(10), JSON.stringify(o)).toBe(0);
        expect(w.sent).toEqual([]);
    }
});

test('three casts that take no rune end the weave', async () => {
    const w = session({ takes: false });
    const alch = startWalkAlch(w.s, { items: ['willow_longbow'], max: 9 });
    const walk = await sessionWalker(w.s, { noFareFloat: true });
    expect([1, 2, 3, 4, 5].map(() => walk.weave!(10))).toEqual([5, 5, 5, 0, 0]);
    expect(alch.stop()).toBe(0);
});

test('a walker that was made before the start casts too, and stops with it', async () => {
    const w = session();
    const walk = await sessionWalker(w.s, { noFareFloat: true });
    expect(walk.weave).toBeUndefined();
    const alch = startWalkAlch(w.s, { items: ['willow_longbow'], max: 2 });
    expect(walk.weave!(10)).toBe(5);
    alch.stop();
    expect(walk.weave).toBeUndefined();
});
