import type { NearbyNpc, NearbyPlayer, CombatEvent } from '../../../../vendor/rs-sdk/sdk/types';
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { spellLevel, spellRunes } from './teleport-runes';
import type { GroundPile } from '../../../core/src/ironman-ground';

export const FENK_LUMBRIDGE = 'magic:lumbridge_teleport';
export const FENK_VARROCK = 'magic:varrock_teleport';

// Prior piles stop blocking their tile only after a visible gap. The session guard still decides ownership.
export function mausoleumKeyAfter(before: readonly GroundPile[]) {
    const tag = (p: GroundPile) => p.x + ',' + p.z;
    const occupied = new Set(before.filter(p => p.id === 4184).map(tag));
    return <T extends GroundPile>(items: readonly T[], allowed: (p: T) => boolean) => {
        const keys = items.filter(p => p.id === 4184);
        for (const k of occupied) if (!keys.some(p => tag(p) === k)) occupied.delete(k);
        return keys.find(p => !occupied.has(tag(p)) && allowed(p));
    };
}

// The longer outbound leg gets the first law. Never plan a partial cast.
export function conductorRunes(magic: number, available: (id: number) => number,
    fits: (cost: ReadonlyMap<number, number>) => boolean, spells = [FENK_LUMBRIDGE, FENK_VARROCK]) {
    let used = new Map<number, number>();
    for (const spell of spells) {
        const cost = spellRunes(spell);
        if (!cost || magic < (spellLevel(spell) ?? Infinity)) continue;
        const next = new Map(used);
        for (const [id, n] of Object.entries(cost)) next.set(+id, (next.get(+id) ?? 0) + n);
        if ([...next].every(([id, n]) => available(id) >= n) && fits(next)) used = next;
    }
    return used;
}

type Candidate = Pick<NearbyNpc, 'id' | 'index' | 'x' | 'z' | 'reachable' | 'hp' | 'maxHp' | 'inCombat' | 'targetIndex' | 'lastCombatTick' | 'distance'>;
type EventRef = Pick<CombatEvent, 'sourceType' | 'targetType' | 'targetIndex'> & { tick?: number };
type PlayerPos = { worldX: number; worldZ: number };
// Well inside the 15-tile NPC viewport so only a true in-view death/despawn counts as absent.
const EXPERIMENT_IN_VIEW_RADIUS = 10;

export function freeExperiment<T extends Omit<Candidate, 'x' | 'z'>>(npcs: readonly T[],
    players: readonly Pick<NearbyPlayer, 'combatTargetType' | 'combatTargetIndex'>[],
    events: readonly EventRef[],
    freshAfter?: ReadonlyMap<number, number>) {
    // HP is unknown until a server update. Prefer observed full health, then untouched, unseen HP.
    // Ignore prior-life other_player combat events when an NPC index was observed despawned and freshly respawned.
    return npcs.filter(n => {
        const respawnTick = freshAfter?.get(n.index);
        return n.id === 1676 && n.reachable !== false && !n.inCombat && n.targetIndex === -1
            && n.lastCombatTick == null && ((n.hp == null && n.maxHp == null) || (n.hp != null && n.hp > 0 && n.hp === n.maxHp))
            && !players.some(p => p.combatTargetType === 'npc' && p.combatTargetIndex === n.index)
            && !events.some(e => e.sourceType === 'other_player' && e.targetType === 'npc' && e.targetIndex === n.index
                && (respawnTick === undefined || e.tick === undefined || e.tick >= respawnTick));
    }).sort((a, b) => Number(a.hp == null) - Number(b.hp == null) || a.distance - b.distance)[0];
}

