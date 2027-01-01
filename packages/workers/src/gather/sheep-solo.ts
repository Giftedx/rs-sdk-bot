// Strict solo Sheep Shearer + spun wool XP -> Al Kharid Gem Trader with a chisel, from a fresh Tutorial Island spawn.
//
// Server truth (vendor/rs-sdk/server/content/scripts):
// - tutorial.rs2:327-357: lands at (3222,3222,0) with 18 starter items, 0 pack coins (25 banked).
// - lumbridge.inv:16-33 + crafting.obj:143,166: Lumbridge General Store (3209..3212,3247) stocks shears (1735, stock 2,
//   1 gp) and chisel (1755, stock 2, 1 gp), buys shortbow (841, cost 50) for 20 gp (5 gp floor).
// - shear_sheep.rs2:10-27: 25% escape (0 delay), 75% success with p_delay(0) x2 (3 ticks/sheep when next sheep <= 2 tiles),
//   npc_changetype_keepall(100) unscaled (Npc.ts:813). Fred's pen holds 16 woolly sheep (maps m49_50..m50_51).
// - spinning.rs2 + spinning.struct + chat.rs2:749-789: 20 wool from Crafting 1 (62.5 XP/ball, 10 level-ups on the
//   server 2^(L/10) curve): oploc2 Make 10 takes 2 + 3k ticks (+8 run energy/tick); oplocu takes 4t (wins k=1). Hybrid = 79t.
// - fred_the_farmer.rs2 + quest_sheep.rs2: @fred_start = 9 packets (2t) + opnpc1 pack, @fred_progressed = 3 packets (1t),
//   19x p_delay(1) = 38t, @fred_end_giving_wool = 2 packets (1t) -> queue(sheep_complete, 0, 0) (+1 QP, 60 gp, 3,750 XP).
// - border_gate.rs2:26-80: oploc1 on gate (2882/2883) from (3267,3227) + 4-packet dialogue burst (1t) + p_delay(1) + p_delay(0) = 5t.
import { climbLumbridgeSouthStairs } from '../bank-artisan/amulet-trip';
import { sendTalkPlan } from '../../../core/src/boat';
import { SHORN_SHEEP, WOOLLY_SHEEP } from '../../../core/src/gather';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { RELOG_LOGIN_TICKS, RELOG_PENALTY_TICKS, relogBeatsWait } from '../../../core/src/relog-cost';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sessionWalker, walkPath } from '../../../core/src/walk';
import { held, openShop, STORE_KEEPER } from './bow-money';
import {
    ballsToLevel,
    GROUND_SHEARS,
    inSheepPen,
    pickWoollySheep,
    SHEEP_PEN_GATE_ENTRY,
    takeGroundShears,
    type SheepCandidate,
} from './foraging';

export type Stop = () => boolean;
export type TraceFn = (line: string) => void;
export type SheepRelogFn = (waitTicks: number) => Promise<Session>;

export const COINS = 995;
export const SHEARS = 1735;
export const WOOL = 1737;
export const CHISEL = 1755;
export const BALL_OF_WOOL = 1759;
export const SHORTBOW = 841;
export const BRONZE_SWORD = 1277;

export const QUEST_WOOL = 20;
export const SHEEP_VARP = 179;
export const SHEEP_COMPLETE_STAGE = 21;
export const SHEEP_REWARD_XP = 3750;
export const SPIN_WOOL_XP = 62.5;
export const EXPECTED_CRAFTING_XP = QUEST_WOOL * SPIN_WOOL_XP + SHEEP_REWARD_XP; // 5000 (Crafting 25 on server 2^(L/10) curve)
export const SHEEP_REGROW_TICKS = 100;

export const RUN_TOGGLE_COM = 153;
export const MULTI3_OPT1 = 2471;
export const MULTI3_OPT3 = 2473;
export const SPIN_MAKEX_WOOL = 8871;
export const SPIN_MAKE10_WOOL = 8872;
export const SPIN_MAKE1_WOOL = 8874;

/** Server-truth packed dialogue plans (5 USER_EVENT packets/tick). */
export const FRED_START_PLAN = ['R', MULTI3_OPT1, 'R', 'R', 'R', 'R', MULTI3_OPT1, 'R', 'R'] as const;
export const FRED_GIVE_PLAN = ['R', 'R', 'R'] as const;
export const FRED_COMPLETE_PLAN = ['R', 'R'] as const;
export const TOLL_GATE_PLAN = ['R', 'R', MULTI3_OPT3, 'R'] as const;

export const LUMBRIDGE_STORE = { x: 3212, z: 3246 } as const;
export const PEN_STILE_SOUTH = { x: 3197, z: 3275 } as const;
export const PEN_STILE_LOC = { x: 3197, z: 3276, id: 993 } as const;
export const FRED_YARD_GATE_Z = 3279;
export const FRED_DOOR = { x: 3189, z: 3275, id: 1530 } as const;
export const FRED_POS = { x: 3189, z: 3273 } as const;
export const SOUTH_STAIRS_GROUND = { x: 3206, z: 3209 } as const;
export const SOUTH_STAIRS_L1 = { x: 3205, z: 3209 } as const;
export const SPIN_DOOR = { x: 3207, z: 3214 } as const;
export const SPIN_WHEEL_STAND = { x: 3209, z: 3213 } as const;
export const TOLL_WEST = { x: 3267, z: 3227 } as const;
export const TOLL_GATE_X = 3268;
export const TOLL_GATE_IDS = new Set([2882, 2883]);
export const GEM_TRADER = { x: 3288, z: 3212 } as const;
export const DOMMIK_SHOP = { x: 3321, z: 3194 } as const;
export const AK_GENERAL_STORE = { x: 3316, z: 3183 } as const;

