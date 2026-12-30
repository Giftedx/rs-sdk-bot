import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { assessQuestReadiness, resolveQuestScript } from '../src/quest/modes';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';
import { questDefinitions } from '../../core/src/quest-status';
import { acquireExperiment, castleStairs, clickPastDoor, createExperimentTracker, crossCastleFront, crossLibraries, crossNorthSouthDoors, EXPERIMENT_SPOTS, GARDEN_ENTRY_DOORS, inExperimentCavern, inFenkMausoleum, leaveExperimentCavernIO, parted, type FrontDoorsIO, type WallDoor } from '../src/quest/fenk';
import { fenkRuneHolds, stageOnCastleSide, wornKitPlan } from '../src/quest/sweep';
import { stageQuestTeleRunes } from '../src/quest/sweep-plan';
import { freeExperiment, mausoleumKeyAfter } from '../src/quest/fenk';

test('future quest exits and row reserves protect each conductor rune without double counting laws', () => {
    const env = { QUEST_CHAIN_NEXT: 'zanaris,regicide', WALK_RESERVE_COUNTS: 'lawrune:2,airrune:1,firerune:4,earthrune:3' };
    expect(Object.fromEntries(fenkRuneHolds(51, env))).toEqual({ 563: 8, 556: 7, 557: 4, 554: 4 });
    expect(Object.fromEntries(fenkRuneHolds(31, env))).toEqual({ 563: 3, 556: 4, 557: 4, 554: 4 });
});

test('the same tile can hold an earned key after an old key disappears, subject to session ownership', () => {
    const item = { id: 4184, x: 3530, z: 9966 };
    const observe = mausoleumKeyAfter([item]);
    expect(observe([item, { ...item }], () => true)).toBeUndefined();
    expect(observe([], () => true)).toBeUndefined();
    expect(observe([item], () => false)).toBeUndefined();
    expect(observe([item], () => true)).toEqual(item);
});

test('conductor stages complete casts only from free stock, preserving pickups and the 50-coin brain', () => {
    const kit = (magic: number, laws: number, reserve = new Map<number, number>(), occupied = 0) => {
        const base = new Map([[2355, 1], [995, 50]]);
        const bank = [{ id: 563, count: 2 }, { id: 556, count: 6 }, { id: 557, count: 1 }, { id: 554, count: 1 }];
        stageQuestTeleRunes('fenk', magic, laws, 50, base, new Map([[379, 4]]),
            { bank, reserve, pack: Array.from({length: occupied}, () => ({ id: 379, count: 1 })) });
        return [...base].filter(([id]) => id !== 2355 && id !== 995).sort(([a], [b]) => a - b);
    };
    expect(kit(31, 2)).toEqual([[554, 1], [556, 6], [557, 1], [563, 2]]);
    expect(kit(31, 1)).toEqual([[556, 3], [557, 1], [563, 1]]);
    expect(kit(25, 2)).toEqual([[554, 1], [556, 3], [563, 1]]);
    expect(kit(24, 2)).toEqual([]);
    expect(kit(31, 0)).toEqual([]);
    expect(kit(31, 2, new Map([[556, 4]]))).toEqual([]);
    expect(kit(31, 2, new Map([[557, 1]]))).toEqual(kit(25, 2));
    expect(kit(31, 2, new Map([[554, 1]]))).toEqual(kit(31, 1));
    expect(kit(31, 2, new Map([[563, 1]]))).toEqual(kit(31, 1));
    expect(kit(31, 2, new Map(), 16)).toEqual([]);
});

test('experiments reject disputed, damaged and unreachable targets and prefer observed full HP', () => {
    const n = { id: 1676, index: 10, distance: 4, hp: 51, maxHp: 51, inCombat: false, targetIndex: -1, lastCombatTick: null };
    const unknown = { ...n, index: 9, distance: 1, hp: null, maxHp: null };
    expect(freeExperiment([unknown, n], [], [])).toBe(n);
    expect(freeExperiment([unknown], [], [])).toBe(unknown);
    for (const delta of [{ id: 1677 }, { reachable: false }, { inCombat: true }, { targetIndex: 32772 }, { hp: 47 }, { hp: 0 }, { lastCombatTick: 20 }]) {
        expect(freeExperiment([{ ...n, ...delta }], [], [])).toBeUndefined();
    }
    expect(freeExperiment([n], [{ combatTargetType: 'npc', combatTargetIndex: 10 }], [])).toBeUndefined();
    expect(freeExperiment([n], [], [{ sourceType: 'other_player', targetType: 'npc', targetIndex: 10 }])).toBeUndefined();
});