// Tracks level-51 experiment in-viewport despawn/respawn gaps so StateCollector's 50-tick combatEvents window
// does not reject a freshly respawned NPC (fenk_experiment_1 respawnrate=8 ticks) on a reused index,
// while never treating viewport exit/wander-out as a death.
export function createExperimentTracker() {
    const lastPos = new Map<number, { x: number; z: number }>();
    const absent = new Set<number>();
    const freshAfter = new Map<number, number>();
    const observe = (tick: number, player: PlayerPos | null | undefined, npcs: readonly Pick<Candidate, 'id' | 'index' | 'x' | 'z'>[]) => {
        const present = new Set<number>();
        for (const n of npcs) {
            if (n.id !== 1676) continue;
            present.add(n.index);
            lastPos.set(n.index, { x: n.x, z: n.z });
            if (absent.has(n.index)) {
                absent.delete(n.index);
                freshAfter.set(n.index, tick);
            }
        }
        if (!player) return;
        for (const [idx, pos] of lastPos) {
            if (present.has(idx)) continue;
            if (Math.max(Math.abs(player.worldX - pos.x), Math.abs(player.worldZ - pos.z)) <= EXPERIMENT_IN_VIEW_RADIUS) {
                absent.add(idx);
            } else {
                // Out of viewport: do not mistake viewport exit for a death; drop stale sight tracking.
                lastPos.delete(idx);
                absent.delete(idx);
            }
        }
    };
    return {
        resetSight() {
            lastPos.clear();
            absent.clear();
        },
        pick<T extends Candidate>(
            tick: number,
            player: PlayerPos | null | undefined,
            npcs: readonly T[],
            players: readonly Pick<NearbyPlayer, 'combatTargetType' | 'combatTargetIndex'>[],
            events: readonly EventRef[],
        ): T | undefined {
            observe(tick, player, npcs);
            return freeExperiment(npcs, players, events, freshAfter);
        },
        isFree<T extends Candidate>(
            tick: number,
            player: PlayerPos | null | undefined,
            index: number,
            npcs: readonly T[],
            players: readonly Pick<NearbyPlayer, 'combatTargetType' | 'combatTargetIndex'>[],
            events: readonly EventRef[],
        ): boolean {
            observe(tick, player, npcs);
            return !!freeExperiment(npcs.filter(n => n.index === index), players, events, freshAfter);
        },
    };
}

// Both spots lie on the 78-tile shortest cavern path from ladder (3577,9927) to mausoleum door (3511,9957).
// Try the north spot closest to the mausoleum door first; rotate to the east-mid spawn only if contested.
export const EXPERIMENT_SPOTS: readonly { label: string; x: number; z: number }[] = [
    { label: 'experiment cavern', x: 3530, z: 9967 },
    { label: 'east experiment', x: 3554, z: 9948 },
];
// Covers a 40-HP player kill plus fenk_experiment_1 respawnrate=8 ticks.
export const EXPERIMENT_WAIT_TICKS = 35;

export type AcquireExperimentIO<T> = {
    experiment(): T | undefined;
    waitFor(pred: () => boolean, ticks: number): Promise<boolean>;
    dash(label: string, x: number, z: number): Promise<void>;
};

export async function acquireExperiment<T>(
    io: AcquireExperimentIO<T>,
    waitTicks = EXPERIMENT_WAIT_TICKS,
): Promise<T | undefined> {
    const immediate = io.experiment();
    if (immediate) return immediate;
    if (await io.waitFor(() => !!io.experiment(), waitTicks)) return io.experiment();
    const alt = EXPERIMENT_SPOTS[1]!;
    await io.dash(alt.label, alt.x, alt.z);
    const atAlt = io.experiment();
    if (atAlt) return atAlt;
    if (await io.waitFor(() => !!io.experiment(), waitTicks)) return io.experiment();
    const primary = EXPERIMENT_SPOTS[0]!;
    await io.dash(primary.label, primary.x, primary.z);
    const back = io.experiment();
    if (back) return back;
    if (await io.waitFor(() => !!io.experiment(), waitTicks)) return io.experiment();
    return io.experiment();
}

export const inExperimentCavern = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 3456 && p.worldX <= 3583 && p.worldZ >= 9920 && p.worldZ <= 9983;

