import { expect, test } from 'bun:test';
import { healForHome, huntGoesHome } from './ranged-dragons';

type Row = { id: number; count: number; slot: number; name: string; optionsWithIndex: { text: string; opIndex: number }[] };
const meal = (id: number, slot: number): Row => ({ id, count: 1, slot, name: 'meal', optionsWithIndex: [{ text: 'Eat', opIndex: 1 }] });
/** A pack of meals that heal `heal` each. */
function eater(hp: number, pack: Row[], heal: number) {
    const state = () => ({ tick, inventory: pack, skills: [{ name: 'Hitpoints', level: hp, baseLevel: 99 }], player: { isDead: false } });
    let tick = 0;
    const s = {
        tick: () => tick, onTick: (f: () => void) => { const t = setInterval(() => { tick++; f(); }, 1); return () => clearInterval(t); }, ended: new Promise(() => {}),
        sdk: { getState: state, getInventory: () => pack, getSkill: () => ({ level: hp, baseLevel: 99 }) },
        direct: async (a: { type: string; slot: number }) => { if (a.type === 'useInventoryItem') { pack = pack.filter(i => i.slot !== a.slot); hp += heal; } return { success: true }; },
    };
    return { s: s as unknown as Parameters<typeof healForHome>[0], hp: () => hp, left: () => pack.length };
}

test('the hunt eats salmon and lobster before the way home, which stops below 35 Hitpoints', async () => {
    const salmon = eater(22, [329, 329, 329, 329].map(meal), 9);
    await healForHome(salmon.s);
    expect([salmon.hp(), salmon.left()]).toEqual([49, 1]);
    const lobster = eater(34, [379, 379].map(meal), 12);
    await healForHome(lobster.s);
    expect([lobster.hp(), lobster.left()]).toEqual([46, 1]);
});

test('no meal is eaten over the floor, and an empty pack does not hold the hunt', async () => {
    const well = eater(74, [329].map(meal), 9);
    await healForHome(well.s);
    expect([well.hp(), well.left()]).toEqual([74, 1]);
    const none = eater(30, [], 9);
    await healForHome(none.s);
    expect(none.hp()).toBe(30);
});

test('the hunt ends while its health and its meals still reach the floor of the way home', () => {
    const salmon = (count: number) => [{ id: 329, count }];
    expect(huntGoesHome({ hp: 21, pack: salmon(3) })).toBe(false);
    expect(huntGoesHome({ hp: 27, pack: salmon(2) })).toBe(true);
    expect(huntGoesHome({ hp: 46, pack: [] })).toBe(false);
    expect(huntGoesHome({ hp: 45, pack: [{ id: 884, count: 300 }] })).toBe(true);
});
