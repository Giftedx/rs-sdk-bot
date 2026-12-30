// The one way to steal at the Ardougne baker's stalls: stand on the tucked tile east of the east stall and steal on the
// first tick the stall shows.
//
// Map facts (vendor/rs-sdk/server/content/maps/m41_51.jm2, region 2624,3264):
// - East stall: loc 2561 bakers_stall_stealing, 2x2, at 2667,3310 (local 43,46). It covers 2667-2668, 3310-3311.
// - Boxes at 2669,3311 (boxes3, local 45,47) and a barrel at 2669,3309 (local 45,45) shut the tile 2669,3310 in on
//   two sides. The only other way in is from the east.
// - The east Baker (npc 571 baker_merchant) spawns on 2669,3310 itself (NPC section, local 45,46). An NPC does not
//   block a player's tile.
// Rules (skill_thieving stealing.rs2, thieving.rs2 steal_from_stall):
// - A guard within 5 tiles with line of sight, not already in a fight, attacks the thief. The steal then fails.
// - The Baker within 5 tiles with line of sight refuses the steal. Wait for cover or move to a shielded side.
// - After a steal the stall is a bare market stall for 8 ticks (stealing.dbrow respawn_ticks), scaled by player count.
//   The thief clicks in the tick callback of the first state that shows the stall again: the earliest tick a click
//   can land.
// - A steal sets %marketthief_cake: the Baker's shop calls the guards for 1,500 logged-in ticks (BAKER_LOCK_TICKS).
import type { Session } from '../../../core/src/inprocess';
import { countWhere } from '../../../core/src/inventory-count';
import { plannedWait } from '../../../core/src/session-stand';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { geometricStallSight, ownerSeesTile, stallRecipes, stallSight, tileWatchedNextTick, type BakerNpc, type StallRecipe, type StallSight } from './stall-sight';

export const BAKER_EAST_STALL = { x: 2667, z: 3310, level: 0 } as const;
export const BAKER_TUCK_TILE = { x: 2669, z: 3310, level: 0 } as const;
export const BAKER_EAST_TILES = [
    BAKER_TUCK_TILE,
    { x: 2666, z: 3310, level: 0 },
    { x: 2666, z: 3311, level: 0 },
    { x: 2668, z: 3312, level: 0 },
    { x: 2667, z: 3312, level: 0 },
] as const;
// Static blockrange=true blockers around the east baker's stall (m41_51.jm2).
export const BAKER_EAST_BLOCKERS = [
    { x: 2667, z: 3310, width: 2, length: 2 }, // east baker's stall 2561
    { x: 2667, z: 3308, width: 2, length: 2 }, // south bare market stall 634
    { x: 2669, z: 3311, width: 1, length: 1 }, // boxes3 361
    { x: 2669, z: 3309, width: 1, length: 1 }, // barrel 362
    { x: 2669, z: 3308, width: 1, length: 1 }, // crates 359
] as const;
export const BAKER_STALL_FOOD = [1891, 2309, 1901] as const; // cake, bread, chocolate slice (stealing.dbrow loot)
export const STALL_COMBAT_WAIT_TICKS = 12;
/** The view past the stall, the boxes and the barrel. Nobody stands on one of them, so nobody sees from there. */
export const bakerEastSight: StallSight = (x, z, toX, toZ) =>
    !BAKER_EAST_BLOCKERS.some(b => x >= b.x && x < b.x + b.width && z >= b.z && z < b.z + b.length) && geometricStallSight(x, z, toX, toZ, BAKER_EAST_BLOCKERS);
const STALL_NAME = /^baker'?s stall$/i;
const GUARD = /^guard$/i;
const BAKER_COMBAT_REFUSAL = /can't steal from the market stall during combat/i;

export type TuckLoc = {
    id: number;
    name: string;
    x: number;
    z: number;
    level?: number;
    options?: readonly string[];
    optionsWithIndex?: readonly { text: string; opIndex: number }[];
};

/** The east baker's stall when it shows with its Steal option; none while it is a bare market stall. */
export function tuckStall(locs: readonly TuckLoc[]): TuckLoc | undefined {
    return locs.find(
        l =>
            l.x === BAKER_EAST_STALL.x &&
            l.z === BAKER_EAST_STALL.z &&
            (l.level ?? 0) === 0 &&
            STALL_NAME.test(l.name) &&
            [...(l.options ?? []), ...(l.optionsWithIndex ?? []).map(o => o.text)].some(o => /steal/i.test(o)),
    );
}

export const stealOption = (l: TuckLoc) => l.optionsWithIndex?.find(o => /steal/i.test(o.text))?.opIndex ?? 2;

