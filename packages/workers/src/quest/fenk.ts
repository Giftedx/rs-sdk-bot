import type { NearbyNpc, NearbyPlayer, CombatEvent } from '../../../../vendor/rs-sdk/sdk/types';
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

type Candidate = Pick<NearbyNpc, 'id' | 'index' | 'reachable' | 'hp' | 'maxHp' | 'inCombat' | 'targetIndex' | 'lastCombatTick' | 'distance'>;
export function freeExperiment<T extends Candidate>(npcs: readonly T[],
    players: readonly Pick<NearbyPlayer, 'combatTargetType' | 'combatTargetIndex'>[],
    events: readonly Pick<CombatEvent, 'sourceType' | 'targetType' | 'targetIndex'>[]) {
    // HP is unknown until a server update. Prefer observed full health, then untouched, unseen HP.
    return npcs.filter(n => n.id === 1676 && n.reachable !== false && !n.inCombat && n.targetIndex === -1
        && n.lastCombatTick == null && ((n.hp == null && n.maxHp == null) || (n.hp != null && n.hp > 0 && n.hp === n.maxHp))
        && !players.some(p => p.combatTargetType === 'npc' && p.combatTargetIndex === n.index)
        && !events.some(e => e.sourceType === 'other_player' && e.targetType === 'npc' && e.targetIndex === n.index))
        .sort((a, b) => Number(a.hp == null) - Number(b.hp == null) || a.distance - b.distance)[0];
}

type Castle = {
    openDoor(label: string, x: number, z: number): Promise<void>;
    climb(loc: { id: number; x: number; z: number }, level: number): Promise<void>;
};

// m55_55.jm2: the ground-floor stairwells open onto the garden hall. Upstairs they face the bookcases.
export async function castleStairs(io: Castle, up: boolean, east: boolean, library = true) {
    const wing = east ? 'east' : 'west';
    const passage = () => io.openDoor('garden passage', 3548, 3551);
    const hall = () => io.openDoor(`${wing} hall`, east ? 3552 : 3545, 3555);
    const stairs = () => io.openDoor(`${wing} stairwell`, east ? 3557 : 3540, 3555);
    const landing = () => io.openDoor(`${wing} landing`, east ? 3558 : 3539, 3554);
    const x = east ? 3559 : 3537;
    if (up) {
        await passage();
        await hall();
        await stairs();
        await io.climb({ id: 5206, x, z: 3551 }, 1);
        if (library) await landing();
    } else {
        if (library) await landing();
        await io.climb({ id: 5207, x, z: 3552 }, 0);
        await stairs();
        await hall();
        await passage();
    }
}

// The solid tower walls split the two libraries. The east door is 16 tiles from the west bookcase,
// outside the 15-tile nearbyLocs scan. Cross the south gallery before looking for that door.
export async function crossLibraries(io: Pick<Castle, 'openDoor'> & {
    dash(label: string, x: number, z: number, tolerance: number): Promise<void>;
}) {
    await io.openDoor('west landing', 3539, 3554);
    await io.dash('south gallery', 3555, 3549, 2);
    await io.openDoor('east landing', 3558, 3554);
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