test('only a complete load on the castle side can skip the outbound Paterdomus trip', () => {
    const p = { worldX: 3548, worldZ: 3534, level: 0 };
    const needs = new Map([[1794, 3], [2355, 1], [995, 50], [1733, 1], [1734, 5], [952, 1]]);
    const food = new Map([[379, 4]]);
    const pack = [...needs, ...food].map(([id, count]) => ({ id, count }));
    const amulet = { id: 552, count: 1 };
    const needsWithAmulet = wornKitPlan('fenk', needs, pack, [], []).need;
    const ready = (at = p, items = pack, missing = 0, quest = 'fenk') =>
        stageOnCastleSide(quest, at, needsWithAmulet, food, items, missing);
    expect(ready()).toBe(false);
    const full = [...pack, amulet];
    expect(stageOnCastleSide('fenk', null, needsWithAmulet, food, full, 0)).toBe(false);
    expect(ready(p, full)).toBe(true);
    for (const item of full) expect(ready(p, full.map(i => i === item ? { ...i, count: i.count - 1 } : i))).toBe(false);
    expect(ready(p, full, 1)).toBe(false);
    expect(ready(p, full, 0, 'hauntedmine')).toBe(false);
    expect(ready({ ...p, level: 1 }, full)).toBe(false);
    expect(ready({ ...p, worldZ: 9897 }, full)).toBe(false);
    expect(ready({ ...p, worldZ: 3400 }, full)).toBe(false);
    expect(stageOnCastleSide('fenk', p, wornKitPlan('fenk', needs, pack, [], [amulet]).need, food, pack, 0)).toBe(true);
});

test('the east library door is out of scan range from the marble bookcase until the gallery crossing', async () => {
    let x = 3542, z = 3557;
    const path: string[] = [];
    await crossLibraries({
        async openDoor(_, dx, dz) {
            expect(Math.max(Math.abs(x - dx), Math.abs(z - dz))).toBeLessThanOrEqual(15);
            path.push(`open ${dx},${dz}`);
        },
        async dash(_, dx, dz) {
            x = dx; z = dz;
            path.push(`walk ${x},${z}`);
        },
    });
    expect(path).toEqual(['open 3539,3554', 'walk 3555,3549', 'open 3558,3554']);
});

test('both castle stairs cross each closed door in order and come back through the lab passage', async () => {
    for (const east of [false, true]) {
        const path: string[] = [];
        let level = 0;
        const io = {
            async openDoor(_: string, x: number, z: number) { path.push(`${level}:${x},${z}`); },
            async climb(l: { id: number; x: number; z: number }, to: number) {
                path.push(`${level}:${l.x},${l.z}#${l.id}`);
                level = to;
            },
        };
        await castleStairs(io, true, east);
        await castleStairs(io, false, east);
        expect(path).toEqual(east ? [
            '0:3548,3551', '0:3552,3555', '0:3557,3555', '0:3559,3551#5206', '1:3558,3554',
            '1:3558,3554', '1:3559,3552#5207', '0:3557,3555', '0:3552,3555', '0:3548,3551',
        ] : [
            '0:3548,3551', '0:3545,3555', '0:3540,3555', '0:3537,3551#5206', '1:3539,3554',
            '1:3539,3554', '1:3537,3552#5207', '0:3540,3555', '0:3545,3555', '0:3548,3551',
        ]);
    }
});

