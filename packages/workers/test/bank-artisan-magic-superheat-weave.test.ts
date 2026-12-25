import { expect, test } from 'bun:test';
import type { PathDeps, PathTile } from '../../core/src/walk';
import { runWalkWeaveSuperheat, type WalkWeaveSuperheatMode } from '../src/bank-artisan/magic';

interface SimTickAction {
    tick: number;
    kind: 'walk' | 'cast';
    x?: number;
    z?: number;
    slot?: number;
}

// Simulates the exact server tick order of World.ts:
// 1. processClientsIn: decodes queued client packets; MoveClick drops while delayed; OpHeldT drops while delayed
//    and sets delayed=true, delayedUntil=tick+2 (p_delay(1)); World.ts:803-806 clears waypoints if MoveClick and
//    delayed coincide on the same tick.
// 2. processPlayers: clears delayed when tick >= delayedUntil; runs updateMovement() unconditionally (2 tiles/tick
//    when running); skips updateEnergy() while delayed.
function createSuperheatWalkSim(opts: {
    pathLength: number;
    ironCount: number;
    natureCount: number;
    fireRunes?: number;
    wearFireStaff?: boolean;
    coalCount?: number;
}) {
    const startX = 3175;
    const startZ = 3365;
    const destX = startX;
    const destZ = startZ + opts.pathLength;
    let tick = 0;
    let x = startX;
    let z = startZ;
    let waypoints: PathTile[] = [];
    let delayed = false;
    let delayedUntil = -1;
    let runEnabled = true;
    let runEnergy = 10000;
    let magicXp = 6_000_000;
    let smithingXp = 6_500_000;
    let sameTickCollisions = 0;
    let droppedWhileDelayed = 0;
    const actions: SimTickAction[] = [];
    const pendingPackets: Array<{ kind: 'walk'; x: number; z: number } | { kind: 'cast'; slot: number }> = [];
    const listeners = new Set<() => void>();

    const inv: { id: number; name: string; count: number; slot: number }[] = [];
    for (let i = 0; i < opts.ironCount; i++) inv.push({ id: 440, name: 'Iron ore', count: 1, slot: inv.length });
    if (opts.natureCount > 0) inv.push({ id: 561, name: 'Nature rune', count: opts.natureCount, slot: inv.length });
    if ((opts.fireRunes ?? 0) > 0) inv.push({ id: 554, name: 'Fire rune', count: opts.fireRunes!, slot: inv.length });
    if ((opts.coalCount ?? 0) > 0) {
        for (let i = 0; i < opts.coalCount!; i++) inv.push({ id: 453, name: 'Coal', count: 1, slot: inv.length });
    }
    const equipment = opts.wearFireStaff !== false ? [{ id: 1387, name: 'Staff of fire', count: 1, slot: 3 }] : [];

    const advanceTick = () => {
        tick++;
        let userPathSet = false;
        const batch = pendingPackets.splice(0, pendingPackets.length);
        for (const pkt of batch) {
            if (pkt.kind === 'walk') {
                actions.push({ tick, kind: 'walk', x: pkt.x, z: pkt.z });
                if (delayed) {
                    droppedWhileDelayed++;
                    continue;
                }
                userPathSet = true;
                waypoints = [];
                let cx = x;
                let cz = z;
                while (cx !== pkt.x || cz !== pkt.z) {
                    cx += Math.sign(pkt.x - cx);
                    cz += Math.sign(pkt.z - cz);
                    waypoints.push({ x: cx, z: cz });
                }
            } else {
                actions.push({ tick, kind: 'cast', slot: pkt.slot });
                if (delayed) {
                    droppedWhileDelayed++;
                    continue;
                }
                const targetIdx = inv.findIndex(item => item.slot === pkt.slot && item.id === 440);
                const nat = inv.find(item => item.id === 561);
                if (targetIdx >= 0 && nat && nat.count >= 1) {
                    inv[targetIdx] = { id: 2351, name: 'Iron bar', count: 1, slot: pkt.slot };
                    nat.count -= 1;
                    if (nat.count === 0) inv.splice(inv.indexOf(nat), 1);
                    magicXp += 1325;
                    smithingXp += 312.5;
                    delayed = true;
                    delayedUntil = tick + 2; // p_delay(1)
                }
            }
        }
        // World.ts:803-806: MoveClick + delayed on the same tick clears waypoints.
        if (userPathSet && delayed) {
            sameTickCollisions++;
            waypoints = [];
        }

        // processPlayers: clear delay when tick >= delayedUntil.
        if (delayed && tick >= delayedUntil) delayed = false;

        // Player.ts:1405: updateMovement runs unconditionally even while delayed.
        let steps = 0;
        const speed = runEnabled && runEnergy >= 100 ? 2 : 1;
        while (steps < speed && waypoints.length > 0) {
            const next = waypoints.shift()!;
            x = next.x;
            z = next.z;
            steps++;
        }

        // Player.ts:818-820: updateEnergy returns early while delayed.
        if (!delayed) {
            if (steps >= 2) runEnergy = Math.max(0, runEnergy - 70);
            else runEnergy = Math.min(10000, runEnergy + 8);
        }

        for (const fn of [...listeners]) fn();
    };

    const timer = setInterval(advanceTick, 1);

    const walker: PathDeps = {
        tick: () => tick,
        pos: () => ({ x, z, level: 0 }),
        onTick: cb => {
            listeners.add(cb);
            return () => listeners.delete(cb);
        },
        walk: (tx, tz) => {
            pendingPackets.push({ kind: 'walk', x: tx, z: tz });
            return { success: true };
        },
        interactLoc: () => ({ success: true }),
        runOn: () => {
            runEnabled = true;
            return { success: true };
        },
        runState: () => ({ enabled: runEnabled, energy: Math.floor(runEnergy / 100) }),
        locs: () => [],
        plan: (_level, from, to) => (from.x === to.x && from.z === to.z ? [] : [{ x: to.x, z: to.z }]),
    };

    const session: any = {
        name: 'aiobtest',
        tick: () => tick,
        onTick: (fn: () => void) => {
            listeners.add(fn);
            return () => listeners.delete(fn);
        },
        ended: new Promise(() => {}),
        bot: { dismissBlockingUI: async () => {} },
        direct: async (cmd: { type: string; slot?: number }) => {
            if (cmd.type === 'spellOnItem' && typeof cmd.slot === 'number') {
                pendingPackets.push({ kind: 'cast', slot: cmd.slot });
            }
            return { success: true };
        },
        sdk: {
            getState: () => ({
                tick,
                player: { worldX: x, worldZ: z, level: 0, lifeId: 1, isDead: false, respawnCount: 0, runEnergy: Math.floor(runEnergy / 100) },
                equipment,
                inventory: inv,
                dialog: { isOpen: false, options: [] },
                interface: { isOpen: false },
            }),
            getInventory: () => inv,
            getEquipment: () => equipment,
            getSkill: (name: string) => {
                if (name === 'Magic') return { level: 91, baseLevel: 91 };
                if (name === 'Smithing') return { level: 92, baseLevel: 92 };
                if (name === 'Hitpoints') return { level: 99, baseLevel: 99 };
                return { level: 1, baseLevel: 1 };
            },
            getSkillXp: (name: string) => {
                if (name === 'Magic') return magicXp;
                if (name === 'Smithing') return smithingXp;
                return 0;
            },
        },
    };

    return {
        session,
        dest: { x: destX, z: destZ, level: 0 },
        walkerFactory: async () => walker,
        stats: () => ({
            tick,
            x,
            z,
            runEnergy,
            sameTickCollisions,
            droppedWhileDelayed,
            ironBars: inv.filter(i => i.id === 2351).reduce((n, i) => n + i.count, 0),
            ironOres: inv.filter(i => i.id === 440).reduce((n, i) => n + i.count, 0),
            natureRunes: inv.filter(i => i.id === 561).reduce((n, i) => n + i.count, 0),
            actions,
        }),
        close: () => clearInterval(timer),
    };
}

