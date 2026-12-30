import { foodTotalHeal, resolveQuestFood, totalAvailableHeal } from '../../../core/src/sustain';
import { journalText } from '../../../core/src/quest-journal';

export const MINE_FOOD = [385, 379, 373, 361, 329, 333, 315];

// The cart runs keep the same destination until the player reaches a safe tile.
// Retry a stalled walk without interrupting an active path or the next leg.
export async function runMineLane(
    q: Parameters<typeof followMineTarget>[0], run: (x: number, z: number) => Promise<unknown>,
    x: number, z: number, ticks: number,
) {
    let still = 0;
    for (let i = 0; i <= ticks; i++) {
        const p = q.pos();
        if (p?.worldX === x && p.worldZ === z) return true;
        if (i === ticks) break;
        const px = p?.worldX, pz = p?.worldZ;
        if (i === 0 || still >= 2) {
            await run(x, z);
            still = 0;
        }
        await q.waitTicks(1);
        const next = q.pos();
        still = px === next?.worldX && pz === next?.worldZ ? still + 1 : 0;
    }
    return false;
}

// The wall separates the valve from the lift. Prayer toggles clear the
// interaction but preserve movement, so queue only the walk around the wall.
export async function approachMineLift(
    q: Parameters<typeof followMineTarget>[0], run: (x: number, z: number) => Promise<unknown>,
) {
    const start = q.pos();
    if (start?.worldX !== 2807 || start.worldZ !== 4496) return;
    const result = await run(2807, 4493);
    if (result && typeof result === 'object' && 'success' in result && result.success === false) return;
    await followMineTarget(q, () => {
        const p = q.pos();
        // Target on the final diagonal so the operation is queued before
        // arrival. The valve side also lies within four tiles of the lift.
        return !!p && p.worldX >= 2803 && p.worldX <= 2807 && p.worldZ >= 4493 && p.worldZ <= 4495;
    });
}

// A lever across the tunnel can take 43 running ticks. Preserve the queued
// interaction during movement, and let the normal quest retry handle a stop.
export async function followMineTarget(q: {
    pos(): { worldX: number; worldZ: number } | undefined;
    waitTicks(ticks: number): Promise<void>;
}, observed: () => boolean) {
    let still = 0;
    for (let i = 0; i < 48 && !observed(); i++) {
        const before = q.pos();
        if (!before) return;
        const { worldX, worldZ } = before;
        await q.waitTicks(1);
        const after = q.pos();
        if (!after) return;
        still = worldX === after.worldX && worldZ === after.worldZ ? still + 1 : 0;
        if (still === 2) return;
    }
}

// Rev 289 exact movement over the cart and the last step of the forced wade.
export function mineLandingTicks(x: number, z: number) {
    if (x === 3444 && z === 3236) return 3;
    if (x === 2725 && z === 4452) return 1;
    return 0;
}

// hauntedmine_journal.rs2 distinguishes boss_found from boss_defeated even
// when the kill page closes. Zero HP alone does not establish defeat.
export function treusDefeated(body: string): boolean | undefined {
    const text = journalText(body);
    if (/I should now find where to use this key\./i.test(text)) return true;
    if (/Now I can continue my search for the crystals\./i.test(text)) return false;
    return undefined;
}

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

/**
 * The way over the z 4456 cart track east of the crane, from 2791,4455 to 2794,4457 or back. A cart is an NPC and blocks
 * its tile. Live HaggisBTW stood 640 ticks at 2794,4455 before a cart parked on 2794,4456 until its food was gone. The
 * west way crosses 2792,4456 on a diagonal run, so neither way stops on the track. `flip` takes the other way after a
 * walk that did not arrive.
 */
export function treusTrackCross(npcs: readonly { x: number; z: number }[], north: boolean, flip = false): Array<[number, number]> {
    const parked = npcs.some(n => n.x === 2794 && n.z === 4456);
    const way: Array<[number, number]> = parked !== flip ? [[2791, 4455], [2793, 4457], [2794, 4457]] : [[2791, 4455], [2794, 4455], [2794, 4457]];
    return north ? way : way.reverse();
}

/** The animation that the ghost plays on each attack, for one tick (hauntedmine_boss_ghost.rs2 hauntedmine_boss_timer). */
export const TREUS_ATTACK_ANIM = 1435;

