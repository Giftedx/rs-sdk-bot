import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    CRATE_TILE, GUARD_PATROLS, KNOCKOUT_TILE, coordDirection, dangerOf, patrolLoop, phasesOf, planCrateWalk,
    type CanStep, type Tile,
} from '../src/bank-artisan/goutweed-guards';
import {
    GOUTWEED_ID, SLEEPING_GUARD, STOREROOM_DOOR, createGuardTracker, withBlocked, goutweedTripRunes, loadCanStep, runGoutweedCrate, runGoutweedTrip, withDoorShut,
    type GoutweedTripDeps,
} from '../src/bank-artisan/goutweed';
import { parseHerbloreDruidsOptions } from '../src/bank-artisan/herblore-druids';
import { nativeTeleport } from '../../core/src/magic-data';

const open: CanStep = () => true;
const realStep = await loadCanStep();

describe('storeroom guard model', () => {
    test('the patrol points are the ones of quest_eadgar.npc troll_sguard1-8 (npc 1142-1149)', () => {
        const root = join(import.meta.dir, '../../../vendor/rs-sdk/server/content');
        const npc = readFileSync(join(root, 'scripts/quests/quest_eadgar/configs/quest_eadgar.npc'), 'utf8');
        const ids = readFileSync(join(root, 'pack/npc.pack'), 'utf8');
        for (let g = 1; g <= 8; g++) {
            const id = Number(ids.match(new RegExp(`^(\\d+)=troll_sguard${g}\\s*$`, 'm'))![1]);
            const block = npc.split(`[troll_sguard${g}]`)[1]!.split(/\n\[/)[0]!;
            const pts = [...block.matchAll(/^patrol\d+=0_44_157_(\d+)_(\d+),0/gm)].map(m => ({ x: 2816 + Number(m[1]), z: 10048 + Number(m[2]) }));
            expect(GUARD_PATROLS[id]).toEqual(pts);
        }
    });

    test('coord_direction picks north or south only when |dz| > |dx|', () => {
        expect(coordDirection({ x: 0, z: 0 }, { x: 0, z: 3 })).toBe(0);
        expect(coordDirection({ x: 0, z: 0 }, { x: 3, z: 3 })).toBe(1);
        expect(coordDirection({ x: 0, z: 0 }, { x: 0, z: -1 })).toBe(2);
        expect(coordDirection({ x: 0, z: 0 }, { x: -3, z: -3 })).toBe(3);
    });

    test('a loop takes one step a tick with no stop on a point; the check looks 2 ahead off a point and 1 on it', () => {
        const pts = [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 2 }];
        const loop = patrolLoop(pts, open);
        // The same 8-tile cycle; it starts where the loop first repeats.
        const tiles = loop.map(g => `${g.x},${g.z}`);
        expect(tiles.length).toBe(8);
        const at = tiles.indexOf('0,0');
        expect([...tiles.slice(at), ...tiles.slice(0, at)]).toEqual(['0,0', '1,0', '2,0', '3,0', '3,1', '3,2', '2,1', '1,0']);
        const off = loop.find(g => g.x === 1 && g.z === 0 && g.dest === 1)!;
        expect(dangerOf(off, pts)).toEqual([{ x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }]);
        // On point 3,0 the guard still looks east (its last direction), 1 tile.
        expect(dangerOf(loop.find(g => g.x === 3 && g.z === 0)!, pts)).toEqual([{ x: 3, z: 0 }, { x: 4, z: 0 }]);
        expect(phasesOf(loop, [{ x: 1, z: 0 }]).length).toBe(2);
        const back = phasesOf(loop, [{ x: 2, z: 1 }, { x: 1, z: 0 }]);
        expect(back.length).toBe(1);
        expect(loop[back[0]!]!.dest).toBe(0);
    });

    test('every guard loop closes on the real map', () => {
        for (const pts of Object.values(GUARD_PATROLS)) expect(patrolLoop(pts, realStep).length).toBeGreaterThan(10);
    });
});

