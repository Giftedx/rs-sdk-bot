import { expect, test } from 'bun:test';
import { componentId } from '../../packages/core/src/logout';
import { treeEdgeDistance } from '../../packages/workers/src/gather/woodcutting';
import { BANK_TREES, SWING_REACH, cutOnWalk, fletchUnlock, nextTree, tilesTo } from './fletch-unlock';

const WILLOWS = { x: 3083, z: 3239 }, BANK_DOOR = { x: 3092, z: 3247 };
type Tile = { x: number; z: number };

/** The server rules that the route uses: 2 tiles a tick, a knife cut after 2 ticks (3 in a Make 5 chain), and a tree that gives
 *  its log on the tick of %action_delay to a player who stood beside it a tick before (cut_logs.rs2, woodcut.rs2). A click on a
 *  tree leads round a wall. A click on its ground ends at the nearest tile, which can lie on the wrong side of the wall. */
function world(from: Tile, o: { logs?: number; pack?: number; gone?: readonly Tile[]; knife?: boolean } = {}) {
    let tick = 0, xp = 0, logs = o.logs ?? 1, delay = -1, menu = false, walk: Tile & { round?: boolean } | null = null, target: Tile | null = null;
    let cut: { at: number; left: number } | null = null;
    const p = { ...from }, trees = BANK_TREES.filter(t => !o.gone?.includes(t)), inputs: any[] = [], chopped: string[] = [], listeners = new Set<() => void>();
    const beside = (t: (typeof BANK_TREES)[number]) => tilesTo(p, t) === 0;
    const timer = setInterval(() => {
        tick++;
        for (const a of inputs.splice(0)) {
            if (a.type === 'useItemOnItem') menu = true;
            cut = null;
            if (a.type === 'clickComponent') {
                if (!menu) throw Error('a button with no menu');
                menu = false;
                if (delay < tick) delay = tick + 2;
                cut = { at: delay, left: a.componentId === componentId('skill_multi3:make5_a') ? 5 : 1 };
            } else target = a.type === 'interactLoc' ? { x: a.x, z: a.z } : null;
            if (a.type === 'interactLoc' || a.type === 'walkTo') walk = { x: a.x, z: a.z, round: a.type === 'interactLoc' };
        }
        if (cut?.at === tick) {
            logs--;
            xp += 187.5;
            if (logs > 0 && cut.left > 1) { delay = tick + 2; cut = { at: tick + 3, left: cut.left - 1 }; } else cut = null;
        }
        const tree = target && trees.find(t => t.x === target!.x && t.z === target!.z);
        if (tree && beside(tree)) {
            if (delay < tick) delay = tick + 3;
            else if (delay === tick) { logs++; trees.splice(trees.indexOf(tree), 1); chopped.push(`${tree.x},${tree.z}`); target = null; }
        } else if (walk) for (let i = 0; i < 2; i++) {
            const at = BANK_TREES.find(t => t.x === walk!.x && t.z === walk!.z), wall = walk.round && at?.wall?.hidden(p) ? at.wall : undefined;
            const to = wall && (p.x !== wall.corner.x || p.z !== wall.corner.z) ? wall.corner : walk;
            if (at ? walk.round ? beside(at) : treeEdgeDistance(p.x, p.z, at) === 0 : p.x === walk.x && p.z === walk.z) { walk = null; break; }
            p.x += Math.sign(to.x - p.x);
            p.z += Math.sign(to.z - p.z);
        }
        for (const cb of [...listeners]) cb();
    }, 1);
    const inventory = () => [...(o.knife === false ? [] : [946]), ...Array.from({ length: logs }, () => 1511), ...Array.from({ length: o.pack ?? 0 }, () => 1171)].map((id, slot) => ({ id, slot, count: 1 }));
    const send = async (a: any) => { inputs.push(a); return { success: true }; };
    const s = {
        tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); }, direct: send, bankView: () => [],
        sdk: {
            getInventory: inventory, getEquipment: () => [{ id: 1355, slot: 3 }], getSkillXp: () => xp, getSkill: () => ({ baseLevel: xp >= 980 ? 10 : 1 }), sendWalk: (x: number, z: number) => send({ type: 'walkTo', x, z }),
            getState: () => ({ player: { worldX: p.x, worldZ: p.z, level: 0 }, nearbyLocs: trees.filter(t => Math.max(Math.abs(t.x - p.x), Math.abs(t.z - p.z)) <= 15).map(t => ({ id: 1278, name: 'Tree', ...t, optionsWithIndex: [{ text: 'Chop down', opIndex: 1 }] })) }),
        },
    } as any;
    return { s, p, chopped, stop: () => clearInterval(timer) };
}

