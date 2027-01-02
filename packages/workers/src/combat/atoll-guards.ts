// The Monkey Guards in the temple of Marimbo on Ape Atoll, as the strong camp of a monkey task. A kill gives 10 Slayer XP per
// hitpoint: 1,300 for a guard (130 HP) against 60 for a monkey on Karamja (6 HP). The guards use melee only, so Protect from
// Melee stops all damage, and the Gorilla Statue beside them gives the points back.
// The way needs Monkey Madness, its greegree and its M'speak amulet. scripts/route/slayer-training.ts gives the trip
// (scripts/generated/quest-mm.ts). Case extra:slayer-atoll-guards.
import { componentId } from '../../../core/src/logout';
import { countById } from '../../../core/src/inventory-count';
import type { Session } from '../../../core/src/inprocess';
import { canStepLocal } from '../../../core/src/reach';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import type { NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { kiteBeside, kiteStrike, kiteWay, type CanStep } from '../quest/kite';
import { inTempleTrapdoorRoom, TEMPLE_TRAPDOOR_GUARD } from '../quest/mm-helpers';

export const GREEGREE = 4031, MSPEAK_AMULET = 4021;
/** Hunt the roaming guards. Entering the trapdoor room can cut off the return to the statue. */
export const ATOLL_GUARD_CAMP = { x: 2798, z: 2791, level: 0, ids: [1459] as readonly number[] };
/** Avoid guards inside the trapdoor room. An attack from the open floor can still hit a guard beside the doorway. */
export function guardNearTrapdoor(x: number, z: number): boolean {
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if (inTempleTrapdoorRoom(x + i, z + j)) return true;
    return false;
}
/** mm_gorillastatue1, category prayer_altar. */
export const ATOLL_STATUE = { id: 4859, x: 2797, z: 2794, size: 2 };
/** The smallest monkey task that pays for the trip: about 450 ticks there, against 250 to Karamja, and about 85 a guard. */
export const ATOLL_MIN_TASK = 12;
/** Three prayers take a point in less than 2 ticks, and the statue is at most 12 steps away. */
const ATOLL_STATUE_POINTS = 20;
/** Top up between kills. Leaving a wounded guard lets it heal while the player prays. */
export const statueDue = (points: number, level: number, fighting: boolean): boolean =>
    points <= (fighting ? ATOLL_STATUE_POINTS : level - 5);

type Pos = { worldX: number; worldZ: number; level: number } | null | undefined;
export const inAtollVillage = (p: Pos): boolean => !!p && p.worldX >= 2740 && p.worldX <= 2815 && p.worldZ >= 2750 && p.worldZ <= 2815;

/** The trip from any place to the statue in the temple, as a monkey. */
export type AtollTrip = (s: Session, stop: () => boolean) => Promise<void>;

export interface AtollGuardsInput {
    stalled?: boolean;
    trip: boolean;
    questDone: boolean;
    owns: (id: number) => boolean;
    level: (skill: string) => number;
    /** Lumbridge Teleports that the account owns. One leaves the atoll. */
    casts: number;
    left: number;
}
export const atollGuardsPay = (o: AtollGuardsInput): boolean => !o.stalled && o.trip && o.questDone && o.owns(GREEGREE) && o.owns(MSPEAK_AMULET)
    && o.level('Prayer') >= 43 && o.level('Magic') >= 31 && o.casts >= 4 && o.left >= ATOLL_MIN_TASK
    && ['Attack', 'Strength', 'Defence', 'Hitpoints'].every(skill => o.level(skill) >= 90);

/** The statue occupies two by two tiles. A guard can block the path that the client sees. */
export function statueStep(me: { x: number; z: number }, canStep: CanStep) {
    // The client can choose a different intermediate tile on a run and hit a guard there.
    return kiteWay({ me, foe: ATOLL_STATUE, size: ATOLL_STATUE.size, canStep, foeStep: () => true, steps: 22, singleStep: true });
}

/** Fills the prayer points at the statue. The protection stays on. */
export async function prayAtAtollStatue(s: Session, stop: () => boolean, nextStep: () => ReturnType<typeof statueStep>): Promise<void> {
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0, before = points(), from = s.tick();
    while (s.tick() - from < 35 && points() > 5 && points() <= before && !stop()) {
        const p = s.sdk.getState()?.player, step = nextStep();
        if (step && p && (step.x !== p.worldX || step.z !== p.worldZ)) {
            await s.direct({ type: 'walkTo', x: step.x, z: step.z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
            continue;
        }
        await s.sdk.sendInteractLoc(ATOLL_STATUE.x, ATOLL_STATUE.z, ATOLL_STATUE.id, 1);
        await waitUntil(s, () => stop() || points() > before || points() <= 5, { timeoutTicks: 3 });
    }
    const p = s.sdk.getState()?.player;
    console.log('ATOLL_STATUE ' + JSON.stringify({ before, after: points(), ticks: s.tick() - from, at: [p?.worldX, p?.worldZ] }));
    if (!stop() && points() <= before) throw Error('the Gorilla Statue gave no Prayer points');
}

/** Off the atoll: the Lumbridge Teleport lands beside a church and on the way to Chaeldar. */
export async function leaveAtoll(s: Session, stop: () => boolean): Promise<void> {
    const inside = () => inAtollVillage(s.sdk.getState()?.player);
    for (let i = 0; i < 5 && inside() && !stop(); i++) {
        await s.direct?.({ type: 'clickComponent', componentId: componentId('magic:lumbridge_teleport'), reason: 'SDK' });
        await waitUntil(s, () => stop() || !inside(), { timeoutTicks: 8 });
    }
    if (!stop() && inside()) throw Error('no teleport off Ape Atoll: ' + countById(s.sdk.getInventory(), 563) + ' laws');
    await waitTicks(s, 1);
}

/** quest_mm aa_monkey_guard.rs2: at 30 Hitpoints or less a guard heals 24 with a chance of 1 in 12 on each tick beside its target. */
export const GUARD_HEAL_HP = 30;
const SCENE = 104;
/** human_sword_stab and human_sword_slash. Human_sword_defend (388) is a guard's blow. */
const SWING_ANIMS: ReadonlySet<number> = new Set([386, 390]);

/** The last Hitpoints of a guard: a step away between two swings leaves it two ticks of four to heal. */
export function guardDodge(s: Session) {
    const flagsAt = (x: number, z: number, dx: number, dz: number): boolean => {
        const c = s.client as any, map = c?.collision?.[c.minusedlevel ?? 0];
        const flags = (lx: number, lz: number): number | null => lx >= 0 && lz >= 0 && lx < SCENE && lz < SCENE ? map?.flags?.[lx * SCENE + lz] ?? null : null;
        return canStepLocal(flags, x - c.mapBuildBaseX, z - c.mapBuildBaseZ, dx, dz);
    };
    let swungAt = -Infinity, asked = -1;
    const stats = { ticks: 0, beside: 0, strikes: 0, around: 0, shut: 0 };
    const tile = (n: NearbyNpc) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
    // Players can cross roaming guards. Only the trapdoor guards have blockwalk=all.
    const steps = () => {
        (s.client as { ensureCollision?(): void }).ensureCollision?.();
        const taken = new Map<string, number>();
        const blocked = new Set<string>();
        for (const n of s.sdk.getState()?.nearbyNpcs ?? []) {
            if (n.id !== 1459 && n.id !== TEMPLE_TRAPDOOR_GUARD) continue;
            const at = tile(n);
            for (let i = 0; i < (n.size ?? 2); i++) for (let j = 0; j < (n.size ?? 2); j++) {
                const key = `${at.x + i},${at.z + j}`;
                taken.set(key, n.index);
                if (n.id === TEMPLE_TRAPDOOR_GUARD) blocked.add(key);
            }
        }
        return (self?: number): CanStep => (x, z, dx, dz) => {
            const shut = (sx: number, sz: number) => {
                const key = `${x + sx},${z + sz}`;
                if (self === undefined) return blocked.has(key) || (!inTempleTrapdoorRoom(x, z) && inTempleTrapdoorRoom(x + sx, z + sz));
                const by = taken.get(key);
                return by !== undefined && by !== self;
            };
            return flagsAt(x, z, dx, dz) && !shut(dx, dz) && !(dx && dz && (shut(dx, 0) || shut(0, dz)));
        };
    };
    return {
        stats: () => stats,
        toStatue: () => {
            const p = s.sdk.getState()?.player;
            return p ? statueStep({ x: p.worldX, z: p.worldZ }, steps()()) : undefined;
        },
        /** The guards of the list with no way to them between the other monsters. */
        shut(guards: readonly NearbyNpc[]): NearbyNpc[] {
            const p = s.sdk.getState()?.player, free = steps(), canStep = free();
            return p ? guards.filter(n => !kiteWay({ me: { x: p.worldX, z: p.worldZ }, foe: tile(n), size: n.size ?? 2, canStep, foeStep: free(n.index) })) : [];
        },
        /** One tick of the fight. `splatAt` is the tick of the last own splat on the guard. False: no way to the guard, so take another. */
        tick(foe: NearbyNpc, op: number, speed: number, splatAt: number): boolean {
            const now = s.tick(), p = s.sdk.getState()?.player;
            if (!p) return true;
            const free = steps();
            const me = { x: p.worldX, z: p.worldZ }, size = foe.size ?? 2, at = tile(foe), canStep = free();
            const foeStep = free(foe.index), beside = kiteBeside(me, at, size, foeStep);
            stats.ticks++;
            if (beside) stats.beside++;
            // The splat comes one tick after its swing, and the client shows it only to a player that faces the guard (StateCollector).
            // So a swing that was asked for counts by its animation.
            if (splatAt - 1 > swungAt) swungAt = splatAt - 1;
            if (asked === now - 1 && SWING_ANIMS.has(p.animId ?? -1)) { swungAt = now; stats.strikes++; }
            const ready = Math.max(1, swungAt + speed - now);
            // Near the statue prefer the fewest steps. Pull back when a dodge takes the fight beyond a short refill trip.
            const far = Math.max(Math.abs(me.x - ATOLL_STATUE.x), Math.abs(me.z - ATOLL_STATUE.z)) > 8;
            let to = kiteStrike({ me, foe: at, size, ready, canStep, foeStep, home: far ? ATOLL_STATUE : undefined });
            if (!to && !beside) {
                const way = kiteWay({ me, foe: at, size, canStep, foeStep, singleStep: true });
                if (!way) { stats.shut++; return false; }
                if (!kiteBeside(way, at, size, foeStep)) { stats.around++; to = way; }
            }
            if (!to) {
                asked = now;
                void s.direct?.({ type: 'interactNpc', npcIndex: foe.index, optionIndex: op, reason: 'SDK' });
            } else if (to.x !== me.x || to.z !== me.z) void s.direct?.({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            return true;
        },
    };
}