describe('timed crate walk', () => {
    test('a plan never puts the player on a danger tile of the same tick, and waits for a guard to pass', () => {
        // A guard walks a corridor 10,10 -> 16,10 and back; the player must cross it at 13,10 from 13,9 to 13,11.
        const pts = [{ x: 10, z: 10 }, { x: 16, z: 10 }];
        const loop = patrolLoop(pts, open);
        const box = { x0: 8, x1: 18, z0: 9, z1: 11 };
        const narrow: CanStep = (x, z, dx, dz) => !dx && x === 13 && Math.abs(z + dz - 10) <= 1;
        let plans = 0;
        for (let phase = 0; phase < loop.length; phase++) {
            const guards = [{ loop, points: pts, phases: [phase] }];
            const plan = planCrateWalk({ from: { x: 13, z: 9 }, goal: { x: 13, z: 11 }, guards, canStep: narrow, step: 1, box });
            expect(plan).not.toBeNull();
            plans++;
            plan!.tiles.forEach((t, j) => expect(dangerOf(loop[(phase + j) % loop.length]!, pts).some(d => d.x === t.x && d.z === t.z)).toBe(false));
            expect(plan!.robust).toBe(true);
        }
        expect(plans).toBe(loop.length);
    });

    test('from the knock-out tile every guard phase has a safe walk to the crate within 25 ticks', () => {
        const loops = Object.values(GUARD_PATROLS).map(pts => ({ pts, loop: patrolLoop(pts, realStep) }));
        let worst = 0;
        for (let i = 0; i < 60; i++) {
            const guards = loops.map((l, g) => ({ loop: l.loop, points: l.pts, phases: [(i * (g + 3) * 7) % l.loop.length] }));
            const plan = planCrateWalk({ from: KNOCKOUT_TILE, goal: CRATE_TILE, guards, canStep: realStep, horizon: 80 });
            expect(plan).not.toBeNull();
            worst = Math.max(worst, plan!.ticks);
        }
        expect(worst).toBeLessThanOrEqual(25);
    });

    test('a shut door closes its tile both ways', () => {
        const shut = withDoorShut(open, true);
        expect(shut(STOREROOM_DOOR.x + 1, STOREROOM_DOOR.z, -1, 0)).toBe(false);
        expect(shut(STOREROOM_DOOR.x, STOREROOM_DOOR.z, -1, 0)).toBe(false);
        expect(shut(STOREROOM_DOOR.x + 2, STOREROOM_DOOR.z, -1, 0)).toBe(true);
        expect(withDoorShut(open, false)(STOREROOM_DOOR.x + 1, STOREROOM_DOOR.z, -1, 0)).toBe(true);
    });
});

/**
 * A storeroom that follows the server rules on the real map: input, then each guard's check (the player where the last
 * state showed it) and its step, then the player's queues, crate op and move (2 tiles running).
 */
function storeroom(seed: number) {
    const loops = Object.entries(GUARD_PATROLS).map(([id, pts], g) => {
        const loop = patrolLoop(pts, realStep);
        return { id: Number(id), index: 100 + g, pts, loop, k: (seed * (g + 5) * 11) % loop.length };
    });
    let tick = 0, player: Tile = { ...KNOCKOUT_TILE }, goutweed = 0, dialog = false;
    let target: { t: Tile; run: boolean } | null = null, op = false, teleportAt = -1, immuneUntil = -1;
    let hits = 0, energy = 10000;
    // The server move check: the collision map plus the tile of the sleeping guard (npc 1150, vislevel=hide).
    const serverStep = withBlocked(realStep, new Set([SLEEPING_GUARD.x * 65536 + SLEEPING_GUARD.z]));
    const listeners = new Set<() => void>();
    // The server's step toward the clicked tile (PathingEntity.ts validateAndAdvanceStep): the diagonal, else the x
    // step, else the z step, and no move when all are blocked. A click is 1-2 tiles away, so the client path is the
    // straight line.
    const route = (from: Tile, to: Tile, steps: number): Tile => {
        let at = { ...from };
        for (let i = 0; i < steps; i++) {
            const dx = Math.sign(to.x - at.x), dz = Math.sign(to.z - at.z);
            if (!dx && !dz) break;
            if (dx && dz && serverStep(at.x, at.z, dx, dz)) at = { x: at.x + dx, z: at.z + dz };
            else if (dx && serverStep(at.x, at.z, dx, 0)) at = { x: at.x + dx, z: at.z };
            else if (dz && serverStep(at.x, at.z, 0, dz)) at = { x: at.x, z: at.z + dz };
            else break;
        }
        return at;
    };
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        sdk: {
            getState: () => ({
                player: { worldX: player.x, worldZ: player.z, level: 0, runEnergy: Math.floor(energy / 100), hp: 99 },
                nearbyNpcs: loops.map(l => ({ id: l.id, index: l.index, x: l.loop[l.k]!.x, z: l.loop[l.k]!.z, tileX: l.loop[l.k]!.x, tileZ: l.loop[l.k]!.z })),
                nearbyLocs: [],
                dialog: { isOpen: dialog, options: [] },
            }),
            getInventory: () => goutweed ? [{ id: GOUTWEED_ID, count: goutweed, slot: 0 }] : [],
            sendInteractLoc: async () => { op = true; return { success: true }; },
        },
        direct: async (a: any) => {
            if (a.type === 'walkTo') target = { t: { x: a.x, z: a.z }, run: a.running !== false };
            if (a.type === 'clickDialogOption') dialog = false;
            return { success: true };
        },
    };
    const step = () => {
        tick++;
        // Guards: the check sees the player of the last state, then the guard steps.
        for (const l of loops) {
            const hit = dangerOf(l.loop[l.k]!, l.pts).some(t => t.x === player.x && t.z === player.z);
            if (hit && tick > immuneUntil) { hits++; immuneUntil = tick + 3; teleportAt = tick + 3; }
            l.k = (l.k + 1) % l.loop.length;
        }
        if (teleportAt === tick) { player = { ...KNOCKOUT_TILE }; target = null; teleportAt = -1; }
        if (op && player.x === CRATE_TILE.x && player.z === CRATE_TILE.z && tick > immuneUntil) {
            goutweed++; dialog = true; immuneUntil = tick + 5; teleportAt = tick + 4; target = null;
        }
        op = false;
        if (target && !dialog) {
            const run = target.run && energy >= 100;
            const before = player;
            player = route(player, target.t, run ? 2 : 1);
            const moved = Math.max(Math.abs(player.x - before.x), Math.abs(player.z - before.z));
            energy = moved >= 2 ? Math.max(0, energy - 67) : Math.min(10000, energy + 24);
            if (player.x === target.t.x && player.z === target.t.z) target = null;
        } else energy = Math.min(10000, energy + 24);
        for (const cb of [...listeners]) cb();
    };
    return { s, step, hits: () => hits, goutweed: () => goutweed };
}