export const inFenkMausoleum = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 3495 && p.worldX <= 3510 && p.worldZ >= 9951 && p.worldZ <= 9978;

export type CavernExitIO = {
    pos(): { worldX: number; worldZ: number; level: number } | null | undefined;
    walk(pts: readonly { x: number; z: number; tol: number }[]): Promise<{ ok: boolean; detail?: string }>;
    operate(label: string, locId: number, x: number, z: number, done: () => boolean): Promise<boolean>;
};

export async function leaveExperimentCavernIO(io: CavernExitIO): Promise<{ ok: boolean; detail?: string }> {
    const p0 = io.pos();
    if (!p0 || !inExperimentCavern(p0)) return { ok: true };
    if (inFenkMausoleum(p0)) {
        const toDoor = await io.walk([{ x: 3510, z: 9957, tol: 1 }]);
        if (!toDoor.ok) return { ok: false, detail: `experiment mausoleum walk failed: ${toDoor.detail ?? 'unreached'}` };
        const out = await io.operate('mausoleum door', 5170, 3510, 9957, () => (io.pos()?.worldX ?? 0) > 3510);
        if (!out) return { ok: false, detail: 'experiment mausoleum door exit failed' };
    }
    const p1 = io.pos();
    const pts: { x: number; z: number; tol: number }[] = [];
    // Rebuild near the east cavern bend when far from the ladder so the 104x104 build area includes (3578,9927).
    if (p1 && Math.max(Math.abs(p1.worldX - 3578), Math.abs(p1.worldZ - 9927)) > 32) {
        pts.push({ x: 3551, z: 9949, tol: 2 });
    }
    pts.push({ x: 3577, z: 9927, tol: 2 });
    const toLadder = await io.walk(pts);
    if (!toLadder.ok) return { ok: false, detail: `experiment cavern ladder walk failed: ${toLadder.detail ?? 'unreached'}` };
    const surfaced = await io.operate('experiment cavern ladder', 1757, 3578, 9927, () => (io.pos()?.worldZ ?? 9999) < 4000);
    if (!surfaced) return { ok: false, detail: 'experiment cavern ladder climb failed' };
    return { ok: true };
}

export async function leaveExperimentCavern(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const p0 = pos();
    if (!p0 || !inExperimentCavern(p0)) return { ok: true };
    const walker = await sessionWalker(s);
    return leaveExperimentCavernIO({
        pos,
        walk: (pts) => walkPath(walker, [...pts], { maxTicks: 160 }),
        operate: async (_label, locId, x, z, done) => {
            for (let i = 0; i < 6 && !done(); i++) {
                const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === locId && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
                const op = (loc?.optionsWithIndex ?? []).find(o => /climb-up|open/i.test(o.text))?.opIndex ?? 1;
                await s.direct({ type: 'interactLoc', locId: loc?.id ?? locId, x: loc?.x ?? x, z: loc?.z ?? z, optionIndex: op, reason: 'SDK' });
                if (await waitUntil(s, done, { timeoutTicks: 16 })) return true;
            }
            return done();
        },
    });
}

type Tile = { x: number; z: number };
const door = (x: number, z: number): Tile => ({ x, z });
const HALL_DOORS = { west: door(3545, 3555), east: door(3552, 3555) }, STAIR_DOORS = { west: door(3540, 3555), east: door(3557, 3555) };
const LANDING_DOORS = { west: door(3539, 3554), east: door(3558, 3554) }, PASSAGE = door(3548, 3551), GARDEN = door(3548, 3558);