/** Items retained while running from Lumbridge Courtyard to the General Store (shortbow + backup sword pay for shears & chisel). */
const STORE_KEEP = new Set([SHORTBOW, BRONZE_SWORD, COINS, SHEARS, CHISEL, WOOL, BALL_OF_WOOL]);
/** Heaviest tutorial items first so run weight falls below 1 kg on tick 2 (Player.ts:893 drain floor = 67/tick). */
const HEAVY_FIRST = [1171, 1351, 1265, 1925, 1931, 303, 1205, 2309, 315, 590];

const send = (s: Session, a: Record<string, unknown>) => s.direct({ ...a, reason: 'SDK' } as never);
const cheb = (ax: number, az: number, bx: number, bz: number) => Math.max(Math.abs(ax - bx), Math.abs(az - bz));
const runEnabled = (s: Session): boolean => ((s.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;

/** Pure: slots to drop from a fresh starter pack before the General Store, heaviest first. */
export function starterDropSlots(inventory: readonly { id: number; slot: number }[]): number[] {
    const rank = (id: number) => {
        const i = HEAVY_FIRST.indexOf(id);
        return i >= 0 ? i : HEAVY_FIRST.length;
    };
    return inventory
        .filter(item => !STORE_KEEP.has(item.id))
        .sort((a, b) => rank(a.id) - rank(b.id) || a.slot - b.slot)
        .map(item => item.slot);
}

/** Pure: choose fastest spin trigger for the next batch given remaining wool, Crafting XP, and XP per ball. */
export function chooseSpinAction(
    woolLeft: number,
    craftXp: number | undefined,
    perBallXp: number | undefined = SPIN_WOOL_XP,
): 'oplocu' | 'make10' | 'makex' {
    const toLevel = ballsToLevel(craftXp, perBallXp);
    // oplocu (p_delay(2)) = 4 ticks vs oploc2 Make 10 = 2 + 3k ticks (5t for k=1, 8t + 64 energy for k=2, 11t for k=3).
    if (woolLeft <= 1 || toLevel <= 1) return 'oplocu';
    if (woolLeft <= 10 || toLevel <= 10) return 'make10';
    return 'makex';
}

/** Pure: exact ticks required to spin `woolCount` wool from `startXp` using chooseSpinAction. */
export function expectedSpinTicks(woolCount: number, startXp = 0, perBallXp = SPIN_WOOL_XP): number {
    let rem = woolCount;
    let xp = startXp;
    let ticks = 0;
    while (rem > 0) {
        const action = chooseSpinAction(rem, xp, perBallXp);
        if (action === 'oplocu') {
            ticks += 4;
            rem -= 1;
            xp += perBallXp;
        } else {
            const toLevel = ballsToLevel(xp, perBallXp);
            const cap = action === 'make10' ? 10 : rem;
            const batch = Math.min(rem, cap, toLevel);
            // Make 10: 1t OpLoc2 + 1t Make10 + 3t*batch = 2 + 3*batch; Make X adds 1t for p_countdialog.
            ticks += (action === 'makex' ? 3 : 2) + 3 * batch;
            rem -= batch;
            xp += batch * perBallXp;
        }
    }
    return ticks;
}

/** Pure: whether logging out during the 16-sheep regrowth wall beats waiting logged in on the board clock. */
export function shouldRelogForRegrowth(
    waitLeft: number,
    canRelog: boolean,
    loginTicks: number = RELOG_LOGIN_TICKS,
): boolean {
    return canRelog && waitLeft > 0 && relogBeatsWait(waitLeft, loginTicks);
}

/** Pure: pick the earliest-shorn sheep to wait beside when all 16 in-pen sheep are bald. */
export function earliestShornSheep<T extends SheepCandidate>(
    npcs: readonly T[] | undefined,
    shornAt: ReadonlyMap<number, number>,
): { sheep: T | undefined; shornTick: number | undefined } {
    const shorn = (npcs ?? []).filter(n => SHORN_SHEEP.includes(n.id) && shornAt.has(n.index));
    const inside = shorn.filter(n => n.x === undefined || n.z === undefined || inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
    const pool = inside.length > 0 ? inside : shorn;
    if (pool.length > 0) {
        const best = [...pool].sort((a, b) => shornAt.get(a.index)! - shornAt.get(b.index)!)[0]!;
        return { sheep: best, shornTick: shornAt.get(best.index) };
    }
    let minTick: number | undefined;
    for (const t of shornAt.values()) minTick = minTick === undefined ? t : Math.min(minTick, t);
    return { sheep: undefined, shornTick: minTick };
}

/** Set varp 173 (run toggle) to `on` without toggling blindly. */
export async function setRunMode(s: Session, on: boolean): Promise<void> {
    if (runEnabled(s) === on) return;
    const p = s.sdk.getState()?.player;
    if (on && (p?.runEnergy ?? 0) < 1) return;
    await send(s, { type: 'clickComponent', componentId: RUN_TOGGLE_COM });
}

/** Drop unneeded starter items in 4-packet ticks while walking so weight drops to < 1 kg at zero tick cost. */
export function startStarterDropper(s: Session): () => void {
    const drain = () => {
        const slots = starterDropSlots(s.sdk.getInventory()).slice(0, 4);
        for (const slot of slots) void send(s, { type: 'dropItem', slot }).catch(() => undefined);
    };
    drain();
    return s.onTick(drain);
}

/** Drop any remaining non-essential items (e.g. backup sword after shopping, shears after shearing). */
export function dropItemsById(s: Session, ids: readonly number[]): void {
    const wanted = new Set(ids);
    for (const item of s.sdk.getInventory()) {
        if (wanted.has(item.id)) void send(s, { type: 'dropItem', slot: item.slot }).catch(() => undefined);
    }
}

export interface StoreSupplyResult {
    hasShears: boolean;
    hasChisel: boolean;
    coins: number;
}

/**
 * Open Lumbridge General Store, sell one starter shortbow (or bronze sword) and buy both shears and chisel in one
 * 5-packet tick (shopSell + shopBuy shears + shopBuy chisel). Falls back to retrying any missed click; leaves
 * out-of-stock items for caller fallbacks (ground shears / Al Kharid Dommik).
 */
export async function buyShearsAndChisel(
    s: Session,
    stop: Stop,
    opts: { needShears?: boolean; needChisel?: boolean; keeper?: RegExp } = {},
): Promise<StoreSupplyResult> {
    const needShears = opts.needShears ?? held(s, SHEARS) === 0;
    const needChisel = opts.needChisel ?? held(s, CHISEL) === 0;
    if (!needShears && !needChisel) {
        return { hasShears: held(s, SHEARS) > 0, hasChisel: held(s, CHISEL) > 0, coins: held(s, COINS) };
    }
    await openShop(s, opts.keeper ?? STORE_KEEPER, stop);
    for (let attempt = 0; attempt < 4 && !stop(); attempt++) {
        const st = s.sdk.getState();
        const shelf = st?.shop?.shopItems ?? [];
        const shearsLine = needShears && held(s, SHEARS) === 0 ? shelf.find(i => i.id === SHEARS && i.count > 0) : undefined;
        const chiselLine = needChisel && held(s, CHISEL) === 0 ? shelf.find(i => i.id === CHISEL && i.count > 0) : undefined;
        const needCoins = (shearsLine ? 1 : 0) + (chiselLine ? 1 : 0);
        if (needCoins === 0) break;

        const acts: Record<string, unknown>[] = [];
        if (held(s, COINS) < needCoins) {
            const inv = s.sdk.getInventory();
            const toSell = inv.find(i => i.id === SHORTBOW) ?? inv.find(i => i.id === BRONZE_SWORD);
            if (!toSell) throw Error(`cannot fund shears/chisel (coins=${held(s, COINS)})`);
            acts.push({ type: 'shopSell', slot: toSell.slot, amount: 1 });
        }
        if (shearsLine) acts.push({ type: 'shopBuy', slot: shearsLine.slot, amount: 1 });
        if (chiselLine) acts.push({ type: 'shopBuy', slot: chiselLine.slot, amount: 1 });
        await Promise.all(acts.map(a => send(s, a)));

        await waitUntil(
            s,
            () => stop()
                || ((!shearsLine || held(s, SHEARS) > 0) && (!chiselLine || held(s, CHISEL) > 0)),
            { timeoutTicks: 2 },
        );
        if ((!shearsLine || held(s, SHEARS) > 0) && (!chiselLine || held(s, CHISEL) > 0)) break;
    }
    // Close shop if still open; MoveClick also closes it on the next walk tick.
    if (s.sdk.getState()?.shop?.isOpen) await send(s, { type: 'closeModal' });
    return { hasShears: held(s, SHEARS) > 0, hasChisel: held(s, CHISEL) > 0, coins: held(s, COINS) };
}

/** Fallback when Lumbridge General Store has 0 shears in stock: walk to the fixed west-of-Fred ground spawn. */
export async function fallbackGroundShears(s: Session, stop: Stop): Promise<void> {
    if (held(s, SHEARS) > 0) return;
    await walkPath(await sessionWalker(s), [{ x: GROUND_SHEARS.x, z: GROUND_SHEARS.z, tol: 2 }], { stop });
    await takeGroundShears(s, stop);
}

/** Open a closed door/gate at (x,z) on the current floor if it currently exposes an Open option. */
export async function openDoorAt(s: Session, x: number, z: number, stop: Stop, timeoutTicks = 12): Promise<boolean> {
    const lvl = s.sdk.getState()?.player?.level ?? 0;
    const findClosed = () => (s.sdk.getState()?.nearbyLocs ?? []).find(
        l => l.x === x && l.z === z && (l.level === undefined || l.level === lvl)
            && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)),
    );
    const door = findClosed();
    const op = door?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
    if (!door || op === undefined || stop()) return false;
    const res = await s.sdk.sendInteractLoc(door.x, door.z, door.id, op);
    if (!res.success) return false;
    return await waitUntil(s, () => stop() || !findClosed(), { timeoutTicks });
}

/** The shut door next to `at`, for a target that no route reaches: Fred walks into the side room of his house, and its door (3188,3272) can be
 *  shut. Undefined when no shut door stands within 3 tiles. */
export function shutDoorBy<L extends { x: number; z: number; name?: string; optionsWithIndex?: readonly { text: string }[] }>(locs: readonly L[], at: { x: number; z: number }): L | undefined {
    const far = (l: L) => cheb(l.x, l.z, at.x, at.z);
    return locs.filter(l => /door/i.test(l.name ?? '') && far(l) <= 3 && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)))
        .sort((a, b) => far(a) - far(b))[0];
}

