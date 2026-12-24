// Goutweed from the Troll Stronghold storeroom crate for strict Herblore after Eadgar's Ruse. Each take gives one
// goutweed, and the sleeping guard then knocks the player out to KNOCKOUT_TILE (quest_eadgar.rs2 oploc1 and the
// queues eadgar_take_goutweed, troll_guard_knockout, troll_guard_teleport). The walk back to the crate times the 8
// patrol guards (goutweed-guards.ts): each tick the bot plans the earliest safe walk on the collision map and clicks
// the next tile. Sanfew swaps each goutweed for one ~randomherb.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { foodTotalHeal } from '../../../core/src/sustain';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import {
    CRATE_TILE, GOUTWEED_CRATE, GOUTWEED_CRATE_TARGETS, GOUTWEED_PRECLICK_TARGETS, GUARD_PATROLS, KNOCKOUT_TILE,
    patrolLoop, phasesOf, planCrateWalk,
    type CanStep, type CrateTarget, type GuardStep, type Tile, type TrackedGuard,
} from './goutweed-guards';

export const GOUTWEED_ID = 3261;
/** Herbs gathered per full goutweed trip (28 pack slots minus 4 rune stacks). */
export const GOUTWEED_TRIP_HERBS = 24;
/** Herblore XP per goutweed: 82 live trips of five runs gave 23,500 XP a trip, and this counts 21,600. A run that rolls
 *  less buys the rest itself (MAX_GOUTWEED_RUNE_RESTOCKS). */
export const GOUTWEED_HERB_XP = 900;
export const GOUTWEED_TRIP_XP = GOUTWEED_TRIP_HERBS * GOUTWEED_HERB_XP;
/** The trips that the Lundail order pays for. Herblore 87->99 (553,000 XP) takes 26 at GOUTWEED_TRIP_XP. */
export const GOUTWEED_TRIPS = 30;
/** City/secondary supply teleport casts plus two Watchtower casts (4 laws) kept above forward goutweed trips. */
export const GOUTWEED_SUPPLY_CASTS = 18;
export const GOUTWEED_SUPPLY_LAWS = GOUTWEED_SUPPLY_CASTS + 4;
/** Laws reserved above remaining forward goutweed trips before taking optional return Falador Teleports
 *  (covers secondary teleports + two Watchtower casts while keeping full Sanfew return-teleport coverage). */
export const GOUTWEED_RETURN_RESERVE_LAWS = 20;
export const GOUTWEED_SUPPLY_AIRS = 3 * GOUTWEED_SUPPLY_CASTS;
export const GOUTWEED_SUPPLY_FIRES = GOUTWEED_SUPPLY_CASTS;
export const GOUTWEED_SUPPLY_WATERS = GOUTWEED_SUPPLY_CASTS;
/** Maximum bounded mid-stage rune replenishment visits per Herblore session when actual herb yield falls below budget. */
export const MAX_GOUTWEED_RUNE_RESTOCKS = 2;
const MAX_REPLENISH_TRIPS = 10;

/** The goutweed trips that `remainingXp` takes. */
export function goutweedTripsRemaining(remainingXp: number): number {
    return Math.max(1, Math.ceil(Math.max(0, remainingXp) / GOUTWEED_TRIP_XP));
}

/** Conservative XP/goutweed (safe even when Eyes of newt are exhausted so Guam/Irit only clean) used to size the final trip. */
export const GOUTWEED_FINAL_TRIP_XP_PER_HERB = 550;

/**
 * Cap the final goutweed trip's `want` count so short finishes (needXp <= 11,500) avoid 5-16 wasted takes
 * without risking a 200-tick extra trip even on a 2-sigma low herb roll or empty Eye of newt stock.
 * Returns `undefined` when a full pack is still safer.
 */
export function goutweedTripWant(remainingXp: number, readyXp = 0): number | undefined {
    const needXp = Math.max(0, remainingXp - Math.max(0, readyXp));
    if (needXp <= 0 || needXp > 11_500) return undefined;
    const want = Math.max(8, Math.ceil(needXp / GOUTWEED_FINAL_TRIP_XP_PER_HERB) + 3);
    return want < GOUTWEED_TRIP_HERBS ? want : undefined;
}

/**
 * Per-cast Falador Teleport runes to withdraw for a Herblore supply/secondary trip (`casts` planned casts),
 * returning `[]` unless `stock` still covers every remaining forward goutweed trip plus a Watchtower/spare cushion.
 */
export function goutweedSupplyFaladorRunes(
    wornWeaponId: number | undefined,
    stock: Readonly<Record<number, number>>,
    remainingXp: number,
    casts = 1,
): { id: number; amount: number }[] {
    if (casts <= 0) return [];
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    const futureTrips = goutweedTripsRemaining(remainingXp);
    const reqs: { id: number; amount: number; reserve: number }[] = [
        { id: RUNE.law, amount: 1, reserve: 3 * futureTrips + 6 },
    ];
    if (!worn('air')) reqs.push({ id: RUNE.air, amount: 3, reserve: 3 * futureTrips + 12 });
    if (!worn('water')) reqs.push({ id: RUNE.water, amount: 1, reserve: futureTrips + 4 });
    for (const r of reqs) {
        if ((stock[r.id] ?? 0) < r.amount * casts + r.reserve) return [];
    }
    return reqs.map(({ id, amount }) => ({ id, amount }));
}
/**
 * Per-cast Varrock Teleport runes (1 law, 3 air, 1 fire) for an outbound Herblore secondary trip (e.g. Falador ->
 * Edgeville red spiders' eggs), returning `[]` unless `stock` still covers every remaining forward goutweed trip,
 * `extraLaws` reserved for a paired return teleport, and the Watchtower/spare cushion.
 */
