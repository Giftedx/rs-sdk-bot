import { expect, test } from 'bun:test';
import { WATERFALL_ISLAND_TRAVEL, type Travel } from '../src/travel';
import { walkRoute } from '../src/walk';
import { createWorld, rsPathLength, type Account } from '../src/world';

const rock = WATERFALL_ISLAND_TRAVEL.find(t => t.id.startsWith('loc:crossing_rock_waterfall_quest@'))!;
const tree = WATERFALL_ISLAND_TRAVEL.find(t => t.id.startsWith('loc:overhanging_tree1_waterfall_quest@'))!;
const barrel = WATERFALL_ISLAND_TRAVEL.find(t => t.id.startsWith('loc:barrel_waterfall_quest@'))!;

// quest_waterfall.rs2:187-210 (swim), 244-252 (tree slip, 8 damage), 291-296 (barrel): each lands on
// ^waterfall_fail_coord 0_39_53_31_21 = 2527,3413.
test('the three Waterfall pocket exits op their loc by id and tile and land on the river bank', () => {
    expect(rock).toMatchObject({ from: { x: 2512, z: 3477, level: 0 }, to: { x: 2527, z: 3413, level: 0 },
        run: { how: 'loc', loc: 'crossing_rock_waterfall_quest', op: 1, id: 1996, at: { x: 2512, z: 3468, level: 0 }, unlisted: true } });
    expect(tree).toMatchObject({ from: { x: 2513, z: 3468, level: 0 }, slipDamage: { percent: 0, plus: 8 },
        run: { how: 'loc', op: 1, id: 2020, at: { x: 2512, z: 3465, level: 0 } } });
    expect(barrel).toMatchObject({ from: { x: 2511, z: 3463, level: 0 }, run: { how: 'loc', op: 1, id: 2022, at: { x: 2512, z: 3463, level: 0 } } });
    expect(rock.slipDamage).toBeUndefined();
    expect(barrel.slipDamage).toBeUndefined();
    expect(WATERFALL_ISLAND_TRAVEL.every(t => t.needs.length === 0 && t.coins === 0 && t.to.x === 2527 && t.to.z === 3413)).toBe(true);
});

// Live: OreElse, mmtha0205, Dipstick, Shaftmaker and three more stood at 2512,3476-3477 with "no route to 2809,3441,0"
// and "no route to 2522,3494,0" after a Waterfall run without a rope stopped on Hudon's island.
test('the walker plans off Hudon\'s island, the dead-tree island and the ledge', async () => {
    const world = createWorld({ pathLength: await rsPathLength() });
    const acct: Account = { skills: { attack: 40, strength: 40, defence: 40, hitpoints: 40 }, varps: {}, items: [], counts: {}, coins: 0 };
    const exits = (r: ReturnType<typeof world.route>) => (r.ok ? r.legs : []).flatMap(l => l.kind === 'travel' ? [l.travel.id.split('@')[0]] : []);
    for (const from of [{ x: 2512, z: 3477 }, { x: 2512, z: 3476 }, { x: 2512, z: 3481 }]) {
        for (const to of [{ x: 2809, z: 3441, level: 0 }, { x: 2522, z: 3494, level: 0 }]) {
            const r = world.route({ ...from, level: 0 }, to, acct);
            expect(r.ok).toBe(true);
            expect(exits(r)[0]).toBe('loc:crossing_rock_waterfall_quest');
        }
    }
    expect(exits(world.route({ x: 2513, z: 3468, level: 0 }, { x: 2522, z: 3494, level: 0 }, acct))[0]).toBe('loc:overhanging_tree1_waterfall_quest');
    expect(exits(world.route({ x: 2511, z: 3463, level: 0 }, { x: 2522, z: 3494, level: 0 }, acct))[0]).toBe('loc:barrel_waterfall_quest');
}, 120_000);

function fixture(t: Travel, end: { x: number; z: number } | null, hp = 40) {
    let tick = 0;
    const calls: any[] = [], state: any = { player: { worldX: t.from!.x, worldZ: t.from!.z, level: 0 }, skills: [{ name: 'Hitpoints', level: hp, baseLevel: 40 }], nearbyLocs: [], dialog: { isOpen: false, isWaiting: false, options: [] } };
    const s: any = {
        sdk: { getState: () => state, getDialog: () => state.dialog, sendClickDialog: async () => ({ success: true }) },
        tick: () => tick,
        onTick: (cb: () => void) => { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: any) => { calls.push(a); if (a.type === 'interactLoc' && end) Object.assign(state.player, { worldX: end.x, worldZ: end.z }); return { success: true }; },
        bot: { walkTo: async () => ({ success: true }), interactLoc: async () => ({ success: true }) },
    };
    return { calls, run: () => walkRoute(s, [{ kind: 'travel', travel: t, at: t.from!, to: t.to }], { maxRetriesPerLeg: 1 }) };
}

test('the walker swims from the island to the bank with the rock unlisted, and refuses the tree slip at 8 hitpoints', async () => {
    const swim = fixture(rock, { x: 2527, z: 3413 });
    expect(await swim.run()).toMatchObject({ ok: true });
    expect(swim.calls).toEqual([{ type: 'interactLoc', x: 2512, z: 3468, locId: 1996, optionIndex: 1, reason: 'SDK' }]);
    const weak = fixture(tree, { x: 2527, z: 3413 }, 8);
    expect(await weak.run()).toMatchObject({ ok: false, reason: 'precondition' });
    expect(weak.calls).toEqual([]);
    const slip = fixture(tree, { x: 2527, z: 3413 }, 9);
    expect(await slip.run()).toMatchObject({ ok: true });
});