test('each click names the door that can shut on the way, and the bot opens it only from the other side', async () => {
    // Hosted run 52595307781 seed 7: the landing door shut 500 ticks after it opened, one step before the bot.
    for (const [east, landing, stairs] of [[false, 3539, 3540], [true, 3558, 3557]] as const) {
        const hall = east ? 3552 : 3545, doors: unknown[] = [], parts: WallDoor[] = [];
        const see = (past?: WallDoor) => { doors.push(past?.x); if (past) parts.push(past); };
        const io = { async openDoor(_l: string, _x: number, _z: number, past?: WallDoor) { see(past); }, async climb(_l: unknown, _to: number, past?: WallDoor) { see(past); } };
        await castleStairs(io, true, east);
        expect(doors.splice(0)).toEqual([undefined, 3548, hall, stairs, undefined]);
        await castleStairs(io, false, east);
        expect(doors.splice(0)).toEqual([undefined, landing, undefined, stairs, hall]);
        await castleStairs(io, false, east, false);
        expect(doors.splice(0)).toEqual([undefined, undefined, stairs, hall]);
        // The wall of each door, from its angle in the map: 0 west, 1 north, 2 east.
        const angles = new Map([...readFileSync('vendor/rs-sdk/server/content/maps/m55_55.jm2', 'utf8').matchAll(/^([01]) (\d+) (\d+): (?:1530|5183|5172) 0(?: ([0-3]))?\r?$/gm)]
            .map(m => [`${m[1]}:${3520 + Number(m[2])},${3520 + Number(m[3])}`, Number(m[4] ?? 0)]));
        for (const d of parts) {
            const angle = angles.get(`${d.x === landing ? 1 : 0}:${d.x},${d.z}`)!;
            const walls: [WallDoor['axis'], number][] = [['x', d.x - 0.5], ['z', d.z + 0.5], ['x', d.x + 0.5]];
            expect([d.axis, d.wall]).toEqual(walls[angle]!);
        }
    }
    // Hosted run 52652555263 seed 9: the stairwell door shut with the bot west of it, and the hall door had no route.
    const stairwell: WallDoor = { x: 3540, z: 3555, axis: 'x', wall: 3539.5 };
    expect([3538, 3539, 3540, 3541].map(x => parted(stairwell, { x, z: 3555 }, { x: 3545, z: 3555 }))).toEqual([true, true, false, false]);
});

const title = 'Creature of Fenkenstrain';
const entry = QUEST_RESUME.fenk!;

test('Fenkenstrain resolves the transmitted journal and requires both quests and the whole kit', () => {
    expect(questDefinitions().find(d => d.key === entry.key)?.name).toBe(title);
    expect(resolveQuestScript(title)).toBe('scripts/generated/quest-fenk.ts');
    const kit = { 552: 1, 952: 1, 995: 50, 1733: 1, 1734: 5, 1794: 3, 2355: 1 };
    const skills = { Crafting: 20, Thieving: 25 };
    const done = new Set(['The Restless Ghost', 'Priest in Peril']);
    expect(assessQuestReadiness('fenk', kit, done, skills).ready).toBe(true);
    expect(assessQuestReadiness('fenk', kit, new Set(), skills).blockers).toHaveLength(2);
    expect(assessQuestReadiness('fenk', kit, done, { Crafting: 19, Thieving: 24 }).blockers).toHaveLength(2);
    expect(assessQuestReadiness('fenk', { ...kit, 1794: 2, 552: 0 }, done, skills).missingItems).toEqual({ 1794: 1, 552: 1 });
});

test('Fenkenstrain reads all reachable journal checkpoints and skips spent materials', () => {
    for (const [stage, body] of [
        [0, 'I can start this quest by reading the signpost'],
        [1, 'I need to find these body parts for @dre@Fenkenstrain'],
        [2, 'I need to bring @dre@Fenkenstrain@dbl@ a @dre@needle@dbl@ and @dre@5 quantities'],
        [3, 'Fenkenstrain has ordered me to repair the lightning|conductor.'],
        [4, 'Fenkenstrain wants to talk to me.'],
        [5, 'me to go up the @dre@Tower@dbl@ to destroy it.'],
        [6, "I must find a way to stop Fenkenstrain's experiments."],
        [8, '@red@QUEST COMPLETE!'],
    ] as const) expect(entry.stage(body)).toBe(stage);
    expect(entry.stage('unknown')).toBeUndefined();
    expect(resumeStart(entry, title, 4)).toMatchObject({ kind: 'resume', spent: [952, 995, 1733, 1734, 1794, 2355] });
    expect(resumeStart(entry, title, 8).kind).toBe('refuse');
});

