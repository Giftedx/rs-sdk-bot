import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    CRATE_TILE, GOUTWEED_CRATE, GOUTWEED_CRATE_EAST, GOUTWEED_CRATE_TARGETS, GOUTWEED_PRECLICK_TARGETS,
    GUARD_PATROLS, KNOCKOUT_TILE, coordDirection, dangerOf, patrolLoop, phasesOf, planCrateWalk,
    type CanStep, type Tile,
} from '../src/bank-artisan/goutweed-guards';
import {
    GOUTWEED_ID, GOUTWEED_NO_PLAN_TICKS, GOUTWEED_TRIP_XP, KNOCKOUT_MAX_HIT, MIN_TAKE_HP, SLEEPING_GUARD, STOREROOM_DOOR, createGuardTracker, withBlocked,
    goutweedCrateTargetAt, goutweedEatChoice, goutweedFoodWithdraw, goutweedHealNeed, goutweedReplenishPlan, goutweedReturnFaladorRunes, goutweedSupplyFaladorRunes, goutweedSupplyVarrockRunes, goutweedTripRunes, goutweedTripsRemaining, goutweedTripWant, hasFaladorTeleportRunes, loadCanStep, runGoutweedCrate, runGoutweedTrip, withDoorShut,
    type GoutweedTripDeps,
} from '../src/bank-artisan/goutweed';
import { parseHerbloreDruidsOptions } from '../src/bank-artisan/herblore-druids';
import { nativeTeleport } from '../../core/src/magic-data';

const open: CanStep = () => true;
const realStep = await loadCanStep();

function startTickPump(step: () => void): () => void {
    let active = true, handle: ReturnType<typeof setImmediate> | undefined;
    const run = () => { if (!active) return; step(); if (active) handle = setImmediate(run); };
    handle = setImmediate(run);
    return () => { active = false; if (handle) clearImmediate(handle); };
}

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

    test('a shut door is a wall on the east edge of its tile: the door tile walks on west', () => {
        const shut = withDoorShut(open, true);
        const { x, z } = STOREROOM_DOOR;
        // Across the wall, both ways and on the diagonals into or out of the door row.
        expect(shut(x + 1, z, -1, 0)).toBe(false);
        expect(shut(x, z, 1, 0)).toBe(false);
        expect(shut(x + 1, z - 1, -1, 1)).toBe(false);
        expect(shut(x, z, 1, -1)).toBe(false);
        // Live HaggisIron stood 287 ticks on the door tile after the door shut: its steps west and south stay open.
        expect(shut(x, z, -1, 0)).toBe(true);
        expect(shut(x, z, 0, -1)).toBe(true);
        expect(shut(x, z, -1, -1)).toBe(true);
        expect(shut(x + 2, z, -1, 0)).toBe(true);
        expect(withDoorShut(open, false)(STOREROOM_DOOR.x + 1, STOREROOM_DOOR.z, -1, 0)).toBe(true);
    });
});

/**
 * A storeroom that follows the server rules on the real map: input, then each guard's check (the player where the last
 * state showed it) and its step, then the player's queues, crate op and move (2 tiles running).
 */