export interface ShearResult {
    session: Session;
    wool: number;
    relogs: number;
    shearedCount: number;
}

/**
 * Shear `targetWool` raw wool in Fred's pen.
 * - Uses OpNpcU directly without extra closeModal (OpNpcUHandler clears the prior ~objbox synchronously).
 * - Without relog capability: disables Run after sheep #1 so inter-sheep steps happen inside the 100-tick regrowth
 *   wall, preserving ~14% run energy for the Fred -> Al Kharid sprint.
 * - With relog capability (`relog` callback): keeps Run ON for sheep #1..#16, then logs out across the remaining
 *   regrowth wait whenever `relogBeatsWait(waitLeft)` holds (6t penalty + login vs ~30-35t idle wait).
 */
export async function shearSheepSolo(
    initialSession: Session,
    targetWool: number,
    stop: Stop,
    opts: {
        relog?: SheepRelogFn;
        loginTicks?: number;
        trace?: TraceFn;
    } = {},
): Promise<ShearResult> {
    let s = initialSession;
    let relogs = 0;
    let shearedCount = 0;
    const shornAt = new Map<number, number>();
    const escapedAt = new Map<number, number>();
    const canRelog = typeof opts.relog === 'function';
    const loginTicks = opts.loginTicks ?? RELOG_LOGIN_TICKS;
    const woolHeld = () => held(s, WOOL) + held(s, BALL_OF_WOOL);

    if (!inSheepPen(s.sdk.getState()?.player)) {
        await walkPath(await sessionWalker(s), [{ x: SHEEP_PEN_GATE_ENTRY.x, z: SHEEP_PEN_GATE_ENTRY.z, tol: 1 }], { stop });
    }

    let misses = 0;
    while (woolHeld() < targetWool && !stop()) {
        const shearsSlot = s.sdk.getInventory().find(i => i.id === SHEARS)?.slot;
        if (shearsSlot === undefined) throw Error('missing shears during shearing');

        const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
        const stayInside = targetWool - woolHeld() > 1
            && npcs.some(n => SHORN_SHEEP.includes(n.id) && shornAt.has(n.index) && inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
        const sheep = pickWoollySheep(npcs, escapedAt, s.tick(), { insideOnly: stayInside });

        if (!sheep) {
            const { sheep: nextSheep, shornTick } = earliestShornSheep(npcs, shornAt);
            const waitLeft = shornTick !== undefined ? Math.max(0, shornTick + SHEEP_REGROW_TICKS - s.tick()) : 0;

            if (shouldRelogForRegrowth(waitLeft, canRelog, loginTicks)) {
                // Step toward the earliest regrowing sheep on the logout tick so login lands beside it.
                if (nextSheep && nextSheep.x !== undefined && nextSheep.z !== undefined && nextSheep.distance > 1) {
                    void send(s, { type: 'walkTo', x: nextSheep.x, z: nextSheep.z, running: true }).catch(() => undefined);
                }
                opts.trace?.(`SHEAR relog wait=${waitLeft} wool=${woolHeld()}`);
                s = await opts.relog!(waitLeft);
                relogs++;
                shornAt.clear();
                escapedAt.clear();
                await setRunMode(s, true);
                continue;
            }

            // Logged-in regrowth wait: walk (never burn run energy) beside the earliest-regrowing sheep.
            await setRunMode(s, false);
            const deadline = s.tick() + 120;
            let clickedAt = -Infinity;
            while (!stop() && s.tick() < deadline) {
                const curNpcs = s.sdk.getState()?.nearbyNpcs ?? [];
                if (pickWoollySheep(curNpcs, escapedAt, s.tick(), { insideOnly: stayInside })) break;
                const earliest = earliestShornSheep(curNpcs, shornAt).sheep;
                if (earliest && earliest.x !== undefined && earliest.z !== undefined && earliest.distance > 1 && s.tick() - clickedAt >= 1) {
                    await send(s, { type: 'walkTo', x: earliest.x, z: earliest.z, running: false });
                    clickedAt = s.tick();
                }
                await waitTicks(s, 1);
            }
            await setRunMode(s, true);
            continue;
        }

        // Without relog, once sheep #1 starts the 100t regrowth timer, walk between sheep #2..#16 to conserve run energy.
        if (!canRelog && shearedCount >= 1 && shornAt.size < 16 && woolHeld() < 16) {
            await setRunMode(s, false);
        } else {
            await setRunMode(s, true);
        }

        const before = held(s, WOOL);
        const msgTick = s.sdk.getState()?.gameMessages.at(-1)?.tick ?? -1;
        await s.sdk.sendUseItemOnNpc(shearsSlot, sheep.index);
        const p0 = s.sdk.getState()?.player;
        let lastX = p0?.worldX, lastZ = p0?.worldZ, lastTick = s.tick(), still = 0;

        await waitUntil(
            s,
            st => {
                if (stop() || held(s, WOOL) > before) return true;
                if ((st.gameMessages ?? []).some(
                    (m: { tick: number; text: string }) => m.tick > msgTick && /sheep manages to get away|already been shorn/i.test(m.text),
                )) return true;
                const cur = (st.nearbyNpcs ?? []).find((n: { id: number; index: number; distance: number }) => n.index === sheep.index && WOOLLY_SHEEP.includes(n.id));
                if (Array.isArray(st.nearbyNpcs) && !cur) return true;
                const nowTick = s.tick();
                if (nowTick !== lastTick) {
                    lastTick = nowTick;
                    const p = st.player;
                    if (p && cur && cur.distance > 1) {
                        if (p.worldX === lastX && p.worldZ === lastZ) {
                            if (++still >= 2) return true;
                        } else {
                            lastX = p.worldX;
                            lastZ = p.worldZ;
                            still = 0;
                        }
                    } else if (p) {
                        lastX = p.worldX;
                        lastZ = p.worldZ;
                        still = 0;
                    }
                }
                return false;
            },
            { timeoutTicks: Math.max(10, sheep.distance * 2 + 4) },
        );

        if (held(s, WOOL) > before) {
            shearedCount++;
            misses = 0;
            shornAt.set(sheep.index, s.tick());
            escapedAt.delete(sheep.index);
            opts.trace?.(`SHEAR #${shearedCount} wool=${woolHeld()} t=${s.tick()} e=${s.sdk.getState()?.player?.runEnergy}`);
        } else {
            const escaped = (s.sdk.getState()?.gameMessages ?? []).some(
                (m: { tick: number; text: string }) => m.tick > msgTick && /sheep manages to get away/i.test(m.text),
            );
            if (escaped || still >= 2) escapedAt.set(sheep.index, s.tick());
            if (++misses > 24) throw Error('shearing made no progress');
        }
    }

    await setRunMode(s, true);
    return { session: s, wool: woolHeld(), relogs, shearedCount };
}

/** The south staircase of Lumbridge Castle between level 0 and level 1, or an error when the climb fails. */
export async function climbSouthStairs(s: Session, targetLevel: 0 | 1, stop: Stop): Promise<void> {
    const level = () => s.sdk.getState()?.player?.level;
    if (level() === targetLevel) return;
    await climbLumbridgeSouthStairs(s, async goal => {
        if (level() !== targetLevel) await walkPath(await sessionWalker(s), [{ x: goal.x, z: goal.z, tol: 1 }], { stop });
    }, targetLevel);
    if (level() !== targetLevel) throw Error(`failed to climb the Lumbridge south stairs to level ${targetLevel}`);
}

/**
 * Optimal hybrid spinning at Lumbridge Castle L1 wheel (spinning.rs2 + chat.rs2:749-789):
 * - Uses oplocu (4t) on 1-ball batches (1 ball to level-up or final ball).
 * - Uses oploc2 Make 10 (2 + 3k ticks, +8 energy/tick) on 2+ ball batches.
 * - Clears any Crafting level-up modal synchronously via the next OpLoc2/OpLocU packet (zero extra ticks).
 */
export async function spinWoolFast(s: Session, stop: Stop, trace?: TraceFn): Promise<number> {
    const startBalls = held(s, BALL_OF_WOOL);
    if (held(s, WOOL) === 0) return 0;

    if (s.sdk.getState()?.player?.level === 0) await climbSouthStairs(s, 1, stop);
    await openDoorAt(s, SPIN_DOOR.x, SPIN_DOOR.z, stop, 10);

    const findWheel = () => s.sdk.findNearbyLoc(/^spinning wheel$/i);
    let wheel = findWheel();
    if (!wheel || wheel.reachable === false) {
        await walkPath(await sessionWalker(s), [{ x: SPIN_WHEEL_STAND.x, z: SPIN_WHEEL_STAND.z, tol: 1 }], { stop });
        wheel = findWheel();
    }
    if (!wheel) throw Error('missing Lumbridge spinning wheel');

    const craftXp = () => s.sdk.getSkill?.('Crafting')?.experience;
    const startXp = craftXp();
    const xpPerBall = (): number => {
        const made = held(s, BALL_OF_WOOL) - startBalls;
        const xp = craftXp();
        if (made > 0 && xp !== undefined && startXp !== undefined && xp > startXp) return (xp - startXp) / made;
        return SPIN_WOOL_XP;
    };
    const continuePage = () => {
        const d = s.sdk.getDialog();
        return d?.isOpen && d.options.length === 1 && /continue/i.test(d.options[0]!.text) ? d : undefined;
    };
    const spinMenu = () => {
        const d = s.sdk.getDialog();
        if (!d?.isOpen) return undefined;
        return d.options.some(o => o.componentId === SPIN_MAKE1_WOOL || o.componentId === SPIN_MAKE10_WOOL || /wool$/i.test(o.text)) ? d : undefined;
    };

    const spinOp = (wheel as { optionsWithIndex?: { text: string; opIndex: number }[] }).optionsWithIndex
        ?.find(o => /^spin$/i.test(o.text))?.opIndex ?? 2;
    const wheelTimeout = Math.max(8, ((wheel as { distance?: number }).distance ?? 0) + 6);
    let dropped = 0;

    while (held(s, WOOL) > 0 && !stop()) {
        const raw0 = held(s, WOOL);
        const balls0 = held(s, BALL_OF_WOOL);
        const action = chooseSpinAction(raw0, craftXp(), xpPerBall());
        trace?.(`SPIN mode=${action} wool=${raw0} balls=${balls0} xp=${craftXp()} t=${s.tick()}`);

        if (action === 'oplocu') {
            const woolSlot = s.sdk.getInventory().find(i => i.id === WOOL)?.slot;
            if (woolSlot === undefined) break;
            // OpLocUHandler calls clearPendingAction() synchronously, dismissing any open level-up modal.
            const used = await s.sdk.sendUseItemOnLoc(woolSlot, wheel.x, wheel.z, wheel.id);
            if (!used.success) throw Error(`spinning wheel use refused: ${used.message}`);
            const ok = await waitUntil(s, () => stop() || held(s, WOOL) < raw0 || held(s, BALL_OF_WOOL) > balls0, { timeoutTicks: wheelTimeout });
            if (stop()) break;
            if (!ok) {
                if (++dropped <= 3) continue; // spinning.rs2 afk_event drop
                throw Error('wool oplocu spin unobserved');
            }
            dropped = 0;
            // p_delay(2) expires in processPlayers of execTick + 3; next click lands in processClientsIn of execTick + 4.
            const readyAt = s.tick() + 3;
            await waitUntil(s, () => stop() || s.tick() >= readyAt, { timeoutTicks: 4 });
            continue;
        }

        // OpLocHandler calls clearPendingAction() synchronously, dismissing any open level-up modal in the same tick.
        const opened = await s.sdk.sendInteractLoc(wheel.x, wheel.z, wheel.id, spinOp);
        if (!opened.success) throw Error(`spinning wheel spin refused: ${opened.message}`);
        if (!await waitUntil(s, () => stop() || !!spinMenu(), { timeoutTicks: wheelTimeout })) {
            if (++dropped <= 3) continue;
            throw Error('spinning wheel menu unobserved');
        }
        if (stop()) break;

        const menu = spinMenu();
        const make10Opt = menu?.options.find(o => o.componentId === SPIN_MAKE10_WOOL);
        const makeXOpt = menu?.options.find(o => o.componentId === SPIN_MAKEX_WOOL);
        const useMake10 = action === 'make10' && !!make10Opt;
        const chosen = useMake10 ? make10Opt : makeXOpt ?? make10Opt;
        if (!chosen) throw Error(`spinning menu missing Make 10/X: ${JSON.stringify(menu?.options ?? [])}`);

        const click = await s.sdk.sendClickDialog(chosen.index);
        if (!click.success) throw Error('spinning menu choice refused');
        if (!useMake10 && chosen.componentId === SPIN_MAKEX_WOOL) {
            const countRes = await s.sdk.sendCountDialog(raw0);
            if (!countRes.success) throw Error('spinning Make X count refused');
        }

        let raw = raw0;
        let balls = balls0;
        let batch = useMake10 ? Math.min(10, raw0) : raw0;
        while (raw > 0 && batch > 0 && !stop()) {
            const seen = await waitUntil(
                s,
                () => stop() || held(s, WOOL) !== raw || held(s, BALL_OF_WOOL) !== balls || !!continuePage(),
                { timeoutTicks: 8 },
            );
            if (stop()) break;
            const nextRaw = held(s, WOOL);
            const nextBalls = held(s, BALL_OF_WOOL);
            if (!seen) {
                if (++dropped <= 3) break;
                throw Error('wool batch spin stalled');
            }
            dropped = 0;
            batch -= raw - nextRaw;
            raw = nextRaw;
            balls = nextBalls;
            if (continuePage()) break;
        }
    }

    return held(s, BALL_OF_WOOL) - startBalls;
}

/** Walk from Lumbridge Castle L0 to Fred's farmhouse via the SE pen gate and north pen stile (saves 16 run tiles vs road). */
export async function walkToFredViaStile(s: Session, stop: Stop): Promise<void> {
    const me = s.sdk.getState()?.player;
    // In his house already, for example on a second start: completeSheepShearer opens the door between the rooms.
    if (me && me.level === 0 && me.worldX >= 3184 && me.worldX <= 3192 && me.worldZ >= 3270 && me.worldZ <= 3275) return;
    if (s.sdk.getState()?.player?.level === 1) await climbSouthStairs(s, 0, stop);
    await walkPath(await sessionWalker(s), [
        { x: SHEEP_PEN_GATE_ENTRY.x, z: SHEEP_PEN_GATE_ENTRY.z, tol: 1 },
        { x: PEN_STILE_SOUTH.x, z: PEN_STILE_SOUTH.z, tol: 1 },
    ], { stop });

    const stile = (s.sdk.getState()?.nearbyLocs ?? []).find(
        l => l.id === PEN_STILE_LOC.id && l.x === PEN_STILE_LOC.x && l.z === PEN_STILE_LOC.z,
    );
    const stileOp = stile?.optionsWithIndex?.find(o => /^climb-over$/i.test(o.text))?.opIndex;
    if (stile && stileOp !== undefined && !stop()) {
        const climbed = await s.sdk.sendInteractLoc(stile.x, stile.z, stile.id, stileOp);
        if (climbed.success) {
            await waitUntil(s, () => stop() || (s.sdk.getState()?.player?.worldZ ?? 0) >= 3278, { timeoutTicks: 10 });
        }
    }

    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3278) {
        // Fallback around the pen road if the stile did not cross.
        await walkPath(await sessionWalker(s), [{ x: FRED_POS.x, z: FRED_POS.z, tol: 2 }], { stop });
        return;
    }

    // Open Fred's yard gate (1551/1553 at 3188..3189,3279) and front door (1530 at 3189,3275).
    const gate = (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => (l.id === 1551 || l.id === 1553) && l.x >= 3188 && l.x <= 3189 && l.z === FRED_YARD_GATE_Z
            && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)))
        .sort((a, b) => b.x - a.x)[0];
    if (gate) await openDoorAt(s, gate.x, gate.z, stop, 12);
    await openDoorAt(s, FRED_DOOR.x, FRED_DOOR.z, stop, 10);
    await walkPath(await sessionWalker(s), [{ x: FRED_POS.x, z: FRED_POS.z, tol: 2 }], { stop });
}