test('crossCastleFront reopens an entrance door that auto-closes mid-dash before crossing', async () => {
    // Reproduces s7 probe 50657511677 t792-793: door 3535 is shut, door 3543 is open when checked
    // from 3548,3535, then door 3543's 500-tick timer shuts it at z=3537 mid-dash to laboratory.
    let x = 3548, z = 3531;
    const shut = new Set<string>(['3548,3535']);
    let closeAt3537 = true;
    const events: string[] = [];
    const io: FrontDoorsIO = {
        z: () => z,
        near: (tx, tz, tol) => Math.max(Math.abs(x - tx), Math.abs(z - tz)) <= tol,
        shutAt: (dx, dz) => shut.has(`${dx},${dz}`),
        async openDoor(label, dx, dz, interrupted) {
            if (!shut.has(`${dx},${dz}`)) return;
            events.push(`open:${label}@${dx},${dz}`);
            x = dx; z = dz;
            if (interrupted?.()) return;
            shut.delete(`${dx},${dz}`);
        },
        async dashUntil(label, tx, tz, stop) {
            events.push(`dash:${label}->${tx},${tz}`);
            for (let step = 0; step < 30 && !stop(); step++) {
                x += Math.sign(tx - x);
                const nextZ = z + Math.sign(tz - z);
                // Block stepping across a shut north-edge door (3535 or 3543).
                if (nextZ > z && shut.has(`3548,${z}`)) break;
                if (nextZ < z && shut.has(`3548,${nextZ}`)) break;
                z = nextZ;
                if (closeAt3537 && z === 3537) { closeAt3537 = false; shut.add('3548,3543'); }
            }
            if (!stop()) throw Error(`dash ${label} stalled at ${x},${z}`);
        },
    };
    await crossCastleFront(io, true);
    expect({ x, z }).toEqual({ x: 3548, z: 3548 });
    expect(events).toEqual([
        'open:castle doors@3548,3535',
        'dash:laboratory->3548,3549',
        'open:castle doors@3548,3543',
        'dash:laboratory->3548,3549',
    ]);
});

test('crossNorthSouthDoors handles south-edge garden doors, far approach, and outbound auto-close', async () => {
    // Outbound from laboratory: 3543 open at start, 3535 shut (dist > 8 -> approach), 3543 auto-closes during approach.
    let x = 3548, z = 3549;
    const shut = new Set<string>(['3548,3535']);
    let shut3543MidApproach = true;
    const outEvents: string[] = [];
    const makeIO = (onStep?: () => void): FrontDoorsIO => ({
        z: () => z,
        near: (tx, tz, tol) => Math.max(Math.abs(x - tx), Math.abs(z - tz)) <= tol,
        shutAt: (dx, dz) => shut.has(`${dx},${dz}`),
        async openDoor(label, dx, dz, interrupted) {
            if (!shut.has(`${dx},${dz}`)) return;
            outEvents.push(`open:${dx},${dz}`);
            if (interrupted?.()) return;
            x = dx; z = dz;
            shut.delete(`${dx},${dz}`);
        },
        async dashUntil(label, tx, tz, stop) {
            outEvents.push(`dash:${label}`);
            for (let step = 0; step < 30 && !stop(); step++) {
                x += Math.sign(tx - x);
                z += Math.sign(tz - z);
                onStep?.();
            }
            if (!stop()) throw Error(`dash ${label} stalled at ${x},${z}`);
        },
    });
    await crossCastleFront(makeIO(() => {
        if (shut3543MidApproach && z === 3546) { shut3543MidApproach = false; shut.add('3548,3543'); }
    }), false);
    expect(Math.abs(z - 3533)).toBeLessThanOrEqual(1);
    expect(outEvents).toEqual(['dash:approach castle doors', 'open:3548,3543', 'open:3548,3535', 'dash:leave castle']);

    // Garden entry: 3548,3558 has its wall on its south edge (between 3557 and 3558).
    x = 3551; z = 3550;
    shut.clear();
    let shutGardenAt3554 = true;
    outEvents.length = 0;
    await crossNorthSouthDoors(makeIO(() => {
        if (shutGardenAt3554 && z === 3554) { shutGardenAt3554 = false; shut.add('3548,3558'); }
    }), 'gardener', { x: 3550, z: 3561 }, GARDEN_ENTRY_DOORS, true);
    expect(Math.max(Math.abs(x - 3550), Math.abs(z - 3561))).toBeLessThanOrEqual(1);
    expect(outEvents).toEqual(['dash:gardener', 'open:3548,3558', 'dash:gardener']);

    // Far approach (> 8 tiles) to an already-shut first door must not abort before getting in range.
    x = 3548; z = 3525;
    shut.clear();
    shut.add('3548,3535');
    shut.add('3548,3543');
    outEvents.length = 0;
    await crossCastleFront(makeIO(), true);
    expect(Math.abs(z - 3549)).toBeLessThanOrEqual(1);
    expect(outEvents).toEqual(['dash:approach castle doors', 'open:3548,3535', 'open:3548,3543', 'dash:laboratory']);
});

