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
// - The Baker within 5 tiles with line of sight only refuses the steal. The refused click costs no tick that a wait
//   would not, so the thief keeps clicking while the Baker looks.
// - After a steal the stall is a bare market stall for 8 ticks (stealing.dbrow respawn_ticks), scaled by player count.
//   The thief clicks in the tick callback of the first state that shows the stall again: the earliest tick a click
//   can land.
// - A steal sets %marketthief_cake: the Baker's shop calls the guards for 1,500 logged-in ticks (BAKER_LOCK_TICKS).
import type { Session } from '../../../core/src/inprocess';
import { countWhere } from '../../../core/src/inventory-count';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { geometricStallSight, stallRecipes, stallSight, tileWatchedNextTick, type BakerNpc, type StallSight } from './stall-sight';

export const BAKER_EAST_STALL = { x: 2667, z: 3310, level: 0 } as const;
export const BAKER_TUCK_TILE = { x: 2669, z: 3310, level: 0 } as const;
export const BAKER_STALL_FOOD = [1891, 2309, 1901] as const; // cake, bread, chocolate slice (stealing.dbrow loot)
const STALL_NAME = /^baker'?s stall$/i;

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
    /** Runs in the tick callback that shows the loot of each steal. */
    onSteal?: () => void;
};

export type TuckResult = { stolen: number; refused: number; guardTicks: number; ticks: number; why: TuckAction | 'deadline' };

const at = (s: Session) => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ, level: p.level ?? 0 } : undefined;
};
const onTuck = (p: { x: number; z: number; level: number } | undefined) =>
    !!p && p.x === BAKER_TUCK_TILE.x && p.z === BAKER_TUCK_TILE.z && p.level === BAKER_TUCK_TILE.level;

/** Steals at the east baker's stall from the tucked tile until `done`, the deadline, low Hitpoints or a full pack. */
export async function stealAtBakerTuck(s: Session, o: TuckOptions): Promise<TuckResult> {
    const start = s.tick();
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    const clientSight = o.sight ?? (await stallSight(s, recipe));
    const sight: StallSight =
        clientSight ??
        ((x, z, toX, toZ) =>
            geometricStallSight(
                x,
                z,
                toX,
                toZ,
                (s.sdk.getState()?.nearbyLocs ?? []).filter(l => /stall/i.test(l.name)).map(l => ({ x: l.x, z: l.z, width: 2, length: 2 })),
            ));
    const keep = o.keep ?? (() => true);
    const isLoot = (id: number) => (BAKER_STALL_FOOD as readonly number[]).includes(id);
    const loot = () => countWhere(s.sdk.getInventory(), i => isLoot(i.id));
    const extra = () => s.sdk.getInventory().find(i => isLoot(i.id) && !keep(i.id));
    let stolen = 0, refused = 0, guardTicks = 0, walks = 0;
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
            atTuck: onTuck(at(s)),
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
            if (walks++ >= 3) throw Error(`baker tuck tile ${BAKER_TUCK_TILE.x},${BAKER_TUCK_TILE.z} not reached`);
            const p = at(s);
            const far = !p || p.level !== 0 || Math.max(Math.abs(p.x - BAKER_TUCK_TILE.x), Math.abs(p.z - BAKER_TUCK_TILE.z)) > 12;
            if (far && o.walkTo) await o.walkTo(BAKER_TUCK_TILE);
            if (typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client)) {
                const walker = await sessionWalker(s, { noFareFloat: true });
                await walkPath(walker, [{ x: BAKER_TUCK_TILE.x, z: BAKER_TUCK_TILE.z, tol: 0 }], { stop: () => s.tick() >= o.deadline });
            } else {
                await s.bot.walkTo(BAKER_TUCK_TILE.x, BAKER_TUCK_TILE.z, 0, { timeout: 8000 });
            }
            continue;
        }
        // act === 'steal': one look a tick, each in the tick callback, with no await between the look and the click.
        await waitUntil(
            s,
            state => {
                // The loot of the click in flight can be what makes the caller done: count it before the wait ends.
                const halt = o.done() || (o.hpLow?.() ?? false);
                const stall = tuckStall((state?.nearbyLocs ?? []) as readonly TuckLoc[]);
                const guard = !halt && !!stall && guardSeesTuck((state?.nearbyNpcs ?? []) as readonly BakerNpc[], sight);
                if (guard) guardTicks++;
                const step = tuckTick({ pending, tick: s.tick(), loot: loot(), stallUp: !!stall, guard: guard || halt });
                if (step.result === 'stolen') {
                    stolen++;
                    o.onSteal?.();
                }
                if (step.result === 'refused') refused++;
                if (step.result === 'stolen') {
                    // The stall is bare for 8 ticks: unwanted loot drops now, so the pack never fills with it.
                    const e = extra();
                    if (e && !o.done() && typeof s.direct === 'function') void s.direct({ type: 'dropItem', slot: e.slot, reason: 'SDK' });
                }
                pending = step.pending;
                if (step.click && stall && typeof s.direct === 'function') {
                    void s.direct({ type: 'interactLoc', x: stall.x, z: stall.z, locId: stall.id, optionIndex: stealOption(stall), reason: 'SDK' } as never);
                }
                if (halt || s.sdk.getInventory().length >= 28) return !pending;
                return false;
            },
            { timeoutTicks: Math.max(1, Math.min(20, o.deadline - s.tick())) },
        );
    }
    return finish('deadline');
}