function storeroom(seed: number, o: { hp?: number; food?: { id: number; count: number }[]; start?: Tile; doorShut?: boolean } = {}) {
    const loops = Object.entries(GUARD_PATROLS).map(([id, pts], g) => {
        const loop = patrolLoop(pts, realStep);
        return { id: Number(id), index: 100 + g, pts, loop, k: (seed * (g + 5) * 11) % loop.length };
    });
    let tick = 0, player: Tile = { ...(o.start ?? KNOCKOUT_TILE) }, goutweed = 0, dialog = false;
    let target: { t: Tile; run: boolean } | null = null, op: { x: number; z: number } | null = null, teleportAt = -1, immuneUntil = -1;
    let hits = 0, energy = 10000;
    // HP: each take's knock-out does random(7) damage (a seeded stream); an eat heals the food's amount up to 99.
    let hp = o.hp ?? 99, hpMin = hp, rng = seed * 7919 + 17, eatReadyAt = 0;
    const food = (o.food ?? []).flatMap(f => Array.from({ length: f.count }, () => f.id));
    const roll = () => { rng = (rng * 1103515245 + 12345) % 2147483648; return Math.floor((rng / 2147483648) * 7); };
    const heals: Record<number, number> = { 385: 20, 329: 9, 333: 7 };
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
                player: { worldX: player.x, worldZ: player.z, level: 0, runEnergy: Math.floor(energy / 100), hp, maxHp: 99 },
                nearbyNpcs: loops.map(l => ({ id: l.id, index: l.index, x: l.loop[l.k]!.x, z: l.loop[l.k]!.z, tileX: l.loop[l.k]!.x, tileZ: l.loop[l.k]!.z })),
                nearbyLocs: o.doorShut ? [{ id: 3776, x: STOREROOM_DOOR.x, z: STOREROOM_DOOR.z, options: ['Open'], optionsWithIndex: [{ text: 'Open', opIndex: 1 }] }] : [],
                dialog: { isOpen: dialog, options: [] },
            }),
            getInventory: () => [
                ...(goutweed ? [{ id: GOUTWEED_ID, count: goutweed, slot: 0 }] : []),
                ...food.map((id, i) => ({ id, count: 1, slot: 1 + i })),
            ],
            sendInteractLoc: async (x: number, z: number) => { op = { x, z }; return { success: true }; },
        },
        direct: async (a: any) => {
            if (a.type === 'walkTo') target = { t: { x: a.x, z: a.z }, run: a.running !== false };
            if (a.type === 'clickDialogOption') dialog = false;
            if (a.type === 'useInventoryItem' && tick >= eatReadyAt) {
                const id = food.splice(a.slot - 1, 1)[0];
                if (id !== undefined) { hp = Math.min(99, hp + heals[id]!); eatReadyAt = tick + 3; }
            }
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
        const crateOp = op;
        op = null;
        if (crateOp && !dialog) {
            // Player.ts processInteraction: move up to 2 tiles (running) toward an adjacent crate tile, then interact on arrival.
            const adjTiles = GOUTWEED_CRATE_TARGETS
                .filter(ct => ct.crate.x === crateOp.x && ct.crate.z === crateOp.z)
                .map(ct => ct.tile);
            const bestAdj = adjTiles.sort((a, b) =>
                (Math.abs(a.x - player.x) + Math.abs(a.z - player.z)) - (Math.abs(b.x - player.x) + Math.abs(b.z - player.z)),
            )[0];
            if (bestAdj && (player.x !== bestAdj.x || player.z !== bestAdj.z)) {
                const run = energy >= 100;
                const before = player;
                player = route(player, bestAdj, run ? 2 : 1);
                const moved = Math.max(Math.abs(player.x - before.x), Math.abs(player.z - before.z));
                energy = moved >= 2 ? Math.max(0, energy - 67) : Math.min(10000, energy + 24);
            }
            if (bestAdj && player.x === bestAdj.x && player.z === bestAdj.z && tick > immuneUntil) {
                goutweed++; dialog = true; immuneUntil = tick + 5; teleportAt = tick + 4; target = null;
                hp -= roll();
                hpMin = Math.min(hpMin, hp);
            }
        } else if (target && !dialog) {
            const run = target.run && energy >= 100;
            const before = player;
            player = route(player, target.t, run ? 2 : 1);
            const moved = Math.max(Math.abs(player.x - before.x), Math.abs(player.z - before.z));
            energy = moved >= 2 ? Math.max(0, energy - 67) : Math.min(10000, energy + 24);
            if (player.x === target.t.x && player.z === target.t.z) target = null;
        } else energy = Math.min(10000, energy + 24);
        for (const cb of [...listeners]) cb();
    };
    return { s, step, hits: () => hits, goutweed: () => goutweed, hpMin: () => hpMin, hp: () => hp, food: () => food.length };
}