export function goutweedSupplyVarrockRunes(
    wornWeaponId: number | undefined,
    stock: Readonly<Record<number, number>>,
    remainingXp: number,
    extraLaws = 1,
): { id: number; amount: number }[] {
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    const futureTrips = goutweedTripsRemaining(remainingXp);
    const reqs: { id: number; amount: number; reserve: number }[] = [
        { id: RUNE.law, amount: 1, reserve: 3 * futureTrips + 6 + extraLaws },
    ];
    if (!worn('air')) reqs.push({ id: RUNE.air, amount: 3, reserve: 3 * futureTrips + 12 + 3 * extraLaws });
    if (!worn('fire')) reqs.push({ id: RUNE.fire, amount: 1, reserve: 2 * futureTrips + 4 });
    for (const r of reqs) {
        if ((stock[r.id] ?? 0) < r.amount + r.reserve) return [];
    }
    return reqs.map(({ id, amount }) => ({ id, amount }));
}

/** Matching crate target when `tile` can take immediately (adjacent) or via 1-tick running OpLoc (`allowPreClick`). */
export function goutweedCrateTargetAt(tile: Tile, allowPreClick: boolean): CrateTarget | undefined {
    const pool = allowPreClick ? GOUTWEED_PRECLICK_TARGETS : GOUTWEED_CRATE_TARGETS;
    return pool.find(t => t.tile.x === tile.x && t.tile.z === tile.z);
}
/** Foods the trip takes and eats, best first (shark, swordfish, bass, lobster, tuna, salmon, pike, trout). */
export const GOUTWEED_FOODS: readonly number[] = [385, 373, 365, 379, 361, 329, 351, 333];
const healOf = (id: number) => foodTotalHeal(id) ?? 0;

/** The largest knock-out hit (troll_guard_knockout ~damage_self(random(7))). The mean is 3, the variance 4. */
export const KNOCKOUT_MAX_HIT = 6;
/**
 * No take below this HP: after a knock-out of KNOCKOUT_MAX_HIT the player keeps more than FLOOR_HITS (2) such hits,
 * so the session HP floor (hp-floor.ts) never acts.
 */
export const MIN_TAKE_HP = 3 * KNOCKOUT_MAX_HIT + 1;
/** A trip from the bank refuses to start when HP and food cover fewer takes than this. */
export const GOUTWEED_MIN_TAKES = 10;

/**
 * The hitpoints a trip of `takes` takes needs from food, beyond `hp`: the mean knock-out damage, two standard
 * deviations, and MIN_TAKE_HP left at the end. Live HaggisIron lost 71 HP in 23 takes (plan-69, trip 1).
 */
export function goutweedHealNeed(hp: number, takes: number): number {
    return Math.max(0, Math.ceil(3 * takes + 2 * Math.sqrt(4 * takes) + MIN_TAKE_HP - hp));
}

/** The foods to withdraw for `need` HP, best heal first, from bank rows; at most `slots` items. */
export function goutweedFoodWithdraw(need: number, bank: readonly { id: number; count: number }[], slots: number): { id: number; amount: number }[] {
    const out: { id: number; amount: number }[] = [];
    let left = need, room = slots;
    for (const id of GOUTWEED_FOODS) {
        if (left <= 0 || room <= 0) break;
        const have = bank.find(b => b.id === id)?.count ?? 0, heal = healOf(id);
        if (!have || !heal) continue;
        const n = Math.min(have, room, Math.ceil(left / heal));
        out.push({ id, amount: n });
        left -= n * heal;
        room -= n;
    }
    return out;
}

/**
 * The pack food to eat now, or undefined. It eats when the missing HP is at least the food's heal (no heal lost), or
 * below MIN_TAKE_HP. Eating does not stop a walk (consume.rs2 player_consume_item sets only %eat_delay, 2 ticks).
 */
export function goutweedEatChoice(hp: number, maxHp: number, pack: readonly { id: number; slot: number }[]): { id: number; slot: number } | undefined {
    const foods = pack.filter(i => GOUTWEED_FOODS.includes(i.id)).sort((a, b) => healOf(b.id) - healOf(a.id));
    if (!foods.length) return undefined;
    const missing = maxHp - hp;
    const fits = foods.find(f => healOf(f.id) <= missing);
    if (fits) return fits;
    return hp < MIN_TAKE_HP ? foods[foods.length - 1] : undefined;
}
/** troll_stronghold_interior_door (quest_troll.loc, category door_closed): the walk back crosses it. ~open_door(500). */
export const STOREROOM_DOOR = { x: 2861, z: 10092 };
const DOOR_EAST: Tile = { x: 2862, z: 10092 };
const key = (t: Tile) => t.x * 65536 + t.z;