/** True once Sheep Shearer completion is observed (varp 179 >= 21, quest complete message, or 3,750 XP reward). */
export function isSheepComplete(s: Session, startCraftXp: number): boolean {
    const varps = (s.client as { var?: ArrayLike<number> } | undefined)?.var;
    if (varps && (varps[SHEEP_VARP] ?? 0) >= SHEEP_COMPLETE_STAGE) return true;
    const msgs = s.sdk.getState()?.gameMessages ?? [];
    if (msgs.some(m => /quest complete|completed the sheep shearer/i.test(m.text))) return true;
    const xp = s.sdk.getSkill?.('Crafting')?.experience ?? 0;
    return xp >= startCraftXp + SHEEP_REWARD_XP;
}

/**
 * Start Sheep Shearer (if %sheep = 0) and hand in all 20 balls of wool in one visit using packed 5-packet bursts:
 * - @fred_start: 9 packets (2 ticks) + immediate OPNPC1(fred) packed into slot 5 of tick 2.
 * - @fred_progressed: 3 packets (1 tick) -> enters @fred_give_wool (19x p_delay(1) = 38 ticks).
 * - @fred_end_giving_wool: 2 packets (1 tick) -> queue(sheep_complete, 0, 0).
 */
export async function completeSheepShearer(s: Session, stop: Stop, trace?: TraceFn): Promise<boolean> {
    const startCraftXp = s.sdk.getSkill?.('Crafting')?.experience ?? 0;
    if (isSheepComplete(s, startCraftXp)) return true;

    const findFred = () => (s.sdk.getState()?.nearbyNpcs ?? [])
        .filter(n => /^fred the farmer$/i.test(n.name))
        .sort((a, b) => a.distance - b.distance)[0];
    const talkFred = async (): Promise<boolean> => {
        const fred = findFred();
        if (!fred) return false;
        const shut = fred.reachable === false ? shutDoorBy(s.sdk.getState()?.nearbyLocs ?? [], fred) : undefined;
        if (shut) { trace?.(`FRED door ${shut.x},${shut.z} t=${s.tick()}`); if (!(await openDoorAt(s, shut.x, shut.z, stop, 8))) return false; }
        const op = fred.optionsWithIndex?.find(o => /^talk-to$/i.test(o.text))?.opIndex ?? 1;
        await send(s, { type: 'interactNpc', npcIndex: fred.index, optionIndex: op });
        return true;
    };

    let startBursted = false;
    let giveBursted = false;
    let endBursted = false;
    let quietUntil = -1;
    let lastTalkTick = -10;
    let lastBallCount = held(s, BALL_OF_WOOL);
    let lastBallTick = s.tick();

    const deadline = s.tick() + 140;
    while (!stop() && s.tick() < deadline && !isSheepComplete(s, startCraftXp)) {
        const now = s.tick();
        const balls = held(s, BALL_OF_WOOL);
        if (balls < lastBallCount) {
            lastBallCount = balls;
            lastBallTick = now;
        }
        const d = s.sdk.getDialog();
        const text = d?.text ?? '';

        if (d?.isOpen && !d.isWaiting) {
            if (!startBursted && /what are you doing on my land/i.test(text)) {
                startBursted = true;
                const drain = sendTalkPlan(s.client, FRED_START_PLAN);
                if (drain > 0) {
                    // Pack OPNPC1(fred) right behind the 9th start packet (slot 5 of tick 2) to open @fred_progressed immediately.
                    const fred = findFred();
                    if (fred) {
                        const op = fred.optionsWithIndex?.find(o => /^talk-to$/i.test(o.text))?.opIndex ?? 1;
                        void send(s, { type: 'interactNpc', npcIndex: fred.index, optionIndex: op }).catch(() => undefined);
                    }
                    quietUntil = now + drain + 1;
                    trace?.(`FRED burst start drain=${drain} t=${now}`);
                } else {
                    await s.sdk.sendClickDialog(0);
                }
            } else if (!giveBursted && /how are you doing getting those balls of wool/i.test(text)) {
                giveBursted = true;
                const drain = sendTalkPlan(s.client, FRED_GIVE_PLAN);
                if (drain > 0) {
                    quietUntil = now + drain + 1;
                    trace?.(`FRED burst give drain=${drain} t=${now}`);
                } else {
                    await s.sdk.sendClickDialog(0);
                }
            } else if (!endBursted && /last ball of wool/i.test(text)) {
                endBursted = true;
                const drain = sendTalkPlan(s.client, FRED_COMPLETE_PLAN);
                if (drain > 0) {
                    quietUntil = now + drain + 1;
                    trace?.(`FRED burst complete drain=${drain} t=${now}`);
                } else {
                    await s.sdk.sendClickDialog(0);
                }
            } else if (now >= quietUntil) {
                const choice = d.options.find(o => /looking for a quest|yes okay/i.test(o.text));
                await s.sdk.sendClickDialog(choice ? choice.index : 0);
            }
        } else if (!d?.isOpen && now >= quietUntil) {
            // During @fred_give_wool, if_close runs every 2 ticks while balls count down; do not interrupt while wool is flowing.
            const givingActive = lastBallCount < QUEST_WOOL && now - lastBallTick <= 4 && lastBallCount > 0;
            if (!givingActive && now - lastTalkTick >= 3) {
                if (await talkFred()) lastTalkTick = now;
            }
        }

        await waitTicks(s, 1);
    }

    return isSheepComplete(s, startCraftXp);
}