test('runGoutweedCrate fills the pack in a storeroom that follows the server rules, with no patrol knock-out', async () => {
    for (const seed of [1, 2]) {
        const w = storeroom(seed);
        const timer = setInterval(w.step, 0);
        try {
            const r = await runGoutweedCrate(w.s, { want: 6, canStep: realStep, maxTicks: 400, log: () => {} });
            expect(r.end).toBe('want');
            expect(w.goutweed()).toBe(6);
            expect(w.hits()).toBe(0);
            expect(r.patrolHits).toBe(0);
            // Each goutweed: the take, the knock-out and the walk back of about 15-25 ticks.
            expect(r.ticks / 6).toBeLessThan(32);
        } finally { clearInterval(timer); }
    }
});

test('the guard tracker finds each guard on its loop from two seen tiles', () => {
    const tracker = createGuardTracker(realStep);
    const [id, pts] = Object.entries(GUARD_PATROLS)[3]!;
    const loop = patrolLoop(pts, realStep);
    const at = (k: number) => ({ id: Number(id), index: 7, x: loop[k]!.x, z: loop[k]!.z, tileX: loop[k]!.x, tileZ: loop[k]!.z });
    tracker.update([at(5)]);
    const { guards, lost } = tracker.update([at(6)]);
    expect(lost).toBe(0);
    expect(guards[0]!.phases).toContain(6);
    // A guard off its loop counts as lost and fills the tiles round it.
    const off = tracker.update([{ id: Number(id), index: 7, x: 2800, z: 10000 }]);
    expect(off.lost).toBe(1);
});