/**
 * Is this leg the way between the west end and the north cast tile? The crane blocks row 4461 there, so the run takes
 * 2 ticks on the z 4462 cart track. A cart that catches the player rolls a hit of up to 10 on each tick, where any
 * other attack rolls one in 5 ticks: it cost 32 and 28 Hitpoints in two of three fights (hosted run 52674523341).
 */
export const treusNorthLeg = (x: number, z: number, wx: number, wz: number) =>
    z >= 4459 && z <= 4461 && wz === 4461 && (x <= 2783 && wx >= 2786 || x >= 2786 && x <= 2789 && wx <= 2783);

/** The ghost attacks once in 5 ticks, so the 3 ticks after an attack are free. A dead or absent ghost sends no cart. */
export const treusTrackFree = (ghost: { animId?: number; hp?: number | null } | undefined) =>
    !ghost || ghost.hp === 0 || ghost.animId === TREUS_ATTACK_ANIM;

// The ghost can fade on the final hit without advancing the quest. Reserve
// healing for the walk to the east door even during a long round. The walk takes 13 to 19 ticks, and the ghost attacks
// once in 5 ticks for 10 at most under Protect from Missiles (hauntedmine_boss_ghost.rs2), so it costs 40 at most. A
// limit of 95 ended two hosted fights with 91 and 92 left (cut sweep 51837585403, seed 9).
export const TREUS_EXIT_RESERVE = 60;
export function treusReserve(hp: number, pack: readonly {id: number; count: number}[], starting: boolean) {
    // Every meal the quest eater takes counts: MINE_FOOD first, then the bass and cakes the sweep stages (sweep-plan MEALS).
    const effective = hp + totalAvailableHeal(pack, resolveQuestFood(MINE_FOOD));
    return { effective, leave: effective < (starting ? 155 : TREUS_EXIT_RESERVE) };
}

// The damage that the owned food must cover without a trip for more. 33 won fights took 152 at most. Two hosted fights took
// 131 and 134 while the ghost lost 81 of its 100 Hitpoints (cut sweep 51837585403, seed 9), so about 165 to its end.
export const TREUS_WORST_DAMAGE = 165;
/** A longer fight took 206 before the ghost was dead (hosted run 52674523341, seed 9). Owned food in a free slot is free, so the pack takes this much. */
export const TREUS_LONG_DAMAGE = 230;
/** Whether these meals carry the worst fight and still leave the exit reserve. */
export const treusCovered = (hp: number, pack: readonly { id: number; count: number }[], damage = TREUS_WORST_DAMAGE): boolean =>
    !treusReserve(treusReserve(hp, pack, true).effective - damage, [], false).leave;

/**
 * The owned food to add to a pack that does not carry the worst fight, the best healing first. A meal count alone lets a
 * pack of trout and salmon in. Pies and pizzas count here, because the script eats each food (resolveQuestFood).
 */
export function treusTopUp(hp: number, pack: readonly { id: number; count: number }[], bank: readonly { id: number; count: number }[], slots: number, damage = TREUS_WORST_DAMAGE): { id: number; count: number }[] {
    const out: { id: number; count: number }[] = [];
    const foods = bank.filter(i => i.count > 0 && foodTotalHeal(i.id) !== undefined).sort((a, b) => foodTotalHeal(b.id)! - foodTotalHeal(a.id)!);
    for (const food of foods) {
        for (let n = 0; n < food.count && slots > 0 && !treusCovered(hp, [...pack, ...out], damage); n++, slots--) {
            const row = out.find(i => i.id === food.id);
            if (row) row.count++;
            else out.push({ id: food.id, count: 1 });
        }
    }
    return out;
}

// hauntedmine_boss_ghost.rs2 suspends the timer by the east door and removes
// the ghost beyond that zone. At x=2807 it is still present.
export const beyondTreusDoor = (x: number, z: number) => x >= 2808 && z >= 4451 && z <= 4460;

/** The tile where the key wakes the ghost (hauntedmine_boss_ghost.rs2: npc_add at 0_43_69_36_42). No fight spot is on it. */
const TREUS_WAKE = { x: 2788, z: 4458 };
type GhostNpc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number };

/**
 * The ghost of this account. Each player in the boss room has an own ghost (npc_attacking_uid), and each client sees all
 * of them. `wake` runs at each Take of the key and `see` on each tick: the ghost that stands on the wake tile and was
 * not in view at the Take is the own one. A ghost keeps its index while it changes to its faded form and back. A Take
 * that wakes no ghost, because the own one still lives, keeps the ghost of before.
 */
