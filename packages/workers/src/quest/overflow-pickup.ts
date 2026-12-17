// A quest NPC or loc that gives an item with inv_add while the pack is full drops the item that does not fit on the
// player's tile (rs-sdk InvOps.ts INV_ADD: World.addObj with the player as receiver, 200 ticks). World.addObj sets the
// pile's owner to that player (World.ts addObj, owner64 = receiver64), and Obj.ironmanReasonFor gives NONE when the
// owner is the player who takes it: the pickup keeps Iron Man status. Some NPCs give the item again on each talk while
// the pack holds none (Nulodion, nulodion.rs2:33-37), and each new copy drops too, so a talk loop never ends.
//
// This step watches the piles while a talk or a loc op runs. A pile that appears on the player's own tile in that
// window, on a tick with no free pack slot, is the overflow. Every other pile is never taken: a pile seen before the
// window, a pile on another tile, a pile that came while the pack had room, and a tile that also holds a pile the step
// cannot name as its own (ironman-ground.ts OwnGroundPiles: a pickup takes the first pile of an item on a tile).
// After the talk the step frees a slot (freeSlotPlan: a quest food beyond its reserve, else a raw junk item that no row
// of the plan order names) and takes each pile. With neither, it logs QUEST_OVERFLOW_STUCK and leaves the pile.

import { OwnGroundPiles, type GroundPile } from '../../../core/src/ironman-ground';
import { ownKillLootGuardOf } from '../../../core/src/loot';
import { waitUntil, type TickSource } from '../../../core/src/ticks';

export const PACK_SLOTS = 28;
/** Ticks after the last armed tick in which a new pile on the player's tile counts as overflow. */
export const OVERFLOW_WINDOW_TICKS = 30;
/** Raw items the step may drop for a slot: the random-event junk list (randomevents/model.ts JUNK, not on its facade). */
export const OVERFLOW_JUNK = /^(logs|(oak|willow|maple|yew|magic) logs|(copper|tin|iron|silver|gold|mithril|adamantite|runite) ore|coal|clay|raw .+|uncut .+)$/i;
/** Piles of one item on one tile that one give can drop: a full pack of non-stackable copies. */
const MAX_PILES = PACK_SLOTS;

export interface OverflowPile { id: number; x: number; z: number; count: number }

interface Tile { x: number; z: number; level: number }

const keyOf = (id: number, x: number, z: number): string => `${x},${z},${id}`;

/**
 * Names the overflow piles of the account's own talks and loc ops. `observe` runs once per tick with every visible
 * pile. The first read sets the baseline: a pile in view then is never overflow.
 */
export class OverflowPiles {
    private own = new OwnGroundPiles();
    private primed = false;
    private level = Number.NaN;
    private armedUntil = -1;
    private expectedTile = '';
    private lastTile = '';
    private found = new Set<string>();

    /** A talk or loc op of the account runs from this tick: piles on its tile for `windowTicks` may be overflow. */
    arm(tick: number, windowTicks = OVERFLOW_WINDOW_TICKS): void {
        this.armedUntil = Math.max(this.armedUntil, tick + windowTicks);
        this.expectedTile = '';
    }

    /** True while a talk or loc op window is open. */
    armed(tick: number): boolean {
        return tick <= this.armedUntil;
    }

    /**
     * Reads the visible piles of one tick. Returns the tile that this tick named as a possible overflow tile, so the
     * session loot guard can name the same piles (expectScriptSpawn).
     */
    observe(piles: readonly GroundPile[], tick: number, at: Tile | undefined, freeSlots: number): Tile | undefined {
        if (!at) return undefined;
        if (at.level !== this.level) {
            this.own.clear();
            this.found.clear();
            this.primed = false;
            this.level = at.level;
            this.expectedTile = '';
        }
        if (!this.primed) {
            this.own.observe(piles, tick, at);
            this.primed = true;
            this.lastTile = `${at.x},${at.z}`;
            return undefined;
        }
        let named: Tile | undefined;
        const tileKey = `${at.x},${at.z}`;
        // Only a tile the player stood on the tick before: a talk or loc op gives after the walk ends, and no tile of the
        // walk to it is named.
        const stationary = tileKey === this.lastTile;
        this.lastTile = tileKey;
        if (this.armed(tick) && stationary && tileKey !== this.expectedTile) {
            this.own.expectArea({ minX: at.x, maxX: at.x, minZ: at.z, maxZ: at.z }, tick, undefined, this.armedUntil - tick, MAX_PILES);
            this.expectedTile = tileKey;
            named = at;
        }
        const before = new Map<string, number>();
        for (const p of piles) {
            const k = keyOf(p.id, p.x, p.z);
            if (!before.has(k)) before.set(k, this.own.pilesAt(p));
        }
        this.own.observe(piles, tick, at);
        if (this.armed(tick) && freeSlots <= 0) {
            for (const p of piles) {
                if (p.x !== at.x || p.z !== at.z) continue;
                const k = keyOf(p.id, p.x, p.z);
                if (this.own.pilesAt(p) > (before.get(k) ?? 0)) this.found.add(k);
            }
        }
        for (const k of this.found) {
            const [x, z, id] = k.split(',').map(Number) as [number, number, number];
            if (this.own.pilesAt({ id, x, z }) === 0) this.found.delete(k);
        }
        return named;
    }