test('createExperimentTracker clears stale prior-life combatEvents on in-view respawn while never clearing on viewport exit', () => {
    const northPlayer = { worldX: 3530, worldZ: 9967 };
    const eastPlayer = { worldX: 3554, worldZ: 9948 };
    const base = { id: 1676, index: 10, x: 3529, z: 9968, distance: 3, hp: null as number | null, maxHp: null as number | null, inCombat: false, targetIndex: -1, lastCombatTick: null as number | null };
    const staleEvent = { sourceType: 'other_player' as const, targetType: 'npc' as const, targetIndex: 10, tick: 860 };
    const tracker = createExperimentTracker();

    // Another player is fighting #10 at t860 in viewport -> rejected.
    expect(tracker.pick(860, northPlayer, [{ ...base, inCombat: true, lastCombatTick: 860, hp: 18, maxHp: 40 }], [], [staleEvent])).toBeUndefined();
    // t861: #10 dies and despawns while player is still <=10 tiles from its last position.
    expect(tracker.pick(861, northPlayer, [], [], [staleEvent])).toBeUndefined();
    // t869 (respawnrate=8): #10 respawns fresh on the same index while StateCollector still retains the t860 event (<50t).
    const respawned = { ...base };
    expect(tracker.pick(869, northPlayer, [respawned], [], [staleEvent])).toBe(respawned);
    expect(tracker.isFree(869, northPlayer, 10, [respawned], [], [staleEvent])).toBe(true);
    // t870: another player tags the freshly respawned #10 -> strictly rejected again.
    const freshEvent = { sourceType: 'other_player' as const, targetType: 'npc' as const, targetIndex: 10, tick: 870 };
    expect(tracker.pick(870, northPlayer, [respawned], [], [staleEvent, freshEvent])).toBeUndefined();
    expect(tracker.isFree(870, northPlayer, 10, [respawned], [], [staleEvent, freshEvent])).toBe(false);

    // P1 regression: viewport exit + return (rotating to east_mid and back) MUST NOT clear an active other_player hit!
    const rotation = createExperimentTracker();
    const hitAt100 = { sourceType: 'other_player' as const, targetType: 'npc' as const, targetIndex: 10, tick: 100 };
    expect(rotation.pick(100, northPlayer, [{ ...base, inCombat: false, lastCombatTick: 100 }], [], [hitAt100])).toBeUndefined();
    // Player dashes 24 tiles SE to east_mid (outside 15-tile NPC viewport); #10 disappears only due to distance.
    expect(rotation.pick(120, eastPlayer, [], [], [hitAt100])).toBeUndefined();
    // Player returns at t135; server sends #10 with hp=null, lastCombatTick=null on viewport re-add. Must stay rejected!
    expect(rotation.pick(135, northPlayer, [{ ...base }], [], [hitAt100])).toBeUndefined();
    // Same when resetSight() is called on spot rotation even if #10 wandered out of view earlier.
    rotation.resetSight();
    expect(rotation.pick(136, northPlayer, [{ ...base }], [], [hitAt100])).toBeUndefined();

    // Arriving when an NPC is already absent (never seen alive nearby) must NOT infer a death from combatEvents alone.
    const late = createExperimentTracker();
    const lateEvent = { sourceType: 'other_player' as const, targetType: 'npc' as const, targetIndex: 12, tick: 880 };
    expect(late.pick(885, northPlayer, [], [], [lateEvent])).toBeUndefined();
    const unseen12 = { ...base, index: 12 };
    expect(late.pick(888, northPlayer, [unseen12], [], [lateEvent])).toBeUndefined();
});