/** Only a guard stops the thief: one that sees the tucked tile now or after one step. */
export function guardSeesTuck(npcs: readonly BakerNpc[], sight: StallSight): boolean {
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    return tileWatchedNextTick(BAKER_TUCK_TILE, npcs, { ...recipe, owners: [] }, sight, 0);
}

/** True when the Baker has line of sight within 5 tiles of `tile` (stealing_check_for_owner). */
export function bakerSeesTile(tile: { x: number; z: number }, npcs: readonly BakerNpc[], sight: StallSight): boolean {
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    return ownerSeesTile(recipe, tile, 0, npcs, sight);
}

/** Picks the best safe tile around the east baker's stall: prefers the tucked tile, else the first shielded alternate. */
export function pickBakerEastTile(
    current: { x: number; z: number; level: number },
    npcs: readonly BakerNpc[],
    guardSight: StallSight,
    ownerSight: StallSight,
    avoidCurrent = false,
): { x: number; z: number; level: number } | null {
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    const guardOnly = { ...recipe, owners: [] };
    const safe = (tile: { x: number; z: number; level: number }) =>
        !tileWatchedNextTick(tile, npcs, guardOnly, guardSight, 0) && !ownerSeesTile(recipe, tile, 0, npcs, ownerSight);
    if (avoidCurrent) return BAKER_EAST_TILES.find(t => (t.x !== current.x || t.z !== current.z) && safe(t)) ?? null;
    if (safe(BAKER_TUCK_TILE) && ((current.x === BAKER_TUCK_TILE.x && current.z === BAKER_TUCK_TILE.z) || !safe(current))) {
        return BAKER_TUCK_TILE;
    }
    if (safe(current)) return current;
    return BAKER_EAST_TILES.find(safe) ?? null;
}

/** Reports whether combat prevents stealing and whether a guard is actively engaged beside the thief. */
export function stallCombatState(
    state: {
        player?: { worldX: number; worldZ: number; combat?: { inCombat?: boolean } };
        nearbyNpcs?: readonly BakerNpc[];
    } | null | undefined,
    recipe: StallRecipe,
    combatMessageSeen = false,
): { inCombat: boolean; guardEngaged: boolean } {
    const p = state?.player;
    const inCombat = Boolean(p?.combat?.inCombat) || combatMessageSeen;
    const guardEngaged =
        inCombat &&
        !!p &&
        (state?.nearbyNpcs ?? []).some(
            n =>
                (GUARD.test(n.name) || recipe.guards.includes(n.id)) &&
                n.inCombat &&
                Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) <= 2,
        );
    return { inCombat, guardEngaged };
}

export type TuckAction = 'done' | 'walk' | 'eat' | 'stop' | 'drop' | 'full' | 'steal';

/** The next action at the stall. The steal waits for the stall to show and for no guard to see the tile. */
export function tuckAction(v: {
    done: boolean;
    atTuck: boolean;
    hpLow: boolean;
    canEat: boolean;
    free: number;
    canDrop: boolean;
}): TuckAction {
    if (v.done) return 'done';
    if (v.hpLow) return v.canEat ? 'eat' : 'stop';
    if (!v.atTuck) return 'walk';
    if (v.free <= 0) return v.canDrop ? 'drop' : 'full';
    return 'steal';
}

// A click sent in the callback of tick T is handled in tick T+1. The loot and the bare stall show in the state of T+2 at
// the latest. A stall that still shows with no new loot at T+2 refused the click (the Baker saw it): the next click
// leaves in that same callback. A stall that a rival stole bare clears the click after 3 ticks.
export const TUCK_REFUSED_TICKS = 2;
export type TuckPending = { tick: number; loot: number };
export function tuckTick(v: { pending: TuckPending | null; tick: number; loot: number; stallUp: boolean; guard: boolean }): {
    pending: TuckPending | null;
    click: boolean;
    result?: 'stolen' | 'refused' | 'lost';
} {
    let result: 'stolen' | 'refused' | 'lost' | undefined;
    let pending = v.pending;
    if (pending) {
        const age = v.tick - pending.tick;
        if (v.loot > pending.loot) result = 'stolen';
        else if (v.stallUp && age >= TUCK_REFUSED_TICKS) result = 'refused';
        else if (!v.stallUp && age > TUCK_REFUSED_TICKS) result = 'lost';
        else return { pending, click: false };
        pending = null;
    }
    if (result === 'stolen' || !v.stallUp || v.guard) return { pending: null, click: false, result };
    return { pending: { tick: v.tick, loot: v.loot }, click: true, result };
}