describe('goutweed trip', () => {
    test('the trip runes are Trollheim (2 law, 2 fire) and Falador (1 law, 3 air, 1 water); a staff gives its element', () => {
        expect(goutweedTripRunes(undefined)).toEqual([{ id: 563, amount: 3 }, { id: 554, amount: 2 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }]);
        expect(goutweedTripRunes(1387)).toEqual([{ id: 563, amount: 3 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }]);
        expect(goutweedTripRunes(1405, 2)).toEqual([{ id: 563, amount: 6 }, { id: 554, amount: 4 }, { id: 555, amount: 2 }]);
        // The rune counts of the spells (magic_spells.dbrow runesrequired).
        const tele = (name: string) => nativeTeleport(name).runes;
        expect(tele('trollheim')).toEqual({ 563: 2, 554: 2 });
        expect(tele('falador')).toEqual({ 563: 1, 556: 3, 555: 1 });
    });

    test('HERB_SOURCE=goutweed sets the herb source; another value is refused', () => {
        expect(parseHerbloreDruidsOptions(['99', 'HERB_SOURCE=goutweed'], {}).herbSource).toBe('goutweed');
        expect(parseHerbloreDruidsOptions(['99'], {}).herbSource).toBeUndefined();
        expect(() => parseHerbloreDruidsOptions(['99', 'HERB_SOURCE=farm'], {})).toThrow(/HERB_SOURCE/);
    });

    const fake = (o: { at: Tile & { level: number }; inv: { id: number; count: number }[]; bank: { id: number; count: number }[] }) => {
        let tick = 0;
        let at = { ...o.at };
        const inv = o.inv.map((i, slot) => ({ ...i, slot }));
        let dialog: { isOpen: boolean; isWaiting: boolean; options: { index: number; text: string }[] } | null = null;
        const calls: string[] = [];
        const listeners = new Set<() => void>();
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { worldX: at.x, worldZ: at.z, level: at.level, hp: 99, runEnergy: 100 }, nearbyNpcs: [], nearbyLocs: [] }),
                getInventory: () => inv.filter(i => i.count > 0),
                getEquipment: () => [],
                getBankItems: () => o.bank.map((b, slot) => ({ ...b, slot })),
                getDialog: () => dialog,
                sendClickDialog: async (i: number) => {
                    calls.push(`dialog ${dialog?.options.find(x => x.index === i)?.text ?? i}`);
                    if (dialog?.options.some(x => x.index === i && /more goutweed/.test(x.text))) {
                        const g = inv.find(x => x.id === GOUTWEED_ID)!;
                        for (let k = 0; k < g.count; k++) inv.push({ id: 207, count: 1, slot: inv.length });
                        g.count = 0;
                        dialog = { isOpen: true, isWaiting: false, options: [] };
                    } else dialog = null;
                    return { success: true };
                },
                sendInteractLoc: async () => ({ success: true }),
            },
            bot: {
                talkTo: async () => {
                    calls.push('talk sanfew');
                    dialog = { isOpen: true, isWaiting: false, options: [{ index: 1, text: 'I have some more goutweed for you.' }, { index: 2, text: 'Have you any more work for me, to help reclaim the circle?' }, { index: 3, text: "Actually I don't need to speak to you." }] };
                    return { success: true };
                },
            },
        };
        const timer = setInterval(() => { tick++; for (const cb of [...listeners]) cb(); }, 0);
        const deps: GoutweedTripDeps = {
            openBank: async () => { calls.push('bank'); },
            withdraw: async items => { calls.push(`withdraw ${items.map(i => `${i.id}x${i.amount}`).join(',')}`); for (const i of items) inv.push({ ...i, count: i.amount, slot: inv.length }); },
            leaveBank: async () => { calls.push('close'); },
            walk: async (to, label) => { calls.push(`walk ${label}`); at = { x: to.x, z: to.z, level: to.level }; },
            teleport: async spell => { calls.push(`teleport ${spell}`); at = spell === 'falador' ? { x: 2965, z: 3378, level: 0 } : { x: 2890, z: 3679, level: 0 }; return true; },
        };
        return { s, deps, calls, done: () => clearInterval(timer) };
    };

    test('a bank with too few laws stops the trip before the teleport', async () => {
        const f = fake({ at: { x: 2946, z: 3368, level: 0 }, inv: [], bank: [{ id: 563, count: 2 }, { id: 554, count: 50 }, { id: 556, count: 50 }, { id: 555, count: 50 }, { id: 385, count: 10 }] });
        try {
            await expect(runGoutweedTrip(f.s, f.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {} })).rejects.toThrow(/too few runes \(563x3\)/);
            expect(f.calls).toEqual(['bank', 'close']);
        } finally { f.done(); }
    });

    test('goutweed in the pack goes to Sanfew: Falador teleport, the walk, the goutweed choice', async () => {
        const f = fake({ at: { x: 2865, z: 3800, level: 0 }, inv: [{ id: GOUTWEED_ID, count: 5 }], bank: [] });
        try {
            const r = await runGoutweedTrip(f.s, f.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {} });
            expect(r.goutweed).toBe(5);
            expect(r.herbs).toBe(5);
            expect(f.calls.slice(0, 4)).toEqual(['teleport falador', 'walk sanfew', 'talk sanfew', 'dialog I have some more goutweed for you.']);
        } finally { f.done(); }
    });
});

test('a run plan never takes a 2-tile move whose middle tile could be the sleeping guard', () => {
    const guard = SLEEPING_GUARD.x * 65536 + SLEEPING_GUARD.z;
    const canStep = withBlocked(realStep, new Set([guard]));
    for (const from of [{ x: 2858, z: 10075 }, { x: 2859, z: 10076 }, { x: 2858, z: 10077 }]) {
        const plan = planCrateWalk({ from, goal: CRATE_TILE, guards: [], canStep, step: 2, noVia: new Set([guard]) })!;
        expect(plan).not.toBeNull();
        for (let i = 1; i < plan.tiles.length; i++) {
            const a = plan.tiles[i - 1]!, b = plan.tiles[i]!;
            const two = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) === 2;
            const near = (t: Tile) => Math.max(Math.abs(t.x - SLEEPING_GUARD.x), Math.abs(t.z - SLEEPING_GUARD.z)) === 1;
            expect(two && near(a) && near(b)).toBe(false);
        }
    }
});