test('weave mode overlaps all 10 iron superheats across an 80-tile walk with zero MoveClick collisions and saves ~25-30 ticks', async () => {
    const runArm = async (mode: WalkWeaveSuperheatMode) => {
        const sim = createSuperheatWalkSim({ pathLength: 80, ironCount: 10, natureCount: 10 });
        try {
            const res = await runWalkWeaveSuperheat(sim.session, {
                mode,
                destination: sim.dest,
                tolerance: 0,
                count: 10,
                cap: 300,
                members: true,
                walkerFactory: sim.walkerFactory,
            });
            return { res, stats: sim.stats() };
        } finally {
            sim.close();
        }
    };

    const stationary = await runArm('stationary');
    const weave = await runArm('weave');

    expect(stationary.res.ok).toBe(true);
    expect(weave.res.ok).toBe(true);
    expect(stationary.res.casts).toBe(10);
    expect(weave.res.casts).toBe(10);
    expect(stationary.res.arrived).toBe(true);
    expect(weave.res.arrived).toBe(true);

    // Identical useful game outcome across both arms.
    expect(weave.stats.ironBars).toBe(10);
    expect(stationary.stats.ironBars).toBe(10);
    expect(weave.stats.ironOres).toBe(0);
    expect(weave.stats.natureRunes).toBe(0);
    expect(weave.res.magicXp).toBe(stationary.res.magicXp);
    expect(weave.res.smithingXp).toBe(stationary.res.smithingXp);
    expect(weave.stats.x).toBe(stationary.stats.x);
    expect(weave.stats.z).toBe(stationary.stats.z);

    // Zero World.ts MoveClick+p_delay collisions and zero dropped delayed packets.
    expect(weave.stats.sameTickCollisions).toBe(0);
    expect(weave.stats.droppedWhileDelayed).toBe(0);
    expect(stationary.stats.sameTickCollisions).toBe(0);

    // Weave overlaps casts onto movement ticks and saves ~25-30 ticks (~40t vs ~70t).
    expect(weave.res.weaveTicksOverlapped).toBeGreaterThanOrEqual(20);
    expect(stationary.res.ticks - weave.res.ticks).toBeGreaterThanOrEqual(25);
    expect(stationary.res.ticks - weave.res.ticks).toBeLessThanOrEqual(32);

    // Player.ts:818-820 skips updateEnergy during p_delay(1), so weave preserves run energy.
    expect(weave.stats.runEnergy).toBeGreaterThan(stationary.stats.runEnergy);
});