test('acquireExperiment returns immediately when uncontested, waits for respawn, and rotates to east-mid if camped', async () => {
    const npcA = { index: 10 };
    const npcB = { index: 22 };
    const actions: string[] = [];

    // Uncontested: zero waits and zero dashes.
    const imm = await acquireExperiment({
        experiment: () => npcA,
        waitFor: async () => { actions.push('wait'); return true; },
        dash: async (l) => { actions.push(`dash:${l}`); },
    }, 35);
    expect(imm).toBe(npcA);
    expect(actions).toEqual([]);

    // Temporarily respawning at primary spot: waits cleanly without dashing away.
    let ticks = 0;
    const respawned = await acquireExperiment({
        experiment: () => (ticks >= 8 ? npcA : undefined),
        waitFor: async (pred, max) => {
            actions.push(`wait:${max}`);
            for (let i = 0; i < max; i++) { ticks++; if (pred()) return true; }
            return false;
        },
        dash: async (l) => { actions.push(`dash:${l}`); },
    }, 35);
    expect(respawned).toBe(npcA);
    expect(actions).toEqual(['wait:35']);

    // Camped primary spot: rotates to EXPERIMENT_SPOTS[1] (east-mid 3554,9948) and acquires free spawn.
    actions.length = 0;
    let spot = 0;
    const rotated = await acquireExperiment({
        experiment: () => (spot === 1 ? npcB : undefined),
        waitFor: async (pred, max) => { actions.push(`wait:${spot}:${max}`); return pred(); },
        dash: async (l, x, z) => {
            actions.push(`dash:${l}@${x},${z}`);
            spot = x === EXPERIMENT_SPOTS[1]!.x ? 1 : 0;
        },
    }, 35);
    expect(rotated).toBe(npcB);
    expect(actions).toEqual([
        'wait:0:35',
        `dash:${EXPERIMENT_SPOTS[1]!.label}@${EXPERIMENT_SPOTS[1]!.x},${EXPERIMENT_SPOTS[1]!.z}`,
    ]);
});

