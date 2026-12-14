import { totalAvailableHeal } from '../../../core/src/sustain';

export const MINE_FOOD = [385, 379, 373, 361, 329, 333, 315];

// The ghost can fade on the final hit without advancing the quest. Reserve
// healing for the walk to the east door even during a long round.
export function treusReserve(hp: number, pack: readonly {id: number; count: number}[], starting: boolean) {
    const effective = hp + totalAvailableHeal(pack, MINE_FOOD);
    return { effective, leave: effective < (starting ? 155 : 95) };
}

// hauntedmine_boss_ghost.rs2 suspends the timer by the east door and removes
// the ghost beyond that zone. At x=2807 it is still present.
export const beyondTreusDoor = (x: number, z: number) => x >= 2808 && z >= 4451 && z <= 4460;
