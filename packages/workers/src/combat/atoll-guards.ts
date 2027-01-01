// The Monkey Guards in the temple of Marimbo on Ape Atoll, as the strong camp of a monkey task. A kill gives 10 Slayer XP per
// hitpoint: 1,300 for a guard (130 HP) against 60 for a monkey on Karamja (6 HP). The guards use melee only, so Protect from
// Melee stops all damage, and the Gorilla Statue beside them gives the points back.
// The way needs Monkey Madness, its greegree and its M'speak amulet. scripts/route/slayer-training.ts gives the trip
// (scripts/generated/quest-mm.ts). Case extra:slayer-atoll-guards.
import { componentId } from '../../../core/src/logout';
import { countById } from '../../../core/src/inventory-count';
import type { Session } from '../../../core/src/inprocess';
import { waitTicks, waitUntil } from '../../../core/src/ticks';

export const GREEGREE = 4031, MSPEAK_AMULET = 4021;
/** Nine guards that walk about (m43_43.jm2), and three at the trapdoor that come back after 25 ticks. */
export const ATOLL_GUARD_CAMP = { x: 2798, z: 2787, level: 0, ids: [1459, 1460] as readonly number[] };
/** mm_gorillastatue1, category prayer_altar. */
export const ATOLL_STATUE = { id: 4859, x: 2797, z: 2794 };
/** The smallest monkey task that pays for the trip: about 450 ticks there, against 250 to Karamja, and about 85 a guard. */
export const ATOLL_MIN_TASK = 12;
/** Three prayers take a point in less than 2 ticks, and the statue is at most 12 steps away. */
export const ATOLL_STATUE_POINTS = 14;

type Pos = { worldX: number; worldZ: number; level: number } | null | undefined;
export const inAtollVillage = (p: Pos): boolean => !!p && p.worldX >= 2740 && p.worldX <= 2815 && p.worldZ >= 2750 && p.worldZ <= 2815;

/** The trip from any place to the statue in the temple, as a monkey. */
export type AtollTrip = (s: Session) => Promise<void>;

export interface AtollGuardsInput {
    trip: boolean;
    questDone: boolean;
    owns: (id: number) => boolean;
    level: (skill: string) => number;
    /** Lumbridge Teleports that the account owns. One leaves the atoll. */
    casts: number;
    left: number;
}
export const atollGuardsPay = (o: AtollGuardsInput): boolean => o.trip && o.questDone && o.owns(GREEGREE) && o.owns(MSPEAK_AMULET)
    && o.level('Prayer') >= 43 && o.level('Magic') >= 31 && o.casts >= 4 && o.left >= ATOLL_MIN_TASK
    && ['Attack', 'Strength', 'Defence', 'Hitpoints'].every(skill => o.level(skill) >= 90);

/** Fills the prayer points at the statue. The protection stays on. */
export async function prayAtAtollStatue(s: Session, walkLocal: (p: { x: number; z: number; level: number }, radius: number) => Promise<void>, stop: () => boolean): Promise<void> {
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0, before = points(), from = s.tick();
    await walkLocal({ x: ATOLL_STATUE.x, z: ATOLL_STATUE.z - 1, level: 0 }, 1);
    for (let i = 0; i < 4 && points() <= before && !stop(); i++) {
        await s.sdk.sendInteractLoc(ATOLL_STATUE.x, ATOLL_STATUE.z, ATOLL_STATUE.id, 1);
        await waitUntil(s, () => stop() || points() > before, { timeoutTicks: 6 });
    }
    console.log('ATOLL_STATUE ' + JSON.stringify({ before, after: points(), ticks: s.tick() - from }));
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