    /** Leaves these items on the floor for good: the quest needs no more of them. */
    release(ids: ReadonlySet<number>): void {
        for (const k of this.found) if (ids.has(Number(k.split(',')[2]))) this.found.delete(k);
    }

    /** The overflow piles in view that the account can take: every pile of the item on the tile is its own. */
    pending(piles: readonly GroundPile[]): OverflowPile[] {
        const out: OverflowPile[] = [];
        const listed = new Set<string>();
        for (const p of piles) {
            const k = keyOf(p.id, p.x, p.z);
            if (!this.found.has(k) || listed.has(k) || !this.own.isOwn(p)) continue;
            listed.add(k);
            out.push({ id: p.id, x: p.x, z: p.z, count: p.count ?? 1 });
        }
        return out;
    }
}

export interface PackItem { id: number; slot: number; count?: number; name?: string; optionsWithIndex?: { text: string; opIndex: number }[] }

export type FreeSlotPlan =
    | { kind: 'eat'; id: number; slot: number; opIndex: number }
    | { kind: 'drop'; id: number; slot: number };

/** The items that the account's plan rows name (scripts/ironman-live-run/plan-needs.ts planNeeds). */
export interface OverflowPlanNeeds {
    ids: ReadonlySet<number>;
    /** Lowercase item names. */
    names: ReadonlySet<string>;
}

/** True when a row of the plan names the item, by id or by name. */
export const planNamesItem = (needs: OverflowPlanNeeds, item: Pick<PackItem, 'id' | 'name'>): boolean =>
    needs.ids.has(item.id) || (!!item.name && needs.names.has(item.name.toLowerCase()));

/**
 * The pack slot to free for an overflow pickup, in this order:
 * 1. A quest food beyond its reserve (the most plentiful one). At full hitpoints (`healed`) the food is dropped, not
 *    eaten: a meal heals nothing then, and a drop needs no wait, while each eat waits out the last one (consume.rs2
 *    player_consume_item: %eat_delay, one meal in 3 ticks).
 * 2. A raw junk item (OVERFLOW_JUNK: logs, ores, raw food, uncut gems) that no row of the plan names (`needs`). With no
 *    `needs`, no junk is dropped: an ore or a log that a later row uses would cost a trip.
 * Never an item that is reserved, kept or lying in the overflow. Null: nothing may go, and the overflow stays.
 */
export function freeSlotPlan(pack: readonly PackItem[], o: { food: readonly number[]; reserved?: Readonly<Record<number, number>>; keep?: ReadonlySet<number>; floor?: ReadonlySet<number>; healed?: boolean; needs?: OverflowPlanNeeds }): FreeSlotPlan | null {
    const counts = new Map<number, number>();
    for (const i of pack) counts.set(i.id, (counts.get(i.id) ?? 0) + (i.count ?? 1));
    const spare = (id: number): number => (counts.get(id) ?? 0) - Math.max(0, o.reserved?.[id] ?? 0);
    const food = new Set(o.food);
    let best: FreeSlotPlan | null = null, bestSpare = 0;
    for (const i of pack) {
        if (!food.has(i.id) || o.keep?.has(i.id) || o.floor?.has(i.id)) continue;
        const op = i.optionsWithIndex?.find(x => /^eat$/i.test(x.text));
        if (!op || spare(i.id) <= bestSpare) continue;
        best = o.healed ? { kind: 'drop', id: i.id, slot: i.slot } : { kind: 'eat', id: i.id, slot: i.slot, opIndex: op.opIndex };
        bestSpare = spare(i.id);
    }
    if (best || !o.needs) return best;
    const needs = o.needs;
    const junk = [...pack].reverse().find(i => !!i.name && OVERFLOW_JUNK.test(i.name) && !planNamesItem(needs, i)
        && !o.keep?.has(i.id) && !o.floor?.has(i.id) && spare(i.id) > 0);
    return junk ? { kind: 'drop', id: junk.id, slot: junk.slot } : null;
}

export interface OverflowSession extends TickSource {
    direct(action: any): Promise<any>;
}

export interface OverflowPolicy {
    food: readonly number[];
    reserved?: () => Readonly<Record<number, number>>;
    /** The plan's item needs, read only when no food can go. Absent or failed: no junk is dropped. */
    planNeeds?: () => Promise<OverflowPlanNeeds>;
    log?: (line: string) => void;
}

const freeSlotsOf = (st: any): number => PACK_SLOTS - ((st?.inventory ?? []) as unknown[]).length;
const healed = (st: any): boolean => {
    const hp = (st?.skills ?? []).find((k: any) => k?.name === 'Hitpoints');
    return !!hp && hp.level >= hp.baseLevel;
};
const tileOf = (st: any): Tile | undefined => {
    const p = st?.player;
    return p && typeof p.worldX === 'number' && typeof p.worldZ === 'number' ? { x: p.worldX, z: p.worldZ, level: p.level ?? 0 } : undefined;
};