/** The doors from a tile to the hall between the wings (level 0) or to the gallery (level 1), the nearest first. */
function doorsToHub({ x, z }: Tile, level: number): Tile[] {
    if (level === 1) return z < 3551 ? [] : x >= 3540 && x <= 3545 ? [LANDING_DOORS.west] : x >= 3552 && x <= 3557 ? [LANDING_DOORS.east] : [];
    if (level !== 0) return [];
    if (x <= 3539) return [STAIR_DOORS.west, HALL_DOORS.west];
    if (x >= 3558) return [STAIR_DOORS.east, HALL_DOORS.east];
    if (z <= 3551) return [PASSAGE];
    if (z >= 3558) return [GARDEN];
    return x <= 3544 ? [HALL_DOORS.west] : x >= 3553 ? [HALL_DOORS.east] : [];
}
/** The doors that a walk through Fenkenstrain's castle crosses on one level, in walking order (rooms of m55_55.jm2). */
export function castleDoorsBetween(from: Tile, to: Tile, level: number): Tile[] {
    const out = doorsToHub(from, level), back = doorsToHub(to, level);
    return [...out.filter(d => !back.includes(d)), ...back.filter(d => !out.includes(d)).reverse()];
}

export type CastleIO = {
    here(): Tile & { level: number };
    shutAt(x: number, z: number): boolean;
    /** Opens the door at (x, z). It ends when `done` is true: the door is open, or one before it shut. */
    openDoor(x: number, z: number, done: () => boolean): Promise<void>;
    climb(loc: Tile & { id: number }, done: () => boolean): Promise<void>;
    walk(to: Tile, done: () => boolean): Promise<void>;
};
/**
 * Clicks a target on the level of the bot. The server shuts each door 500 ticks after it opened, so doors that were
 * opened one after the other also shut one after the other in front of the bot (hosted run 52683589079 seed 9: the hall
 * door, then the stairwell door behind it). Each shut door on the way ends the click, and the nearest one opens first.
 * `to` is a function for a target that walks.
 */
export async function throughCastle(io: CastleIO, to: Tile | (() => Tile), done: () => boolean, click: (ok: () => boolean) => Promise<void>) {
    const shut = () => castleDoorsBetween(io.here(), typeof to === 'function' ? to() : to, io.here().level).find(d => io.shutAt(d.x, d.z));
    await clickPastDoor({
        done,
        cutOff: () => !!shut(),
        open: async () => {
            const d = shut();
            if (d) await io.openDoor(d.x, d.z, () => shut() !== d);
        },
        click,
    });
}
/** Walks into the room of `to`. It ends on the first tile of that room. */
export async function enterCastleRoom(io: CastleIO, to: Tile) {
    const inside = () => castleDoorsBetween(io.here(), to, io.here().level).length === 0;
    await throughCastle(io, to, inside, ok => io.walk(to, ok));
}
export const CASTLE_ROOM = { laboratory: door(3550, 3550), westLibrary: door(3541, 3555), eastLibrary: door(3556, 3555) } as const;

// m55_55.jm2: the ground-floor stairwells open onto the garden hall. Upstairs they face the bookcases.
export async function castleStairs(io: CastleIO, up: boolean, east: boolean, library = true) {
    const to = up ? { id: 5206, x: east ? 3559 : 3537, z: 3551 } : { id: 5207, x: east ? 3559 : 3537, z: 3552 };
    const done = () => io.here().level === (up ? 1 : 0);
    await throughCastle(io, to, done, ok => io.climb(to, ok));
    if (!up) await enterCastleRoom(io, CASTLE_ROOM.laboratory);
    else if (library) await enterCastleRoom(io, east ? CASTLE_ROOM.eastLibrary : CASTLE_ROOM.westLibrary);
}

// The solid tower walls split the two libraries. The east door is 16 tiles from the west bookcase,
// outside the 15-tile nearbyLocs scan. Cross the south gallery before looking for that door.
export async function crossLibraries(io: CastleIO) {
    const gallery = door(3555, 3549);
    const there = () => Math.max(Math.abs(io.here().x - gallery.x), Math.abs(io.here().z - gallery.z)) <= 2;
    await throughCastle(io, gallery, there, ok => io.walk(gallery, ok));
    await enterCastleRoom(io, CASTLE_ROOM.eastLibrary);
}