test('the tour takes the trees on the shortest way to the bank', () => {
    const tour = (from: Tile, count: number) => {
        const order: string[] = [];
        for (let at = from, left = [...BANK_TREES], n = count; n > 0; n--) {
            const t = nextTree(at, left, n)!;
            order.push(`${t.x},${t.z}`);
            left = left.filter(o => o !== t);
            at = t;
        }
        return order;
    };
    expect(tour(WILLOWS, 5)).toEqual(['3083,3242', '3086,3243', '3099,3242', '3099,3247', '3101,3252']);
    expect(tour(BANK_DOOR, 1)).toEqual(['3086,3243']);
    expect(nextTree(WILLOWS, [], 3)).toBeUndefined();
});

test('the way to a tree behind the bank or the fence leads round the corner', () => {
    const [, , bankCorner, , fence] = BANK_TREES;
    expect(tilesTo({ x: 3094, z: 3239 }, bankCorner!)).toBe(7);
    expect(tilesTo({ x: 3098, z: 3243 }, bankCorner!)).toBe(0);
    expect(tilesTo(BANK_DOOR, bankCorner!)).toBe(treeEdgeDistance(BANK_DOOR.x, BANK_DOOR.z, bankCorner!));
    expect(tilesTo({ x: 3099, z: 3246 }, fence!)).toBe(9);
    expect(tilesTo({ x: 3098, z: 3252 }, fence!)).toBe(2);
});

test('a cut on the walk leaves the knife its log and costs at most one tick', () => {
    expect(cutOnWalk(12, 0, false)).toBeUndefined();
    expect(cutOnWalk(SWING_REACH + 3, 2, false)).toBeUndefined();
    expect(cutOnWalk(8, 2, false)).toBe('make1_a');
    // Two cuts fit into 12 tiles: the first starts the second.
    expect(cutOnWalk(12, 2, false)).toBe('make5_a');
    expect(cutOnWalk(6, 1, true)).toBe('make1_a');
    expect(cutOnWalk(5, 1, true)).toBeUndefined();
});

test('five trees and the log of the willow row give Fletching 10 in at most 33 ticks and end at the bank', async () => {
    const w = world(WILLOWS);
    try {
        const r = await fletchUnlock(w.s);
        expect(r).toMatchObject({ ok: true, trees: 5, cuts: 6 });
        expect(r.ticks).toBeLessThanOrEqual(33);
        expect(w.chopped).toEqual(['3083,3242', '3086,3243', '3099,3242', '3099,3247', '3101,3252']);
        expect(treeEdgeDistance(w.p.x, w.p.z, { x: 3092, z: 3245 })).toBeLessThanOrEqual(2);
    } finally { w.stop(); }
});

test('a felled tree sends the tour to the next one, and an account with no knife leaves the row to its own step', async () => {
    const w = world(WILLOWS, { gone: [BANK_TREES[1]!, BANK_TREES[3]!] });
    try {
        expect(await fletchUnlock(w.s)).toMatchObject({ ok: true, trees: 5 });
        expect(w.chopped).toEqual(['3083,3242', '3099,3242', '3109,3256', '3106,3256', '3101,3252']);
    } finally { w.stop(); }
    const none = world(WILLOWS, { knife: false });
    try { expect(await fletchUnlock(none.s)).toMatchObject({ ok: false, trees: 0, why: 'no knife' }); } finally { none.stop(); }
});