export function treusOwnGhost() {
    let others = new Set<number>(), mine: number | undefined, waking = false;
    const ghosts = (npcs: readonly GhostNpc[]) => npcs.filter(n => /treus dayth|^ghost$/i.test(n.name));
    return {
        wake(npcs: readonly GhostNpc[]) {
            others = new Set(ghosts(npcs).map(n => n.index));
            waking = true;
        },
        see(npcs: readonly GhostNpc[]) {
            if (!waking) return;
            const own = ghosts(npcs).find(n => !others.has(n.index) && (n.tileX ?? n.x) === TREUS_WAKE.x && (n.tileZ ?? n.z) === TREUS_WAKE.z);
            if (own) { mine = own.index; waking = false; }
        },
        find<T extends GhostNpc>(npcs: readonly T[]): T | undefined {
            return mine === undefined ? undefined : npcs.find(n => n.index === mine && /treus dayth|^ghost$/i.test(n.name));
        },
    };
}

/** The boss level east of the crane: the part of the room where the fight is, and the space outside its door. */
export const onTreusFloor = (at: { x: number; z: number; level?: number }): boolean =>
    (at.level ?? 0) === 0 && (at.x >= 2775 && at.x < 2799 && at.z >= 4450 && at.z <= 4463 || at.x >= 2799 && at.x <= 2812 && at.z >= 4450 && at.z <= 4460);

export type TreusBossNpc = { hp?: number; maxHp?: number } | null | undefined;

// A dying Treus Dayth remains in nearbyNpcs for ~npc_death's npc_delay(2) (3 ticks) at hp=0
// after hauntedmine_boss_death has already set %hauntedmine = ^hauntedmine_boss_defeated.
// Only a living ghost (hp > 0, or undefined hp before bar updates) counts as an active boss.
export function isLiveTreusBoss(npc: TreusBossNpc): boolean {
    if (!npc) return false;
    return typeof npc.hp === 'number' ? npc.hp > 0 : true;
}

// Takes the reward key (4077) after a Treus Dayth round.
// When `defeated` is true (%hauntedmine >= ^hauntedmine_boss_defeated, hauntedmine_boss_ghost.rs2:30-35),
// taking the key never spawns a new boss; waiting on raw `!!boss()` would short-circuit on the dying
// hp=0 ghost during ~npc_death and exhaust all rounds before inv_add(4077) arrives.
export async function takeTreusRewardKey<K>(opts: {
    hasKey: () => boolean;
    defeated: () => boolean;
    boss: () => TreusBossNpc;
    keyNpc: () => K | undefined;
    dialogOpen: () => boolean;
    takeKey: (k: K) => Promise<unknown>;
    waitUntil: (ok: () => boolean, ticks: number) => Promise<unknown>;
    shut: () => Promise<unknown>;
}): Promise<boolean> {
    const respawned = () => !opts.defeated() && isLiveTreusBoss(opts.boss());
    const attempts = opts.defeated() ? 4 : 2;
    for (let attempt = 0; attempt < attempts && !opts.hasKey() && !respawned(); attempt++) {
        const k = opts.keyNpc();
        if (k) await opts.takeKey(k);
        await opts.waitUntil(() => opts.hasKey() || respawned() || (!opts.defeated() && opts.dialogOpen()), attempt === 0 ? 15 : 6);
        // hauntedmine_boss_ghost.rs2:31-34: inv_add(reward_key) precedes p_delay(0); npc_del; ~mesbox(...).
        if (opts.hasKey()) {
            await opts.waitUntil(() => opts.dialogOpen(), 2);
            await opts.shut();
            return true;
        }
        if (opts.dialogOpen()) {
            await opts.shut();
            await opts.waitUntil(() => opts.hasKey() || respawned(), 10);
            if (opts.hasKey()) return true;
        }
    }
    return opts.hasKey();
}

/**
 * Whether Protect from Missiles stays on for the whole time in the Treus room: a pickaxe then hits up to 10, not 15
 * (hauntedmine_boss_ghost.rs2). No attack reaches `home`, so the prayer rests there. A steady protection takes one
 * prayer point in 5 ticks.
 */
export const treusSteadyPrayer = (at: { x: number; z: number }, home: { x: number; z: number }, points: number): boolean =>
    points > 0 && at.x < 2799 && (at.x !== home.x || at.z !== home.z);