test('runGoutweedCrate fills the pack in a storeroom that follows the server rules, with no patrol knock-out', async () => {
    for (const seed of [1, 2]) {
        const w = storeroom(seed);
        const stopTimer = startTickPump(w.step);
        try {
            const r = await runGoutweedCrate(w.s, { want: 6, canStep: realStep, maxTicks: 400, log: () => {} });
            expect(r.end).toBe('want');
            expect(w.goutweed()).toBe(6);
            expect(w.hits()).toBe(0);
            expect(r.patrolHits).toBe(0);
            // Each goutweed: the take, the knock-out and the walk back of about 15-25 ticks.
            expect(r.ticks / 6).toBeLessThan(32);
        } finally { stopTimer(); }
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

    const fake = (o: { at: Tile & { level: number }; inv: { id: number; count: number }[]; bank: { id: number; count: number }[]; hp?: number }) => {
        let tick = 0;
        let at = { ...o.at };
        const hp = o.hp ?? 99;
        const inv = o.inv.map((i, slot) => ({ ...i, slot }));
        let dialog: { isOpen: boolean; isWaiting: boolean; options: { index: number; text: string }[] } | null = null;
        const calls: string[] = [];
        const listeners = new Set<() => void>();
        const s: any = {
            tick: () => tick,
            onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
            ended: new Promise(() => {}),
            sdk: {
                getState: () => ({ player: { worldX: at.x, worldZ: at.z, level: at.level, hp, maxHp: 99, runEnergy: 100 }, nearbyNpcs: [], nearbyLocs: [] }),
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
        const stopTimer = startTickPump(() => { tick++; for (const cb of [...listeners]) cb(); });
        const deps: GoutweedTripDeps = {
            openBank: async () => { calls.push('bank'); },
            withdraw: async items => { calls.push(`withdraw ${items.map(i => `${i.id}x${i.amount}`).join(',')}`); for (const i of items) inv.push({ ...i, count: i.amount, slot: inv.length }); },
            leaveBank: async () => { calls.push('close'); },
            walk: async (to, label) => { calls.push(`walk ${label}`); at = { x: to.x, z: to.z, level: to.level }; },
            teleport: async spell => { calls.push(`teleport ${spell}`); at = spell === 'falador' ? { x: 2965, z: 3378, level: 0 } : { x: 2890, z: 3679, level: 0 }; return true; },
        };
        return { s, deps, calls, done: stopTimer };
    };

    test('a bank with too few laws stops the trip before the teleport', async () => {
        const f = fake({ at: { x: 2946, z: 3368, level: 0 }, inv: [], bank: [{ id: 563, count: 2 }, { id: 554, count: 50 }, { id: 556, count: 50 }, { id: 555, count: 50 }, { id: 385, count: 10 }] });
        try {
            await expect(runGoutweedTrip(f.s, f.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {} })).rejects.toThrow(/too few runes \(563x3\)/);
            expect(f.calls).toEqual(['bank', 'close']);
        } finally { f.done(); }
    });

    test('the bank trip takes the food of the HP budget, and refuses with too little', async () => {
        const runes = [{ id: 563, count: 9 }, { id: 554, count: 50 }, { id: 556, count: 50 }, { id: 555, count: 50 }];
        const bank = { x: 2946, z: 3368, level: 0 };
        const low = fake({ at: { x: 2946, z: 3368, level: 0 }, hp: 25, inv: [], bank: [...runes, { id: 333, count: 2 }] });
        try {
            await expect(runGoutweedTrip(low.s, low.deps, { bank, stop: () => false, log: () => {} })).rejects.toThrow(/bank food first/);
            expect(low.calls).toEqual(['bank', 'close']);
        } finally { low.done(); }
        const fed = fake({ at: { x: 2946, z: 3368, level: 0 }, hp: 31, inv: [], bank: [...runes, { id: 329, count: 50 }] });
        try {
            await runGoutweedTrip(fed.s, fed.deps, { bank, stop: () => true, log: () => {} }).catch(() => {});
            // 28 slots less 4 rune slots: 24 takes need goutweedHealNeed(31, 24) = 80 HP, 9 salmon.
            expect(fed.calls[1]).toBe(`withdraw 563x3,554x2,556x3,555x1,329x${Math.ceil(goutweedHealNeed(31, 24) / 9)}`);
        } finally { fed.done(); }
    });

    test('goutweed in the bank rides with the next trip to Sanfew', async () => {
        // Live HaggisIron: the Lundail step banked 19 goutweed of a stopped trip (DEPOSIT_RECEIPT itemId 3261).
        const runes = [{ id: 563, count: 9 }, { id: 554, count: 50 }, { id: 556, count: 50 }, { id: 555, count: 50 }];
        const f = fake({ at: { x: 2946, z: 3368, level: 0 }, hp: 99, inv: [], bank: [...runes, { id: 329, count: 50 }, { id: GOUTWEED_ID, count: 19 }] });
        try {
            await runGoutweedTrip(f.s, f.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => true, log: () => {} }).catch(() => {});
            // 24 slots: 19 banked goutweed and 5 takes, which need no food from HP 99.
            expect(f.calls[1]).toBe(`withdraw 563x3,554x2,556x3,555x1,${GOUTWEED_ID}x19`);
        } finally { f.done(); }
        // At HP 25 with no food the banked goutweed still goes.
        const low = fake({ at: { x: 2946, z: 3368, level: 0 }, hp: 25, inv: [], bank: [...runes, { id: GOUTWEED_ID, count: 19 }] });
        try {
            await runGoutweedTrip(low.s, low.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => true, log: () => {} }).catch(() => {});
            expect(low.calls[1]).toBe(`withdraw 563x3,554x2,556x3,555x1,${GOUTWEED_ID}x19`);
        } finally { low.done(); }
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

    test('banked goutweed that fills the pack goes to Sanfew with no visit to the crate', async () => {
        const f = fake({ at: { x: 2946, z: 3368, level: 0 }, inv: [], bank: [{ id: GOUTWEED_ID, count: 25 }, { id: 563, count: 40 }, { id: 554, count: 50 }, { id: 556, count: 90 }, { id: 555, count: 50 }, { id: 385, count: 10 }] });
        try {
            const r = await runGoutweedTrip(f.s, f.deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {} });
            expect(r.herbs).toBeGreaterThanOrEqual(24);
            expect(f.calls).not.toContain('teleport trollheim');
            expect(f.calls).toContain('teleport falador');
        } finally { f.done(); }
    });

    test('a Falador teleport that the knock-out dropped is cast again, and the trip stops after 3 lost casts', async () => {
        const start = { at: { x: 2865, z: 3800, level: 0 }, inv: [{ id: GOUTWEED_ID, count: 25 }], bank: [] };
        for (const lost of [1, 3]) {
            const f = fake(start);
            let casts = 0;
            const teleport = f.deps.teleport;
            const trip = runGoutweedTrip(f.s, { ...f.deps, teleport: async spell => (++casts > lost ? teleport(spell) : false) },
                { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {} });
            try {
                if (lost < 3) expect((await trip).herbs).toBe(25);
                else await expect(trip).rejects.toThrow('the Falador teleport did not move the player');
                expect(casts).toBe(Math.min(3, lost + 1));
            } finally { f.done(); }
        }
    });

    test('return Falador Teleport withdraws 0 extra slots and teleports back after Sanfew only when bank covers remaining trips + supply reserve', async () => {
        expect(GOUTWEED_TRIP_XP).toBe(21_600);
        expect(goutweedTripsRemaining(358_863)).toBe(17);
        // The live runs from Herblore 87 made 21 and 23 trips, and the order pays 30.
        expect(goutweedTripsRemaining(553_495)).toBe(26);
        const base = goutweedTripRunes(undefined);
        const fullBank = [{ id: 563, count: 142 }, { id: 554, count: 78 }, { id: 556, count: 234 }, { id: 555, count: 78 }];
        // With 20-law return reserve (secondary + Watchtower teleports): at 30 trips needs 4 + 3*29 + 20 = 111 <= 142.
        expect(goutweedReturnFaladorRunes(undefined, fullBank, base, () => 0, 30)).toEqual([{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }]);
        expect(goutweedReturnFaladorRunes(1381, fullBank, goutweedTripRunes(1381), () => 0, 30)).toEqual([{ id: 563, amount: 1 }, { id: 555, amount: 1 }]);
        // Regression (MoreHaggis s7/s8 50732493264): old 100-law / 132-air bank at 26 trips skips return teleports cleanly;
        // 106 laws at 30 trips (106 - 4 = 102 < 3*29 + 20 = 107) also skips return teleports to protect supply laws.
        const oldS7Bank = [{ id: 563, count: 100 }, { id: 554, count: 70 }, { id: 556, count: 132 }, { id: 555, count: 44 }];
        expect(goutweedReturnFaladorRunes(undefined, oldS7Bank, base, () => 0, 26)).toEqual([]);
        expect(goutweedReturnFaladorRunes(undefined, [{ id: 563, count: 106 }, { id: 554, count: 78 }, { id: 556, count: 234 }, { id: 555, count: 78 }], base, () => 0, 30)).toEqual([]);
        const tightAirBank = [{ id: 563, count: 142 }, { id: 554, count: 78 }, { id: 556, count: 130 }, { id: 555, count: 78 }];
        expect(goutweedReturnFaladorRunes(undefined, tightAirBank, base, () => 0, 26)).toEqual([]);
        expect(hasFaladorTeleportRunes(undefined, id => (id === 563 ? 1 : id === 556 ? 3 : id === 555 ? 1 : 0))).toBe(true);
        expect(hasFaladorTeleportRunes(undefined, id => (id === 563 ? 1 : id === 556 ? 2 : id === 555 ? 1 : 0))).toBe(false);

        const bank = { x: 2946, z: 3368, level: 0 };
        const f = fake({ at: bank, hp: 99, inv: [], bank: [...fullBank, { id: 329, count: 50 }, { id: GOUTWEED_ID, count: 19 }] });
        try {
            await runGoutweedTrip(f.s, f.deps, { bank, stop: () => true, log: () => {}, tripsLeft: 10 }).catch(() => {});
            expect(f.calls[1]).toBe(`withdraw 563x4,554x2,556x6,555x2,${GOUTWEED_ID}x19`);
        } finally { f.done(); }

        const ret = fake({
            at: { x: 2865, z: 3800, level: 0 },
            inv: [{ id: GOUTWEED_ID, count: 5 }, { id: 563, count: 1 }, { id: 556, count: 3 }, { id: 555, count: 1 }],
            bank: [],
        });
        try {
            const r = await runGoutweedTrip(ret.s, ret.deps, { bank, stop: () => false, log: () => {}, tripsLeft: 5 });
            expect(r.goutweed).toBe(5);
            expect(r.herbs).toBe(5);
            expect(ret.calls.filter(c => c === 'teleport falador').length).toBe(2);
            expect(ret.calls.at(-1)).toBe('teleport falador');
        } finally { ret.done(); }
    });

    test('goutweedTripWant caps short final trips conservatively and goutweedSupplyFaladorRunes protects forward trips', async () => {
        expect(goutweedTripWant(17_841, 0)).toBeUndefined();
        expect(goutweedTripWant(11_500, 0)).toBeUndefined();
        expect(goutweedTripWant(10_000, 0)).toBe(22);
        expect(goutweedTripWant(5_000, 0)).toBe(13);
        expect(goutweedTripWant(2_000, 0)).toBe(8);
        expect(goutweedTripWant(18_000, 12_000)).toBe(14);
        // Supply Falador teleports allow 5 Jatix casts at full Lundail stock (142 laws, 234 air, 78 water) and refuse tight banks.
        const full = { 563: 142, 556: 234, 555: 78 };
        expect(goutweedSupplyFaladorRunes(undefined, full, 360_000, 5)).toEqual([{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 555, amount: 1 }]);
        expect(goutweedSupplyFaladorRunes(1381, full, 360_000, 5)).toEqual([{ id: 563, amount: 1 }, { id: 555, amount: 1 }]);
        expect(goutweedSupplyFaladorRunes(undefined, { 563: 57, 556: 234, 555: 78 }, 360_000, 1)).toEqual([]);
        expect(goutweedSupplyFaladorRunes(undefined, { 563: 142, 556: 60, 555: 78 }, 360_000, 1)).toEqual([]);
        // Short final trip (want=6) sizes food for 6 takes instead of failing the 10-take full-pack floor.
        const bank = { x: 2946, z: 3368, level: 0 };
        const shortTrip = fake({ at: bank, hp: 38, inv: [], bank: [{ id: 563, count: 20 }, { id: 554, count: 20 }, { id: 556, count: 30 }, { id: 555, count: 20 }, { id: 329, count: 2 }] });
        try {
            await runGoutweedTrip(shortTrip.s, shortTrip.deps, { bank, stop: () => true, log: () => {}, want: 6 }).catch(() => {});
            expect(shortTrip.calls[1]).toBe('withdraw 563x3,554x2,556x3,555x1,329x1');
        } finally { shortTrip.done(); }
    });

    test('bounded rune replenishment plans magic_guild top-ups on low-yield shortfall and retries cleanly', async () => {
        // Low-yield shortfall at Herblore 98 (~30k XP left): 2 trips + 1 cushion = 3 trips -> 11 laws, 6 fires, 15 airs, 5 waters.
        const shortBank = [{ id: 995, count: 10_000 }, { id: 563, count: 1 }, { id: 554, count: 20 }, { id: 556, count: 2 }, { id: 555, count: 5 }];
        const plan = goutweedReplenishPlan(shortBank, 30_000);
        expect(plan.trips).toBe(3);
        expect(plan.affordable).toBe(true);
        expect(plan.lines.map(l => [l.id, l.target, l.short])).toEqual([[563, 11, 10], [556, 15, 13]]);
        // Caps replenishment at 10 trips even for large remaining XP (e.g., Herblore 87 restart).
        const capped = goutweedReplenishPlan([{ id: 995, count: 25_000 }], 580_000);
        expect(capped.trips).toBe(10);
        expect(capped.affordable).toBe(true);
        expect(capped.lines.find(l => l.id === 563)?.target).toBe(32);
        // Scales down cleanly when bank coins cover fewer than maxTrips (e.g., s8 with 2,836 gp and 60k XP left).
        const s8Tail = goutweedReplenishPlan([{ id: 995, count: 2_836 }, { id: 563, count: 2 }, { id: 554, count: 19 }, { id: 556, count: 108 }, { id: 555, count: 39 }], 60_000);
        expect(s8Tail.affordable).toBe(true);
        expect(s8Tail.trips).toBe(4);
        expect(s8Tail.lines.map(l => [l.id, l.target, l.short])).toEqual([[563, 14, 12]]);
        const lowCoins = goutweedReplenishPlan([{ id: 995, count: 400 }, { id: 563, count: 1 }, { id: 554, count: 20 }, { id: 556, count: 50 }, { id: 555, count: 20 }], 50_000);
        expect(lowCoins.affordable).toBe(true);
        expect(lowCoins.trips).toBe(1);
        expect(lowCoins.lines.map(l => [l.id, l.target, l.short])).toEqual([[563, 5, 4]]);
        // Unaffordable when bank lacks coins even for 1 trip.
        expect(goutweedReplenishPlan([{ id: 995, count: 100 }], 16_000).affordable).toBe(false);

        // runGoutweedTrip invokes deps.replenishRunes on shortfall, re-opens bank, and continues when topped up.
        const bankTile = { x: 2946, z: 3368, level: 0 };
        const bankStock = [{ id: 563, count: 1 }, { id: 554, count: 20 }, { id: 556, count: 1 }, { id: 555, count: 10 }, { id: GOUTWEED_ID, count: 5 }];
        const f = fake({ at: bankTile, hp: 99, inv: [], bank: bankStock });
        let restocks = 0;
        const depsWithReplenish: GoutweedTripDeps = {
            ...f.deps,
            replenishRunes: async (missing) => {
                restocks++;
                expect(missing.map(m => m.id)).toEqual([563, 556]);
                bankStock[0]!.count = 15;
                bankStock[2]!.count = 20;
                return true;
            },
        };
        try {
            await runGoutweedTrip(f.s, depsWithReplenish, { bank: bankTile, stop: () => true, log: () => {}, tripsLeft: 2 }).catch(() => {});
            expect(restocks).toBe(1);
            expect(f.calls.filter(c => c.startsWith('withdraw '))[0]).toBe(`withdraw 563x3,554x2,556x3,555x1,${GOUTWEED_ID}x5`);
        } finally { f.done(); }

        // When replenishRunes declines (e.g., cap reached or no coins), fails with the original shortfall error.
        const fFail = fake({ at: bankTile, hp: 99, inv: [], bank: [{ id: 563, count: 1 }, { id: 554, count: 20 }, { id: 556, count: 1 }, { id: 555, count: 10 }] });
        try {
            await expect(runGoutweedTrip(fFail.s, { ...fFail.deps, replenishRunes: async () => false }, { bank: bankTile, stop: () => false, log: () => {} }))
                .rejects.toThrow(/too few runes \(563x3,556x3\)/);
        } finally { fFail.done(); }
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

describe('goutweed HP budget', () => {
    test('the heal need covers the mean knock-outs, two deviations and MIN_TAKE_HP left', () => {
        expect(MIN_TAKE_HP).toBe(19);
        // Live HaggisIron trip 1: 23 takes from HP 99 (it lost 71).
        expect(goutweedHealNeed(99, 23)).toBe(9);
        // Live trip 2 started at HP 31 with no heal.
        expect(goutweedHealNeed(31, 23)).toBe(77);
        expect(goutweedHealNeed(99, 5)).toBe(0);
    });

    test('the food withdraw takes the best heal first and keeps to its slots', () => {
        const bank = [{ id: 333, count: 100 }, { id: 385, count: 2 }, { id: 329, count: 3 }];
        expect(goutweedFoodWithdraw(77, bank, 12)).toEqual([{ id: 385, amount: 2 }, { id: 329, amount: 3 }, { id: 333, amount: 2 }]);
        expect(goutweedFoodWithdraw(77, [{ id: 333, count: 100 }], 5)).toEqual([{ id: 333, amount: 5 }]);
        expect(goutweedFoodWithdraw(0, bank, 12)).toEqual([]);
    });

    test('a food is eaten when its whole heal fits, or below MIN_TAKE_HP', () => {
        const pack = [{ id: GOUTWEED_ID, slot: 0 }, { id: 385, slot: 1 }, { id: 333, slot: 2 }];
        expect(goutweedEatChoice(79, 99, pack)?.id).toBe(385);
        expect(goutweedEatChoice(90, 99, pack)?.id).toBe(333);
        expect(goutweedEatChoice(95, 99, pack)).toBeUndefined();
        expect(goutweedEatChoice(15, 20, [{ id: 385, slot: 1 }])?.id).toBe(385);
        expect(goutweedEatChoice(50, 99, [{ id: GOUTWEED_ID, slot: 0 }])).toBeUndefined();
    });

    test('from HP 31 with the food of the budget, the crate loop keeps HP at or above 13 and eats on the walk', async () => {
        for (const seed of [1, 2, 3]) {
            const food = goutweedFoodWithdraw(goutweedHealNeed(31, 12), [{ id: 385, count: 2 }, { id: 333, count: 50 }], 6);
            const w = storeroom(seed, { hp: 31, food: food.map(f => ({ id: f.id, count: f.amount })) });
            const stopTimer = startTickPump(w.step);
            try {
                const r = await runGoutweedCrate(w.s, { want: 12, canStep: realStep, maxTicks: 700, log: () => {} });
                expect(r.end).toBe('want');
                expect(w.hpMin()).toBeGreaterThanOrEqual(MIN_TAKE_HP - KNOCKOUT_MAX_HIT);
                expect(r.eats).toBeGreaterThan(0);
            } finally { stopTimer(); }
        }
    });

    test('with no food, the crate loop stops taking below MIN_TAKE_HP', async () => {
        const w = storeroom(4, { hp: 30 });
        const stopTimer = startTickPump(w.step);
        try {
            const r = await runGoutweedCrate(w.s, { want: 20, canStep: realStep, maxTicks: 700, log: () => {} });
            expect(r.end).toBe('hp');
            expect(w.hp()).toBeLessThan(MIN_TAKE_HP);
            expect(w.hpMin()).toBeGreaterThanOrEqual(MIN_TAKE_HP - KNOCKOUT_MAX_HIT);
        } finally { stopTimer(); }
    });
});

test('on the door tile with the door shut, the crate loop walks on to the crate (live HaggisIron stood 287 ticks)', async () => {
    for (const seed of [1, 2, 3]) {
        const w = storeroom(seed, { start: { ...STOREROOM_DOOR }, doorShut: true });
        const lines: string[] = [];
        const stopTimer = startTickPump(w.step);
        try {
            const r = await runGoutweedCrate(w.s, { want: 1, canStep: realStep, maxTicks: 200, log: l => lines.push(l) });
            expect(r.end).toBe('want');
            expect(w.goutweed()).toBe(1);
            expect(lines.some(l => /"reason":"(no-plan|stuck)"/.test(l))).toBe(false);
        } finally { stopTimer(); }
    }
});

test('with no walk to the crate or the door, the crate loop prints its wait and ends stuck for Sanfew', async () => {
    const w = storeroom(1);
    const lines: string[] = [];
    const stopTimer = startTickPump(w.step);
    try {
        const r = await runGoutweedCrate(w.s, { want: 5, canStep: () => false, maxTicks: 200, log: l => lines.push(l) });
        expect(r.end).toBe('stuck');
        expect(r.ticks).toBeLessThanOrEqual(GOUTWEED_NO_PLAN_TICKS + 2);
        expect(lines.some(l => l.startsWith('GOUTWEED_WAIT') && l.includes('"reason":"no-plan"'))).toBe(true);
        expect(lines.some(l => l.startsWith('GOUTWEED_WAIT') && l.includes('"reason":"stuck"'))).toBe(true);
    } finally { stopTimer(); }
});

test('createGoutweedDeps closes open bank synchronously before Trollheim teleport (Rev 289 ModalState.SIDE)', async () => {
    const { createGoutweedDeps } = await import('../src/bank-artisan/herblore-druids');
    let tick = 10;
    let bankOpen = true;
    let pos = { worldX: 2615, worldZ: 3332, level: 0 };
    const ops: string[] = [];
    const cbs = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        for (const cb of cbs) cb();
    }, 1);
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { cbs.add(cb); return () => cbs.delete(cb); },
        client: {
            writeOpcode: (op: number) => {
                if (op === 234) {
                    ops.push('moveClose');
                    bankOpen = false;
                }
            },
            out: { p1: () => {}, p2: () => {} },
            flush: () => {},
        },
        sdk: {
            getState: () => ({ tick, player: pos, bank: { isOpen: bankOpen, items: [] }, interface: { isOpen: bankOpen } }),
        },
        direct: async (a: any) => {
            ops.push(a.type);
            if (a.type === 'clickComponent') {
                // Rev 289 isComponentVisible rejects magic tab IfButton while bank ModalState.SIDE is open.
                if (!bankOpen) pos = { worldX: 2888, worldZ: 3674, level: 0 };
            }
            return { success: true };
        },
    };
    try {
        const deps = createGoutweedDeps(s, () => false);
        await deps.leaveBank();
        const moved = await deps.teleport('trollheim');
        expect(moved).toBe(true);
        expect(ops).toEqual(['moveClose', 'clickComponent']);
    } finally {
        clearInterval(timer);
    }
});

test('multi-crate goals and pre-click targets cut walk ticks vs single CRATE_TILE and respect sleeping guard', () => {
    const blocked = new Set([SLEEPING_GUARD.x * 65536 + SLEEPING_GUARD.z]);
    const canStep = withBlocked(realStep, blocked);
    const single = planCrateWalk({ from: KNOCKOUT_TILE, goal: CRATE_TILE, guards: [], canStep, step: 2, noVia: blocked })!;
    const multi = planCrateWalk({
        from: KNOCKOUT_TILE,
        goals: GOUTWEED_PRECLICK_TARGETS.map(t => t.tile),
        guards: [],
        canStep,
        step: 2,
        noVia: blocked,
    })!;
    expect(multi.ticks).toBeLessThan(single.ticks);
    // East crate target (2858,10074) maps to east crate (2857,10074); pre-click tiles only activate when running is allowed.
    expect(goutweedCrateTargetAt({ x: 2858, z: 10074 }, false)?.crate).toEqual(GOUTWEED_CRATE_EAST);
    expect(goutweedCrateTargetAt({ x: 2855, z: 10076 }, false)).toBeUndefined();
    expect(goutweedCrateTargetAt({ x: 2855, z: 10076 }, true)?.crate).toEqual(GOUTWEED_CRATE);
    // Outbound Varrock teleport runes protect forward trips + return teleport law reserve.
    expect(goutweedSupplyVarrockRunes(undefined, { 563: 142, 556: 234, 554: 78 }, 360_000, 1))
        .toEqual([{ id: 563, amount: 1 }, { id: 556, amount: 3 }, { id: 554, amount: 1 }]);
    expect(goutweedSupplyVarrockRunes(undefined, { 563: 58, 556: 234, 554: 78 }, 360_000, 1)).toEqual([]);
});

test('runGoutweedTrip skips Sanfew trailing dialog pages before casting return Falador Teleport', async () => {
    let tick = 0;
    let at = { x: 2865, z: 3800, level: 0 };
    const inv = [{ id: GOUTWEED_ID, count: 5, slot: 0 }, { id: 563, count: 1, slot: 1 }, { id: 556, count: 3, slot: 2 }, { id: 555, count: 1, slot: 3 }];
    let dialog: { isOpen: boolean; isWaiting: boolean; options: { index: number; text: string }[] } | null = null;
    const calls: string[] = [];
    const listeners = new Set<() => void>();
    const s: any = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        ended: new Promise(() => {}),
        sdk: {
            getState: () => ({ player: { worldX: at.x, worldZ: at.z, level: at.level, hp: 99, maxHp: 99, runEnergy: 100 }, nearbyNpcs: [], nearbyLocs: [] }),
            getInventory: () => inv.filter(i => i.count > 0),
            getEquipment: () => [],
            getBankItems: () => [],
            getDialog: () => dialog,
            sendClickDialog: async (i: number) => {
                calls.push(`dialog:${i}`);
                if (i === 1) {
                    inv[0]!.count = 0;
                    for (let k = 0; k < 5; k++) inv.push({ id: 207, count: 1, slot: inv.length });
                    dialog = { isOpen: true, isWaiting: false, options: [] };
                } else {
                    dialog = null;
                }
                return { success: true };
            },
            sendInteractLoc: async () => ({ success: true }),
        },
        direct: async (a: any) => {
            calls.push(`direct:${a.type}`);
            if (a.type === 'walkTo') dialog = null;
            return { success: true };
        },
        bot: {
            talkTo: async () => {
                calls.push('talk');
                dialog = { isOpen: true, isWaiting: false, options: [{ index: 1, text: 'I have some more goutweed for you.' }] };
                return { success: true };
            },
        },
    };
    const stopTimer = startTickPump(() => { tick++; for (const cb of [...listeners]) cb(); });
    const deps: GoutweedTripDeps = {
        openBank: async () => {},
        withdraw: async () => {},
        leaveBank: async () => {},
        walk: async to => { at = { ...to }; },
        teleport: async spell => { calls.push(`tele:${spell}`); at = { x: 2965, z: 3378, level: 0 }; return true; },
    };
    try {
        const r = await runGoutweedTrip(s, deps, { bank: { x: 2946, z: 3368, level: 0 }, stop: () => false, log: () => {}, tripsLeft: 5 });
        expect(r.herbs).toBe(5);
        // Exactly one dialog click (the swap choice), then same-tick walkTo clears trailing chat before Falador Teleport.
        expect(calls).toEqual(['tele:falador', 'talk', 'dialog:1', 'direct:walkTo', 'tele:falador']);
    } finally {
        stopTimer();
    }
});