/**
 * Cross the Al Kharid toll gate eastward using the fast oploc1 path (border_gate.rs2:71-80, p_delay(1) + p_delay(0))
 * and a single-tick 4-packet dialogue burst (TOLL_GATE_PLAN = ['R', 'R', 2473, 'R']).
 */
export async function crossAlKharidTollGate(s: Session, stop: Stop, trace?: TraceFn): Promise<boolean> {
    if ((s.sdk.getState()?.player?.worldX ?? 0) >= TOLL_GATE_X) return true;
    const findGate = () => (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => TOLL_GATE_IDS.has(l.id) && l.x === TOLL_GATE_X && l.z >= 3227 && l.z <= 3228)
        .sort((a, b) => a.distance - b.distance)[0];

    let bursted = false;
    let quietUntil = -1;
    let clickedAt = -10;
    const deadline = s.tick() + 45;

    while (!stop() && s.tick() < deadline) {
        const p = s.sdk.getState()?.player;
        if (p && p.worldX >= TOLL_GATE_X) {
            // Wait 1 tick for trailing p_delay(0) in enter_through_border_gate_toll (border_gate.rs2:124) to clear.
            await waitTicks(s, 1);
            return true;
        }
        const now = s.tick();
        const d = s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting) {
            if (!bursted && /can i come through this gate/i.test(d.text ?? '')) {
                bursted = true;
                const drain = sendTalkPlan(s.client, TOLL_GATE_PLAN);
                if (drain > 0) {
                    quietUntil = now + drain + 3;
                    trace?.(`TOLL burst drain=${drain} t=${now}`);
                } else {
                    await s.sdk.sendClickDialog(0);
                }
            } else if (now >= quietUntil) {
                const yes = d.options.find(o => /yes,?\s*ok/i.test(o.text));
                await s.sdk.sendClickDialog(yes ? yes.index : 0);
            }
        } else if (!d?.isOpen && now >= quietUntil && now - clickedAt >= 4) {
            const gate = findGate();
            const op = gate?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex ?? 1;
            if (gate) {
                await s.sdk.sendInteractLoc(gate.x, gate.z, gate.id, op);
                clickedAt = now;
            }
        }
        await waitTicks(s, 1);
    }

    return (s.sdk.getState()?.player?.worldX ?? 0) >= TOLL_GATE_X;
}

/** True when the account satisfies every end condition: QP done, 5,000+ Crafting XP, chisel held, at Gem Trader. */
export function isAtGemTraderReady(s: Session, startCraftXp = 0): boolean {
    const p = s.sdk.getState()?.player;
    const xp = s.sdk.getSkill?.('Crafting')?.experience ?? 0;
    return !!p
        && p.level === 0
        && cheb(p.worldX, p.worldZ, GEM_TRADER.x, GEM_TRADER.z) <= 5
        && countById(s.sdk.getInventory(), CHISEL) > 0
        && isSheepComplete(s, startCraftXp)
        && xp >= EXPECTED_CRAFTING_XP;
}

export const boardClockTicks = (loggedInTicks: number, relogs: number): number =>
    loggedInTicks + RELOG_PENALTY_TICKS * relogs;