test('leaveExperimentCavernIO exits from north cavern, mausoleum room, and near-ladder while ignoring surface/Paterdomus', async () => {
    expect(inExperimentCavern({ worldX: 3532, worldZ: 9967, level: 0 })).toBe(true);
    expect(inExperimentCavern({ worldX: 3405, worldZ: 9906, level: 0 })).toBe(false);
    expect(inExperimentCavern({ worldX: 3548, worldZ: 3534, level: 0 })).toBe(false);
    expect(inFenkMausoleum({ worldX: 3505, worldZ: 9965, level: 0 })).toBe(true);
    expect(inFenkMausoleum({ worldX: 3532, worldZ: 9967, level: 0 })).toBe(false);

    // Outside cavern: no-op.
    const noopOps: string[] = [];
    expect(await leaveExperimentCavernIO({
        pos: () => ({ worldX: 3548, worldZ: 3534, level: 0 }),
        walk: async () => { noopOps.push('walk'); return { ok: true }; },
        operate: async () => { noopOps.push('op'); return true; },
    })).toEqual({ ok: true });
    expect(noopOps).toEqual([]);

    // IrnBru live resume tile (3532,9967,0): rebuilds at east bend (3551,9949), walks to ladder (3577,9927), climbs 1757.
    let pos = { worldX: 3532, worldZ: 9967, level: 0 };
    const irnbruSteps: string[] = [];
    const r1 = await leaveExperimentCavernIO({
        pos: () => pos,
        walk: async (pts) => {
            for (const pt of pts) { irnbruSteps.push(`walk:${pt.x},${pt.z}`); pos = { worldX: pt.x, worldZ: pt.z, level: 0 }; }
            return { ok: true };
        },
        operate: async (_label, locId, x, z, done) => {
            irnbruSteps.push(`op:${locId}@${x},${z}`);
            if (locId === 1757) pos = { worldX: 3578, worldZ: 3527, level: 0 };
            return done();
        },
    });
    expect(r1).toEqual({ ok: true });
    expect(irnbruSteps).toEqual(['walk:3551,9949', 'walk:3577,9927', 'op:1757@3578,9927']);

    // Inside mausoleum room (3505,9965,0): crosses door 5170 first, then bend + ladder 1757.
    pos = { worldX: 3505, worldZ: 9965, level: 0 };
    const mausSteps: string[] = [];
    const r2 = await leaveExperimentCavernIO({
        pos: () => pos,
        walk: async (pts) => {
            for (const pt of pts) { mausSteps.push(`walk:${pt.x},${pt.z}`); pos = { worldX: pt.x, worldZ: pt.z, level: 0 }; }
            return { ok: true };
        },
        operate: async (_label, locId, x, z, done) => {
            mausSteps.push(`op:${locId}@${x},${z}`);
            if (locId === 5170) pos = { worldX: 3511, worldZ: 9957, level: 0 };
            if (locId === 1757) pos = { worldX: 3578, worldZ: 3527, level: 0 };
            return done();
        },
    });
    expect(r2).toEqual({ ok: true });
    expect(mausSteps).toEqual(['walk:3510,9957', 'op:5170@3510,9957', 'walk:3551,9949', 'walk:3577,9927', 'op:1757@3578,9927']);

    // Already near ladder (3565,9935,0): skips bend waypoint and walks directly to ladder.
    pos = { worldX: 3565, worldZ: 9935, level: 0 };
    const nearSteps: string[] = [];
    const r3 = await leaveExperimentCavernIO({
        pos: () => pos,
        walk: async (pts) => {
            for (const pt of pts) { nearSteps.push(`walk:${pt.x},${pt.z}`); pos = { worldX: pt.x, worldZ: pt.z, level: 0 }; }
            return { ok: true };
        },
        operate: async (_label, locId, x, z, done) => {
            nearSteps.push(`op:${locId}@${x},${z}`);
            pos = { worldX: 3578, worldZ: 3527, level: 0 };
            return done();
        },
    });
    expect(r3).toEqual({ ok: true });
    expect(nearSteps).toEqual(['walk:3577,9927', 'op:1757@3578,9927']);
});

test('a door that shuts before the target is opened again, and the click ends there early', async () => {
    let shut = false, won = false;
    const log: string[] = [];
    await clickPastDoor({
        done: () => won,
        cutOff: () => shut,
        open: async () => { log.push('open'); shut = false; },
        click: async ok => {
            log.push('click');
            if (log.length === 1) shut = true; // the server shuts the door during the first walk
            else won = true;
            expect(ok()).toBe(true);
        },
    });
    expect(log).toEqual(['click', 'open', 'click']);
});

test('the last try of a click past a door ends only with the target', async () => {
    let last: (() => boolean) | undefined, clicks = 0;
    await clickPastDoor({ done: () => false, cutOff: () => true, open: async () => {}, click: async ok => { clicks++; last = ok; } }, 3);
    expect(clicks).toBe(3);
    expect(last!()).toBe(false);
});

test('the last step of Creature of Fenkenstrain resumes where the bot stands beside the laboratory', () => {
    const at = (x: number, z: number, level = 0) => ({ here: { x, z, level }, held: () => 0 });
    const start = (stage: number, where: ReturnType<typeof at>) => resumeStart(QUEST_RESUME.fenk!, 'Creature of Fenkenstrain', stage, where);
    expect(start(6, at(3549, 3552))).toMatchObject({ kind: 'resume', from: 6, inPlace: true });
    expect(start(6, at(3551, 3550))).toMatchObject({ inPlace: true });
    for (const [stage, where] of [[5, at(3549, 3552)], [6, at(3549, 3552, 1)], [6, at(3548, 3533)]] as const)
        expect((start(stage, where) as { inPlace?: true }).inPlace).toBeUndefined();
});