/** The level-0 step test of the server's collision map (rsmod canTravel, NORMAL), after the map is loaded. */
export async function loadCanStep(): Promise<CanStep> {
    const pf: any = await import('../../../../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding?.();
    const grid: any = await import('../../../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    const normal = grid.CollisionType.NORMAL;
    return (x, z, dx, dz) => grid.canTravel(0, x, z, dx, dz, 1, 0, normal);
}

/**
 * The sleeping storeroom guard (eadgar_storeroom_guard, npc 1150, spawn 0_44_157_41_27). He never moves, his tile
 * blocks the player, and vislevel=hide can keep him off the NPC list. The crate tile 2856,10075 is west of him.
 */
export const SLEEPING_GUARD: Tile = { x: 2857, z: 10075 };

/**
 * A step test with NPC tiles blocked, as the server's move check sees them: no step onto a blocked tile, and no
 * diagonal step past one (rsmod canTravel checks both side tiles of a diagonal). The collision map has no NPCs.
 */
export function withBlocked(canStep: CanStep, blocked: ReadonlySet<number>): CanStep {
    if (!blocked.size) return canStep;
    return (x, z, dx, dz) => {
        if (blocked.has(key({ x: x + dx, z: z + dz }))) return false;
        if (dx && dz && (blocked.has(key({ x: x + dx, z })) || blocked.has(key({ x, z: z + dz })))) return false;
        return canStep(x, z, dx, dz);
    };
}

/**
 * A step test with the shut door closed. The door is a straight wall on the east edge of its tile (m44_157.jm2 loc
 * 3776 at 45 44, shape 0, rotation 2), so no step crosses between x 2861 and x 2862 from or to row 10092. The door
 * tile is on the crate side: a player there when the door shuts (~open_door(500) closes it again) walks on west.
 */
export function withDoorShut(canStep: CanStep, shut: boolean): CanStep {
    if (!shut) return canStep;
    const { x: wx, z: wz } = STOREROOM_DOOR;
    return (x, z, dx, dz) => {
        const crosses = (x <= wx) !== (x + dx <= wx);
        if (crosses && (z === wz || z + dz === wz)) return false;
        return canStep(x, z, dx, dz);
    };
}

/** A crate loop wait (no take, no door op, no move) prints GOUTWEED_WAIT past this many ticks. */
export const GOUTWEED_WAIT_LOG_TICKS = 5;
/** With no guard-safe walk to the crate or the door for this many ticks, the loop ends 'stuck' and the trip goes to Sanfew. */
export const GOUTWEED_NO_PLAN_TICKS = 20;
/** With no progress at all for this many ticks (under the live 60-tick stall watchdog), the loop ends 'stuck'. */
export const GOUTWEED_STUCK_TICKS = 45;

/** Follows the patrol guards: the last tiles of each one and the loop entries that fit them. */
export function createGuardTracker(canStep: CanStep) {
    const loops = new Map<number, { loop: GuardStep[]; points: readonly Tile[] }>();
    for (const [id, points] of Object.entries(GUARD_PATROLS)) loops.set(Number(id), { loop: patrolLoop(points, canStep), points });
    const seen = new Map<number, Tile[]>();
    return {
        /** Takes the guards of one state (npc id and route tile); returns the guards for the planner. */
        update(npcs: readonly { id: number; index: number; x: number; z: number; tileX?: number; tileZ?: number }[]): { guards: TrackedGuard[]; lost: number } {
            const guards: TrackedGuard[] = [];
            let lost = 0;
            const now = new Set<number>();
            for (const n of npcs) {
                const l = loops.get(n.id);
                if (!l) continue;
                now.add(n.index);
                const tile = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
                let hist = [...(seen.get(n.index) ?? []), tile].slice(-3);
                let phases = phasesOf(l.loop, hist);
                if (!phases.length) { hist = [tile]; phases = phasesOf(l.loop, hist); }
                seen.set(n.index, hist);
                if (!phases.length) {
                    // Off its loop (a stuck guard teleports to its point after 32 ticks): its tile and 2 tiles round it.
                    lost++;
                    const ring: GuardStep[] = [];
                    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) ring.push({ x: tile.x + dx, z: tile.z + dz, dest: 0, dir: 0 });
                    for (const r of ring) guards.push({ loop: [r], points: [{ x: r.x, z: r.z }], phases: [0] });
                    continue;
                }
                guards.push({ loop: l.loop, points: l.points, phases });
            }
            for (const i of [...seen.keys()]) if (!now.has(i)) seen.delete(i);
            return { guards, lost };
        },
    };
}

export interface CrateResult {
    goutweed: number;
    takes: number;
    /** Knock-outs that came with no take: a patrol guard's check hit the player. */
    patrolHits: number;
    walks: number;
    walkTicks: number;
    runTicks: number;
    doorOpens: number;
    eats: number;
    /** The lowest HP the loop saw. */
    hpMin: number;
    ticks: number;
    end: 'want' | 'full' | 'stop' | 'cap' | 'left' | 'hp' | 'stuck';
}

/**
 * Fills the pack with goutweed at the storeroom crate, from anywhere in the storeroom on level 0. Ends at `want`
 * goutweed, a full pack, `stop()`, `maxTicks`, or when the player leaves the storeroom.
 */
export async function runGoutweedCrate(s: Session, o: {
    want?: number; stop?: () => boolean; maxTicks?: number; log?: (line: string) => void; canStep?: CanStep;
} = {}): Promise<CrateResult> {
    const log = o.log ?? (l => console.log(l));
    const baseStep = o.canStep ?? await loadCanStep();
    const tracker = createGuardTracker(baseStep);
    const start = s.tick();
    const count = () => countById(s.sdk.getInventory(), GOUTWEED_ID);
    const want = o.want ?? 28;
    const r: CrateResult = { goutweed: count(), takes: 0, patrolHits: 0, walks: 0, walkTicks: 0, runTicks: 0, doorOpens: 0, eats: 0, hpMin: 999, ticks: 0, end: 'cap' };
    let takeAt = -1, takeGoutBefore = -1, walkFrom = -1, lastTile = '', eatTick = -99;
    // Waits: the tick of the last progress (a move, a take, a door op), the ticks with no plan, the last wait line.
    let progressAt = start, noPlanFrom = -1, waitLogged = -1;
    for (;;) {
        const t = s.tick();
        r.ticks = t - start;
        const st = s.sdk.getState() as any;
        const p = st?.player;
        r.goutweed = count();
        if (r.goutweed >= want) { r.end = 'want'; break; }
        if (s.sdk.getInventory().length >= 28) { r.end = 'full'; break; }
        if (o.stop?.()) { r.end = 'stop'; break; }
        if (o.maxTicks !== undefined && r.ticks >= o.maxTicks) { r.end = 'cap'; break; }
        if (!p || p.level !== 0 || p.worldZ < 10000) { r.end = 'left'; break; }
        const hp = Number(p.hp ?? 0), maxHp = Number(p.maxHp ?? hp);
        r.hpMin = Math.min(r.hpMin, hp);
        const here = { x: p.worldX, z: p.worldZ };
        const tileKey = `${here.x},${here.z}`;
        // A knock-out puts the player on KNOCKOUT_TILE: after a take that is the plan, else a patrol guard hit.
        if (tileKey !== lastTile) progressAt = t;
        if (tileKey !== lastTile && here.x === KNOCKOUT_TILE.x && here.z === KNOCKOUT_TILE.z && lastTile) {
            if (takeAt < 0) r.patrolHits++;
            takeAt = -1;
            takeGoutBefore = -1;
            walkFrom = t;
        }
        lastTile = tileKey;
        if (st.dialog?.isOpen) {
            const d = st.dialog;
            await s.direct({ type: 'clickDialogOption', optionIndex: d.options?.[0]?.index ?? 0, reason: 'SDK' } as any);
            await waitTicks(s, 1);
            continue;
        }
        const { guards } = tracker.update((st.nearbyNpcs ?? []) as any[]);
        // Each knock-out does 0-6 damage: eat on the walk whenever a whole food fits (one eat in 3 ticks).
        const food = t - eatTick >= 3 ? goutweedEatChoice(hp, maxHp, s.sdk.getInventory()) : undefined;
        if (food) {
            await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' } as any);
            eatTick = t;
            r.eats++;
        }
        // No take below MIN_TAKE_HP. With no food left the loop ends, and the trip takes its goutweed to Sanfew.
        if (takeAt < 0 && hp < MIN_TAKE_HP && !s.sdk.getInventory().some(i => GOUTWEED_FOODS.includes(i.id))) { r.end = 'hp'; break; }
        if (takeAt >= 0) {
            // The take, the knock-out (2 ticks) and the teleport (1 tick): no patrol check hits meanwhile.
            // If a pre-click did not gain goutweed within 2 ticks, resume planning immediately instead of waiting 8 ticks.
            if (t - takeAt > 8 || (takeGoutBefore >= 0 && r.goutweed === takeGoutBefore && t - takeAt >= 2)) {
                takeAt = -1;
                takeGoutBefore = -1;
            } else {
                progressAt = t;
                await waitTicks(s, 1);
                continue;
            }
        }
        const energy = Number(p.runEnergy ?? 0);
        const allowPreClick = energy >= 2 && p.runMode !== false;
        const hitTarget = hp >= MIN_TAKE_HP ? goutweedCrateTargetAt(here, allowPreClick) : undefined;
        if (hitTarget) {
            const before = r.goutweed;
            await s.sdk.sendInteractLoc(hitTarget.crate.x, hitTarget.crate.z, hitTarget.crate.id, 1);
            r.takes++;
            takeAt = t;
            takeGoutBefore = before;
            if (walkFrom >= 0) { r.walks++; r.walkTicks += t - walkFrom; walkFrom = -1; }
            log(`GOUTWEED_TAKE ${JSON.stringify({ tick: t, goutweed: before, hp: p.hp, energy: p.runEnergy })}`);
            await waitTicks(s, 1);
            continue;
        }
        const door = ((st.nearbyLocs ?? []) as any[]).find(l => l.x === STOREROOM_DOOR.x && l.z === STOREROOM_DOOR.z && (l.options ?? []).some((x: string) => /^open$/i.test(x)));
        // NPCs that block a tile: the sleeping guard, and any NPC in view that is not a patrol guard.
        const blocked = new Set<number>([key(SLEEPING_GUARD)]);
        for (const n of (st.nearbyNpcs ?? []) as any[]) if (!GUARD_PATROLS[n.id]) blocked.add(key({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z }));
        const canStep = withBlocked(withDoorShut(baseStep, !!door), blocked);
        const crateGoals = (allowPreClick ? GOUTWEED_PRECLICK_TARGETS : GOUTWEED_CRATE_TARGETS).map(gt => gt.tile);
        const plan = (goals: readonly Tile[]) => {
            const walk = planCrateWalk({ from: here, goals, guards, canStep, step: 1 });
            const run = energy >= 2 ? planCrateWalk({ from: here, goals, guards, canStep, step: 2, noVia: blocked }) : null;
            // Walk when it arrives as early: a walking tick gives back run energy.
            return run && (!walk || run.ticks < walk.ticks) ? { plan: run, running: true } : walk ? { plan: walk, running: false } : null;
        };
        let chosen = plan(crateGoals);
        if (!chosen && door) {
            if (here.x === DOOR_EAST.x && here.z === DOOR_EAST.z) {
                const opIndex = (door.optionsWithIndex ?? []).find((x: any) => /^open$/i.test(x.text))?.opIndex ?? 1;
                await s.sdk.sendInteractLoc(door.x, door.z, door.id, opIndex);
                r.doorOpens++;
                progressAt = t;
                await waitTicks(s, 1);
                continue;
            }
            chosen = plan([DOOR_EAST]);
        }
        const next = chosen?.plan.tiles[1];
        const moving = !!next && (next.x !== here.x || next.z !== here.z);
        if (moving) {
            if (chosen!.running) r.runTicks++;
            await s.direct({ type: 'walkTo', x: next!.x, z: next!.z, running: chosen!.running, reason: 'SDK' });
        }
        // Every wait past GOUTWEED_WAIT_LOG_TICKS prints its reason; a wait with no way on ends the loop for Sanfew.
        noPlanFrom = chosen ? -1 : noPlanFrom < 0 ? t : noPlanFrom;
        const waited = t - progressAt;
        if (waited > GOUTWEED_WAIT_LOG_TICKS && (waitLogged < progressAt || t - waitLogged >= 30)) {
            waitLogged = t;
            const reason = !chosen ? 'no-plan' : moving ? 'no-move' : 'guard-window';
            log(`GOUTWEED_WAIT ${JSON.stringify({ tick: t, reason, waited, at: here, door: door ? 'shut' : 'open', hp, goutweed: r.goutweed, guards: guards.length })}`);
        }
        if ((noPlanFrom >= 0 && t - noPlanFrom >= GOUTWEED_NO_PLAN_TICKS) || waited >= GOUTWEED_STUCK_TICKS) {
            log(`GOUTWEED_WAIT ${JSON.stringify({ tick: t, reason: 'stuck', waited, noPlan: noPlanFrom >= 0 ? t - noPlanFrom : 0, at: here, door: door ? 'shut' : 'open' })}`);
            r.end = 'stuck';
            break;
        }
        await waitTicks(s, 1);
    }
    log(`GOUTWEED_CRATE ${JSON.stringify(r)}`);
    return r;
}

/** The storeroom on level 0 (map square 44_157), north of its south door. */
export function inStoreroom(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    return !!p && p.level === 0 && p.worldX >= 2846 && p.worldX <= 2870 && p.worldZ >= 10070 && p.worldZ <= 10096
        && !(p.worldX === STORE_DOOR.x && p.worldZ < STORE_DOOR.z);
}
/** The storeroom door (eadgar_storeroom_door, south wall): the route tables walk to the tile south of it. */
export const STORE_DOOR = { id: 3810, x: 2869, z: 10085 };
const STORE_DOOR_SOUTH = { x: 2869, z: 10084, level: 0 };
/** Sanfew, level 1 of his house in Taverley (sanfew.rs2 sanfew_goutweed_exchange). */
export const SANFEW_TILE = { x: 2897, z: 3426, level: 1 };

const STAVES = {
    fire: [1387, 1393, 1401],
    air: [1381, 1397, 1405],
    water: [1383, 1395, 1403],
} as const;
const RUNE = { law: 563, fire: 554, air: 556, water: 555 } as const;

/**
 * The runes one goutweed trip casts: Trollheim (2 law, 2 fire) to the stronghold and Falador (1 law, 3 air, 1 water)
 * to Sanfew. A worn elemental staff gives its element (magic_spells.dbrow runesrequired, staff rune_free).
 */
export function goutweedTripRunes(wornWeaponId: number | undefined, trips = 1): { id: number; amount: number }[] {
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    const out: { id: number; amount: number }[] = [{ id: RUNE.law, amount: 3 * trips }];
    if (!worn('fire')) out.push({ id: RUNE.fire, amount: 2 * trips });
    if (!worn('air')) out.push({ id: RUNE.air, amount: 3 * trips });
    if (!worn('water')) out.push({ id: RUNE.water, amount: 1 * trips });
    return out;
}

/**
 * Extra runes for an opportunistic return Falador Teleport from Sanfew back to Falador West Bank (1 law, 3 air,
 * 1 water — zero extra inventory slots since Trollheim+Sanfew already carry all three stacks). Only withdraws the
 * extra cast when bank + held runes cover all remaining forward trips plus the full supply-teleport reserve
 * (22 law / 54 air / 18 water), so return teleports can never starve forward goutweed or secondary supply trips.
 */
export function goutweedReturnFaladorRunes(
    wornWeaponId: number | undefined,
    bank: readonly { id: number; count: number }[],
    baseNeed: readonly { id: number; amount: number }[],
    held: (id: number) => number,
    tripsLeft: number,
): { id: number; amount: number }[] {
    if (tripsLeft <= 0) return [];
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    const futureTrips = Math.max(0, tripsLeft - 1);
    const extra: { id: number; amount: number; reserve: number }[] = [
        { id: RUNE.law, amount: 1, reserve: 3 * futureTrips + GOUTWEED_RETURN_RESERVE_LAWS },
    ];
    if (!worn('air')) extra.push({ id: RUNE.air, amount: 3, reserve: 3 * futureTrips + GOUTWEED_SUPPLY_AIRS });
    if (!worn('water')) extra.push({ id: RUNE.water, amount: 1, reserve: futureTrips + GOUTWEED_SUPPLY_WATERS });
    const bankCount = (id: number) => bank.find(b => b.id === id)?.count ?? 0;
    const baseAmt = (id: number) => baseNeed.find(r => r.id === id)?.amount ?? 0;
    for (const r of extra) {
        const afterBase = bankCount(r.id) - baseAmt(r.id);
        const alreadyExtra = Math.max(0, held(r.id) - (goutweedTripRunes(wornWeaponId).find(b => b.id === r.id)?.amount ?? 0));
        const needMore = Math.max(0, r.amount - alreadyExtra);
        if (afterBase - needMore < r.reserve) return [];
    }
    return extra.map(r => {
        const alreadyExtra = Math.max(0, held(r.id) - (goutweedTripRunes(wornWeaponId).find(b => b.id === r.id)?.amount ?? 0));
        return { id: r.id, amount: Math.max(0, r.amount - alreadyExtra) };
    }).filter(r => r.amount > 0);
}

export interface GoutweedReplenishLine {
    id: number;
    pattern: string;
    target: number;
    short: number;
    maxSpend: number;
}

export interface GoutweedReplenishPlan {
    trips: number;
    lines: GoutweedReplenishLine[];
    totalMaxSpend: number;
    affordable: boolean;
}

const REPLENISH_META: Readonly<Record<number, { pattern: string; maxUnitCost: number; minUnitCost: number }>> = {
    // magic_guild stocks 1,000 Law (base cost 40 gp, ~40-60 gp near full shelf; worst-stock bound 240 gp)
    // and 3,000 Fire/Air/Water (base cost 4 gp, worst-stock bound 24 gp).
    [RUNE.law]: { pattern: '^law rune$', maxUnitCost: 240, minUnitCost: 80 },
    [RUNE.fire]: { pattern: '^fire rune$', maxUnitCost: 24, minUnitCost: 6 },
    [RUNE.air]: { pattern: '^air rune$', maxUnitCost: 24, minUnitCost: 6 },
    [RUNE.water]: { pattern: '^water rune$', maxUnitCost: 24, minUnitCost: 6 },
};

/**
 * Computes a bounded Wizards' Guild (`magic_guild`) replenishment order when goutweed runs out of teleport runes
 * mid-stage (e.g., 2-sigma low herb yield or restarting from below Herblore 92). Caps each restock to at most
 * MAX_REPLENISH_TRIPS (10) forward trips plus a small 2-cast cushion, scaling trips down to >=1 if bank coins
 * only cover fewer trips.
 */
export function goutweedReplenishPlan(
    bank: readonly { id: number; count: number }[],
    remainingXp: number,
    wornWeaponId?: number,
): GoutweedReplenishPlan {
    const maxTrips = Math.min(MAX_REPLENISH_TRIPS, goutweedTripsRemaining(remainingXp) + 1);
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    const have = (id: number) => bank.find(b => b.id === id)?.count ?? 0;
    const bankCoins = have(995);
    const buildFor = (trips: number) => {
        const desired: { id: number; target: number }[] = [{ id: RUNE.law, target: 3 * trips + 2 }];
        if (!worn('fire')) desired.push({ id: RUNE.fire, target: 2 * trips });
        if (!worn('air')) desired.push({ id: RUNE.air, target: 3 * trips + 6 });
        if (!worn('water')) desired.push({ id: RUNE.water, target: trips + 2 });
        const lines: GoutweedReplenishLine[] = [];
        let minNeededCoins = 0;
        for (const d of desired) {
            const short = Math.max(0, d.target - have(d.id));
            if (short <= 0) continue;
            const meta = REPLENISH_META[d.id]!;
            minNeededCoins += short * meta.minUnitCost;
            lines.push({
                id: d.id,
                pattern: meta.pattern,
                target: d.target,
                short,
                maxSpend: Math.min(bankCoins, short * meta.maxUnitCost + 200),
            });
        }
        return { trips, lines, totalMaxSpend: lines.reduce((sum, l) => sum + l.maxSpend, 0), minNeededCoins };
    };
    let best = buildFor(maxTrips);
    for (let t = maxTrips; t >= 1; t--) {
        const cand = t === maxTrips ? best : buildFor(t);
        if (cand.lines.length > 0 && bankCoins >= cand.minNeededCoins) {
            return { trips: cand.trips, lines: cand.lines, totalMaxSpend: cand.totalMaxSpend, affordable: true };
        }
        best = cand;
    }
    return { trips: best.trips, lines: best.lines, totalMaxSpend: best.totalMaxSpend, affordable: false };
}

/** True when inventory + worn staff can cast Falador Teleport (1 law, 3 air, 1 water). */
export function hasFaladorTeleportRunes(wornWeaponId: number | undefined, held: (id: number) => number): boolean {
    const worn = (k: keyof typeof STAVES) => wornWeaponId !== undefined && (STAVES[k] as readonly number[]).includes(wornWeaponId);
    return held(RUNE.law) >= 1 && (worn('air') || held(RUNE.air) >= 3) && (worn('water') || held(RUNE.water) >= 1);
}

export interface GoutweedTripDeps {
    /** Opens the bank at `bank` (the Herblore driver's openBankAt). */
    openBank(bank: { x: number; z: number; level: number }): Promise<void>;
    /** Withdraws the requests from the open bank (withdrawItemsBatchFast or the bot path). */
    withdraw(items: readonly { id: number; amount: number }[]): Promise<void>;
    /** Leaves the open bank (bank-trip.ts leaveBank). */
    leaveBank(): Promise<void>;
    /** Walks by the route tables (goTo) and throws when the walk fails. */
    walk(to: { x: number; z: number; level: number }, label: string): Promise<void>;
    /** Casts a standard teleport and waits until the player moves (nativeTeleport component). */
    teleport(spell: 'trollheim' | 'falador'): Promise<boolean>;
    /** Optional bounded replenishment when bank runes run short mid-stage; returns true if bank was topped up. */
    replenishRunes?(missing: readonly { id: number; amount: number }[], bank: readonly { id: number; count: number }[]): Promise<boolean>;
}

const TELEPORT_TRIES = 3;

export interface GoutweedTripResult { goutweed: number; herbs: number; crate: CrateResult | null; ticks: number; phases: Record<string, number> }

/**
 * One goutweed trip from a bank: runes and food, Trollheim teleport, the storeroom door, the crate until the pack is
 * full, Falador teleport, Sanfew's swap (one ~randomherb for each goutweed). It ends beside Sanfew with the herbs;
 * the Herblore driver banks, identifies and brews them. It throws on a step that cannot go on.
 */
export async function runGoutweedTrip(s: Session, deps: GoutweedTripDeps, o: {
    bank: { x: number; z: number; level: number }; stop: () => boolean; log?: (line: string) => void; canStep?: CanStep;
    /** Goutweed to take (default: a full pack). */
    want?: number;
    /** Estimated remaining trips to target; when > 0 and bank has spare runes, withdraws +casts return Falador Teleport after Sanfew. */
    tripsLeft?: number;
}): Promise<GoutweedTripResult> {
    const log = o.log ?? (l => console.log(l));
    const start = s.tick();
    const phases: Record<string, number> = {};
    let mark = start;
    const phase = (name: string) => { phases[name] = s.tick() - mark; mark = s.tick(); };
    const player = () => s.sdk.getState()?.player;
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const herbsNow = () => countById(s.sdk.getInventory(), [...SANFEW_HERB_IDS]);
    const herbs0 = herbsNow();
    let crate: CrateResult | null = null;
    // The guard's knock-out can fall on the tick of the cast after the last take and drop it, with the runes still in the
    // pack (live NotHaggis plan-70: the same click worked 8 ticks later).
    const castAgain = async (spell: 'trollheim' | 'falador'): Promise<boolean> => {
        for (let i = 0; i < TELEPORT_TRIES; i++) {
            if (await deps.teleport(spell)) return true;
            log(`GOUTWEED_TELEPORT_AGAIN ${JSON.stringify({ tick: s.tick(), spell, tries: i + 1 })}`);
        }
        return false;
    };
    const wornWeapon = () => s.sdk.getEquipment().find(e => e.slot === 3)?.id;

    if (!inStoreroom(player()) && held(GOUTWEED_ID) === 0) {
        const worn = wornWeapon();
        const need = goutweedTripRunes(worn).map(r => ({ id: r.id, amount: r.amount - held(r.id) })).filter(r => r.amount > 0);
        // HP for the next pack: the takes are the pack slots left after the runes.
        const pack = s.sdk.getInventory();
        const heldHeal = pack.filter(i => GOUTWEED_FOODS.includes(i.id)).reduce((n, i) => n + healOf(i.id) * i.count, 0);
        const runeSlots = need.filter(r => !pack.some(i => i.id === r.id)).length;
        const maxTakes = Math.max(0, 28 - pack.length - runeSlots);
        const takes = o.want !== undefined ? Math.min(maxTakes, o.want) : maxTakes;
        const minTakes = o.want !== undefined ? Math.min(GOUTWEED_MIN_TAKES, takes) : GOUTWEED_MIN_TAKES;
        // Goutweed in the bank (a stopped trip that a later step banked) rides with this trip to Sanfew.
        const bankedGoutweed = () => (s.sdk.getBankItems?.() ?? []).find(b => b.id === GOUTWEED_ID)?.count ?? 0;
        const healNeed0 = Math.max(0, goutweedHealNeed(Number(player()?.hp ?? 0), takes) - heldHeal);
        if (need.length || healNeed0 > 0 || bankedGoutweed() > 0) {
            await deps.openBank(o.bank);
            let bank = s.sdk.getBankItems?.() ?? [];
            let missing = need.filter(r => (bank.find(b => b.id === r.id)?.count ?? 0) < r.amount);
            if (missing.length && deps.replenishRunes) {
                await deps.leaveBank();
                if (await deps.replenishRunes(missing, bank)) {
                    await deps.openBank(o.bank);
                    bank = s.sdk.getBankItems?.() ?? [];
                    missing = need.filter(r => (bank.find(b => b.id === r.id)?.count ?? 0) < r.amount);
                }
            }
            if (missing.length) {
                await deps.leaveBank();
                throw Error(`goutweed trip: the bank has too few runes (${missing.map(m => `${m.id}x${m.amount}`).join(',')}): buy them first (shop-buy magic_guild)`);
            }
            const banked = Math.min(bankedGoutweed(), takes);
            const healNeed = Math.max(0, goutweedHealNeed(Number(player()?.hp ?? 0), takes - banked) - heldHeal);
            // Opportunistically add a return Falador Teleport (+1 law, +3 air, +1 water; 0 extra slots) when spare runes cover remaining trips.
            const returnExtra = o.tripsLeft ? goutweedReturnFaladorRunes(worn, bank, need, held, o.tripsLeft) : [];
            const runeWithdraw = need.map(r => {
                const add = returnExtra.find(e => e.id === r.id)?.amount ?? 0;
                return add > 0 ? { id: r.id, amount: r.amount + add } : r;
            });
            for (const e of returnExtra) if (!runeWithdraw.some(r => r.id === e.id)) runeWithdraw.push(e);
            // Eaten food frees its slot for a goutweed, so the food takes at most half of the pack.
            const food = goutweedFoodWithdraw(healNeed, bank, Math.floor((takes - banked) / 2));
            // With too little food a trip takes a few goutweed for a whole trip of travel: refuse it.
            const heal = Number(player()?.hp ?? 0) + heldHeal + food.reduce((n, f) => n + healOf(f.id) * f.amount, 0);
            if (banked === 0 && minTakes > 0 && heal - MIN_TAKE_HP < 3 * minTakes) {
                await deps.leaveBank();
                throw Error(`goutweed trip: hp and food heal ${heal} for under ${minTakes} takes: bank food first`);
            }
            await deps.withdraw([...runeWithdraw, ...food, ...(banked > 0 ? [{ id: GOUTWEED_ID, amount: banked }] : [])]);
            await deps.leaveBank();
        }
        phase('bank');
        // Banked goutweed that fills the pack goes straight to Sanfew. Live NotHaggis took 24 to the crate and had no slot.
        if (held(GOUTWEED_ID) === 0 || takes - held(GOUTWEED_ID) >= GOUTWEED_MIN_TAKES) {
            if (!(await castAgain('trollheim'))) throw Error('goutweed trip: the Trollheim teleport did not move the player');
            await deps.walk(STORE_DOOR_SOUTH, 'goutweed storeroom door');
            for (let i = 0; i < 6 && !inStoreroom(player()) && !o.stop(); i++) {
                await s.sdk.sendInteractLoc(STORE_DOOR.x, STORE_DOOR.z, STORE_DOOR.id, 1);
                await waitUntil(s, () => inStoreroom(player()), { timeoutTicks: 6 });
            }
            if (!inStoreroom(player())) throw Error('goutweed trip: the storeroom door did not let the player in (Eadgar\'s Ruse done?)');
            phase('to-crate');
        }
    }
    if (inStoreroom(player())) {
        crate = await runGoutweedCrate(s, { stop: o.stop, log, canStep: o.canStep, ...(o.want ? { want: o.want } : {}) });
        phase('crate');
    }
    const goutweed = held(GOUTWEED_ID);
    if (goutweed > 0 && !o.stop()) {
        if (!(await castAgain('falador'))) throw Error('goutweed trip: the Falador teleport did not move the player');
        await deps.walk(SANFEW_TILE, 'sanfew');
        for (let i = 0; i < 3 && held(GOUTWEED_ID) > 0 && !o.stop(); i++) {
            const talk = await s.bot.talkTo(/^sanfew$/i);
            if (!talk.success) { await waitTicks(s, 1); continue; }
            for (let j = 0; j < 30 && held(GOUTWEED_ID) > 0 && !o.stop(); j++) {
                const d = s.sdk.getDialog();
                if (!d?.isOpen) { await waitTicks(s, 1); continue; }
                if (!d.isWaiting) {
                    const pick = d.options.find(x => /more goutweed for you|needed more goutweed/i.test(x.text));
                    await s.sdk.sendClickDialog(pick ? pick.index : d.options.length <= 1 ? 0 : d.options[0]!.index);
                }
                await waitTicks(s, 1);
            }
        }
        if (held(GOUTWEED_ID) > 0) throw Error('goutweed trip: Sanfew did not take the goutweed');
        // sanfew_goutweed_exchange swaps immediately before its two trailing chat pages (sanfew.rs2:169-176):
        // skip those pages when casting the return Falador Teleport (closed synchronously by walkTo/teleport).
        const willReturnTele = Boolean(o.tripsLeft && !o.stop() && hasFaladorTeleportRunes(wornWeapon(), held));
        if (!willReturnTele) {
            while (s.sdk.getDialog()?.isOpen && !o.stop()) { await s.sdk.sendClickDialog(0); await waitTicks(s, 1); }
        }
        phase('sanfew');
        if (willReturnTele) {
            const pNow = player();
            if (s.sdk.getDialog()?.isOpen && pNow && typeof s.direct === 'function') {
                // MoveClickHandler clears ModalState.CHAT + protected dialog script synchronously on the same tick.
                await s.direct({ type: 'walkTo', x: pNow.worldX, z: pNow.worldZ, running: false, reason: 'SDK' } as any).catch(() => undefined);
            }
            await deps.teleport('falador');
            phase('return-tele');
        }
    }
    const r: GoutweedTripResult = { goutweed, herbs: herbsNow() - herbs0, crate, ticks: s.tick() - start, phases };
    log(`GOUTWEED_TRIP ${JSON.stringify({ goutweed: r.goutweed, herbs: r.herbs, ticks: r.ticks, phases, patrolHits: crate?.patrolHits ?? 0, eats: crate?.eats ?? 0, hpMin: crate?.hpMin ?? null, end: crate?.end ?? null })}`);
    return r;
}

/** The unidentified herbs of ~randomherb (shared_droptables.rs2: guam to dwarf weed, lantadyme). */
export const SANFEW_HERB_IDS: ReadonlySet<number> = new Set([199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 2485]);