/**
 * The overflow step of one quest session: it reads the piles each tick, and `recover(label)` after a talk or a loc op
 * takes the overflow back. `stop()` ends the tick read.
 */
export function watchQuestOverflow(s: OverflowSession, policy: OverflowPolicy) {
    const piles = new OverflowPiles();
    const log = policy.log ?? ((line: string) => console.log(line));
    const read = (): void => {
        const st = s.sdk.getState();
        const at = tileOf(st);
        const named = piles.observe(st?.groundItems ?? [], s.tick(), at, freeSlotsOf(st));
        // The live Iron Man loot guard names its own piles the same way; without this it refuses the pickup.
        if (named) ownKillLootGuardOf(s)?.expectScriptSpawn?.(named.x, named.z, named.level, s.tick(), undefined, MAX_PILES, OVERFLOW_WINDOW_TICKS);
    };
    read();
    const off = s.onTick(read);
    const waitFor = (f: () => boolean, ticks: number): Promise<boolean> => waitUntil(s, () => f(), { timeoutTicks: ticks });
    // keep: pack items the step never eats or drops to free a slot.
    const recover = async (label: string, opts: { keep?: ReadonlySet<number>; stopped?: () => boolean } = {}): Promise<number> => {
        let picked = 0;
        for (let round = 0; round < 2 * MAX_PILES; round++) {
            if (opts.stopped?.()) break;
            const st = s.sdk.getState();
            const ground: GroundPile[] = st?.groundItems ?? [];
            const all = piles.pending(ground);
            const next = all[0];
            if (!next) break;
            const pack: PackItem[] = st?.inventory ?? [];
            let freed = '';
            if (freeSlotsOf(st) <= 0) {
                const choice = { food: policy.food, reserved: policy.reserved?.(), keep: opts.keep, floor: new Set(all.map(p => p.id)), healed: healed(st) };
                let plan = freeSlotPlan(pack, choice);
                let needsRead = 'not read';
                if (!plan && policy.planNeeds) {
                    try {
                        plan = freeSlotPlan(pack, { ...choice, needs: await policy.planNeeds() });
                        needsRead = 'read';
                    } catch (e) {
                        needsRead = `failed: ${String(e).slice(0, 120)}`;
                    }
                }
                if (!plan) {
                    log(`QUEST_OVERFLOW_STUCK ${JSON.stringify({ label, id: next.id, x: next.x, z: next.z, why: 'no spare food and no junk that the plan does not need', planNeeds: needsRead,
                        pack: pack.map(i => `${i.id}${i.name ? ` ${i.name}` : ''} x${i.count ?? 1}`) })}`);
                    break;
                }
                // An eat inside the last meal's 3 ticks does nothing (%eat_delay): it goes again after the wait.
                let ok = false;
                for (let send = 0; send < 3 && !ok; send++) {
                    const r = await s.direct(plan.kind === 'eat'
                        ? { type: 'useInventoryItem', slot: plan.slot, optionIndex: plan.opIndex, reason: 'SDK' }
                        : { type: 'dropItem', slot: plan.slot, reason: 'SDK' });
                    if (r?.success === false) break;
                    ok = await waitFor(() => freeSlotsOf(s.sdk.getState()) > 0, 3);
                }
                if (!ok) {
                    log(`QUEST_OVERFLOW_STUCK ${JSON.stringify({ label, id: next.id, why: `${plan.kind} ${plan.id} freed no slot` })}`);
                    break;
                }
                freed = `${plan.kind} ${plan.id}`;
            }
            const there = (): number => ((s.sdk.getState()?.groundItems ?? []) as GroundPile[]).filter(g => g.id === next.id && g.x === next.x && g.z === next.z).length;
            const there0 = there();
            const r = await s.direct({ type: 'pickupItem', x: next.x, z: next.z, itemId: next.id, reason: 'SDK' });
            // The pile leaves the ground list, at times a tick after the item shows in the pack: the next round must not
            // read it as still there.
            const took = r?.success !== false && await waitFor(() => there() < there0, 6);
            log(`QUEST_OVERFLOW_PICKUP ${JSON.stringify({ label, id: next.id, x: next.x, z: next.z, count: next.count, freed: freed || undefined, ok: took, tick: s.tick() })}`);
            if (!took) break;
            picked++;
        }
        return picked;
    };
    return {
        piles,
        /** Opens the overflow window for a talk or a loc op that starts now. */
        arm: (windowTicks = OVERFLOW_WINDOW_TICKS) => piles.arm(s.tick(), windowTicks),
        /** The overflow piles in view now. */
        pending: () => piles.pending(s.sdk.getState()?.groundItems ?? []),
        /** Leaves the overflow of these items on the floor. */
        release: (ids: ReadonlySet<number>) => piles.release(ids),
        recover,
        stop: off,
    };
}

export type QuestOverflow = ReturnType<typeof watchQuestOverflow>;
