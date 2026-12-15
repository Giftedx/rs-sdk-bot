import { totalAvailableHeal } from '../../../core/src/sustain';

export const MINE_FOOD = [385, 379, 373, 361, 329, 333, 315];

// Walking only reveals the crystal. Send the cut in this attempt so the
// quest step never spends its result timeout waiting for an unsent action.
export async function cutMineCrystal<T>(
    find: () => T | undefined, approach: () => Promise<void>, done: () => boolean, cut: (loc: T) => unknown,
) {
    if (done()) return;
    let loc = find();
    if (!loc) {
        await approach();
        if (done()) return;
        loc = find();
    }
    if (loc) await cut(loc);
}

// A cast route can include both an escape and a return through the same gap.
// Starting on the return leg should not send the player across the tracks twice.
export function treusWaypoints(x: number, z: number, path: Array<[number, number]>) {
    for (let i = path.length - 1; i >= 0; i--) {
        const [wx, wz] = path[i]!;
        if (wx === x && wz === z) return path.slice(i + 1);
    }
    return path;
}

// The ghost can fade on the final hit without advancing the quest. Reserve
// healing for the walk to the east door even during a long round.
export function treusReserve(hp: number, pack: readonly {id: number; count: number}[], starting: boolean) {
    const effective = hp + totalAvailableHeal(pack, MINE_FOOD);
    return { effective, leave: effective < (starting ? 155 : 95) };
}

// hauntedmine_boss_ghost.rs2 suspends the timer by the east door and removes
// the ghost beyond that zone. At x=2807 it is still present.
export const beyondTreusDoor = (x: number, z: number) => x >= 2808 && z >= 4451 && z <= 4460;