test('weave mode finishes remaining casts at destination when the walk is shorter than the cast batch', async () => {
    const sim = createSuperheatWalkSim({ pathLength: 10, ironCount: 10, natureCount: 10 });
    try {
        const res = await runWalkWeaveSuperheat(sim.session, {
            mode: 'weave',
            destination: sim.dest,
            tolerance: 0,
            count: 10,
            cap: 200,
            members: true,
            walkerFactory: sim.walkerFactory,
        });
        const stats = sim.stats();
        expect(res.ok).toBe(true);
        expect(res.casts).toBe(10);
        expect(res.arrived).toBe(true);
        expect(stats.ironBars).toBe(10);
        expect(stats.ironOres).toBe(0);
        expect(stats.sameTickCollisions).toBe(0);
        expect(stats.droppedWhileDelayed).toBe(0);
        expect(res.ticks).toBeLessThan(36);
    } finally {
        sim.close();
    }
});

test('weave mode handles already-at-destination and refuses steel coal contamination', async () => {
    const atDest = createSuperheatWalkSim({ pathLength: 0, ironCount: 3, natureCount: 3 });
    try {
        const res = await runWalkWeaveSuperheat(atDest.session, {
            mode: 'weave',
            destination: atDest.dest,
            tolerance: 0,
            count: 3,
            cap: 100,
            members: true,
            walkerFactory: atDest.walkerFactory,
        });
        expect(res.ok).toBe(true);
        expect(res.casts).toBe(3);
        expect(res.walkClicks).toBe(0);
    } finally {
        atDest.close();
    }

    const withCoal = createSuperheatWalkSim({ pathLength: 10, ironCount: 2, natureCount: 2, coalCount: 2 });
    try {
        await expect(runWalkWeaveSuperheat(withCoal.session, {
            mode: 'weave',
            destination: withCoal.dest,
            tolerance: 0,
            count: 2,
            cap: 100,
            members: true,
            walkerFactory: withCoal.walkerFactory,
        })).rejects.toThrow('iron batch contains steel coal');
    } finally {
        withCoal.close();
    }
});

test('a second batch goes on with the casts of the same walk, and needs the weave mode', async () => {
    const run = async (over: object) => {
        const sim = createSuperheatWalkSim({ pathLength: 80, ironCount: 10, natureCount: 10 });
        try {
            const res = await runWalkWeaveSuperheat(sim.session, {
                mode: 'weave', destination: sim.dest, tolerance: 0, count: 10, cap: 300, members: true, walkerFactory: sim.walkerFactory, ...over,
            });
            return { res, stats: sim.stats() };
        } finally {
            sim.close();
        }
    };
    const one = await run({}), two = await run({ count: 6, after: { recipeName: 'superheat:iron', count: 4 } });
    expect(two.res.ok).toBe(true);
    expect(two.res.casts).toBe(10);
    expect(two.stats.ironBars).toBe(10);
    expect(two.stats.droppedWhileDelayed).toBe(0);
    expect(two.res.ticks).toBe(one.res.ticks);
    await expect(run({ mode: 'stationary', after: { recipeName: 'superheat:iron', count: 4 } })).rejects.toThrow('weave mode');
});
