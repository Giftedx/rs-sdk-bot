import { expect, test } from 'bun:test';
import { assessQuestReadiness, resolveQuestScript } from '../src/quest/modes';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';
import { questDefinitions } from '../../core/src/quest-status';
import { acquireExperiment, castleDoorsBetween, castleStairs, clickPastDoor, createExperimentTracker, crossCastleFront, crossLibraries, crossNorthSouthDoors, EXPERIMENT_SPOTS, GARDEN_ENTRY_DOORS, inExperimentCavern, inFenkMausoleum, leaveExperimentCavernIO, throughCastle, type CastleIO, type FrontDoorsIO } from '../src/quest/fenk';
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

/** A castle of one path: the bot runs 2 tiles a tick, a shut door stops it, and a click behind a shut door does nothing. */
function castleSim(path: readonly (readonly [number, number])[], level: number, doors: Record<string, { shutsAt?: number; open?: boolean }>) {
    let at = 0, tick = 0, up = level;
    const log: string[] = [], key = (x: number, z: number) => `${x},${z}`;
    const isShut = (k: string) => !!doors[k] && !(doors[k]!.open && tick < (doors[k]!.shutsAt ?? Infinity));
    const here = () => ({ x: path[at]![0], z: path[at]![1], level: up });
    const tile = ([x, z]: readonly [number, number]) => ({ x, z });
    const blocked = (from: number, to: number) => castleDoorsBetween(tile(path[from]!), tile(path[to]!), level).some(d => isShut(key(d.x, d.z)));
    async function run(goal: number, done: () => boolean, arrive: () => void) {
        if (done()) return;
        const routed = !blocked(at, goal);
        for (let still = 0; !done(); tick++) {
            if (still >= 25) throw Error(`stand: 25 ticks at ${here().x},${here().z} after ${log.at(-1)}`);
            const from = at;
            for (let step = 0; step < 2 && routed && at !== goal && !blocked(at, at + Math.sign(goal - at)); step++) at += Math.sign(goal - at);
            still = at === from ? still + 1 : 0;
            if (at === goal) arrive();
        }
    }
    const nearest = (x: number, z: number, among = path.map((_, i) => i)) =>
        among.reduce((a, b) => Math.hypot(path[b]![0] - x, path[b]![1] - z) < Math.hypot(path[a]![0] - x, path[a]![1] - z) ? b : a);
    const io: CastleIO = {
        here, shutAt: (x, z) => isShut(key(x, z)),
        openDoor: async (x, z, done) => {
            log.push(`open ${key(x, z)}`);
            // Behind another shut door the click goes for the far side, so it has no route.
            const routed = path.map((_, i) => i).filter(i => !blocked(at, i)), beside = nearest(x, z, routed);
            const behind = castleDoorsBetween(here(), tile(path.at(-1)!), level).find(d => isShut(key(d.x, d.z)));
            await run(!behind || key(behind.x, behind.z) === key(x, z) ? beside : path.length - 1, done, () => { doors[key(x, z)] = { open: true, shutsAt: tick + 500 }; });
        },
        climb: async (l, done) => { log.push(`climb ${l.id}`); await run(path.length - 1, done, () => { up = l.id === 5206 ? 1 : 0; }); },
        walk: async (to, done) => { log.push(`walk ${key(to.x, to.z)}`); await run(nearest(to.x, to.z), done, () => {}); },
    };
    return { io, log, here, tick: () => tick };
}
// From the garden shed through the hall and the west corridor to the stairs.
const GARDEN_TO_STAIRS = [[3550, 3562], [3550, 3561], [3550, 3560], [3549, 3559], [3549, 3558], [3548, 3557], [3548, 3556], [3547, 3555], [3546, 3555], [3545, 3555],
    [3544, 3555], [3543, 3555], [3542, 3555], [3541, 3555], [3540, 3555], [3539, 3555], [3538, 3554], [3537, 3553], [3537, 3552]] as const;

