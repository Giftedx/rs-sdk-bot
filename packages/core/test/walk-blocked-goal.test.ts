import { expect, test } from 'bun:test';
import { nearestToBlockedGoal, walkPath, type PathDeps, type PathTile } from '../src/walk';

// Wizards' Tower ground floor: the respawn stand 3107,3159 holds a diagonal wall (a blocking loc). The fake client
// routes a click like the game client: toward the clicked tile, 2 tiles a tick, and it stops before a blocked tile.
// The server accepts each click (the hosted trace shows MoveClick ok=true every tick at 3107,3160).
const WALL = { x: 3107, z: 3159 };
const key = (t: PathTile) => `${t.x},${t.z}`;

function tower(start: PathTile, blocked: readonly PathTile[] = [WALL], opts: { probe?: boolean; unreachable?: readonly PathTile[] } = {}) {
    let pos = { ...start }, click: PathTile | null = null, tick = 0;
    const solid = new Set(blocked.map(key)), cut = new Set((opts.unreachable ?? []).map(key));
    const listeners = new Set<() => void>();
    const clicks: PathTile[] = [];
    const deps: PathDeps = {
        pos: () => ({ ...pos, level: 0 }),
        onTick: cb => { listeners.add(cb); return () => listeners.delete(cb); },
        walk: (x, z) => { click = { x, z }; clicks.push({ x, z }); return { success: true }; },
        interactLoc: () => undefined,
        locs: () => [],
        // The planner finds no path into a blocked tile: walkPath takes the straight line to it.
        plan: (_l, from, to) => (solid.has(key(to)) ? [] : straight(from, to)),
        reach: to => !solid.has(key(to)) && !cut.has(key(to)),
        ...(opts.probe === false ? {} : { standable: (t: { x: number; z: number }) => !solid.has(key(t)) }),
    };
    const step = () => {
        tick++;
        for (let k = 0; k < 2 && click; k++) {
            const next = { x: pos.x + Math.sign(click.x - pos.x), z: pos.z + Math.sign(click.z - pos.z) };
            if ((next.x === pos.x && next.z === pos.z) || solid.has(key(next))) break;
            pos = next;
        }
        for (const l of [...listeners]) l();
    };
    return { deps, step, clicks, at: () => pos, tick: () => tick };
}

function straight(from: PathTile, to: PathTile): PathTile[] {
    return from.x === to.x && from.z === to.z ? [] : [{ x: to.x, z: to.z }];
}

async function walk(w: ReturnType<typeof tower>, goal: PathTile, maxTicks = 60) {
    const p = walkPath(w.deps, [{ ...goal, tol: 0 }], { maxTicks });
    for (let i = 0; i < maxTicks + 5; i++) {
        const r = await Promise.race([p, Promise.resolve(null)]);
        if (r) return r;
        w.step();
    }
    return p;
}

test('a bot beside a blocked goal arrives on the spot and sends no click', async () => {
    const w = tower({ x: 3107, z: 3160 });
    const r = await walk(w, WALL);
    expect(r.ok).toBe(true);
    expect(r.ticks).toBe(0);
    expect(w.clicks).toEqual([]);
    expect(r.detail).toContain('goal 3107,3159,0 blocked');
});

test('without a stand probe the same walk spends its whole budget clicking the wall', async () => {
    const w = tower({ x: 3107, z: 3160 }, [WALL], { probe: false });
    const r = await walk(w, WALL, 40);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('budget 40 ticks at 3107,3160');
    expect(w.clicks.length).toBeGreaterThan(30);
});

test('a walk to a blocked goal ends on the first tile beside it', async () => {
    const w = tower({ x: 3107, z: 3166 });
    const r = await walk(w, WALL);
    expect(r.ok).toBe(true);
    expect(w.at()).toEqual({ x: 3107, z: 3160 });
    expect(r.ticks).toBeLessThanOrEqual(4);
});

test('a blocked goal ringed by blocked tiles ends two tiles out; a reachable nearer stand keeps the walk going', () => {
    const ring = [WALL, ...[-1, 0, 1].flatMap(dx => [-1, 0, 1].map(dz => ({ x: WALL.x + dx, z: WALL.z + dz })))];
    const solid = new Set(ring.map(key));
    const probe = (cut: Set<string>): Pick<PathDeps, 'standable' | 'reach'> => ({
        standable: t => !solid.has(key(t)),
        reach: t => !cut.has(key(t)),
    });
    const two = { x: 3107, z: 3161 };
    expect(nearestToBlockedGoal(probe(new Set()), 0, WALL, two)).toBe(true);
    solid.delete('3107,3160');
    expect(nearestToBlockedGoal(probe(new Set()), 0, WALL, two)).toBe(false);
    // The open ring tile is behind a wall: the bot two tiles out is as near as it can get.
    expect(nearestToBlockedGoal(probe(new Set(['3107,3160'])), 0, WALL, two)).toBe(true);
    // Out of the ring, or no probe: never.
    expect(nearestToBlockedGoal(probe(new Set()), 0, WALL, { x: 3107, z: 3163 })).toBe(false);
    expect(nearestToBlockedGoal({}, 0, WALL, { x: 3107, z: 3160 })).toBe(false);
});

test('a standable goal keeps tol 0: the bot beside it walks on', async () => {
    const w = tower({ x: 3107, z: 3160 }, []);
    const r = await walk(w, WALL);
    expect(r.ok).toBe(true);
    expect(w.at()).toEqual(WALL);
    expect(w.clicks.length).toBeGreaterThan(0);
});