export type TuckOptions = {
    /** True when the caller has enough. */
    done: () => boolean;
    /** The last tick of the work. */
    deadline: number;
    /** False drops that loot when the pack needs room. Default keeps every stall food. */
    keep?: (id: number) => boolean;
    /** True when Hitpoints are too low to risk a guard. */
    hpLow?: () => boolean;
    /** Eats one bite. False when no food is left. */
    eat?: () => Promise<boolean>;
    /** Walks to the tucked tile. Default: the session walker. */
    walkTo?: (t: typeof BAKER_TUCK_TILE) => Promise<unknown>;
    /** Line of sight. Default: the client collision map, else the stalls as blockers. */
    sight?: StallSight;
    /** Ends the visit with `guard` after a guard kept the stall shut for that many ticks in a row. Default: wait for him in game. */
    maxWatched?: number;
    /** Runs in the tick callback that shows the loot of each steal. */
    onSteal?: () => void;
};

export type TuckResult = { stolen: number; refused: number; guardTicks: number; ticks: number; why: TuckAction | 'deadline' | 'combat' | 'guard' };

const at = (s: Session) => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ, level: p.level ?? 0 } : undefined;
};
const onTile = (p: { x: number; z: number; level: number } | undefined, tile: { x: number; z: number; level: number }) =>
    !!p && p.x === tile.x && p.z === tile.z && p.level === tile.level;