test('two doors that shut in front of the bot open again, the near one first', async () => {
    // Hosted run 52683589079 seed 9: the hall door shut at tick 7415 and the stairwell door at 7419, 499 ticks after each opened.
    // The bot stood at 3545,3555 and clicked the stairwell door through the shut hall door until the row ended.
    const HALL = 'open 3545,3555', STAIRS = 'open 3540,3555';
    for (const [hall, stairs, opened] of [[4, 6, [HALL, STAIRS]], [4, 4, [HALL, STAIRS]], [3, 5, [HALL, STAIRS]], [6, 4, [STAIRS]], [100, 6, [STAIRS]], [4, 100, [HALL]]] as const) {
        const { io, log, here } = castleSim(GARDEN_TO_STAIRS, 0, { '3548,3558': { open: true }, '3548,3551': {}, '3545,3555': { open: true, shutsAt: hall }, '3540,3555': { open: true, shutsAt: stairs } });
        await castleStairs(io, true, false, false);
        expect(here().level).toBe(1);
        expect(log.filter(l => l.startsWith('open'))).toEqual([...opened]);
    }
});

test('the passage opens for a doctor who walked into the hall before it shut', async () => {
    const path = [[3550, 3550], [3548, 3551], [3548, 3552], [3549, 3554]] as const;
    const { io, log, here } = castleSim(path, 0, { '3548,3551': { open: true, shutsAt: 0 } });
    const doctor = { x: 3550, z: 3550 }, beside = () => here().z === 3554;
    await throughCastle(io, () => { doctor.z = 3554; return doctor; }, beside, ok => io.walk({ x: 3549, z: 3554 }, ok));
    expect(log).toEqual(['open 3548,3551', 'walk 3549,3554']);
});

test('the way through the castle names each door in walking order', () => {
    const doors = (from: readonly [number, number], to: readonly [number, number], level = 0) =>
        castleDoorsBetween({ x: from[0], z: from[1] }, { x: to[0], z: to[1] }, level).map(d => `${d.x},${d.z}`);
    const lab = [3551, 3550] as const, west = [3537, 3551] as const, east = [3559, 3551] as const, garden = [3550, 3562] as const;
    expect(doors(lab, west)).toEqual(['3548,3551', '3545,3555', '3540,3555']);
    expect(doors(west, lab)).toEqual(['3540,3555', '3545,3555', '3548,3551']);
    expect(doors(lab, east)).toEqual(['3548,3551', '3552,3555', '3557,3555']);
    expect(doors(east, lab)).toEqual(['3557,3555', '3552,3555', '3548,3551']);
    expect(doors(garden, west)).toEqual(['3548,3558', '3545,3555', '3540,3555']);
    expect(doors([3545, 3555], west)).toEqual(['3545,3555', '3540,3555']);
    expect(doors([3544, 3555], west)).toEqual(['3540,3555']);
    expect(doors([3548, 3557], [3551, 3547])).toEqual(['3548,3551']);
    // Upstairs a door closes each library. The stairheads, the south gallery and the balcony are one room.
    expect(doors([3537, 3552], [3541, 3555], 1)).toEqual(['3539,3554']);
    expect(doors([3542, 3557], [3555, 3549], 1)).toEqual(['3539,3554']);
    expect(doors([3555, 3549], [3556, 3555], 1)).toEqual(['3558,3554']);
    expect(doors([3548, 3544], [3537, 3552], 1)).toEqual([]);
});

test('the walk between the libraries looks for the east door from the gallery, inside the 15 tiles of the scan', async () => {
    const path = [[3542, 3557], [3540, 3554], [3539, 3554], [3539, 3550], [3544, 3548], [3555, 3549], [3558, 3550], [3558, 3554], [3557, 3554]] as const;
    const { io, log, here } = castleSim(path, 1, { '3539,3554': {}, '3558,3554': {} });
    const shutAt = io.shutAt;
    io.shutAt = (x, z) => {
        expect(Math.max(Math.abs(here().x - x), Math.abs(here().z - z))).toBeLessThanOrEqual(15);
        return shutAt(x, z);
    };
    await crossLibraries(io);
    expect(log.filter(l => l.startsWith('open'))).toEqual(['open 3539,3554', 'open 3558,3554']);
    expect(here().x).toBe(3557);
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