/**
 * Clicks a target behind doors that the server shuts again. A door shut between the bot and Dr Fenkenstrain on the
 * walk from the west stairs (live HaggisAgain, tick 1317): the click ended there, and each later click had no route.
 * `cutOff` is true while a shut door parts them. It ends the attempt, and the next one opens the doors first.
 */
export async function clickPastDoor(io: { done(): boolean; cutOff(): boolean; open(): Promise<void>; click(ok: () => boolean): Promise<void> }, tries = 6) {
    for (let i = 1; i <= tries && !io.done(); i++) {
        for (let doors = 0; doors < 4 && io.cutOff(); doors++) await io.open();
        await io.click(i < tries ? () => io.done() || io.cutOff() : io.done);
    }
}

export type DoorPassage = { x: number; z: number; label: string; southEdge?: boolean };
export type FrontDoorsIO = {
    z(): number;
    near(x: number, z: number, tol: number): boolean;
    shutAt(x: number, z: number): boolean;
    openDoor(label: string, x: number, z: number, interrupted?: () => boolean): Promise<void>;
    dashUntil(label: string, x: number, z: number, stop: () => boolean): Promise<void>;
};

export const CASTLE_FRONT_DOORS: readonly DoorPassage[] = [
    { x: 3548, z: 3535, label: 'castle doors' },
    { x: 3548, z: 3543, label: 'castle doors' },
];
export const GARDEN_ENTRY_DOORS: readonly DoorPassage[] = [
    { x: 3548, z: 3551, label: 'garden passage' },
    { x: 3548, z: 3558, label: 'garden doors', southEdge: true },
];

// Fenkenstrain's castle double doors auto-close 500 ticks after opening. A door that was open when
// checked from the prior doorway can shut mid-dash before the bot crosses it; stop as soon as any
// uncrossed door shuts and reopen it before resuming.
export async function crossNorthSouthDoors(
    io: FrontDoorsIO,
    label: string,
    target: { x: number; z: number },
    doors: readonly DoorPassage[],
    north: boolean,
) {
    const uncrossed = (d: DoorPassage) => {
        const boundary = d.southEdge ? d.z - 1 : d.z;
        return north ? io.z() <= boundary : io.z() > boundary;
    };
    const blocking = (list: readonly DoorPassage[]) => list.find(d => uncrossed(d) && io.shutAt(d.x, d.z));
    for (let pass = 0; pass < 4 && !io.near(target.x, target.z, 1); pass++) {
        let interrupted = false;
        for (let i = 0; i < doors.length; i++) {
            const door = doors[i]!;
            if (!uncrossed(door)) continue;
            const earlier = doors.slice(0, i);
            if (!io.near(door.x, door.z, 8)) {
                const approachZ = door.z + (north ? -1 : 1);
                await io.dashUntil(`approach ${door.label}`, door.x, approachZ,
                    () => io.near(door.x, approachZ, 1) || blocking(earlier) !== undefined);
                if (blocking(earlier) !== undefined) { interrupted = true; break; }
            }
            await io.openDoor(door.label, door.x, door.z, () => blocking(earlier) !== undefined);
            if (blocking(earlier) !== undefined) { interrupted = true; break; }
        }
        if (interrupted || blocking(doors) !== undefined) continue;
        await io.dashUntil(label, target.x, target.z, () => io.near(target.x, target.z, 1) || blocking(doors) !== undefined);
    }
    if (!io.near(target.x, target.z, 1)) {
        await io.dashUntil(label, target.x, target.z, () => io.near(target.x, target.z, 1));
    }
}

export function crossCastleFront(io: FrontDoorsIO, enter: boolean) {
    const doors = enter ? CASTLE_FRONT_DOORS : [...CASTLE_FRONT_DOORS].reverse();
    return crossNorthSouthDoors(io, enter ? 'laboratory' : 'leave castle', { x: 3548, z: enter ? 3549 : 3533 }, doors, enter);
}