/** Steals at the east baker's stall from the tucked tile (falling back around the stall if the Baker watches it) until `done`, combat, the deadline, low Hitpoints or a full pack. */
export async function stealAtBakerTuck(s: Session, o: TuckOptions): Promise<TuckResult> {
    const start = s.tick();
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    const ownerSight: StallSight = o.sight ?? bakerEastSight;
    // A guard looks past the same boxes and barrel, and past each stall that shows.
    const stalls = o.sight ?? (await stallSight(s, recipe));
    const sight: StallSight = (x, z, toX, toZ, level) => ownerSight(x, z, toX, toZ, level) && (!stalls || stalls(x, z, toX, toZ, level));
    const keep = o.keep ?? (() => true);
    const isLoot = (id: number) => (BAKER_STALL_FOOD as readonly number[]).includes(id);
    const loot = () => countWhere(s.sdk.getInventory(), i => isLoot(i.id));
    const extra = () => s.sdk.getInventory().find(i => isLoot(i.id) && !keep(i.id));
    let activeTile: { x: number; z: number; level: number } = BAKER_TUCK_TILE;
    let stolen = 0, refused = 0, guardTicks = 0, walks = 0;
    let ownerBlockedTicks = 0, consecRefused = 0, combatTicks = 0, watched = 0;
    let msgCursor = Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).map((m: any) => m.observationId ?? m.tick ?? -1));
    // The click in flight outlives one wait: a wait can time out in the tick that sends a click.
    let pending: TuckPending | null = null;
    const finish = (why: TuckResult['why']): TuckResult => {
        const r = { stolen, refused, guardTicks, ticks: s.tick() - start, why };
        console.log(`BAKER_TUCK ${JSON.stringify(r)}`);
        return r;
    };
    while (s.tick() < o.deadline) {
        const st = s.sdk.getState();
        if (st?.dialog?.isOpen) {
            await s.bot.dismissBlockingUI();
            continue;
        }
        const act = tuckAction({
            done: o.done(),
            atTuck: onTile(at(s), activeTile),
            hpLow: o.hpLow?.() ?? false,
            canEat: !!o.eat,
            free: 28 - s.sdk.getInventory().length,
            canDrop: !!extra(),
        });
        if (act === 'done' || act === 'stop' || act === 'full') return finish(act);
        if (act === 'eat') {
            if (!(await o.eat!())) return finish('stop');
            continue;
        }
        if (act === 'drop') {
            await s.direct({ type: 'dropItem', slot: extra()!.slot, reason: 'SDK' });
            await waitTicks(s, 1);
            continue;
        }
        if (act === 'walk') {
            if (walks++ >= 3) throw Error(`baker tuck tile ${activeTile.x},${activeTile.z} not reached`);
            const p = at(s);
            const far = !p || p.level !== 0 || Math.max(Math.abs(p.x - activeTile.x), Math.abs(p.z - activeTile.z)) > 12;
            if (far && o.walkTo) await o.walkTo(BAKER_TUCK_TILE);
            if (typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client)) {
                const walker = await sessionWalker(s, { noFareFloat: true });
                await walkPath(walker, [{ x: activeTile.x, z: activeTile.z, tol: 0 }], { stop: () => s.tick() >= o.deadline });
            } else {
                await s.bot.walkTo(activeTile.x, activeTile.z, 0, { timeout: 8000 });
            }
            continue;
        }
        let combatExit = false;
        let reposition = false;
        let shut = false;
        // act === 'steal': one look a tick, each in the tick callback, with no await between the look and the click.
        await waitUntil(
            s,
            state => {
                // The loot of the click in flight can be what makes the caller done: count it before the wait ends.
                const halt = o.done() || (o.hpLow?.() ?? false);
                const msgs = (state?.gameMessages ?? []) as readonly { text?: string; tick?: number; observationId?: number }[];
                let combatMsg = false;
                for (const m of msgs) {
                    const cur = m.observationId ?? m.tick ?? -1;
                    if (cur > msgCursor) {
                        msgCursor = cur;
                        if (BAKER_COMBAT_REFUSAL.test(m.text ?? '')) combatMsg = true;
                    }
                }
                const npcs = (state?.nearbyNpcs ?? []) as readonly BakerNpc[];
                const combat = stallCombatState(state, recipe, combatMsg);
                if (!halt && combat.inCombat) {
                    combatTicks++;
                    if (combat.guardEngaged || combatTicks >= STALL_COMBAT_WAIT_TICKS) {
                        combatExit = true;
                        return true;
                    }
                } else {
                    combatTicks = 0;
                }
                const stall = tuckStall((state?.nearbyLocs ?? []) as readonly TuckLoc[]);
                const guard = !halt && !combat.inCombat && !!stall && tileWatchedNextTick(activeTile, npcs, { ...recipe, owners: [] }, sight, 0);
                const owner = !halt && !combat.inCombat && !!stall && bakerSeesTile(activeTile, npcs, ownerSight);
                if (guard) guardTicks++;
                // A bare stall says nothing about the guard, so the count goes on when the stall shows again.
                watched = guard ? watched + 1 : stall ? 0 : watched;
                if (guard || owner) plannedWait(s);
                const step = tuckTick({ pending, tick: s.tick(), loot: loot(), stallUp: !!stall, guard: guard || owner || combat.inCombat || halt });
                if (step.result === 'stolen') {
                    stolen++;
                    ownerBlockedTicks = 0;
                    consecRefused = 0;
                    o.onSteal?.();
                }
                if (step.result === 'refused') {
                    refused++;
                    consecRefused++;
                }
                if (!halt && !combat.inCombat && !!stall && owner) ownerBlockedTicks++;
                else if (!owner && step.result !== 'refused') ownerBlockedTicks = 0;
                if (step.result === 'stolen') {
                    // The stall is bare for 8 ticks: unwanted loot drops now, so the pack never fills with it.
                    const e = extra();
                    if (e && !o.done() && typeof s.direct === 'function') void s.direct({ type: 'dropItem', slot: e.slot, reason: 'SDK' });
                }
                // A refusal settles the old click. Choose a stand before committing the proposed retry.
                pending = step.click ? null : step.pending;
                if (halt || s.sdk.getInventory().length >= 28) return !pending;
                if (!pending && o.maxWatched !== undefined && watched >= o.maxWatched) return (shut = true);
                if (!combat.inCombat && !pending) {
                    const onAlt = activeTile.x !== BAKER_TUCK_TILE.x || activeTile.z !== BAKER_TUCK_TILE.z;
                    if (
                        onAlt &&
                        guard &&
                        !tileWatchedNextTick(BAKER_TUCK_TILE, npcs, { ...recipe, owners: [] }, sight, 0) &&
                        !bakerSeesTile(BAKER_TUCK_TILE, npcs, ownerSight)
                    ) {
                        activeTile = BAKER_TUCK_TILE;
                        walks = 0;
                        ownerBlockedTicks = 0;
                        consecRefused = 0;
                        reposition = true;
                        return true;
                    }
                    if (ownerBlockedTicks >= 4 || consecRefused >= 3) {
                        const alt = pickBakerEastTile(activeTile, npcs, sight, ownerSight, consecRefused >= 3);
                        if (alt && (alt.x !== activeTile.x || alt.z !== activeTile.z)) {
                            activeTile = alt;
                            walks = 0;
                            ownerBlockedTicks = 0;
                            consecRefused = 0;
                            reposition = true;
                            return true;
                        }
                    }
                }
                if (step.click && stall && typeof s.direct === 'function') {
                    pending = step.pending;
                    void s.direct({ type: 'interactLoc', x: stall.x, z: stall.z, locId: stall.id, optionIndex: stealOption(stall), reason: 'SDK' } as never);
                }
                return false;
            },
            { timeoutTicks: Math.max(1, Math.min(20, o.deadline - s.tick())) },
        );
        if (combatExit) return finish('combat');
        if (shut) return finish('guard');
        if (reposition) {
            reposition = false;
            continue;
        }
    }
    return finish('deadline');
}
