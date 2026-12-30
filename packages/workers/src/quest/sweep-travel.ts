// Travel, door exits, shop purchases, gathering helpers, and handOver session management for quest sweep.
import { fileURLToPath } from 'node:url';
import { clearShopItemDrained, DEFAULT_SHOP_DRAINED_COOLDOWN_MS, isShopItemDrained, markShopItemDrained, shopItemDrainedRemainingMs } from '../../../core/src/shop-memory';
import { sellersByDistance, sellerShelf } from '../../../core/src/shop-index';
import { mostShopPrice, shopUnitPrice } from '../market/shop-price';
import { waitShelfBuying } from '../../../core/src/shop-stock-wait';
import { accountOf, sessionDied } from '../../../core/src/bot';
import { crossesSea, landmass, SEA } from '../../../core/src/spawn-index';
import { gameTextWatch } from '../../../core/src/game-messages';
import { foodHealOf } from '../../../core/src/danger';
import { protectSessionPrayer } from '../../../core/src/prayer-guard';
import { rechargePrayerNearest } from '../../../core/src/altar';
import { depositBatchFast, hasFastBankDirect, withdrawBatchFast } from '../../../core/src/bank-trip';
import { climbDownToGround, talkToWalking, TINDERBOX } from '../../../core/src/gather';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { questFlags } from '../../../core/src/quest-status';
import { coldTripScope, planTripOffThread, planTripOffThreadOutcome, type ColdTrip, type PlanTripOutcome } from '../../../core/src/route-plan';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { descendTrapdoor, eastTrapdoor, northTrapdoor } from './paterdomus';
import { isMorytaniaSurfaceTile, planTripOutcome, type TripPlan } from '../../../core/src/trip';
import { loadTravel, travelAllowed } from '../../../core/src/travel';
import { offlineWaitMs, waitOfflineText } from '../../../core/src/wait-offline';
import { relogBeatsWait } from '../../../core/src/relog-cost';
import { EARLY_WALK_GRACE_MS, expandPath, goTo, nearPlanStart, sessionWalker, settle, spliceWorth, unwrap, walkPath, walkRoute, walkWhilePlanning, type PathDeps } from '../../../core/src/walk';
import { heldReserve, walkReserves, withoutReserveCounts } from '../../../core/src/walk-leg';
import { loadTransports, type Account, type Tile, type World } from '../../../core/src/world';
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { clientReach } from '../../../core/src/reach';
import { walkQuestCorridor } from './helpers';
import { elenaPlace } from './closed-rooms';
import { leaveExperimentCavern } from './fenk';
import { FORTRESS_WEST_DOORS, fortressRoom, fortressWay } from './fortress';
import { inFishingContest } from './resume';
import { barbarianOutpost, basaltJumpWaitTicks, HORROR_BASALT_NORTH, HORROR_BASALT_SOUTH, onBasaltRocks, OUTPOST_GATE, OUTPOST_PIPE, type BasaltRockStep } from './horror';
import { druidBridgeJumpSettled } from './prep-utils';
import { resolveCrossStrongholdGate, STRONGHOLD_GATE_REF, type GateDepsLike } from './runtime';
import {
    approachOf,
    BOAT_FARES,
    jungleFare,
    wydinRoom,
    catalogItem,
    CATHERBY_BEACH,
    cheb,
    COINS,
    countItems,
    eastOfArdougne,
    westOfMountain,
    dangerRefusedLeg,
    eastOfPass,
    ELENA_HOUSE,
    extractSpellRunes,
    FAR_SELLER,
    shelfCamped,
    shelfShortSinceSeen,
    generalStores,
    HECKEL_DUST,
    hopsTo,
    hopRouteLength,
    plannedWalkFirst,
    inElenaHouse,
    inMagicGuild,
    inWestArdougne,
    JIMINUA,
    JIMINUA_FROM_BRIMHAVEN,
    KARAMJA,
    MAGIC_GUILD,
    magicGuildApproach,
    MANOR_FOOD,
    MANOR_POISON,
    MAX_HOP,
    NET,
    OBSERVATORY_FROM_ARDOUGNE,
    prayerShort,
    prayerWanted,
    refusedLegPrayer,
    fireQuestMelee,
    questScriptId,
    RAW_ANCHOVIES,
    RAW_SHRIMPS,
    runeInventoryAccount,
    sameArea,
    SARIM_LANDING,
    SARIM_NORTH,
    scorpionCureExit,
    scorpionCureJourney,
    SEERS_ALTAR,
    SHOP_TALK,
    surfaceOf,
    SWEEP_PLAN_BUDGET_MS,
    TAVERLEY_SIDE,
    TRAIN_TICKS,
    travelDistance,
    nextBuyIndex,
    requeueAlts,
    requeueBuy,
    castSwapAt,
    type CastSwap,
    REQUEUE_REACH,
    UNDERGROUND,
    STAIRS_DOWN,
    STAIRS_UP,
    wayDown,
    WEST_ARDOUGNE,
    type Buy,
    EMPTY_OPTION,
    type EmptyStep,
    type LightStep,
    type Pt,
    type Walked,
} from './sweep-plan';
import { castable } from './teleport-runes';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { hpFloorOf } from '../../../core/src/hp-floor';
import { hasPlainFood } from '../../../core/src/eat-guard';
import { inGlarialsTomb, tombWayOut } from './resume';
import { QUEST_NAMES } from './chain';

type Item = { id: number; count: number };

const STOPPED: Walked = { ok: false, reason: 'stopped', detail: 'quest guard' };

export const atTile = (s: Session): Tile => {
    const q = s.sdk.getState()?.player;
    return { x: q?.worldX ?? 0, z: q?.worldZ ?? 0, level: q?.level ?? 0 };
};

export async function sweepPlan(
    world: World,
    from: Tile,
    to: Tile,
    acct: Account,
    budgetMs = SWEEP_PLAN_BUDGET_MS,
    offThreadPlan = planTripOffThread,
): Promise<Pick<TripPlan, 'cost' | 'legs'> | null> {
    const outcome = await sweepPlanOutcome(world, from, to, acct, budgetMs, async (f, t, a, stock, ms) => {
        const plan = await offThreadPlan(f, t, a, stock, ms);
        return plan ? { status: 'ok', plan } : { status: 'budget', plan: null };
    });
    return outcome.plan;
}

// The sweep plan and whether its search proved that no route exists. A search that ran out of budget, timed out or
// faulted proves nothing.
export async function sweepPlanOutcome(
    world: World,
    from: Tile,
    to: Tile,
    acct: Account,
    budgetMs = SWEEP_PLAN_BUDGET_MS,
    offThreadOutcome: (from: Tile, to: Tile, acct: Account, stock: undefined, budgetMs: number) => Promise<PlanTripOutcome> = planTripOffThreadOutcome,
): Promise<{ plan: Pick<TripPlan, 'cost' | 'legs'> | null; noRoute: boolean }> {
    if (!world.offThread) {
        const d = world.route(from, to, acct, { deadline: performance.now() + budgetMs });
        return d.ok ? { plan: { cost: d.cost, legs: d.legs }, noRoute: false } : { plan: null, noRoute: d.reason === 'no_route' };
    }
    try {
        const r = await offThreadOutcome(from, to, acct, undefined, budgetMs);
        return { plan: r.plan, noRoute: r.status === 'no_route' };
    } catch (error) {
        if (executionContext.getStore()?.signal?.aborted) throw error;
        console.log(`QUEST_SWEEP_PLAN_FAULT ${JSON.stringify({ from, to, error: String(error).slice(0, 160) })}`);
        return { plan: null, noRoute: false };
    }
}

export async function planTeleportRunes(
    world: World,
    from: Tile,
    to: Tile,
    acct: Account,
    bank: readonly Item[],
    nameOf: (id: number) => string | undefined,
    idOf: (name: string) => number | undefined,
    budgetMs = SWEEP_PLAN_BUDGET_MS,
    offThreadPlan = planTripOffThread,
    priceDetour = false,
): Promise<Item[]> {
    const withRunes = runeInventoryAccount(acct, bank, nameOf);
    if (!withRunes) return [];
    if (priceDetour) {
        const items: Record<string, number> = {};
        for (const b of bank) {
            const n = nameOf(b.id);
            if (!n || !/rune$/.test(n) || b.count <= 0) continue;
            items[n] = (items[n] ?? 0) + b.count;
        }
        if (!Object.keys(items).length) return [];
        const stock = { coins: 0, items };
        let plan: TripPlan | null = null;
        if (!world.offThread) {
            plan = planTripOutcome(world, from, to, acct, stock, undefined, undefined, { deadline: performance.now() + budgetMs }).plan;
        } else {
            try {
                plan = await offThreadPlan(from, to, acct, stock, budgetMs);
            } catch (error) {
                if (executionContext.getStore()?.signal?.aborted) throw error;
                console.log(`QUEST_SWEEP_PLAN_FAULT ${JSON.stringify({ from, to, error: String(error).slice(0, 160) })}`);
                return [];
            }
        }
        return plan?.bank ? extractSpellRunes(plan.bank.then, idOf) : [];
    }
    const plan = await sweepPlan(world, from, to, withRunes, budgetMs, offThreadPlan);
    return plan ? extractSpellRunes(plan.legs, idOf) : [];
}

export const STAGE_TELE_LEG_CHEB = 85;
const MAX_STAGE_TELE_STOPS = 4;

/** True when the player has Eadgar's Ruse complete, Magic >= 61, and unreserved runes/staff to cast Trollheim Teleport. */
export function canCastTrollheimTeleport(
    acct: Pick<Account, 'skills' | 'baseSkills' | 'varps'>,
    pack: readonly Item[],
    wornIds: readonly number[],
    reserve?: ReadonlyMap<number, number>,
    eadgarComplete = false,
): boolean {
    if (!eadgarComplete && (acct.varps?.eadgar_quest ?? 0) < 110) return false;
    const magic = acct.skills.magic ?? acct.baseSkills?.magic ?? 1;
    return castable(
        'magic:trollheim_teleport',
        (id) => Math.max(0, countById(pack, id) - (reserve?.get(id) ?? 0)),
        wornIds,
        magic,
    );
}

function deductPlannedRunes(
    acct: Account,
    bank: readonly Item[],
    spent: readonly Item[],
    nameOf: (id: number) => string | undefined,
): { acct: Account; bank: Item[] } {
    if (!spent.length) return { acct, bank: [...bank] };
    const counts: Record<string, number> = { ...(acct.counts ?? {}) };
    const items = new Set(acct.items);
    const bankOut = bank.map((b) => ({ ...b }));
    for (const r of spent) {
        let rem = r.count;
        const n = nameOf(r.id);
        if (n && (counts[n] ?? 0) > 0) {
            const use = Math.min(rem, counts[n]!);
            counts[n]! -= use;
            rem -= use;
            if (counts[n]! <= 0) {
                delete counts[n];
                items.delete(n);
            }
        }
        if (rem > 0) {
            for (const b of bankOut) {
                if (b.id !== r.id || b.count <= 0) continue;
                const use = Math.min(rem, b.count);
                b.count -= use;
                rem -= use;
                if (rem <= 0) break;
            }
        }
    }
    return { acct: { ...acct, items: [...items], counts }, bank: bankOut.filter((b) => b.count > 0) };
}

/**
 * Plans teleport runes across ordered distant surface staging stops (`cheb > STAGE_TELE_LEG_CHEB`, e.g.
 * Edgeville Bank -> Heckel Funch in `eadgar`, Catherby -> Barbarian Village -> Rellekka in `viking`,
 * Falador West Bank -> Arhein -> Ug in `trolllove`, Ardougne -> Snape Grass -> Edmond in `elena`),
 * deducting each leg's spent runes from pack then bank before planning the next leg so reserves are never double-spent.
 */
export async function planStageTeleportRunes(
    world: World,
    from: Tile,
    stops: Tile | readonly Tile[] | undefined,
    dest: Tile,
    acct: Account,
    bank: readonly Item[],
    nameOf: (id: number) => string | undefined,
    idOf: (name: string) => number | undefined,
    budgetMs = SWEEP_PLAN_BUDGET_MS,
    offThreadPlan = planTripOffThread,
    priceDetour = false,
): Promise<Item[]> {
    const rawStops = !stops ? [] : Array.isArray(stops) ? stops : [stops];
    if (priceDetour || !rawStops.length || from.level !== 0 || from.z >= UNDERGROUND) {
        return planTeleportRunes(world, from, dest, acct, bank, nameOf, idOf, budgetMs, offThreadPlan, priceDetour);
    }
    const waypoints: Tile[] = [];
    let anchor = from;
    for (const s of rawStops) {
        if (waypoints.length >= MAX_STAGE_TELE_STOPS) break;
        if (s.level !== 0 || s.z >= UNDERGROUND) continue;
        if (cheb(anchor, s) <= STAGE_TELE_LEG_CHEB) continue;
        waypoints.push(s);
        anchor = s;
    }
    if (waypoints.length && dest.level === 0 && dest.z < UNDERGROUND && cheb(waypoints[waypoints.length - 1]!, dest) <= STAGE_TELE_LEG_CHEB) {
        waypoints.pop();
    }
    if (!waypoints.length) {
        return planTeleportRunes(world, from, dest, acct, bank, nameOf, idOf, budgetMs, offThreadPlan, false);
    }
    const chain = [from, ...waypoints, dest];
    const totals = new Map<number, number>();
    let curAcct = acct;
    let curBank: readonly Item[] = bank;
    for (let i = 0; i < chain.length - 1; i++) {
        const a = chain[i]!;
        const b = chain[i + 1]!;
        const surfaceHop = a.level === 0 && a.z < UNDERGROUND && b.level === 0 && b.z < UNDERGROUND;
        if (surfaceHop && cheb(a, b) <= STAGE_TELE_LEG_CHEB) continue;
        const lawsLeft = (curAcct.counts?.lawrune ?? 0) + curBank.reduce((n, r) => n + (nameOf(r.id) === 'lawrune' ? r.count : 0), 0);
        if (lawsLeft <= 0) break;
        const leg = await planTeleportRunes(world, a, b, curAcct, curBank, nameOf, idOf, budgetMs, offThreadPlan, false);
        for (const r of leg) totals.set(r.id, (totals.get(r.id) ?? 0) + r.count);
        const next = deductPlannedRunes(curAcct, curBank, leg, nameOf);
        curAcct = next.acct;
        curBank = next.bank;
    }
    return [...totals.entries()].map(([id, count]) => ({ id, count }));
}

/** The pack slots that `inputs` take beside the pack's own stacks: one a new stackable id, one an unstackable item. */
export function inputSlots(s: Session, inputs: readonly Item[]): number {
    const client = s.client as { objType?: (id: number) => { stackable: boolean } };
    const stacks = new Set((s.sdk.getState()?.inventory ?? []).map((i) => i.id));
    let n = 0;
    for (const i of inputs) {
        if (client.objType?.(i.id)?.stackable) {
            if (!stacks.has(i.id)) {
                n++;
                stacks.add(i.id);
            }
        } else {
            n += i.count;
        }
    }
    return n;
}

export async function reserveInputSlots(s: Session, inputs: readonly Item[], keep: ReadonlySet<number>): Promise<string | null> {
    const pack = () => s.sdk.getState()?.inventory ?? [];
    const bank = () => s.sdk.getState()?.bank?.items ?? [];
    const slots = () => inputSlots(s, inputs);
    const required = slots();
    if (hasFastBankDirect(s)) {
        let freeNow = 28 - pack().length;
        const plan: { id: number; held: number; stored: number }[] = [];
        for (const id of new Set(pack().map((i) => i.id))) {
            if (freeNow >= required) break;
            if (keep.has(id)) continue;
            const held = countItems(pack(), id);
            const stored = countItems(bank(), id);
            const freedSlots = pack().filter((i) => i.id === id).length;
            plan.push({ id, held, stored });
            freeNow += freedSlots;
        }
        if (plan.length) {
            const res = await depositBatchFast(
                s,
                plan.map((p) => ({ id: p.id, amount: -1 })),
                (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }),
                { timeoutTicks: 10 },
            );
            for (const p of plan) {
                if (!res.ok || !(await waitUntil(s, () => countItems(pack(), p.id) === 0 && countItems(bank(), p.id) === p.stored + p.held, { timeoutTicks: 10 }))) {
                    return `capacity deposit unobserved ${p.id}:${p.held}`;
                }
            }
        }
    } else {
        for (const id of new Set(pack().map((i) => i.id))) {
            if (28 - pack().length >= slots()) break;
            if (keep.has(id)) continue;
            const row = pack().find((i) => i.id === id)!;
            const held = countItems(pack(), id);
            const stored = countItems(bank(), id);
            await s.bot.depositItem(row, -1);
            if (!(await waitUntil(s, () => countItems(pack(), id) === 0 && countItems(bank(), id) === stored + held, { timeoutTicks: 10 }))) {
                return `capacity deposit unobserved ${id}:${held}`;
            }
        }
    }
    const free = 28 - pack().length;
    console.log(`QUEST_SWEEP_CAPACITY ${JSON.stringify({ required, free })}`);
    return free >= required ? null : `input capacity short: free ${free}, required ${required}`;
}

// Empties each planned filled container in the pack with its Empty click. The bank hides the pack, so it runs with the bank
// shut.
export async function emptyInPack(s: Session, steps: readonly EmptyStep[]): Promise<string | null> {
    const pack = () => s.sdk.getState()?.inventory ?? [];
    for (const step of steps) {
        const target = countItems(pack(), step.id) + step.count;
        for (let tries = 0; countItems(pack(), step.id) < target && tries < step.count + 2; tries++) {
            const row = pack().find((i) => i.id === step.from);
            if (!row) return `empty: no ${step.from} in the pack for ${step.id}`;
            const before = countItems(pack(), step.id);
            await s.sdk.sendUseItem(row.slot, EMPTY_OPTION);
            await waitUntil(s, () => countItems(pack(), step.id) > before, { timeoutTicks: 4 });
        }
        if (countItems(pack(), step.id) < target) return `empty: ${step.from} made no ${step.id}`;
    }
    console.log(`QUEST_SWEEP_EMPTIED ${JSON.stringify(steps)}`);
    return null;
}

// Lights each planned light source at the open bank: withdraws the unlit ones and a tinderbox, closes the bank (the
// bank hides the inventory, and the server refuses an item use under it), uses each unlit one on the tinderbox, opens
// the bank again and banks a tinderbox that it withdrew and that the quest pack does not need. Each light is one free
// slot fewer than a staged unlit one and a staged tinderbox: Temple of Ikov at stage 10 fills all 28 slots with the
// pendant of Lucien and the lit candle.
export async function lightAtBank(s: Session, lights: readonly LightStep[], keepTinderbox: boolean): Promise<string | null> {
    const pack = () => (s.sdk.getState()?.inventory ?? []).map((i) => ({ id: i.id, count: i.count }));
    const bank = () => (s.sdk.getState()?.bank?.items ?? []).map((i) => ({ id: i.id, count: i.count }));
    const take = async (id: number, count: number) => {
        const row = (s.sdk.getState()?.bank?.items ?? []).find((i) => i.id === id);
        if (!row) return `light: bank row ${id} vanished`;
        const before = countItems(pack(), id);
        await s.bot.withdrawItem(row, count);
        return (await waitUntil(s, () => countItems(pack(), id) === before + count, { timeoutTicks: 10 })) ? null : `light: withdraw unobserved ${id}:${count}`;
    };
    const tinderFromBank = countItems(pack(), TINDERBOX) === 0;
    const required = lights.reduce((n, l) => n + Math.max(0, l.count - countItems(pack(), l.unlit)), tinderFromBank ? 1 : 0);
    const free = 28 - pack().length;
    if (free < required) {
        console.log(`QUEST_SWEEP_LIGHT ${JSON.stringify({ skipped: 'pack room', free, required })}`);
        return null;
    }
    const withdrawReqs: { id: number; amount: number }[] = [];
    if (tinderFromBank) withdrawReqs.push({ id: TINDERBOX, amount: 1 });
    for (const l of lights) {
        const short = l.count - countItems(pack(), l.unlit);
        if (short > 0) withdrawReqs.push({ id: l.unlit, amount: short });
    }
    if (withdrawReqs.length) {
        if (hasFastBankDirect(s)) {
            for (const req of withdrawReqs) {
                if (!(s.sdk.getState()?.bank?.items ?? []).some((i) => i.id === req.id)) return `light: bank row ${req.id} vanished`;
            }
            const res = await withdrawBatchFast(s, withdrawReqs, (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }), { timeoutTicks: 10 });
            if (!res.ok) {
                const missed = withdrawReqs.find((r) => (res.withdrawn[r.id] ?? 0) < r.amount) ?? withdrawReqs[0]!;
                return `light: withdraw unobserved ${missed.id}:${missed.amount}`;
            }
        } else {
            for (const req of withdrawReqs) {
                const why = await take(req.id, req.amount);
                if (why) return why;
            }
        }
    }
    const closed = await s.bot.closeBank();
    if (!closed.success) return `light: ${closed.message}`;
    const made: Record<number, number> = {};
    for (const l of lights) {
        made[l.lit] = 0;
        for (let i = 0; i < l.count; i++) {
            const inv = s.sdk.getState()?.inventory ?? [];
            const unlit = inv.find((it) => it.id === l.unlit), tinder = inv.find((it) => it.id === TINDERBOX);
            if (!unlit || !tinder) return `light: ${l.unlit} or ${TINDERBOX} left the pack`;
            const before = countItems(pack(), l.lit);
            await s.direct({ type: 'useItemOnItem', sourceSlot: unlit.slot, targetSlot: tinder.slot, reason: 'SDK' });
            if (!(await waitUntil(s, () => countItems(pack(), l.lit) > before, { timeoutTicks: 5 }))) {
                return `light: ${l.unlit} on ${TINDERBOX} made no ${l.lit}`;
            }
            made[l.lit]!++;
        }
    }
    if (!(await s.bot.openBank()).success || !(await waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 }))) {
        return 'bank did not reopen after the light';
    }
    // The sweep plans from the bank rows next, so the light waits for them as the first bank open does.
    await waitUntil(s, () => bank().length > 0, { timeoutTicks: 10 });
    let banked = false;
    if (tinderFromBank && !keepTinderbox) {
        if (hasFastBankDirect(s)) {
            const res = await depositBatchFast(s, [{ id: TINDERBOX, amount: -1 }], (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks }), { timeoutTicks: 10 });
            banked = res.ok && countItems(pack(), TINDERBOX) === 0;
        } else {
            const row = (s.sdk.getState()?.inventory ?? []).find((i) => i.id === TINDERBOX);
            if (row) await s.bot.depositItem(row, -1);
            banked = await waitUntil(s, () => countItems(pack(), TINDERBOX) === 0, { timeoutTicks: 10 });
        }
        if (!banked) return `light: tinderbox deposit unobserved`;
    }
    console.log(`QUEST_SWEEP_LIGHT ${JSON.stringify({ lights, made, tinderbox: tinderFromBank ? (banked ? 'banked again' : 'kept') : 'pack', free: 28 - pack().length })}`);
    return null;
}

export async function leaveStronghold(
    s: Session,
    approach: (to: Tile) => Promise<{ ok: boolean }> = async (to) => walkPath(await sessionWalker(s), [{ ...to, tol: 0 }], { maxTicks: 150 }),
    stopOutsideTree = false,
) {
    const pos = () => s.sdk.getState()?.player;
    const p = pos();
    if (!p || p.level !== 0 || p.worldX < 2369 || p.worldX > 2505 || p.worldZ < 3385 || p.worldZ > 3524) return { ok: true };
    if (p.worldX >= 2464 && p.worldX <= 2467 && p.worldZ >= 3493 && p.worldZ <= 3495) {
        await s.direct({ type: 'interactLoc', x: 2466, z: 3492, locId: 1968, optionIndex: 1, reason: 'SDK' });
        const outside = await waitUntil(s, () => {
            const q = pos();
            return q?.level === 0 && q.worldX === 2466 && q.worldZ === 3491;
        }, { timeoutTicks: 30 });
        console.log(`QUEST_SWEEP_TREE_EXIT ${JSON.stringify({ ok: outside, at: pos() && { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } })}`);
        if (!outside) return { ok: false, detail: 'Grand Tree southern landing unobserved' };
    }
    if (stopOutsideTree) return { ok: true };
    const walked = await approach({ x: 2461, z: 3385, level: 0 });
    const n = pos();
    // The walker can take the gate itself. A second click from the verified south landing re-enters.
    if (n?.worldX === 2461 && n.worldZ === 3382 && n.level === 0) return { ok: true };
    if (!walked.ok) return { ok: false, detail: 'Stronghold north gate approach failed' };
    if (n?.worldX !== 2461 || n.worldZ !== 3385 || n.level !== 0) return { ok: false, detail: 'Stronghold north landing unobserved' };
    const crossed = await openStrongholdGateSouth(s);
    console.log(`QUEST_SWEEP_GATE ${JSON.stringify({ ok: crossed.ok, at: pos() && { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level }, tries: crossed.tries })}`);
    return { ok: crossed.ok, detail: crossed.ok ? undefined : `Stronghold southern landing unobserved ${crossed.detail}` };
}

// gnome_gate.rs2: an open replaces gate 190 by locs without a name or an op for 5 ticks and puts
// inviswalls across the whole path, so an open gate cannot be walked through. The server drops an
// OPLOC for a loc that is not there (OpLocHandler "loc does not exist") or while the player is delayed.
export const STRONGHOLD_EXIT = {
    gate: { id: 190, x: 2459, z: 3383, width: 5, length: 2 },
    north: { x: 2461, z: 3385 },
    south: { x: 2461, z: 3382 },
    tries: 3,
    closeTicks: 8,
    startTicks: 10,
    crossTicks: 30,
} as const;

type GateLoc = { id: number; x: number; z: number };

export function strongholdGateLoc(locs: readonly { id: number; name?: string; x: number; z: number; level?: number; options?: string[] }[] | undefined): GateLoc | null | undefined {
    if (!locs) return undefined;
    const G = STRONGHOLD_EXIT.gate;
    const loc = locs.find((l) =>
        (l.level ?? 0) === 0 && l.x >= G.x && l.x < G.x + G.width && l.z >= G.z && l.z < G.z + G.length &&
        /gate/i.test(l.name ?? '') && (l.options ?? []).some((o) => /^open$/i.test(o)));
    return loc ? { id: loc.id, x: loc.x, z: loc.z } : null;
}

export async function openStrongholdGateSouth(s: Session): Promise<{ ok: boolean; tries: object[]; detail?: string }> {
    const E = STRONGHOLD_EXIT;
    const pos = () => s.sdk.getState()?.player;
    const at = (t: { x: number; z: number }) => {
        const p = pos();
        return p?.level === 0 && p.worldX === t.x && p.worldZ === t.z;
    };
    const gate = () => strongholdGateLoc(s.sdk.getState()?.nearbyLocs);
    const tries: object[] = [];
    for (let i = 0; i < E.tries && !at(E.south); i++) {
        if (!at(E.north)) break;
        // Another player's open hides the gate until its 5-tick timer puts it back.
        const shut = gate() !== null || (await waitUntil(s, () => gate() !== null, { timeoutTicks: E.closeTicks }));
        const target = gate() ?? { id: E.gate.id, x: E.gate.x, z: E.gate.z };
        const reply = await s.direct({ type: 'interactLoc', x: target.x, z: target.z, locId: target.id, optionIndex: 1, reason: 'SDK' });
        const started = await waitUntil(s, () => !at(E.north), { timeoutTicks: E.startTicks });
        const crossed = started && (at(E.south) || (await waitUntil(s, () => at(E.south), { timeoutTicks: E.crossTicks })));
        const p = pos();
        const tri = { gate: target, shut, started, crossed, at: p && `${p.worldX},${p.worldZ},${p.level}`, reply };
        tries.push(tri);
        console.log(`QUEST_SWEEP_GATE_TRY ${JSON.stringify(tri)}`);
        if (crossed) return { ok: true, tries };
    }
    if (at(E.south)) return { ok: true, tries };
    const st = s.sdk.getState();
    const detail = JSON.stringify({
        tries: tries.length,
        dialog: st?.dialog?.isOpen ? st.dialog.text ?? '' : undefined,
        messages: (st?.gameMessages ?? []).slice(-4).map((m: { text: string }) => m.text),
    });
    return { ok: false, tries, detail };
}

const inBoxRoom = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 1 && p.worldX >= 3026 && p.worldX <= 3031 && p.worldZ >= 3504 && p.worldZ <= 3509;

export async function leaveFortress(
    s: Session,
    approach: (to: readonly Tile[]) => Promise<{ ok: boolean }> = async (to) =>
        walkPath(await sessionWalker(s), to.map((t) => ({ x: t.x, z: t.z, tol: 0 })), { maxTicks: 150 }),
) {
    const pos = () => s.sdk.getState()?.player;
    const at = (x: number, z: number, level: number, tol = 0) => {
        const p = pos();
        return !!p && p.level === level && Math.abs(p.worldX - x) <= tol && Math.abs(p.worldZ - z) <= tol;
    };
    const where = () => {
        const p = pos();
        return p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown';
    };
    const p = pos();
    const room = () => { const p = pos(); return p ? fortressRoom({ x: p.worldX, z: p.worldZ, level: p.level }) : undefined; };
    const log = (step: string, ok: boolean) => console.log(`QUEST_SWEEP_FORTRESS ${JSON.stringify({ step, ok, at: where() })}`);
    // The rooms behind the first secret wall: the route service knows no way through it.
    const from = room();
    if (from && !['out', 'entry', 'hall', 'corridor', 'hole'].includes(from)) {
        for (let tries = 0; tries < 24 && room() !== 'entry'; tries++) {
            const next = fortressWay(room()!, 'entry')[0];
            if (!next) break;
            for (const d of room() === 'west' ? FORTRESS_WEST_DOORS : []) {
                const shut = s.sdk.getState()?.nearbyLocs?.find((l) => l.x === d.x && l.z === d.z && l.optionsWithIndex.some((o) => /^open$/i.test(o.text)));
                if (!shut) continue;
                await s.direct({ type: 'interactLoc', x: d.x, z: d.z, locId: shut.id, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 3);
            }
            await s.direct({ type: 'interactLoc', x: next.loc.x, z: next.loc.z, locId: next.loc.id, optionIndex: 1, reason: 'SDK' });
            log(next.name, await waitUntil(s, () => room() === next.to, { timeoutTicks: 12 }));
        }
        return room() === 'entry' ? { ok: true } : { ok: false, detail: `no way out of the fortress from ${where()}` };
    }
    if (!p || !inBoxRoom(p)) return { ok: true };
    if (!(await approach([{ x: 3030, z: 3509, level: 1 }])).ok || !at(3030, 3509, 1)) {
        log('wall tile', false);
        return { ok: false, detail: `fortress secret wall tile 3030,3509,1 unobserved at ${where()}` };
    }
    await s.direct({ type: 'interactLoc', x: 3030, z: 3510, locId: 2341, optionIndex: 1, reason: 'SDK' });
    const pushed = await waitUntil(s, () => {
        const p = pos();
        return !!p && p.level === 1 && p.worldZ >= 3510;
    }, { timeoutTicks: 20 });
    log('secret wall', pushed);
    if (!pushed) return { ok: false, detail: `fortress secret wall push unobserved at ${where()}` };
    if (!(await approach([{ x: 3030, z: 3516, level: 1 }, { x: 3029, z: 3517, level: 1 }, { x: 3022, z: 3517, level: 1 }])).ok || !at(3022, 3517, 1)) {
        log('corridor', false);
        return { ok: false, detail: `fortress corridor 3022,3517,1 unobserved at ${where()}` };
    }
    await s.direct({ type: 'interactLoc', x: 3022, z: 3518, locId: 1749, optionIndex: 1, reason: 'SDK' });
    const down = await waitUntil(s, () => pos()?.level === 0, { timeoutTicks: 20 });
    log('hall ladder', down);
    if (!down) return { ok: false, detail: `fortress hall ladder descent unobserved at ${where()}` };
    const out = (await approach([{ x: 3016, z: 3512, level: 0 }])).ok && at(3016, 3512, 0, 1);
    log('front', out);
    return out ? { ok: true } : { ok: false, detail: `fortress front 3016,3512,0 unobserved at ${where()}` };
}

/**
 * Out of the Hemenster fishing contest by Morris's gate. During the contest Bonzo asks first, and "Yes" sets the journal back
 * to the entry (bonzo.rs2 bonzo_quits); before it and after the win the gate opens at once. The caller reads the journal again.
 */
export async function leaveFishingContest(
    s: Session,
    approach: (to: Tile) => Promise<{ ok: boolean }> = async (to) => walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 0 }], { maxTicks: 60 }),
): Promise<{ ok: boolean; moved: boolean; detail?: string }> {
    const gate = { x: 2642, z: 3442 }, quit = /compete again another day/i;
    const here = () => {
        const p = s.sdk.getState()?.player;
        return p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined;
    };
    const inside = () => {
        const p = here();
        return !p || inFishingContest(p);
    };
    const from = here();
    if (!from || !inFishingContest(from)) return { ok: true, moved: false };
    for (let tries = 0; tries < 3 && inside(); tries++) {
        await approach({ ...gate, level: 0 });
        await s.direct({ type: 'interactLoc', ...gate, locId: 47, optionIndex: 1, reason: 'SDK' });
        // The last chat page can stay open after the teleport, and an open page blocks the journal read of the caller.
        for (let t = 0; t < 30 && (inside() || s.sdk.getDialog()?.isOpen); t++) {
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                if ((d.options ?? []).some((o: any) => quit.test(o.text))) await s.sdk.clickDialogByText(quit);
                else await s.sdk.sendClickDialog(0);
            }
            if (inside() || s.sdk.getDialog()?.isOpen) await waitTicks(s, 1);
        }
    }
    const ok = !inside();
    console.log(`QUEST_SWEEP_CONTEST_EXIT ${JSON.stringify({ from, ok, at: here() })}`);
    return ok ? { ok, moved: true } : { ok, moved: false, detail: `fishing contest exit unobserved at ${JSON.stringify(here())}` };
}

// The raft (loc 2849) at the hideout end drifts back to 2567,9680 at the cave mouth, where the stairs are
// (quest_hazeelcult.rs2:11-16). No walk leads over the water.
const HAZEEL_HIDEOUT_RAFT = { x: 2606, z: 9693 } as const;
const inHazeelCave = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 2555 && p.worldX <= 2625 && p.worldZ >= 9655 && p.worldZ <= 9705;

export async function leaveHazeelCave(
    s: Session,
    approach: (to: readonly Tile[]) => Promise<{ ok: boolean }> = async (to) =>
        walkPath(await sessionWalker(s), to.map((t) => ({ x: t.x, z: t.z, tol: 0 })), { maxTicks: 150 }),
) {
    const pos = () => s.sdk.getState()?.player;
    const where = () => {
        const p = pos();
        return p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown';
    };
    const p = pos();
    if (!p || !inHazeelCave(p)) return { ok: true };
    const log = (step: string, ok: boolean) => console.log(`QUEST_SWEEP_HAZEEL_CAVE ${JSON.stringify({ step, ok, at: where() })}`);
    if (p.worldX > 2585) {
        await approach([{ x: HAZEEL_HIDEOUT_RAFT.x, z: HAZEEL_HIDEOUT_RAFT.z - 1, level: 0 }]);
        await s.direct({ type: 'interactLoc', ...HAZEEL_HIDEOUT_RAFT, locId: 2849, optionIndex: 1, reason: 'SDK' });
        const back = await waitUntil(s, () => (pos()?.worldX ?? Infinity) <= 2585, { timeoutTicks: 20 });
        log('hideout raft', back);
        if (!back) return { ok: false, detail: `hazeel hideout raft to 2567,9680,0 unobserved at ${where()}` };
    }
    const foot =
        (await approach([{ x: 2570, z: 9682, level: 0 }])).ok &&
        (() => {
            const q = pos();
            return !!q && q.level === 0 && Math.abs(q.worldX - 2570) <= 1 && Math.abs(q.worldZ - 9682) <= 1;
        })();
    log('stairs foot', foot);
    if (!foot) return { ok: false, detail: `hazeel cave stairs foot 2570,9682,0 unobserved at ${where()}` };
    await s.direct({ type: 'interactLoc', x: 2570, z: 9683, locId: 2853, optionIndex: 1, reason: 'SDK' });
    const up = await waitUntil(s, () => {
        const q = pos();
        return !!q && q.worldZ < 9000;
    }, { timeoutTicks: 20 });
    log('stairs', up);
    return up ? { ok: true } : { ok: false, detail: `hazeel cave stairs climb unobserved at ${where()}` };
}

// Keep Le Faye with its jetty: the walls (loc 1911) of maps/m43_53.jm2 enclose x 2764-2776, z 3395-3409, and the
// jetty is 2777-2780,3399-3402. The walker has no way out (live Merlin's Crystal runs that ended there logged in at
// 2768,3409 and 2771,3409, and every walk failed with "no route"). The keep crate on the jetty (loc 64 at 2779,3401,
// op 2, "Yes.") ships the player to the Catherby pier with no varp check (quest_arthur.rs2:38-66), as quest-merlin.ts
// leaves the keep.
export const inKeepLeFaye = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 2764 && p.worldX <= 2780 && p.worldZ >= 3395 && p.worldZ <= 3409;

export async function leaveKeepLeFaye(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const where = () => {
        const p = pos();
        return p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown';
    };
    const p0 = pos();
    if (!p0 || !inKeepLeFaye(p0)) return { ok: true };
    const from = where();
    const near = (x: number, z: number, tol: number) => {
        const p = pos();
        return !!p && p.level === 0 && Math.abs(p.worldX - x) <= tol && Math.abs(p.worldZ - z) <= tol;
    };
    const landed = () => near(2802, 3441, 3);
    const onJetty = () => (pos()?.worldX ?? 0) >= 2777;
    // The double doors 1516/1519 at 2776,3400-3401 (maps/m43_53.jm2 0 24 8-9) between the keep and the jetty start
    // shut, and a walk click does not open them (hosted bench extra:sweep-merlin-resume-s3-keep: no move from 2768,3409).
    const openDoor = async () => {
        const door = (s.sdk.getState()?.nearbyLocs ?? []).find(
            (l: any) => l.x === 2776 && (l.z === 3400 || l.z === 3401) && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)),
        ) as any;
        if (!door) return;
        const op = (door.optionsWithIndex as { text: string; opIndex: number }[]).find((o) => /^open$/i.test(o.text))!.opIndex;
        await s.direct({ type: 'interactLoc', x: door.x, z: door.z, locId: door.id, optionIndex: op, reason: 'SDK' });
        await waitUntil(s, () => !(s.sdk.getState()?.nearbyLocs ?? []).some(
            (l: any) => l.x === 2776 && l.z === door.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)),
        ), { timeoutTicks: 12 });
    };
    // The session walker opens doors on its way (live Dipstick walked from the jetty to 2768,3409 with it).
    if (!onJetty()) await walkPath(await sessionWalker(s), [{ x: 2778, z: 3401, tol: 0 }], { maxTicks: 60 });
    for (let i = 0; i < 3 && !landed(); i++) {
        if (!onJetty()) {
            await s.direct({ type: 'walkTo', x: 2775, z: 3401, running: true, reason: 'SDK' });
            await waitUntil(s, () => near(2775, 3401, 0), { timeoutTicks: 30 });
            await openDoor();
        }
        await s.direct({ type: 'walkTo', x: 2778, z: 3401, running: true, reason: 'SDK' });
        await waitUntil(s, () => near(2778, 3401, 1), { timeoutTicks: 15 });
        await s.direct({ type: 'interactLoc', x: 2779, z: 3401, locId: 64, optionIndex: 2, reason: 'SDK' });
        for (let k = 0; k < 120 && !landed(); k++) {
            const dlg: any = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) {
                if ((dlg.options ?? []).some((o: any) => /^yes\.?$/i.test(o.text))) await s.sdk.clickDialogByText(/^yes\.?$/i);
                else await s.sdk.sendClickDialog(0);
            }
            await waitTicks(s, 1);
        }
    }
    for (let k = 0; k < 6 && s.sdk.getDialog()?.isOpen; k++) {
        await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
    console.log(`QUEST_SWEEP_KEEP_LE_FAYE_EXIT ${JSON.stringify({ from, ok: landed(), at: where() })}`);
    return landed() ? { ok: true } : { ok: false, detail: `keep le faye crate to catherby unobserved at ${where()}` };
}

const inMournerHq = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 2539 && p.worldX <= 2557 && p.worldZ >= 3321 && p.worldZ <= 3330;
type ExitPoint = Tile & { tol?: number };
export type WestArdougneDeps = { approach: (to: readonly ExitPoint[]) => Promise<{ ok: boolean }>; canTeleport: () => boolean; walled: () => boolean; manhole: () => boolean };

export async function leaveWestArdougne(s: Session, deps: Partial<WestArdougneDeps> = {}): Promise<{ ok: boolean; detail?: string }> {
    const W = WEST_ARDOUGNE;
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const where = () => {
        const p = pos();
        return p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown';
    };
    const tile = () => {
        const p = pos();
        return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null;
    };
    const out = () => (pos()?.worldX ?? 0) >= W.landing.x;
    const p0 = pos();
    if (!p0) return { ok: true };
    // Kilron takes nobody over the wall before Biohazard (kilron.rs2). Until Plague City is complete the way out is the
    // manhole, the sewer and the mud pile to Edmond's garden (manhole.rs2, mud_pile.rs2).
    const manhole = deps.manhole ?? (() => questFlags(s.client)?.find((f) => f.name === 'Plague City')?.state === 'started');
    const sewer = () => { const t = tile(); return !!t && elenaPlace(t) === 'sewer'; };
    if (!(sewer() && manhole()) && (p0.level > 1 || !inWestArdougne({ x: p0.worldX, z: p0.worldZ }))) return { ok: true };
    const approach = deps.approach ?? (async (to) => walkPath(await sessionWalker(s), to.map((t) => ({ x: t.x, z: t.z, tol: t.tol ?? 0 })), { maxTicks: 150 }));
    const magic = () => st()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    const held = (id: number) => countById((st()?.inventory ?? []), id);
    const canTeleport = deps.canTeleport ?? (() => castable(W.teleport.comp, held, s.sdk.getEquipment().map((i) => i.id), magic()));
    const walled = deps.walled ?? (() => questFlags(s.client)?.find((f) => f.name === 'Biohazard')?.state !== 'complete');
    if (!walled()) return { ok: true };
    const from = tile();
    if (manhole()) {
        const click = async (ids: readonly number[], at: { x: number; z: number }, done: () => boolean) => {
            for (let i = 0; i < 6 && !done(); i++) {
                const shown = () => (st()?.nearbyLocs ?? []).find((l: any) => ids.includes(l.id) && l.x === at.x && l.z === at.z)?.id ?? ids[0]!, id = shown();
                await s.direct({ type: 'interactLoc', x: at.x, z: at.z, locId: id, optionIndex: 1, reason: 'SDK' });
                // The first click on the closed manhole opens it.
                await waitUntil(s, () => done() || shown() !== id, { timeoutTicks: 25 });
            }
            return done();
        };
        const H = W.manhole, garden = () => { const t = tile(); return !!t && !elenaPlace(t); };
        const reached = sewer() || ((await approach([{ x: H.x, z: H.z + 1, level: 0, tol: 1 }])).ok && await click(H.ids, H, sewer));
        const ok = reached && await click([W.mudPile.id], W.mudPile, garden);
        console.log(`QUEST_SWEEP_WEST_ARDOUGNE_EXIT ${JSON.stringify({ from, method: 'manhole', ok, at: tile() })}`);
        return ok ? { ok: true } : { ok: false, detail: `west ardougne exit: ${reached ? 'mud pile' : 'manhole'} unobserved at ${where()}` };
    }
    const report = (method: string) => {
        console.log(`QUEST_SWEEP_WEST_ARDOUGNE_EXIT ${JSON.stringify({ from, method, ok: out(), at: tile() })}`);
    };
    if (canTeleport()) {
        for (let i = 0; i < 3 && !out(); i++) {
            await s.direct({ type: 'clickComponent', componentId: componentId(W.teleport.comp), reason: 'SDK' });
            await waitUntil(s, out, { timeoutTicks: 12 });
        }
        if (out()) {
            report('teleport');
            return { ok: true };
        }
    }
    const fail = (step: string) => {
        report('kilron');
        return { ok: false, detail: `west ardougne exit: ${step} unobserved at ${where()}` };
    };
    const openOp = (l: { x: number; z: number; id?: number }) => {
        const loc = (st()?.nearbyLocs ?? []).find(
            (k: any) => k.x === l.x && k.z === l.z && (l.id === undefined || k.id === l.id) && (k.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)),
        );
        return loc
            ? { id: loc.id as number, op: (loc.optionsWithIndex as { text: string; opIndex: number }[]).find((o) => /^open$/i.test(o.text))!.opIndex }
            : null;
    };
    const cross = async (d: { id: number; x: number; z: number }, through: () => boolean) => {
        for (let i = 0; i < 4 && !through(); i++) {
            const o = openOp(d);
            await s.direct({ type: 'interactLoc', x: d.x, z: d.z, locId: o?.id ?? d.id, optionIndex: o?.op ?? 1, reason: 'SDK' });
            await waitUntil(s, through, { timeoutTicks: 12 });
        }
        return through();
    };
    const x = () => pos()?.worldX ?? 0;
    const z = () => pos()?.worldZ ?? 0;
    const lvl = () => pos()?.level ?? -1;
    const at = (t: { x: number; z: number }, level: number, tol = 0) => {
        const p = pos();
        return !!p && p.level === level && Math.abs(p.worldX - t.x) <= tol && Math.abs(p.worldZ - t.z) <= tol;
    };
    if (lvl() === 1) {
        if (x() > W.gate.x) {
            if (!(await approach([{ x: W.gate.x + 1, z: W.gate.z, level: 1 }])).ok || !at({ x: W.gate.x + 1, z: W.gate.z }, 1)) return fail('hq gate tile');
            if (!(await cross(W.gate, () => x() <= W.gate.x))) return fail('hq gate');
        }
        if (!(await approach([{ x: W.upDoor.x, z: W.upDoor.z, level: 1 }])).ok || !at(W.upDoor, 1)) return fail('hq up door tile');
        if (!(await cross(W.upDoor, () => x() < W.upDoor.x))) return fail('hq up door');
        for (let i = 0; i < 4 && lvl() !== 0; i++) {
            await s.direct({ type: 'interactLoc', x: W.stairsTop.x, z: W.stairsTop.z, locId: W.stairsTop.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => lvl() === 0, { timeoutTicks: 15 });
        }
        if (lvl() !== 0) return fail('hq stairs down');
    }
    const p1 = pos();
    if (p1 && inMournerHq(p1)) {
        if (x() <= W.stairsDoor.x) {
            if (!(await approach([{ x: W.stairsDoor.x, z: W.stairsDoor.z, level: 0 }])).ok || !at(W.stairsDoor, 0)) return fail('stairs door tile');
            const o = openOp(W.stairsDoor);
            if (o) {
                await s.direct({ type: 'interactLoc', x: W.stairsDoor.x, z: W.stairsDoor.z, locId: o.id, optionIndex: o.op, reason: 'SDK' });
                await waitUntil(s, () => !openOp(W.stairsDoor), { timeoutTicks: 8 });
            }
            if (!(await approach([{ x: W.stairsLeaf.x, z: W.stairsLeaf.z, level: 0 }])).ok || !at(W.stairsLeaf, 0)) return fail('stairs doorway');
        }
        // Live KnightRider and mmsmk1232: with the leaf open, three walks from 2546,3325 to the HQ door tile got
        // client_rejected. Shut from the doorway tile, the door wall is on the stairs room side again. The leaf walls in
        // only the doorway tile and the two tiles north and east of it (2547,3326 and 2548,3326).
        const leaf = () => (st()?.nearbyLocs ?? []).find(
            (k: any) => k.x === W.stairsLeaf.x && k.z === W.stairsLeaf.z && (k.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)),
        );
        const pocket = () => lvl() === 0 && x() > W.stairsDoor.x && x() <= W.stairsLeaf.x + 1 && z() >= W.stairsLeaf.z && z() <= W.stairsLeaf.z + 1;
        for (let i = 0; i < 4 && pocket() && leaf(); i++) {
            const l: any = leaf();
            const op = (l.optionsWithIndex as { text: string; opIndex: number }[]).find((o) => /^close$/i.test(o.text))!.opIndex;
            await s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' });
            await waitUntil(s, () => !leaf(), { timeoutTicks: 8 });
        }
        if (pocket() && leaf()) return fail('stairs door shut');
        if (!(await approach([{ x: W.hqDoor.x, z: W.hqDoor.z + 1, level: 0 }])).ok || !at({ x: W.hqDoor.x, z: W.hqDoor.z + 1 }, 0)) return fail('hq door tile');
        if (!(await cross(W.hqDoor, () => z() <= W.hqDoor.z))) return fail('hq door');
    }
    if (!(await approach([{ x: W.kilron.x, z: W.kilron.z + 2, level: 0, tol: 2 }])).ok || !at({ x: W.kilron.x, z: W.kilron.z + 2 }, 0, 2)) {
        return fail('kilron approach');
    }
    for (let i = 0; i < 3 && !out(); i++) {
        const npc = (st()?.nearbyNpcs ?? [])
            .filter((n: any) => n.id === W.kilron.id || /^kilron$/i.test(n.name ?? ''))
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!npc) {
            await waitTicks(s, 2);
            continue;
        }
        const t: any = await s.bot.talkTo(npc);
        if (!t?.success) continue;
        for (let k = 0; k < 40 && !out(); k++) {
            const dlg: any = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) {
                if ((dlg.options ?? []).some((o: any) => /yes i do/i.test(o.text))) await s.sdk.clickDialogByText(/yes i do/i);
                else await s.sdk.sendClickDialog(0);
            }
            await waitTicks(s, 1);
        }
        await waitUntil(s, out, { timeoutTicks: 10 });
    }
    for (let k = 0; k < 6 && s.sdk.getDialog()?.isOpen; k++) {
        await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
    if (!out()) return fail('kilron ladder');
    report('kilron');
    return { ok: true };
}

export async function leaveLighthouse(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const p0 = pos();
    if (!p0) return { ok: true };
    if (onBasaltRocks(atTile(s))) {
        const fault = await jumpBasalt(s, HORROR_BASALT_SOUTH, (z) => z >= 3619);
        return fault ? { ok: false, detail: fault } : { ok: true };
    }
    const inPreCavern = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 0 && p.worldX >= 2500 && p.worldX <= 2540 && p.worldZ >= 4625 && p.worldZ <= 4665;
    const inPreBasement = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 1 && p.worldX >= 2500 && p.worldX <= 2535 && p.worldZ >= 4610 && p.worldZ <= 4640;
    const inPreHouse = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 0 && p.worldX >= 2435 && p.worldX <= 2455 && p.worldZ >= 4590 && p.worldZ <= 4612;
    // The finished quest lands in 1_39_156. The player can reach z=9988 beside the ladder before handoff.
    const inBasement = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 1 && p.worldX >= 2500 && p.worldX <= 2530 && p.worldZ >= 156 * 64 && p.worldZ <= 10025;
    const inHouse = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 0 && p.worldX >= 2504 && p.worldX <= 2514 && p.worldZ >= 3636 && p.worldZ <= 3646;
    const onIsland = (p: { level: number; worldX: number; worldZ: number }) =>
        p.level === 0 && p.worldX >= 2500 && p.worldX <= 2597 && p.worldZ >= 3605 && p.worldZ <= 3648;
    if (!inPreCavern(p0) && !inPreBasement(p0) && !inPreHouse(p0) && !inBasement(p0) && !inHouse(p0) && !onIsland(p0)) {
        return { ok: true };
    }
    const walker = await sessionWalker(s);
    const corridor = async (pts: { x: number; z: number; level?: number; tol?: number }[], ticks = 120): Promise<{ ok: boolean; detail?: string }> => {
        const r = await walkPath(walker, pts, { maxTicks: ticks });
        if (!r.ok) return r;
        return { ok: true };
    };
    const useLoc = async (label: string, id: number, x: number, z: number, done: () => boolean) => {
        for (let i = 0; i < 8 && !done(); i++) {
            const loc = (st()?.nearbyLocs ?? []).find((l: any) => l.id === id && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1)
                ?? (st()?.nearbyLocs ?? []).find((l: any) => Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
            await s.direct({ type: 'interactLoc', locId: loc?.id ?? id, x: loc?.x ?? x, z: loc?.z ?? z, optionIndex: 1, reason: 'SDK' });
            if (await waitUntil(s, done, { timeoutTicks: 10 })) return { ok: true };
        }
        return done() ? { ok: true } : { ok: false, detail: `Lighthouse exit step failed: ${label}` };
    };
    if (pos() && inPreCavern(pos()!)) {
        const w = await corridor([{ x: 2515, z: 4632, level: 0, tol: 1 }]);
        if (!w.ok) return { ok: false, detail: `Horror cavern ladder approach: ${w.detail}` };
        const lad = await useLoc('cavern iron ladder', 4413, 2515, 4631, () => pos()?.level === 1);
        if (!lad.ok) return lad;
    }
    if (pos() && inPreBasement(pos()!)) {
        if ((pos()?.worldZ ?? 0) >= 4627) {
            const w = await corridor([{ x: 2513, z: 4628, level: 1, tol: 1 }]);
            if (!w.ok) return { ok: false, detail: `Horror strange wall approach: ${w.detail}` };
            const d = await useLoc('horror strange wall', 4546, 2513, 4627, () => (pos()?.worldZ ?? 99999) <= 4626);
            if (!d.ok) return d;
        }
        const w2 = await corridor([{ x: 2518, z: 4618, level: 1, tol: 1 }]);
        if (!w2.ok) return { ok: false, detail: `Horror basement ladder approach: ${w2.detail}` };
        const lad = await useLoc('horror basement ladder', 4412, 2519, 4618, () => pos()?.level === 0);
        if (!lad.ok) return lad;
    }
    if (pos() && inPreHouse(pos()!)) {
        const w = await corridor([{ x: 2445, z: 4596, level: 0, tol: 1 }]);
        if (!w.ok) return { ok: false, detail: `Horror house door approach: ${w.detail}` };
        const d = await useLoc('horror lighthouse door', 4577, 2445, 4596, () => (pos()?.worldZ ?? 9999) < 4000);
        if (!d.ok) return d;
        // The door teleports onto (2509,3636) for 1 tick before stepping outside to (2509,3635); wait out that step so inHouse does not re-trigger.
        await waitUntil(s, () => (pos()?.worldZ ?? 9999) <= 3635, { timeoutTicks: 3 });
    }
    if (pos() && inBasement(pos()!)) {
        if ((pos()?.worldZ ?? 0) >= 10003) {
            const w = await corridor([{ x: 2513, z: 10004, level: 1, tol: 0 }]);
            if (!w.ok) return { ok: false, detail: `Lighthouse strange wall approach: ${w.detail}` };
            const d = await useLoc('strange wall', 4546, 2513, 10003, () => (pos()?.worldZ ?? 99999) <= 10002);
            if (!d.ok) return d;
        }
        const w2 = await corridor([{ x: 2519, z: 9995, level: 1, tol: 1 }]);
        if (!w2.ok) return { ok: false, detail: `Lighthouse ladder approach: ${w2.detail}` };
        const lad = await useLoc('iron ladder', 4412, 2519, 9994, () => pos()?.level === 0 && (pos()?.worldZ ?? 9999) < 4000);
        if (!lad.ok) return lad;
    }
    if (pos() && inHouse(pos()!)) {
        const w = await corridor([{ x: 2509, z: 3637, level: 0, tol: 0 }]);
        if (!w.ok) return { ok: false, detail: `Lighthouse door approach: ${w.detail}` };
        const d = await useLoc('lighthouse door', 4577, 2509, 3636, () => (pos()?.worldZ ?? 9999) <= 3635);
        if (!d.ok) return d;
    }
    if (pos() && onIsland(pos()!)) {
        const w = await corridor([{ x: 2595, z: 3608, level: 0, tol: 0 }], 180);
        if (!w.ok) return { ok: false, detail: `Lighthouse bridge approach: ${w.detail}` };
        const b = await useLoc('makeshift bridge', 4615, 2596, 3608, () => (pos()?.worldX ?? 0) >= 2598);
        if (!b.ok) return b;
        // The walk over the mended bridge ends on 2599. A slip in the gap of the unmended one ends on 2598, its east side.
        await waitUntil(s, () => (pos()?.worldX ?? 0) >= 2599, { timeoutTicks: 5 });
    }
    return { ok: true };
}

/**
 * Out of the Barbarian Outpost: from the agility course through the pipe, then through the gate. The world router holds the
 * gate shut, because the client cannot see the Barcrawl that opens it, so it has no route out of the yard.
 */
export async function leaveBarbarianOutpost(s: Session, walker = () => sessionWalker(s)): Promise<{ ok: boolean; detail?: string }> {
    const deps = await walker();
    const pass = async (loc: { id: number; x: number; z: number }, from: { x: number; z: number }, through: () => boolean) => {
        for (let i = 0; i < 4 && !through(); i++) {
            const w = await walkPath(deps, [{ ...from, tol: 1 }]);
            if (!w.ok) return { ok: false, detail: `outpost approach ${from.x},${from.z}: ${w.detail}` };
            await s.direct({ type: 'interactLoc', locId: loc.id, x: loc.x, z: loc.z, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, through, { timeoutTicks: 14 });
        }
        return through() ? { ok: true } : { ok: false, detail: `outpost loc ${loc.id} did not take the account through` };
    };
    if (barbarianOutpost(atTile(s)) === 'course') {
        const out = await pass(OUTPOST_PIPE, { x: OUTPOST_PIPE.x, z: OUTPOST_PIPE.z - 1 }, () => barbarianOutpost(atTile(s)) !== 'course');
        if (!out.ok) return out;
    }
    return pass(OUTPOST_GATE, { x: OUTPOST_GATE.x + 1, z: OUTPOST_GATE.z }, () => !barbarianOutpost(atTile(s)));
}

/** Jump the rocks that the account has not passed yet. The tide can sweep it back to the first one. Returns the fault. */
async function jumpBasalt(s: Session, rocks: readonly BasaltRockStep[], sweptBack: (z: number) => boolean): Promise<string | undefined> {
    const st = () => s.sdk.getState() as any;
    const pos = () => st()?.player as { worldX: number; worldZ: number; level: number } | undefined;
    const tideWatch = () => gameTextWatch(() => st()?.gameMessages, /tide sweeps you back/i);
    for (let i = 0, slips = 0; i < rocks.length; ) {
        const [id, x, z, landed] = rocks[i]!;
        const sweep0 = tideWatch();
        const swept = () => i > 0 && ((!!pos() && sweptBack(pos()!.worldZ)) || sweep0());
        for (let k = 0; k < 8 && !(pos() && landed(pos()!.worldX, pos()!.worldZ)) && !swept(); k++) {
            const p0 = pos();
            const loc = (st()?.nearbyLocs ?? []).find((l: any) => l.id === id && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
            if (loc) await s.bot.interactLoc(loc, 1);
            else await s.direct({ type: 'interactLoc', locId: id, x, z, optionIndex: 1, reason: 'SDK' });
            await waitUntil(
                s,
                () => (!!pos() && landed(pos()!.worldX, pos()!.worldZ)) || swept(),
                { timeoutTicks: basaltJumpWaitTicks(p0 ? { x: p0.worldX, z: p0.worldZ } : undefined, { x, z }) },
            );
        }
        if (pos() && landed(pos()!.worldX, pos()!.worldZ)) {
            i++;
            continue;
        }
        if (swept() && ++slips <= 8) {
            i = 0;
            continue;
        }
        return `Horror basalt rock jump failed at ${x},${z}`;
    }
    return undefined;
}

/** Walk to the basalt rocks north of the Barbarian Outpost, jump them, and stop within 2 tiles of `start` on the lighthouse island. */
export async function crossBasaltRocks(s: Session, world: World, start: { x: number; z: number }, reserve?: ReadonlyMap<number, number>): Promise<void> {
    if (!onBasaltRocks(atTile(s))) {
        const w = await walkFar(s, world, { x: 2522, z: 3594, level: 0 }, 150, { reserve });
        if (!w.ok) throw Error(`Horror basalt rocks approach failed: ${w.reason} ${w.detail}`);
    }
    const deps = await sessionWalker(s);
    const fault = await jumpBasalt(s, HORROR_BASALT_NORTH, (z) => z <= 3596);
    if (fault) throw Error(fault);
    const r = await walkPath(deps, [{ x: start.x, z: start.z, tol: 2 }], { maxTicks: 80 });
    if (!r.ok) throw Error(`Horror lighthouse approach failed: ${r.detail}`);
}

export function inKoscheiArena(pos?: { level?: number; worldX?: number; worldZ?: number } | null): boolean {
    if (!pos) return false;
    return pos.level === 2
        && (pos.worldX ?? 0) >= 2624 && (pos.worldX ?? 0) <= 2687
        && (pos.worldZ ?? 0) >= 10048 && (pos.worldZ ?? 0) <= 10111;
}

export async function leaveKoscheiArena(s: Session): Promise<{ ok: boolean; moved: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    if (!inKoscheiArena(pos())) return { ok: true, moved: false };
    const ladderPos = { x: 2671, z: 10098 };
    const walker = await sessionWalker(s);
    for (let attempt = 0; attempt < 6 && inKoscheiArena(pos()); attempt++) {
        const up = () =>
            (st()?.nearbyLocs ?? []).find((l: any) =>
                (l.id === 4188 || /ladder/i.test(l.name ?? ''))
                && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text ?? ''))
            );
        if (!up() || Math.max(Math.abs((pos()?.worldX ?? 0) - ladderPos.x), Math.abs((pos()?.worldZ ?? 0) - ladderPos.z)) > 8) {
            await walkPath(walker, [{ x: ladderPos.x, z: ladderPos.z, tol: 3 }], {
                maxTicks: 40,
                stop: () => !inKoscheiArena(pos()) || !!up(),
            }).catch(() => undefined);
            if (!up() && inKoscheiArena(pos())) {
                await s.direct({ type: 'walkTo', x: ladderPos.x, z: ladderPos.z, running: true, reason: 'leave koschei arena' }).catch(() => undefined);
                await waitUntil(s, () => !inKoscheiArena(pos()) || !!up(), { timeoutTicks: 15 });
            }
        }
        const loc = up();
        if (loc) {
            const op = loc.optionsWithIndex?.find((o: any) => /climb-up/i.test(o.text ?? ''))?.opIndex ?? 1;
            await s.direct({ type: 'interactLoc', locId: loc.id, x: loc.x, z: loc.z, optionIndex: op, reason: 'SDK' }).catch(() => undefined);
            if (await waitUntil(s, () => (pos()?.worldZ ?? 9999) < 9000, { timeoutTicks: 12 })) {
                return { ok: true, moved: true };
            }
        } else {
            await waitTicks(s, 1);
        }
    }
    return inKoscheiArena(pos())
        ? { ok: false, moved: false, detail: 'failed exiting Koschei arena' }
        : { ok: true, moved: true };
}

export const RELLEKKA_TANKARD_FULL = 3803;
export const RELLEKKA_TANKARD_EMPTY = 3805;
export const RELLEKKA_TANKARD_SPAWN = { x: 2658, z: 3676, level: 0 } as const;
export const RELLEKKA_TANKARD_STAND = { x: 2658, z: 3675, level: 0 } as const;
export const RELLEKKA_EXIT_MIN_HP = 14;
export const RELLEKKA_TANKARD_RESPAWN_TICKS = 105;

export function inRellekkaTown(p?: { worldX?: number; worldZ?: number; level?: number } | null): boolean {
    if (!p) return false;
    return p.level === 0
        && (p.worldX ?? 0) >= 2610 && (p.worldX ?? 0) <= 2705
        && (p.worldZ ?? 0) >= 3635 && (p.worldZ ?? 0) <= 3730;
}

/** Heal a critically low-HP account stranded in Rellekka using the un-gated Longhall beer tankard spawn. */
export async function recoverLowHpInRellekka(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? pos()?.hp ?? 99;
    const inv = () => s.sdk.getInventory() ?? [];
    if (!inRellekkaTown(pos()) || hp() >= RELLEKKA_EXIT_MIN_HP) return { ok: true };
    const invFoodHeal = inv().reduce(
        (sum, i: any) => sum + (foodHealOf(catalogItem(i.id)?.debugname ?? (i.name ?? '').toLowerCase()) ?? 0) * (i.count ?? 1),
        0,
    );
    if (hp() + invFoodHeal >= RELLEKKA_EXIT_MIN_HP) return { ok: true };

    const countOf = (id: number) => countById(inv(), id);
    const drinkAndDrop = async () => {
        for (;;) {
            const tankard: any = inv().find((i: any) => i.id === RELLEKKA_TANKARD_FULL);
            if (!tankard) break;
            const beforeCount = countOf(RELLEKKA_TANKARD_FULL);
            const beforeHp = hp();
            const op = tankard.optionsWithIndex?.find((o: any) => /drink/i.test(o.text ?? ''))?.opIndex ?? 1;
            await s.direct({ type: 'useInventoryItem', slot: tankard.slot, optionIndex: op, reason: 'rellekka low-hp heal' });
            await waitUntil(s, () => countOf(RELLEKKA_TANKARD_FULL) < beforeCount || hp() > beforeHp, { timeoutTicks: 6 });
            await waitTicks(s, 1);
            if (hp() >= RELLEKKA_EXIT_MIN_HP) break;
        }
        for (;;) {
            const empty: any = inv().find((i: any) => i.id === RELLEKKA_TANKARD_EMPTY);
            if (!empty) break;
            const beforeEmpty = countOf(RELLEKKA_TANKARD_EMPTY);
            await s.direct({ type: 'dropItem', slot: empty.slot, reason: 'rellekka low-hp cleanup' });
            if (!(await waitUntil(s, () => countOf(RELLEKKA_TANKARD_EMPTY) < beforeEmpty, { timeoutTicks: 4 }))) break;
        }
    };

    await drinkAndDrop();
    if (hp() >= RELLEKKA_EXIT_MIN_HP) return { ok: true };

    const cur = pos();
    if (cur && Math.max(Math.abs(cur.worldX - RELLEKKA_TANKARD_SPAWN.x), Math.abs(cur.worldZ - RELLEKKA_TANKARD_SPAWN.z)) > 1) {
        const walker = await sessionWalker(s);
        await walkPath(walker, [{ x: RELLEKKA_TANKARD_STAND.x, z: RELLEKKA_TANKARD_STAND.z, tol: 1 }], { maxTicks: 60 }).catch(() => undefined);
    }

    const findTankard = () =>
        (st()?.groundItems ?? []).find((g: any) =>
            g.id === RELLEKKA_TANKARD_FULL && g.x === RELLEKKA_TANKARD_SPAWN.x && g.z === RELLEKKA_TANKARD_SPAWN.z,
        );
    await waitUntil(s, () => !!findTankard(), { timeoutTicks: 4 });
    if (findTankard() && inv().length < 28) {
        const beforeCount = countOf(RELLEKKA_TANKARD_FULL);
        await s.direct({
            type: 'pickupItem',
            x: RELLEKKA_TANKARD_SPAWN.x,
            z: RELLEKKA_TANKARD_SPAWN.z,
            itemId: RELLEKKA_TANKARD_FULL,
            reason: 'rellekka low-hp heal',
        });
        await waitUntil(s, () => countOf(RELLEKKA_TANKARD_FULL) > beforeCount, { timeoutTicks: 8 });
        await drinkAndDrop();
    }

    const hpNow = hp();
    if (hpNow >= RELLEKKA_EXIT_MIN_HP) return { ok: true };
    return {
        ok: false,
        detail: `rellekka low-hp heal hp=${hpNow}/${RELLEKKA_EXIT_MIN_HP} ${waitOfflineText(RELLEKKA_TANKARD_RESPAWN_TICKS)}`,
    };
}

/** The way out of Keep Le Faye or the lighthouse for a player who came down their stairs. */
export async function leaveBelowStairs(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const keep = await leaveKeepLeFaye(s);
    return keep.ok ? leaveLighthouse(s) : keep;
}

/**
 * Leaves the ground that only a quest's own way out opens: the fortress, the caves, West Ardougne, the lighthouse, the
 * arena, the stronghold and the cavern. Each step does nothing for a player who stands elsewhere.
 */
export async function leaveQuestGround(s: Session): Promise<{ ok: boolean; detail?: string }> {
    for (const leave of [leaveFortress, leaveHazeelCave, leaveWestArdougne, leaveLighthouse, leaveKoscheiArena, leaveTrollStronghold, leaveExperimentCavern]) {
        const left = await leave(s);
        if (!left.ok) return { ok: false, detail: left.detail ?? `${leave.name} failed` };
    }
    return { ok: true };
}

/** Mad Eadgar's cave, and the mountain between its mouth and the top door of the Troll Stronghold. */
export const inEadgarCave = (p: { worldX: number; worldZ: number; level: number }): boolean =>
    p.level === 2 && p.worldX >= 2880 && p.worldX <= 2910 && p.worldZ >= 10060 && p.worldZ <= 10100;
export const byEadgarCave = (p: { worldX: number; worldZ: number; level: number }): boolean =>
    p.level === 0 && p.worldX >= 2836 && p.worldX <= 2910 && p.worldZ >= 3661 && p.worldZ <= 3700;

export async function leaveTrollStronghold(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const inCave = (p: { worldX: number; worldZ: number }) =>
        p.worldX >= 2815 && p.worldX <= 2875 && p.worldZ >= 10040 && p.worldZ <= 10120;
    const onPlateau = (p: { worldX: number; worldZ: number; level: number }) =>
        p.level === 0 && p.worldX >= 2820 && p.worldX <= 2885 && p.worldZ >= 3596 && p.worldZ <= 3660;
    const p0 = pos();
    if (!p0 || (!inCave(p0) && !onPlateau(p0) && !inEadgarCave(p0) && !byEadgarCave(p0))) return { ok: true };
    const walker = await sessionWalker(s);
    const corridor = async (pts: { x: number; z: number; level?: number; tol?: number }[], ticks = 120): Promise<{ ok: boolean; detail?: string }> => {
        const r = await walkPath(walker, pts, { maxTicks: ticks });
        if (!r.ok) return r;
        return { ok: true };
    };
    const useLoc = async (label: string, id: number, x: number, z: number, done: () => boolean) => {
        for (let i = 0; i < 6 && !done(); i++) {
            const loc = (st()?.nearbyLocs ?? []).find((l: any) => l.id === id && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1)
                ?? (st()?.nearbyLocs ?? []).find((l: any) => Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
            if (loc) await s.bot.interactLoc(loc, 1);
            if (await waitUntil(s, done, { timeoutTicks: 15 })) return { ok: true };
        }
        return done() ? { ok: true } : { ok: false, detail: `Troll Stronghold exit step failed: ${label}` };
    };
    // Mad Eadgar's cave opens on the mountain, and the way down is through the stronghold (quest-eadgar.ts eadgarToL1).
    if (inEadgarCave(pos()!)) {
        const w = await corridor([{ x: 2893, z: 10073, level: 2, tol: 1 }]);
        if (!w.ok) return { ok: false, detail: `Eadgar's cave exit approach: ${w.detail}` };
        const out = await useLoc("Eadgar's cave exit", 3760, 2892, 10072, () => (pos()?.worldZ ?? 9999) < 4000);
        if (!out.ok) return out;
    }
    // With the runes of a Falador Teleport the walker casts from the mountain. It knows no way down from there on foot.
    const count = (id: number) => countItems(st()?.inventory ?? [], id);
    const casts = (accountOf(s).skills.magic ?? 1) >= 37 && count(563) >= 1 && count(556) >= 3 && count(555) >= 1;
    // The prison door on the way down asks for the general's key while Troll Stronghold runs (quest_troll.rs2:223). The
    // stronghold's top exit needs no key: from the mountain a teleport, or the troll pass and the arena, whose doors open
    // both ways once Dad is beaten.
    const shut = count(3135) === 0 && questFlags(s.client)?.find((f) => f.name === 'Troll Stronghold')?.state === 'started';
    if (shut && pos()?.level === 2 && inCave(pos()!)) {
        const w = await corridor([{ x: 2837, z: 10090, level: 2, tol: 0 }]);
        if (!w.ok) return { ok: false, detail: `Troll Stronghold top exit approach: ${w.detail}` };
        const out = await useLoc('top exit', 3774, 2838, 10090, () => (pos()?.worldZ ?? 9999) < 4000);
        if (!out.ok) return out;
    }
    if (shut && byEadgarCave(pos()!) && !casts) {
        const legs: [string, { x: number; z: number }, [number, number, number], () => boolean][] = [
            ['troll pass', { x: 2907, z: 3654 }, [3757, 2907, 3652], () => (pos()?.worldZ ?? 0) > 9000],
            ['troll pass exit', { x: 2907, z: 10019 }, [3758, 2906, 10017], () => (pos()?.worldZ ?? 9999) < 4000],
            ['arena north door', { x: 2916, z: 3630 }, [3785, 2916, 3629], () => (pos()?.worldZ ?? 9999) < 3629],
            ['arena west door', { x: 2897, z: 3618 }, [3782, 2897, 3618], () => (pos()?.worldX ?? 9999) < 2897],
            ['east rocks', { x: 2880, z: 3622 }, [3790, 2879, 3622], () => (pos()?.worldX ?? 9999) <= 2877],
            ['west rocks', { x: 2861, z: 3626 }, [3791, 2860, 3626], () => (pos()?.worldX ?? 9999) <= 2858],
        ];
        for (const [label, stand, [id, x, z], done] of legs) {
            const w = await corridor([{ ...stand, level: 0, tol: 1 }], 200);
            if (!w.ok) return { ok: false, detail: `${label} approach: ${w.detail}` };
            const r = await useLoc(label, id, x, z, done);
            if (!r.ok) return r;
        }
    }
    if (!shut && byEadgarCave(pos()!) && !casts) {
        if ((pos()?.worldX ?? 0) >= 2880) {
            const w = await corridor([{ x: 2887, z: 3662, level: 0, tol: 0 }]);
            if (!w.ok) return { ok: false, detail: `Eadgar's rock approach: ${w.detail}` };
            const rock = await useLoc("Eadgar's rock down", 3804, 2887, 3661, () => (pos()?.worldZ ?? 9999) < 3661);
            if (!rock.ok) return rock;
        }
        const w = await corridor([{ x: 2841, z: 3689, level: 0, tol: 1 }], 200);
        if (!w.ok) return { ok: false, detail: `Troll Stronghold door approach: ${w.detail}` };
        const door = await useLoc('stronghold door', 3771, 2839, 3689, () => (pos()?.worldZ ?? 0) > 10000 && pos()?.level === 2);
        if (!door.ok) return door;
    }
    if (pos()?.level === 2 && inCave(pos()!)) {
        const w = await corridor([{ x: 2840, z: 10108, level: 2, tol: 1 }]);
        if (!w.ok) return { ok: false, detail: `Troll Stronghold l2 stairs approach: ${w.detail}` };
        const step = await useLoc('l2 stairs', 3789, 2843, 10108, () => pos()?.level === 1);
        if (!step.ok) return step;
    }
    if (pos()?.level === 1 && inCave(pos()!)) {
        if ((pos()?.worldX ?? 9999) < 2848) {
            const w = await corridor([{ x: 2847, z: 10107, level: 1, tol: 0 }]);
            if (!w.ok) return { ok: false, detail: `Troll Stronghold prison door approach: ${w.detail}` };
            const d = await useLoc('prison door', 3780, 2848, 10107, () => (pos()?.worldX ?? 0) >= 2848);
            if (!d.ok) return d;
        }
        const w2 = await corridor([{ x: 2852, z: 10108, level: 1, tol: 1 }]);
        if (!w2.ok) return { ok: false, detail: `Troll Stronghold l1 stairs approach: ${w2.detail}` };
        const st1 = await useLoc('l1 stairs down', 3789, 2852, 10107, () => pos()?.level === 0);
        if (!st1.ok) return st1;
    }
    if (pos()?.level === 0 && inCave(pos()!)) {
        const w = await corridor([{ x: 2824, z: 10049, level: 0, tol: 1 }]);
        if (!w.ok) return { ok: false, detail: `Troll Stronghold back exit approach: ${w.detail}` };
        const ex = await useLoc('back exit', 3761, 2823, 10048, () => (pos()?.worldZ ?? 9999) < 4000);
        if (!ex.ok) return ex;
    }
    if (pos() && onPlateau(pos()!)) {
        if ((pos()?.worldZ ?? 0) >= 3629) {
            const w = await corridor([{ x: 2833, z: 3629, level: 0, tol: 0 }]);
            if (!w.ok) return { ok: false, detail: `Troll Stronghold back rocks approach: ${w.detail}` };
            const r = await useLoc('back rocks', 3748, 2833, 3628, () => (pos()?.worldZ ?? 9999) <= 3627);
            if (!r.ok) return r;
        }
        const boots = (st()?.inventory ?? []).find((i: any) => i.id === 3105);
        if (!(s.sdk.getEquipment().some((i) => i.id === 3105)) && boots) {
            await s.bot.equipItem(boots);
        }
        if (s.sdk.getEquipment().some((i) => i.id === 3105)) {
            const acctNow = accountOf(s);
            const canPray = (acctNow.baseSkills?.prayer ?? acctNow.skills.prayer ?? 1) >= 40 && (st()?.prayers?.prayerPoints ?? 0) > 0;
            const scope = canPray && process.env.PRAYER_GUARD !== '0' ? protectSessionPrayer(s.sdk, 13, 'steady') : null;
            try {
                if (scope) await waitUntil(s, () => st()?.prayers?.activePrayers?.[13] === true, { timeoutTicks: 8 });
                if ((pos()?.worldZ ?? 0) >= 3613) {
                    const w = await corridor([{ x: 2856, z: 3613, level: 0, tol: 0 }]);
                    if (!w.ok) return { ok: false, detail: `Troll Stronghold rocks s approach: ${w.detail}` };
                    const r = await useLoc('troll rocks down', 3748, 2856, 3612, () => (pos()?.worldZ ?? 9999) <= 3611);
                    if (!r.ok) return r;
                }
                if ((pos()?.worldZ ?? 0) >= 3596) {
                    const w = await corridor([{ x: 2880, z: 3596, level: 0, tol: 0 }]);
                    if (!w.ok) return { ok: false, detail: `Death Plateau rocks down approach: ${w.detail}` };
                    const r = await useLoc('death rocks down', 3722, 2880, 3595, () => (pos()?.worldZ ?? 9999) <= 3593);
                    if (!r.ok) return r;
                }
            } finally {
                scope?.release();
            }
        }
    }
    return { ok: true };
}

export type ElenaDoorDeps = { approach: (to: Tile) => Promise<Walked> };
export async function enterElenaHouse(s: Session, deps: Partial<ElenaDoorDeps> = {}): Promise<{ ok: boolean; detail?: string }> {
    const E = ELENA_HOUSE;
    const pos = () => s.sdk.getState()?.player;
    const tile = () => {
        const p = pos();
        return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null;
    };
    const where = () => {
        const t = tile();
        return t ? `${t.x},${t.z},${t.level}` : 'unknown';
    };
    const inside = () => {
        const t = tile();
        return !!t && inElenaHouse(t);
    };
    if (inside()) return { ok: true };
    const approach = deps.approach ?? (async (to) => walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: 0 }], { maxTicks: 150 }));
    const from = tile();
    const report = () => {
        console.log(`QUEST_SWEEP_ELENA_DOOR ${JSON.stringify({ from, ok: inside(), at: tile() })}`);
    };
    const door = () => {
        const t = tile();
        return !!t && t.level === 0 && t.z >= E.outside.z && Math.max(Math.abs(t.x - E.outside.x), Math.abs(t.z - E.outside.z)) <= 1;
    };
    const arrival = await approach(E.outside);
    if (!door()) {
        report();
        if (!arrival.ok && arrival.detail) return { ok: false, detail: `elena approach failed: ${arrival.detail}` };
        return { ok: false, detail: `elena door tile ${E.outside.x},${E.outside.z},0 unobserved at ${where()}` };
    }
    const through = () => {
        const t = tile();
        return !!t && t.level === 0 && t.z < E.door.z;
    };
    for (let i = 0; i < 4 && !through(); i++) {
        const loc = (s.sdk.getState()?.nearbyLocs ?? []).find((k: any) => k.x === E.door.x && k.z === E.door.z && k.id === E.door.id);
        const op = (loc?.optionsWithIndex as { text: string; opIndex: number }[] | undefined)?.find((o) => /^open$/i.test(o.text))?.opIndex ?? 1;
        await s.direct({ type: 'interactLoc', x: E.door.x, z: E.door.z, locId: E.door.id, optionIndex: op, reason: 'SDK' });
        await waitUntil(s, through, { timeoutTicks: 12 });
    }
    report();
    return through() ? { ok: true } : { ok: false, detail: `elena door unobserved at ${where()}` };
}

type ManorLoc = { id: number; x: number; z: number };
type ManorItem = { id: number; x: number; z: number; level: number };
export type ManorIO = {
    pos: () => Tile | undefined;
    held: (item: ManorItem) => number;
    ground: (item: ManorItem) => { x: number; z: number } | undefined;
    travel: (to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    walk: (to: readonly Tile[]) => Promise<{ ok: boolean; detail?: string }>;
    op: (loc: ManorLoc, re: RegExp) => Promise<unknown>;
    // A door on the tile that still offers Open; without it every door on the way is opened.
    shut?: (loc: ManorLoc) => boolean;
    pickup: (at: { x: number; z: number }, item: ManorItem) => Promise<unknown>;
    wait: (ok: () => boolean, ticks: number) => Promise<boolean>;
};

export async function fetchManorFishFood(
    io: ManorIO,
    start: Tile,
    want: { food: boolean; poison: boolean } = { food: true, poison: false },
): Promise<{ ok: boolean; detail?: string }> {
    const where = () => {
        const p = io.pos();
        return p ? `${p.x},${p.z},${p.level}` : 'unknown';
    };
    const at = (x: number, z: number, level: number, tol = 0) => {
        const p = io.pos();
        return !!p && p.level === level && Math.max(Math.abs(p.x - x), Math.abs(p.z - z)) <= tol;
    };
    const log = (step: string, ok: boolean, extra: object = {}) => console.log(`QUEST_SWEEP_MANOR ${JSON.stringify({ step, ok, at: where(), ...extra })}`);
    const fail = (step: string, what: string) => {
        log(step, false);
        return { ok: false, detail: `manor fish food ${what} unobserved at ${where()}` };
    };
    const take = async (item: ManorItem, name: string): Promise<{ ok: boolean; detail?: string }> => {
        const before = io.held(item);
        if (!io.ground(item) && !(await io.wait(() => !!io.ground(item), 60))) return fail(name, `ground ${name}`);
        for (let i = 0; i < 3 && io.held(item) < before + 1; i++) {
            const g = io.ground(item);
            if (g) await io.pickup(g, item);
            await io.wait(() => io.held(item) >= before + 1, 10);
        }
        const got = io.held(item) === before + 1;
        log('pickup', got, { item: item.id, before, after: io.held(item) });
        return got ? { ok: true } : { ok: false, detail: `manor ${name} inventory credit unobserved: ${before} -> ${io.held(item)} at ${where()}` };
    };
    const travelled = await io.travel(start);
    if (!travelled.ok) {
        log('travel', false);
        return { ok: false, detail: `manor fish food travel to ${start.x},${start.z} failed: ${travelled.detail}` };
    }
    if (!(await io.walk([{ x: 3108, z: 3352, level: 0 }])).ok || !at(3108, 3352, 0)) return fail('front', 'front door tile 3108,3352,0');
    await io.op({ id: 134, x: 3108, z: 3353 }, /^open$/i);
    if (!(await io.wait(() => {
        const p = io.pos();
        return !!p && p.level === 0 && p.z >= 3354;
    }, 20))) return fail('front door', 'front door entry');
    log('front door', true);
    if (want.poison) {
        // The west room through three plain doors (loc_1530 at 3106,3368, 3101,3371 and 3099,3366, knowledge/doors.json),
        // the way of the live strict run (.practice/ironman-live-run sweep2-live.ts). The router's way past the hall's
        // west wall is the closet door 3107,3367, which opens only with the closet key (quest_haunted.rs2:31): a strict
        // account without the kit's poison stood at it with no route.
        const DOOR = 1530;
        const legs: { to: Tile; door: { x: number; z: number } }[] = [
            { to: { x: 3106, z: 3367, level: 0 }, door: { x: 3106, z: 3368 } },
            { to: { x: 3101, z: 3370, level: 0 }, door: { x: 3101, z: 3371 } },
            { to: { x: 3100, z: 3366, level: 0 }, door: { x: 3099, z: 3366 } },
        ];
        const pass = async (leg: (typeof legs)[number]) => {
            if (!(await io.walk([leg.to])).ok || !at(leg.to.x, leg.to.z, 0)) return false;
            const door = { id: DOOR, ...leg.door };
            if (!io.shut || io.shut(door)) {
                await io.op(door, /^open$/i);
                if (io.shut) await io.wait(() => !io.shut!(door), 4);
            }
            return true;
        };
        for (const leg of legs) if (!(await pass(leg))) return fail('poison tile', `west room door ${leg.door.x},${leg.door.z}`);
        if (!(await io.walk([{ x: MANOR_POISON.x, z: MANOR_POISON.z, level: 0 }])).ok || !at(MANOR_POISON.x, MANOR_POISON.z, 0, 1)) return fail('poison tile', 'poison tile 3097,3366,0');
        const taken = await take(MANOR_POISON, 'poison');
        if (!taken.ok) return taken;
        const out = [
            { to: { x: 3099, z: 3366, level: 0 }, door: { x: 3099, z: 3366 } },
            { to: { x: 3101, z: 3371, level: 0 }, door: { x: 3101, z: 3371 } },
            { to: { x: 3106, z: 3369, level: 0 }, door: { x: 3106, z: 3368 } },
        ];
        for (const leg of out) if (!(await pass(leg))) return fail('hall', `west room door ${leg.door.x},${leg.door.z} on the way out`);
        if (!(await io.walk([{ x: 3108, z: 3362, level: 0 }])).ok || !at(3108, 3362, 0, 1)) return fail('hall', 'stairs tile 3108,3362,0');
    }
    if (want.food) {
        if (!(await io.walk([{ x: 3108, z: 3362, level: 0 }])).ok || !at(3108, 3362, 0)) return fail('hall', 'stairs tile 3108,3362,0');
        await io.op({ id: 1730, x: 3108, z: 3363 }, STAIRS_UP);
        if (!(await io.wait(() => io.pos()?.level === 1, 20))) return fail('stairs up', 'level 1');
        log('stairs up', true);
        if (!(await io.walk([MANOR_FOOD])).ok || !at(MANOR_FOOD.x, MANOR_FOOD.z, 1, 1)) return fail('food tile', 'food tile 3108,3356,1');
        const taken = await take(MANOR_FOOD, 'fish food');
        if (!taken.ok) return taken;
        if (!(await io.walk([{ x: 3108, z: 3366, level: 1 }])).ok || !at(3108, 3366, 1, 1)) return fail('landing', 'stairs landing 3108,3366,1');
        await io.op({ id: 1731, x: 3108, z: 3364 }, STAIRS_DOWN);
        if (!(await io.wait(() => io.pos()?.level === 0, 20))) return fail('stairs down', 'level 0');
        log('stairs down', true);
    }
    if (!(await io.walk([{ x: 3123, z: 3361, level: 0 }])).ok || !at(3123, 3361, 0)) return fail('back door', 'back door exit 3123,3361,0');
    log('back door', true);
    return { ok: true };
}

export function manorIO(s: Session, world: World, reserve?: ReadonlyMap<number, number>): ManorIO {
    const st = () => s.sdk.getState() as any;
    return {
        pos: () => {
            const p = st()?.player;
            return p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined;
        },
        held: (item) => countItems((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), item.id),
        ground: (item) =>
            st()?.player?.level === item.level
                ? (st()?.groundItems ?? []).find((g: any) => g.id === item.id && g.x === item.x && g.z === item.z)
                : undefined,
        travel: async (to) => {
            const r = await goToReserved(s, world, to, { legTimeoutTicks: 150 }, reserve);
            return r.ok ? { ok: true } : { ok: false, detail: `${r.reason} ${r.detail}` };
        },
        walk: async (to) => walkPath(await sessionWalker(s), to.map((t) => ({ x: t.x, z: t.z, tol: 0 })), { maxTicks: 150 }),
        op: async (loc, re) => {
            const l = (st()?.nearbyLocs ?? []).find((n: any) => n.x === loc.x && n.z === loc.z && (n.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
            await s.direct({
                type: 'interactLoc',
                x: loc.x,
                z: loc.z,
                locId: l?.id ?? loc.id,
                optionIndex: l?.optionsWithIndex.find((o: any) => re.test(o.text)).opIndex ?? 1,
                reason: 'SDK',
            });
        },
        pickup: async (g, item) => s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: item.id, reason: 'SDK' }),
        wait: (ok, ticks) => waitUntil(s, ok, { timeoutTicks: ticks }),
        shut: (loc) => (st()?.nearbyLocs ?? []).some((n: any) => n.x === loc.x && n.z === loc.z && (n.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text))),
    };
}

export type HeckelIO = {
    pos: () => Tile | undefined;
    held: () => number;
    coins: () => number;
    gate: () => Promise<unknown>;
    travel: (to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    walk: (to: Tile, tol?: number) => Promise<{ ok: boolean }>;
    climb: (up: boolean) => Promise<unknown>;
    open: () => Promise<boolean>;
    row: () => Item | undefined;
    buy: (row: Item) => Promise<unknown>;
    close: () => Promise<unknown>;
    wait: (ok: () => boolean, ticks: number) => Promise<boolean>;
    // Waits at the open shop until a unit is held or on the shelf, sending a buy each tick (core/src/shop-stock-wait.ts).
    stock: (ticks: number) => Promise<boolean>;
};

export async function enterStronghold(io: Pick<HeckelIO, 'pos' | 'travel' | 'gate'>): Promise<Walked> {
    const south = { ...STRONGHOLD_GATE_REF.south, level: 0 };
    const north = { ...STRONGHOLD_GATE_REF.north, level: 0 };
    const at = (t: Tile, tol = 0) => {
        const p = io.pos();
        return p?.level === 0 && cheb(p, t) <= tol;
    };
    const from = io.pos();
    const approach = await io.travel(south);
    console.log(`QUEST_SWEEP_HECKEL_APPROACH ${JSON.stringify({ from, to: south, at: io.pos(), observed: approach.ok && at(south, 1) })}`);
    if (at(north)) return { ok: true };
    if (!approach.ok || !at(south, 1)) return { ok: false, detail: `Stronghold south leg to 2461,3382,0 failed: ${approach.detail ?? 'arrival unobserved'}` };
    try {
        await io.gate();
    } catch (error) {
        return { ok: false, detail: `Stronghold gate leg 2461,3382,0 -> 2461,3385,0 failed: ${String(error)}` };
    }
    return at(north) ? { ok: true } : { ok: false, detail: 'Stronghold gate leg to 2461,3385,0 failed: north arrival unobserved' };
}

export async function fetchHeckelDust(io: HeckelIO): Promise<{ ok: boolean; detail?: string }> {
    const at = (to: Tile, tol = 2) => {
        const p = io.pos();
        return !!p && p.level === to.level && Math.max(Math.abs(p.x - to.x), Math.abs(p.z - to.z)) <= tol;
    };
    const fail = (detail: string) => ({ ok: false, detail: `Heckel dust ${detail}` });
    const before = io.held();
    const p = io.pos();
    if (!p) return fail('Stronghold entry location unobserved');
    const inStronghold = p.x >= 2369 && p.x <= 2505 && p.z >= 3385 && p.z <= 3524;
    // Already upstairs in the Grand Tree (the sweep's own buy from Heckel Funch ends at his counter on level 1): straight
    // to the seller, with no walk out to the south gate and back.
    const upstairs = inStronghold && p.level === 1;
    if (!upstairs && !(p.level === 0 && inStronghold)) {
        const entered = await enterStronghold(io);
        if (!entered.ok) return fail(entered.detail!);
    }
    if (!upstairs) {
        const travelled = await io.travel(HECKEL_DUST.ground);
        if (!travelled.ok) return fail(`Stronghold ground leg to 2493,3488,0 failed: ${travelled.detail}`);
        if (!at(HECKEL_DUST.ground)) return fail('Stronghold ground arrival 2493,3488,0 unobserved');
        const up = await ascendGrandTree(io);
        if (!up.ok) return fail(up.detail!);
    }
    const seller = { x: 2493, z: 3488, level: 1 };
    if (!(await io.walk(seller)).ok || !at(seller)) return fail('seller leg to 2493,3488,1 unobserved');
    if (!(await io.open())) return fail('shop open unobserved');
    let got = false;
    let paid = false;
    try {
        const coinsBefore = io.coins();
        if (!(await io.stock(110))) return fail('stock 1975 unobserved');
        if (io.held() === before) {
            const row = io.row();
            if (!row || row.id !== 1975 || row.count < 1) return fail('stock 1975 vanished');
            await io.buy(row);
            await io.wait(() => io.held() === before + 1 && io.coins() < coinsBefore, 10);
        }
        got = io.held() === before + 1;
        paid = io.coins() < coinsBefore;
        console.log(`QUEST_SWEEP_HECKEL ${JSON.stringify({ item: 1975, before, after: io.held(), coinsBefore, coins: io.coins(), observed: got && paid })}`);
    } finally {
        await io.close();
    }
    if (!got) return fail(`inventory credit unobserved: ${before} -> ${io.held()}`);
    if (!paid) return fail('coin debit unobserved');
    const exit = await descendGrandTree(io);
    return exit.ok ? exit : fail(exit.detail!);
}

type TreeLadder = Pick<HeckelIO, 'walk' | 'climb' | 'wait' | 'pos'>;
export const ascendGrandTree = (io: TreeLadder) => climbTree(io, true);
export const descendGrandTree = (io: TreeLadder) => climbTree(io, false);

async function climbTree(io: TreeLadder, up: boolean) {
    const top = { x: 2466, z: 3494, level: up ? 0 : 1 };
    const near = (level: number, tol: number) => {
        const p = io.pos();
        return !!p && p.level === level && Math.max(Math.abs(p.x - top.x), Math.abs(p.z - top.z)) <= tol;
    };
    if (!(await io.walk(top)).ok || !near(top.level, 0)) return { ok: false, detail: up ? 'ladder approach 2466,3494,0 unobserved' : 'ladder return 2466,3494,1 unobserved' };
    await io.climb(up);
    if (!(await io.wait(() => near(up ? 1 : 0, 2), 20))) return { ok: false, detail: up ? 'ladder up 2466,3495,1 unobserved' : 'ladder down 2466,3495,0 unobserved' };
    return { ok: true };
}

export function heckelIO(s: Session, world: World, reserve?: ReadonlyMap<number, number>): HeckelIO {
    const st = () => s.sdk.getState();
    const held = (id: number) => countItems(st()?.inventory ?? [], id);
    const walk = async (to: Tile, tol = 0) => walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol }], { maxTicks: 150 });
    const gate = async () => {
        const initial = st()?.player;
        const live = () => {
            if (!st()?.inGame) throw Error('session interrupted');
            if (sessionDied(initial, st()?.player) || (s.sdk.getSkill('Hitpoints')?.level ?? 0) <= 0) throw Error('died');
        };
        const end = s.tick() + 200;
        const deps: GateDepsLike = {
            live,
            left: (label) => {
                live();
                if (s.tick() >= end) throw Error(`${label}: tick budget exhausted`);
            },
            health: async () => {
                live();
            },
        };
        return resolveCrossStrongholdGate(s, deps);
    };
    return {
        gate,
        pos: () => {
            const p = st()?.player;
            return p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined;
        },
        held: () => held(1975),
        coins: () => held(COINS),
        travel: async (to) => {
            const r = await walkFar(s, world, to, 150, reserve ? { reserve } : {});
            if (!r.ok) return { ok: false, detail: `${r.reason} ${r.detail}` };
            const ground = HECKEL_DUST.ground;
            const p = st()?.player;
            if (to.x === ground.x && to.z === ground.z && to.level === ground.level && p?.level === ground.level && Math.max(Math.abs(p.worldX - ground.x), Math.abs(p.worldZ - ground.z)) <= 2) {
                return { ok: true };
            }
            const last = await walk(to);
            return last.ok ? { ok: true } : { ok: false, detail: `final approach ${last.detail ?? 'arrival unobserved'}` };
        },
        walk,
        climb: async (up) => s.direct({ type: 'interactLoc', ...HECKEL_DUST.ladder, locId: up ? 1747 : 1748, optionIndex: up ? 1 : 3, reason: 'SDK' }),
        open: async () => {
            const npc = st()?.nearbyNpcs.find((n) => n.id === 603);
            if (!npc) return false;
            await s.bot.openShop(npc);
            return waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 });
        },
        row: () => st()?.shop?.shopItems.find((i) => i.id === 1975 && i.count > 0),
        buy: async (row) => {
            const observed = st()?.shop?.shopItems.find((i) => i.id === row.id && i.count > 0);
            if (observed) await s.bot.buyFromShop(observed, 1);
        },
        close: () => s.bot.closeShop(),
        wait: (ok, ticks) => waitUntil(s, ok, { timeoutTicks: ticks }),
        stock: async (ticks) => {
            const end = (await waitShelfBuying(s, { itemId: 1975, held: () => held(1975), timeoutTicks: ticks })).end;
            return end === 'held' || end === 'stock';
        },
    };
}

// A corridor try that the client rejected with no step taken ends the corridor: the same walk from the same tile is
// rejected again, and the caller's routed walk takes over. A try that moved before the rejection gets another try.
export function rejectedInPlace(r: { ok: boolean; next: number; detail?: string }, from: Tile | null | undefined, to: Tile | null | undefined): boolean {
    return !r.ok && r.next === 0 && /walk rejected/.test(r.detail ?? '') && !!from && !!to && from.x === to.x && from.z === to.z && from.level === to.level;
}

export async function walkCorridor(deps: PathDeps, points: readonly Pt[], walk: typeof walkPath = walkPath) {
    const [gx, gz, gtol = 0] = points[points.length - 1]!;
    const at = () => {
        const p = deps.pos();
        return p && { x: p.x, z: p.z, level: p.level };
    };
    const near = () => {
        const p = at();
        return !!p && p.level === 0 && Math.max(Math.abs(p.x - gx), Math.abs(p.z - gz)) <= gtol + 1;
    };
    let left = points.map(([x, z, tol]) => ({ x, z, tol }));
    for (let i = 0; i < 3 && !near(); i++) {
        const from = at();
        const r = await walk(deps, left);
        console.log(`QUEST_SWEEP_CORRIDOR ${JSON.stringify({ to: { x: gx, z: gz }, try: i + 1, ok: r.ok, next: r.next, at: at(), detail: r.detail })}`);
        if (!r.ok && dangerRefusedLeg(r.detail)) return { ok: false, at: at(), detail: r.detail };
        if (rejectedInPlace(r, from, at())) break;
        left = left.slice(Math.min(r.next, left.length - 1));
    }
    return { ok: near(), at: at() };
}

/** True when a start walk ended within its tolerance of the start tile but a wall or a shut door lies between. The quest's
 *  first click then answers "I can't reach that!": route chain 51576017563 stood at 2714,3483, outside the shut house of
 *  Elemental Workshop's bookcase, at both seeds. `reach` is clientReach, null when the scene has no collision map. */
export function startBehindDoor(reach: ReturnType<typeof clientReach>, at: Tile, start: Tile): boolean {
    const far = cheb(at, start);
    return at.level === start.level && far >= 1 && far <= 3 && reach?.(start, { adjacentOk: true, maxSteps: 12 }) === false;
}

export async function prayBefore(
    s: Session,
    world: World,
    quest: string,
    reserve?: ReadonlyMap<number, number>,
    destination?: Tile,
    stage = 0,
): Promise<string | null> {
    const level = s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const wanted = prayerWanted(quest, level, fireQuestMelee(quest, (k) => s.sdk.getSkill(k)?.baseLevel ?? 1), process.env.PRAYER_GUARD !== '0', stage);
    if (wanted === undefined) return null;
    const points = (): number => (s.sdk.getState() as any)?.prayers?.prayerPoints ?? 0;
    const before = points();
    if (!prayerShort(before, level, wanted)) return null;
    // A search that finds no altar goes once more with twice the budget: from 2458,3191 the search sits at its budget,
    // found Ardougne Monastery in hosted run 47492403410 and none in 47493553715 at all three seeds.
    const reserveCounts = reserveCountMap(reserve);
    const recharge = (budgetMs: number) => rechargePrayerNearest(s as any, world, {
        legTimeoutTicks: 150,
        ...(reserveCounts ? { reserveCounts } : {}),
        ...(destination ? { destination } : {}),
        routeOpts: { deadline: performance.now() + budgetMs },
    });
    const scope = coldTripScope.getStore();
    const prior = scope?.trip;
    let res = await recharge(SWEEP_PLAN_BUDGET_MS);
    if (!res.ok && scope?.trip === prior && /no reachable safe prayer altar/.test(res.detail ?? '')) res = await recharge(2 * SWEEP_PLAN_BUDGET_MS);
    if (!res.ok && /no reachable safe prayer altar/.test(res.detail ?? '') && s.sdk.getState()?.player && inMorytania(s.sdk.getState()!.player!)) {
        const left = await leaveMorytania(s);
        if (left.ok) res = await recharge(SWEEP_PLAN_BUDGET_MS);
    }
    if (!res.ok) return `nearest prayer altar recharge failed: ${res.detail ?? `${res.after}/${res.base}`}`;
    console.log(`QUEST_SWEEP_PRAY ${JSON.stringify({ quest, altar: res.altar?.name ?? 'altar', before, after: res.after, level, wanted })}`);
    return prayerShort(points(), level, wanted) ? `prayer points ${points()} of ${level} after ${res.altar?.name ?? 'altar'}` : null;
}

// Whether the straight line between two tiles enters surface Wilderness (z 3520..3967) or Edgeville Dungeon Wilderness (z 9918..12799).
export const WILDERNESS = { minX: 2944, maxX: 3391, minZ: 3520, maxZ: 3967 };
export function crossesWilderness(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z), 1);
    for (let i = 0; i <= n; i++) {
        const x = Math.round(a.x + ((b.x - a.x) * i) / n), z = Math.round(a.z + ((b.z - a.z) * i) / n);
        if (x >= WILDERNESS.minX && x <= WILDERNESS.maxX && ((z >= WILDERNESS.minZ && z <= WILDERNESS.maxZ) || (z >= 9918 && z < 12800))) return true;
    }
    return false;
}

/** A line over the Wilderness between two tiles outside it (Barbarian Outpost to Paterdomus): a plan may pass it by teleport. */
export const passesOverWilderness = (a: { x: number; z: number }, b: { x: number; z: number }): boolean =>
    crossesWilderness(a, b) && !crossesWilderness(a, a) && !crossesWilderness(b, b);

function reserveCountMap(reserve?: ReadonlyMap<number, number>): Record<string, number> | undefined {
    if (!reserve?.size) return undefined;
    const out: Record<string, number> = {};
    for (const [id, want] of reserve) {
        if (id === COINS || want <= 0) continue;
        const name = catalogItem(id)?.debugname;
        if (name) out[name] = (out[name] ?? 0) + want;
    }
    return Object.keys(out).length ? out : undefined;
}

export function accountWithoutReserve(acct: Account, reserve?: ReadonlyMap<number, number>): Account {
    const map = reserveCountMap(reserve);
    if (!map) return acct;
    const counts = { ...(acct.counts ?? {}) };
    for (const [name, want] of Object.entries(map)) {
        if (counts[name] === undefined) continue;
        const left = counts[name]! - want;
        if (left > 0) counts[name] = left;
        else delete counts[name];
    }
    return { ...acct, counts, items: acct.items.filter((n) => (counts[n] ?? 0) > 0) };
}

function goToReserved(
    s: Session,
    world: World,
    to: Tile,
    opts: Parameters<typeof goTo>[4],
    reserve?: ReadonlyMap<number, number>,
) {
    const held = accountOf(s);
    const reserveCounts = heldReserve(reserveCountMap(reserve) ?? {}, held.counts);
    return goTo(s, world, to, accountWithoutReserve(held, reserve), { ...opts, ...(Object.keys(reserveCounts).length ? { reserveCounts } : {}) });
}

/**
 * Out of Glarial's tomb by its ladder. A stopped Waterfall Quest logs in between the giants, and with 10 Hitpoints and no
 * prayer point the danger check of the trip planner refuses each walk: it finds "no route" to any bank. The walk to the
 * ladder is the escape, so the danger check and the HP floor leave it alone. Bench: extra:sweep-waterfall-resume-4-tomb-empty.
 */
export async function leaveGlarialsTomb(s: Session, to: Tile, signal?: AbortSignal): Promise<Walked> {
    const inside = () => inGlarialsTomb(atTile(s));
    if (!inside() || inGlarialsTomb(to)) return { ok: true };
    const from = s.tick();
    const floor = hpFloorOf(s);
    floor?.configure({ plannedLowHp: () => tombWayOut(s.sdk.getState(), hasPlainFood(s.sdk.getInventory())) });
    try {
        const walker = await sessionWalker(s);
        const clear: NonNullable<PathDeps['danger']> = () => ({ verdict: 'clear', start: false, summary: { zone: '', damage: 0, need: 0, needHeal: 0 } });
        await walkPath({ ...walker, hunters: () => [], danger: clear }, [{ x: 2556, z: 9843, tol: 1 }], { maxTicks: 80, stop: () => signal?.aborted === true || !inside() });
        for (let i = 0; i < 3 && inside() && !signal?.aborted; i++) {
            const ladder = s.sdk.getState()?.nearbyLocs?.find(l => l.x === 2556 && l.z === 9844 && l.optionsWithIndex?.some(o => /climb-up/i.test(o.text)));
            if (!ladder) break;
            await s.bot.interactLoc(ladder, ladder.optionsWithIndex!.find(o => /climb-up/i.test(o.text))!.opIndex);
            await waitUntil(s, () => !inside(), { timeoutTicks: 8, signal });
        }
        const at = atTile(s);
        console.log(`QUEST_SWEEP_TOMB_EXIT ${JSON.stringify({ at, ticks: s.tick() - from, hp: s.sdk.getState()?.player?.hp, points: s.sdk.getState()?.prayers?.prayerPoints })}`);
        return inside() ? { ok: false, reason: 'transition', detail: `the ladder of Glarial's tomb not climbed at ${at.x},${at.z}` } : { ok: true };
    } finally { floor?.configure({ plannedLowHp: undefined }); }
}

// A restock logout can resume in either room. A corridor click can open the
// employee door on the way out and strand the player west of the counter.
export async function leaveWydin(s: Session, to: Tile, signal?: AbortSignal): Promise<Walked> {
    const room = (t: Tile) => t.level === 0 ? wydinRoom(t.x, t.z) : undefined;
    const inside = () => room(atTile(s));
    if (!inside() || room(to)) return { ok: true };
    const failed = (step: string) => ({ ok: false, reason: 'transition', detail: 'Wydin ' + step + ' unobserved' });
    const loc = (x: number, z: number) => s.sdk.getState()?.nearbyLocs?.find(l => l.x === x && l.z === z && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)));
    const wait = (test: () => boolean) => waitUntil(s, test, { timeoutTicks: 8, signal });
    if (signal?.aborted) return STOPPED;
    if (inside() === 'storeroom') {
        const door = s.sdk.getState()?.nearbyLocs?.find(l => l.x === 3012 && l.z === 3204 && l.id === 2069);
        if (!door) return failed('employee door');
        await s.bot.interactLoc(door, 1);
        if (!await wait(() => inside() === 'shop')) return failed('shop');
    }
    const click = async (z: number) => {
        const arrived = () => atTile(s).level === 0 && atTile(s).x === 3013 && atTile(s).z === z;
        if (arrived()) return true;
        if (signal?.aborted) return false;
        await s.direct({ type: 'walkTo', x: 3013, z, running: true, reason: 'SDK' });
        return wait(arrived);
    };
    if (!await click(3209)) return failed('aisle');
    const door = loc(3013, 3210);
    if (door && !signal?.aborted) {
        await s.bot.openDoor(door);
        if (!await wait(() => !loc(3013, 3210))) return failed('north door');
    }
    return await click(3211) ? { ok: true } : failed('north exit');
}

// A southern bank, seller or spawn needs the same trunk door and gate. Hudo
// stands on the west branch. A resumed descent can start inside the trunk.
export function treeExitFor(at: Tile, to: Tile) {
    if (to.level !== 0 || to.z >= 3385) return false;
    return at.level === 1
        ? at.x >= 2440 && at.x <= 2495 && at.z >= 3480 && at.z <= 3512
        : at.level === 0 && at.x >= 2464 && at.x <= 2467 && at.z >= 3493 && at.z <= 3495;
}

// An overland corridor from Ardougne reaches the outside of the east fence.
// The eastern and western Blurberry counters share the gate, not the stairs.
// Once Tree Gnome Village unlocks the Khazard Spirit Tree -> Stronghold shortcut, let the router plan
// the faster Spirit Tree route into the Grand Tree trunk (2466,3494..3495,0) for the eastern Barman.
export function barmanGateEntry(from: Tile, to: Tile, spiritTreeUnlocked = false): boolean {
    if (from.level !== 0 || from.z >= 3383 || from.z < 3200 || from.x < 2450 || from.x > 2700 || to.level !== 1) return false;
    if (to.x === 2482 && (to.z === 3487 || to.z === 3489)) return !spiritTreeUnlocked;
    return to.x === 2417 && to.z === 3498;
}

const isGrandTreeTrunkApproach = (t: Tile) => t.x === 2466 && (t.z === 3494 || t.z === 3495);

export function westBarExit(from: Tile, to: Tile) {
    if (to.level !== 0 || to.z >= 3385) return;
    if (from.level === 1 && from.x >= 2414 && from.x <= 2421 && from.z >= 3490 && from.z <= 3500) return 'stairs';
    if (from.level === 0 && from.x === 2419 && from.z === 3491) return 'gate';
}

export const planTakesSpiritTree = (plan: Pick<TripPlan, 'legs'> | null): boolean =>
    !!plan?.legs.some((l) => l.kind === 'travel' && /^spirit tree/i.test((l.travel as { name?: string }).name ?? ''));

async function exitTreeFor(s: Session, world: World, to: Tile, reserve?: ReadonlyMap<number, number>): Promise<Walked> {
    const at = atTile(s);
    const west = westBarExit(at, to);
    if (west) {
        if (west === 'stairs') {
            await s.direct({ type: 'interactLoc', x: 2418, z: 3491, locId: 1744, optionIndex: 1, reason: 'SDK' });
            if (!await waitUntil(s, () => westBarExit(atTile(s), to) === 'gate', { timeoutTicks: 15 })) {
                return { ok: false, detail: 'West bar stair landing 2419,3491,0 unobserved' };
            }
        }
        return leaveStronghold(s);
    }
    if (!treeExitFor(at, to)) return { ok: true };
    if (at.level === 1) {
        // With Tree Gnome Village complete the Stronghold spirit tree can beat the gate (Blurberry to the Flying Horse Inn:
        // 180 tiles by the Battlefield of Khazard). The caller plans the same route from upstairs and walks it.
        if (questFlags(s.client)?.find((f) => f.name === 'Tree Gnome Village')?.state === 'complete') {
            const plan = await sweepPlan(world, at, to, accountWithoutReserve(accountOf(s), reserve));
            if (planTakesSpiritTree(plan)) return { ok: true };
        }
        const down = await descendGrandTree(heckelIO(s, world, reserve));
        if (!down.ok) return down;
    }
    return leaveStronghold(s);
}

/** Whether only the ground path can say if this spell plan pays: on a walk with no hub it costs at least the straight line. */
const spellNeedsGround = (plan: Pick<TripPlan, 'cost' | 'legs'>, from: Tile, to: Tile, hops: readonly Tile[]): boolean =>
    hops.length === 0 &&
    plan.cost >= hopRouteLength(from, to, hops) &&
    plan.legs.some((l) => l.kind === 'travel' && l.travel.run?.how === 'spell');

/**
 * Whether a long surface walk should commit to its route plan instead of walking directly.
 * The straight line is a lower bound of the ground walk, so a spell plan that does not beat it is compared with
 * `ground`, the tiles of the ground path less those walked to `here`. It must save more than SPLICE_MARGIN tiles, the
 * price of a Law rune (travel.ts EXTRA_LAW_COST): the plan counts no price for the first one. Falador Teleport from
 * Varrock (3185,3383) to Port Sarim (3014,3225) costs 192 tiles, against 171 straight and 379 on the ground. Camelot
 * Teleport from Catherby (2807,3451) to the Beehive (2762,3440) costs 47 against 49 on the ground, and burns a Law rune
 * that the quest needs. With no ground path the walk keeps its runes.
 */
export function sweepPlanShortcut(
    plan: Pick<TripPlan, 'cost' | 'legs'> | null,
    from: Tile,
    to: Tile,
    hops: readonly Tile[],
    ground: number | null = null,
    here: Tile = from,
): boolean {
    if (!plan) return false;
    if (spellNeedsGround(plan, from, to, hops)) return ground !== null && spliceWorth(plan, ground, from, here);
    return plannedWalkFirst(plan.cost, plan.legs.some((l) => l.kind === 'travel'), from, to, hops);
}

/** The tiles of the path that the ground walk takes (its own planner, one search), or null when it ends short of `to`. */
export async function groundTiles(walker: Pick<PathDeps, 'plan' | 'planAsync'>, from: Tile, to: Tile): Promise<number | null> {
    const corners = walker.planAsync ? await walker.planAsync(from.level, from, to) : walker.plan(from.level, from, to);
    const tiles = expandPath(from, corners);
    const end = tiles[tiles.length - 1];
    return end && cheb({ ...end, level: to.level }, to) <= 3 ? tiles.length : null;
}

/**
 * Whether the casts of `plan` leave the runes of a later row (WALK_RESERVE_COUNTS). That hold is bank stock, so the
 * pack owes only the part of it that the last seen bank lacks; with no bank seen, all of it.
 */
export function castsLeaveHold(
    plan: Pick<TripPlan, 'legs'>,
    acct: Account,
    bank: readonly Item[] = [],
    env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
    const banked = reserveCountMap(new Map(bank.map((i) => [i.id, i.count]))) ?? {};
    let left = withoutReserveCounts(acct, walkReserves({ bankedAfterStaging: banked }, env).pack);
    for (const l of plan.legs) {
        if (l.kind !== 'travel' || l.travel.run?.how !== 'spell') continue;
        if (!travelAllowed(l.travel, left)) return false;
        left = withoutReserveCounts(left, Object.fromEntries(l.travel.runes.map((r) => [r.item, r.count])));
    }
    return true;
}

/** A walk that stopped at the live route-plan time limit: the runner plans its leg offline (plan-row-live.ts). */
export const routeTimedOut = (w: Walked): boolean => !w.ok && w.reason === 'timeout' && !!w.detail?.startsWith('route-service timeout');
export async function walkFar(
    s: Session,
    world: World,
    to: Tile,
    legTimeoutTicks = 150,
    opts: { signal?: AbortSignal; router?: (to: Tile) => Promise<Walked>; reserve?: ReadonlyMap<number, number> } = {},
): Promise<Walked> {
    const from = atTile(s);
    const r = await walkFarLegs(s, world, to, legTimeoutTicks, opts.signal, opts.router, opts.reserve);
    if (!r.ok) console.log(`QUEST_SWEEP_WALK_FAIL ${JSON.stringify({ from, to, at: atTile(s), reason: r.reason, detail: r.detail })}`);
    return r;
}

async function walkFarLegs(
    s: Session,
    world: World,
    to: Tile,
    legTimeoutTicks: number,
    signal?: AbortSignal,
    routerOverride?: (to: Tile) => Promise<Walked>,
    reserve?: ReadonlyMap<number, number>,
): Promise<Walked> {
    const stopped = () => signal?.aborted === true;
    if (stopped()) return STOPPED;
    const exit = await leaveWydin(s, to, signal);
    if (!exit.ok) return exit;
    const tomb = await leaveGlarialsTomb(s, to, signal);
    if (!tomb.ok) return tomb;
    const tree = await exitTreeFor(s, world, to, reserve);
    if (!tree.ok) return tree;
    // After buying runes upstairs the only exit to the street is the local staircase.
    if (to.level === 0 && atTile(s).level === 1 && inMagicGuild(atTile(s)) &&
        s.sdk.getState()?.nearbyLocs?.some(l => l.id === 1723 && l.x === 2590 && l.z === 3090)) {
        await climbDownToGround(s, () => s.sdk.getState(), () => atTile(s));
        if (stopped()) return STOPPED;
    }
    const acct = accountWithoutReserve(accountOf(s), reserve);
    const go = (t: Tile, precomputedPlan?: { from: Tile; to: Tile; plan: TripPlan; near?: boolean }): Promise<Walked> =>
        goToReserved(s, world, t, { legTimeoutTicks, planBudgetMs: SWEEP_PLAN_BUDGET_MS, signal, ...(precomputedPlan ? { precomputedPlan } : {}) }, reserve);
    const router = async (t: Tile, precomputedPlan?: { from: Tile; to: Tile; plan: TripPlan; near?: boolean }): Promise<Walked> => {
        if (stopped()) return STOPPED;
        if (routerOverride) return routerOverride(t);
        let r = await go(t, precomputedPlan);
        for (let i = 0; i < 3 && !r.ok && !stopped(); i++) {
            if (!(await prayPastRefusal(s, world, r, signal, reserve))) break;
            r = await go(t);
        }
        return r;
    };
    const curPos = atTile(s);
    const straight = cheb(curPos, to);
    const treeGnomeDone = questFlags(s.client)?.find((f) => f.name === 'Tree Gnome Village')?.state === 'complete';
    if (!routerOverride && barmanGateEntry(curPos, to, treeGnomeDone)) {
        const entered = await enterStronghold(heckelIO(s, world, reserve));
        if (!entered.ok || stopped()) return stopped() ? STOPPED : entered;
        return router(to);
    }
    // A ground corridor cannot cross a dungeon boundary. Keep the exit in the plan and
    // preserve the original tile for an offline replan if the search times out.
    if (curPos.z >= UNDERGROUND && to.z < UNDERGROUND) {
        const direct = await router(to);
        if (direct.ok || direct.reason !== 'timeout' || !direct.detail?.startsWith('route-service timeout')) return direct;
        if (stopped()) return STOPPED;
        const here = atTile(s);
        // A full search from the Taverley druids to Ardougne can exhaust even the offline
        // budget. Use the combat worker's known exit, then price the remaining surface trip.
        if (here.level !== 0 || here.x < 2918 || here.x > 2945 || here.z < 9833 || here.z > 9860) return direct;
        const { TAVERLEY_ROUTE, createTaverleyTravel } = await import('../combat/melee-gather');
        const { x, z } = TAVERLEY_ROUTE.LADDER_DOWN;
        const ground = async (x: number, z: number, tol = 2) => {
            if (stopped()) return false;
            if (cheb(atTile(s), { x, z, level: 0 }) <= tol) return true;
            if (routerOverride) return (await router({ x, z, level: 0 })).ok;
            return (await walkPath(await sessionWalker(s), [{ x, z, tol }], { signal, maxTicks: legTimeoutTicks })).ok;
        };
        const exited = await createTaverleyTravel().walk(s, 'druid', { x, z }, ground, stopped);
        if (stopped()) return STOPPED;
        if (!exited || atTile(s).z >= UNDERGROUND) return { ok: false, reason: 'precondition', detail: 'Taverley druid exit unobserved' };
        return walkFarLegs(s, world, to, legTimeoutTicks, signal, routerOverride, reserve);
    }
    // Before any planned walk: the plan crosses White Wolf Mountain, and goTo refuses it only at the foot of the pass.
    if (!routerOverride && westOfMountain(curPos, to, acct)) {
        const r = await crossWest(s, world, signal, reserve);
        if (!r.ok) return r;
        return walkFarLegs(s, world, to, legTimeoutTicks, signal, routerOverride, reserve);
    }
    const ground = async (t: Tile): Promise<Walked> => {
        if (stopped()) return STOPPED;
        if (t.z >= UNDERGROUND || crossesWilderness(atTile(s), t)) return router(t);
        if (atTile(s).level !== 0 || t.level !== 0) return router(t);
        const direct = async () => walkCorridor(await sessionWalker(s), [[t.x, t.z, 3]], (d, pts) => walkPath(d, pts, { signal }));
        let r = await direct();
        if (!r.ok && dangerRefusedLeg(r.detail) && !stopped()) {
            const passed = await prayPastRefusal(s, world, r, signal, reserve, direct);
            if (passed) r = { ok: true, at: atTile(s) };
        }
        return r.ok && (cheb(atTile(s), t) <= 1 || (await sameArea(atTile(s), t))) ? { ok: true } : router(t);
    };
    // The ground walk after any plan: down to the ground, the east boats, the hops, then the goal.
    const walkRest = async (): Promise<Walked> => {
        const transports = world.offThread ? loadTransports() : (world.navigationGraph?.().transports ?? loadTransports());
        for (let i = 0; i < 3 && atTile(s).level !== 0 && cheb(atTile(s), to) > MAX_HOP; i++) {
            const down = wayDown(transports, atTile(s));
            console.log(`QUEST_SWEEP_DOWN ${JSON.stringify({ from: atTile(s), to: down })}`);
            const r = await router(down);
            if (!r.ok) return r;
        }
        const under = to.z >= UNDERGROUND;
        const beneath = approachOf(transports, to);
        if (eastOfArdougne(atTile(s), under ? beneath : to, acct)) {
            const r = await crossEast(s, world, under ? beneath : to, signal, reserve);
            if (!r.ok) return r;
        }
        for (const hop of atTile(s).level === 0 && atTile(s).z < UNDERGROUND ? hopsTo(atTile(s), beneath) : []) {
            console.log(`QUEST_SWEEP_HOP ${JSON.stringify({ from: atTile(s), to: hop })}`);
            const r = await ground(hop);
            if (!r.ok) return r;
        }
        if ((to.level !== 0 || under) && atTile(s).level === 0 && atTile(s).z < UNDERGROUND && cheb(atTile(s), beneath) > (under ? 30 : MAX_HOP)) {
            const r = await ground(beneath);
            if (!r.ok) return r;
        }
        return !under && to.level === 0 && atTile(s).level === 0 && cheb(atTile(s), to) > 30 ? ground(to) : router(to);
    };
    // A land corridor to the opposite coast strands the next search at the
    // shoreline. Route the crossing once, before committing to a ground hop.
    if (curPos.level === 0 && to.level === 0 && curPos.z < UNDERGROUND && to.z < UNDERGROUND &&
        crossesSea(curPos, to)) return router(to);
    // The way east goes through the temple too, for example to Rufus in Canifis for a raw shark (bench extra:sweep-viking-lost-olaf).
    const perilDone = questFlags(s.client)?.find((f) => f.name === 'Priest in Peril')?.state === 'complete';
    if (!routerOverride && templeWayEast({ worldX: curPos.x, worldZ: curPos.z, level: curPos.level }, to, perilDone)) {
        const routed = await router(to);
        if (routed.ok || stopped() || routed.reason !== 'precondition' || !/no route/i.test(routed.detail ?? '')) return routed;
        const entered = await enterMorytania(s, world, to, reserve);
        if (stopped()) return STOPPED;
        return entered.ok ? { ok: true } : { ok: false, reason: 'transition', detail: entered.detail ?? 'enterMorytania failed' };
    }
    // Walking west from Morytania on foot hits the River Salve. Route once with bank stock
    // (Canifis bank teleport or Paterdomus east trapdoor); fall back to scripted leaveMorytania
    // for sub-pockets (Haunted Mine, Nature Grotto, Grotto Island) without a direct graph exit.
    if (!routerOverride && inMorytania({ worldX: curPos.x, worldZ: curPos.z, level: curPos.level }) && !isMorytaniaTile(to)) {
        const routed = await router(to);
        if (routed.ok || stopped() || routed.reason !== 'precondition' || !/no route/i.test(routed.detail ?? '')) return routed;
        const left = await leaveMorytania(s);
        if (!left.ok || stopped()) return stopped() ? STOPPED : { ok: false, reason: 'transition', detail: left.detail ?? 'leaveMorytania failed' };
        return walkFarLegs(s, world, to, legTimeoutTicks, signal, routerOverride, reserve);
    }
    const fenced = barbarianOutpost(curPos) ? leaveBarbarianOutpost : onBasaltRocks(curPos) ? leaveLighthouse : undefined;
    if (fenced && !barbarianOutpost(to) && !onBasaltRocks(to)) {
        const routed = await router(to);
        if (routed.ok || stopped() || !/no route/i.test(routed.detail ?? '')) return routed;
        const left = await fenced(s);
        if (!left.ok || stopped()) return stopped() ? STOPPED : { ok: false, reason: 'transition', detail: left.detail ?? `${fenced.name} failed` };
        return walkFarLegs(s, world, to, legTimeoutTicks, signal, routerOverride, reserve);
    }
    if (curPos.level !== 0 && to.level === 0 && !crossesWilderness(curPos, to)) {
        const plan = await sweepPlan(world, curPos, to, acct);
        if (plan) return router(to, { from: curPos, to, plan });
    } else if (curPos.level !== 0 && curPos.z < UNDERGROUND && to.z < UNDERGROUND && cheb(curPos, to) > MAX_HOP && !crossesWilderness(curPos, to)) {
        // From an upper floor to a far upper floor (the Magic Guild store to Thormac): a transport up here can beat the
        // way down and the ground walk. Without one the ground walk below keeps its ways down.
        const approach = approachOf(world.offThread ? loadTransports() : (world.navigationGraph?.().transports ?? loadTransports()), to);
        const plan = await sweepPlan(world, curPos, approach, acct);
        if (plan?.legs.some((l) => l.kind === 'travel')) {
            console.log(`QUEST_SWEEP_UPSTAIRS ${JSON.stringify({ from: curPos, to: approach, cost: plan.cost })}`);
            const approached = await router(approach, { from: curPos, to: approach, plan });
            if (stopped()) return STOPPED;
            if (approached.ok) return router(to);
        }
    } else if (curPos.level === 0 && curPos.z < UNDERGROUND) {
        const transports = to.level === 0 && to.z < UNDERGROUND
            ? null
            : (world.offThread ? loadTransports() : (world.navigationGraph?.().transports ?? loadTransports()));
        const planTo = transports ? approachOf(transports, to) : to;
        const planStraight = cheb(curPos, planTo);
        if (planTo.level === 0 && planTo.z < UNDERGROUND && planStraight > 30 && (!crossesWilderness(curPos, planTo) || passesOverWilderness(curPos, planTo))) {
            const hops = hopsTo(curPos, planTo);
            const shortcut = (o: { plan: Pick<TripPlan, 'cost' | 'legs'> | null; ground: number | null }) =>
                sweepPlanShortcut(o.plan, curPos, planTo, hops, o.ground, atTile(s));
            // The ground path is searched only for a spell that the straight line refuses, in the route worker.
            const planning = settle(sweepPlanOutcome(world, curPos, planTo, acct).then(async (o) => {
                if (!o.plan || !spellNeedsGround(o.plan, curPos, planTo, hops) || !castsLeaveHold(o.plan, acct, s.bankView?.() ?? [])) return { ...o, ground: null };
                const asked = performance.now();
                const ground = await sessionWalker(s).then((w) => groundTiles(w, curPos, planTo)).catch(() => null);
                return { ...o, ground, groundMs: Math.round(performance.now() - asked) };
            }));
            // A plan that does not come in the grace: the ground walk below starts while the search goes on, and a plan
            // that proves no route or takes a shortcut stops it (early-walk.ts). The Ardougne gate and the east boats
            // keep their own walks.
            const early = routerOverride || (curPos.z < 3383 && isGrandTreeTrunkApproach(planTo)) || eastOfArdougne(curPos, planTo, acct) || passesOverWilderness(curPos, planTo)
                ? { kind: 'plan' as const, plan: await planning }
                : await walkWhilePlanning({
                    planned: planning,
                    graceMs: EARLY_WALK_GRACE_MS,
                    // goTo walks the plan only from near its start (precomputedPlan near): farther on, a shortcut would
                    // be searched again from there, so the walk goes on.
                    wants: (o) => o.noRoute || (shortcut(o) && nearPlanStart(atTile(s), curPos)),
                    walk: async (stop) => {
                        const outer = signal;
                        signal = outer ? AbortSignal.any([outer, stop]) : stop;
                        console.log(`QUEST_SWEEP_EARLY_WALK ${JSON.stringify({ from: curPos, to })}`);
                        try { return await walkRest(); } finally { signal = outer; }
                    },
                });
            if (early.kind === 'walked') {
                console.log(`QUEST_SWEEP_EARLY_END ${JSON.stringify({ from: curPos, to, at: atTile(s), ok: early.walked.ok })}`);
                return early.walked;
            }
            const { plan, noRoute, ground, groundMs }: { ground: number | null; groundMs?: number } & Awaited<ReturnType<typeof sweepPlanOutcome>> =
                early.kind === 'splice' ? early.plan : unwrap(early.plan);
            const fastEdge = plan?.legs.find((l) => l.kind === 'travel');
            const significantShortcut = !!plan && shortcut({ plan, ground });
            console.log(`QUEST_SWEEP_SPELL ${JSON.stringify({ from: curPos, to: planTo, planned: !!plan, travel: fastEdge?.kind === 'travel' ? (fastEdge.travel as { kind?: string; name?: string }).name ?? fastEdge.travel.kind : false, ...(plan ? { cost: plan.cost, hopLength: hopRouteLength(curPos, planTo, hops) } : {}), ...(groundMs === undefined ? {} : { ground, groundMs, taken: significantShortcut }), ...(noRoute ? { noRoute } : {}), ...(early.kind === 'splice' ? { spliced: atTile(s) } : {}) })}`);
            if (stopped()) return STOPPED;
            if (significantShortcut && plan) {
                const approached = await router(planTo, { from: curPos, to: planTo, plan, near: true });
                if (to.level === 0 && to.z < UNDERGROUND) return approached;
                if (stopped()) return STOPPED;
                if (approached.ok) return router(to);
                // Fall back to ground hops/walkRest when an upstairs shortcut edge (e.g. Magic Guild portal) is rejected.
                return walkRest();
            }
            // A straight corridor from Ardougne ends outside the east fence.
            // Keep any valid tree transport, otherwise cross the observed gate.
            if (!routerOverride && curPos.z < 3383 && isGrandTreeTrunkApproach(planTo) && !noRoute) {
                if (plan) {
                    const approached = await router(planTo, { from: curPos, to: planTo, plan });
                    if (to.level === 0 && to.z < UNDERGROUND) return approached;
                    if (stopped()) return STOPPED;
                    if (approached.ok) return router(to);
                    return walkRest();
                }
                const entered = await enterStronghold(heckelIO(s, world, reserve));
                if (!entered.ok || stopped()) return stopped() ? STOPPED : entered;
                const walked = await walkCorridor(await sessionWalker(s), [[planTo.x, planTo.z, 1]]);
                if (to.level === 0 && to.z < UNDERGROUND) return walked.ok ? walked : router(to);
                return router(to);
            }
            // A search that proved no route (without the bank) goes to goTo, which searches again with the bank and walks
            // only a route it finds. The ground hops walk toward the goal before any search: Tourist Trap's hammer gather
            // walked from Draynor to 3002,3133 for the spawns at 2989,3061 and 2963,3058, then found no route to either.
            if (noRoute) return router(to);
        }
    }
    if (stopped()) return STOPPED;
    return walkRest();
}

// A walk leg that the harm check refused: if the account can pray Protect from Melee, or Protect from Missiles against
// Thrower Trolls (refusedLegPrayer), walk to the refused waypoint with it on (danger/exposure.ts stateWalkProfile credits
// an active protection against hunters of its style), then turn it off. The prayer drains a point every few ticks (prayer.rs2 prayer_drain timer, 5 ticks), so it stays on only
// for that leg. A 10-Hitpoints account is refused near the East Ardougne guard dogs with no amount of food (walkVerdict:
// maximum Hitpoints at or under the floor line; hosted run 47476860291). True when the account reached the waypoint.
async function prayPastRefusal(s: Session, world: World, refused: Walked, signal?: AbortSignal, reserve?: ReadonlyMap<number, number>, retry?: () => Promise<Walked>): Promise<boolean> {
    const leg = refused.ok ? null : dangerRefusedLeg(refused.detail);
    const protection = refusedLegPrayer(refused.ok ? undefined : refused.detail);
    const acct = accountOf(s);
    const prayers = s.sdk.getState()?.prayers;
    if (!leg || (acct.baseSkills?.prayer ?? acct.skills.prayer ?? 1) < protection.level || (prayers?.prayerPoints ?? 0) < (protection.points ?? 1)) return false;
    const on = () => s.sdk.getState()?.prayers?.activePrayers?.[protection.index] === true;
    if (process.env.PRAYER_GUARD !== '0') {
        const scope = protectSessionPrayer(s.sdk, protection.index, 'steady');
        try {
            if (!(await waitUntil(s, on, { timeoutTicks: 8 }))) return false;
            const r = retry ? await retry() : await goToReserved(s, world, leg, { legTimeoutTicks: 150, planBudgetMs: SWEEP_PLAN_BUDGET_MS, signal }, reserve);
            console.log(`QUEST_SWEEP_PRAYED_LEG ${JSON.stringify({ to: leg, ok: r.ok, points: s.sdk.getState()?.prayers?.prayerPoints ?? 0, ...(r.ok ? {} : { detail: r.detail }) })}`);
            return r.ok;
        } finally {
            scope.release();
        }
    }
    const protect = async (want: boolean): Promise<boolean> => {
        if (on() === want) return true;
        await s.direct({ type: 'togglePrayer', prayerIndex: protection.index, reason: 'quest sweep walk protection' });
        return waitUntil(s, () => on() === want, { timeoutTicks: 4 });
    };
    if (!(await protect(true))) return false;
    try {
        const r = await goToReserved(s, world, leg, { legTimeoutTicks: 150, planBudgetMs: SWEEP_PLAN_BUDGET_MS, signal }, reserve);
        console.log(`QUEST_SWEEP_PRAYED_LEG ${JSON.stringify({ to: leg, ok: r.ok, points: s.sdk.getState()?.prayers?.prayerPoints ?? 0, ...(r.ok ? {} : { detail: r.detail }) })}`);
        return r.ok;
    } finally {
        await protect(false);
    }
}

async function crossEast(s: Session, world: World, to: Tile, signal?: AbortSignal, reserve?: ReadonlyMap<number, number>): Promise<Walked> {
    if (countItems(s.sdk.getState()?.inventory ?? [], COINS) < BOAT_FARES) {
        return { ok: false, reason: 'precondition', detail: `missing 995:${BOAT_FARES} for safe boat route` };
    }
    const walk = async (to: Tile): Promise<Walked> =>
        signal?.aborted ? STOPPED : to.x === 2679 && to.z === 3275 && to.level === 0
            ? walkFarLegs(s, world, to, 150, signal, undefined, reserve)
            : goToReserved(s, world, to, { legTimeoutTicks: 150, planBudgetMs: SWEEP_PLAN_BUDGET_MS, signal }, reserve);
    const corridor = async (points: readonly Pt[]): Promise<Walked> => {
        if (signal?.aborted) return STOPPED;
        const r = await walkCorridor(await sessionWalker(s), points, (d, pts) => walkPath(d, pts, { signal }));
        return r.ok ? { ok: true } : { ok: false, reason: 'corridor', detail: `corridor walk failed to ${points[points.length - 1]!.join(',')} at ${JSON.stringify(r.at)}` };
    };
    const sail = async (id: string): Promise<Walked> => {
        const t = loadTravel().find((t) => t.id === id);
        if (!t?.from) return { ok: false, reason: 'precondition', detail: `safe boat route unavailable: ${id}` };
        const q = s.sdk.getState()?.player;
        if (!q || q.level !== t.from.level || Math.max(Math.abs(q.worldX - t.from.x), Math.abs(q.worldZ - t.from.z)) > 8) {
            const w = await walk(t.from);
            if (!w.ok) return w;
        }
        const r = await walkRoute(s, [{ kind: 'travel', travel: t, at: t.from, to: t.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 150 });
        if (!r.ok) return { ok: false, reason: r.reason, detail: `safe boat route failed: ${r.detail}` };
        console.log(`QUEST_SWEEP_BOAT ${JSON.stringify({ id, coins: t.coins })}`);
        return { ok: true };
    };
    for (const leg of [
        () => sail('npc:captain_barnaby:brimhaven@2679,3275'),
        () => corridor(KARAMJA),
        () => sail('npc:customs_officer:port-sarim@2953,3147'),
    ]) {
        const r = await leg();
        if (!r.ok) return r;
    }
    return cheb(to, SARIM_LANDING) <= 60 || TAVERLEY_SIDE(to) ? { ok: true } : corridor(SARIM_NORTH);
}

// The mirror of crossEast (westOfMountain): Port Sarim to Musa Point, across Karamja on foot, Brimhaven to Ardougne. The
// Clock Tower entry takes the same boats (reachStart).
async function crossWest(s: Session, world: World, signal?: AbortSignal, reserve?: ReadonlyMap<number, number>): Promise<Walked> {
    if (countItems(s.sdk.getState()?.inventory ?? [], COINS) < BOAT_FARES) {
        return { ok: false, reason: 'precondition', detail: `missing 995:${BOAT_FARES} for safe boat route` };
    }
    // Use the normal surface corridor fallback to Port Sarim when the planner times out.
    const walk = async (to: Tile): Promise<Walked> =>
        signal?.aborted ? STOPPED : to.x === 3028 && to.z === 3216 && to.level === 0
            ? walkFarLegs(s, world, to, 150, signal, undefined, reserve)
            : goToReserved(s, world, to, { legTimeoutTicks: 150, planBudgetMs: SWEEP_PLAN_BUDGET_MS, signal }, reserve);
    const corridor = async (points: readonly Pt[]): Promise<Walked> => {
        if (signal?.aborted) return STOPPED;
        const r = await walkCorridor(await sessionWalker(s), points, (d, pts) => walkPath(d, pts, { signal }));
        return r.ok ? { ok: true } : { ok: false, reason: 'corridor', detail: `corridor walk failed to ${points[points.length - 1]!.join(',')} at ${JSON.stringify(r.at)}` };
    };
    const sail = async (id: string): Promise<Walked> => {
        const t = loadTravel().find((t) => t.id === id);
        if (!t?.from) return { ok: false, reason: 'precondition', detail: `safe boat route unavailable: ${id}` };
        const q = s.sdk.getState()?.player;
        if (!q || q.level !== t.from.level || Math.max(Math.abs(q.worldX - t.from.x), Math.abs(q.worldZ - t.from.z)) > 8) {
            const w = await walk(t.from);
            if (!w.ok) return w;
        }
        const r = await walkRoute(s, [{ kind: 'travel', travel: t, at: t.from, to: t.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 150 });
        if (!r.ok) return { ok: false, reason: r.reason, detail: `safe boat route failed: ${r.detail}` };
        console.log(`QUEST_SWEEP_BOAT ${JSON.stringify({ id, coins: t.coins })}`);
        return { ok: true };
    };
    for (const leg of [
        () => sail('npc:captain_tobias:karamja-musa-point@3028,3216'),
        () => corridor([...KARAMJA].reverse().concat([[2772, 3231, 2]])),
        () => sail('npc:customs_officer:ardougne@2772,3231'),
    ]) {
        const r = await leg();
        if (!r.ok) return r;
    }
    return { ok: true };
}

export function needsJungleBoat(quest: string | undefined, here: Tile, goal: Tile): boolean {
    return jungleFare(quest, here, goal) > 0;
}

/** A teleport that the pack pays now and that lands within 120 tiles of `start`. */
export const packSpellNear = (acct: Account, start: Tile): boolean => loadTravel().some(t => t.run?.how === 'spell'
    && t.to.level === start.level && cheb(t.to, start) <= 120 && travelAllowed(t, acct));

export async function reachStart(
    s: Session,
    world: World,
    start: Tile,
    quest?: string,
    walker = () => sessionWalker(s),
    route = walkRoute,
    acct = (): Pick<Account, 'skills'> => accountOf(s),
    reserve?: ReadonlyMap<number, number>,
) {
    const p = s.sdk.getState()?.player;
    // The north maze wall is within walk tolerance of Bolren. Enter from the south via the loose railing.
    if (quest === 'tree' && p?.level === 0 && start.x === 2542 && start.z === 3171 && !(await sameArea(atTile(s), start))) {
        const deps = await walker();
        const entry = { x: 2515, z: 3160, level: 0 };
        const walk = await walkPath(deps, [{ ...entry, tol: 0 }]);
        if (!walk.ok || cheb(atTile(s), entry) !== 0) throw Error(`Tree maze approach failed: ${walk.detail ?? 'railing out of reach'}`);
        const rail = s.sdk.getState()?.nearbyLocs?.find(l => l.id === 2186 && l.x === 2515 && l.z === 3161);
        if (!rail) throw Error('Tree maze loose railing unobserved');
        await s.bot.interactLoc(rail, 1);
        if (!(await waitUntil(s, () => cheb(atTile(s), { ...entry, z: 3161 }) === 0, { timeoutTicks: 6 }))) throw Error('Tree maze landing unobserved');
        const inside = await walkPath(deps, [{ x: 2529, z: 3165, tol: 3 }, { x: start.x, z: start.z, tol: 3 }]);
        if (!inside.ok || !(await sameArea(atTile(s), start))) throw Error(`Tree village approach failed: ${inside.detail ?? 'outside village'}`);
        return;
    }
    const cure = quest === 'scorpion' ? scorpionCureJourney(atTile(s), { id: 175, count: 1, npcId: 560, tile: start }) : null;
    const cureReturn = quest === 'scorpion' && p?.level === 0 && cheb(atTile(s), JIMINUA) <= 8 && cheb(start, JIMINUA) > 8;
    const totemMainland = quest === 'totem' && p?.level === 0 && p.worldX < 2745 &&
        (p.worldZ >= 3200 || (p.worldX >= 2550 && p.worldX < 2690 && p.worldZ >= 3050));
    const observatoryEast = quest === 'itgronigen' && !!p && start.level === 0 && eastOfPass({ x: p.worldX, z: p.worldZ, level: p.level }, acct());
    const jungleBoat = p ? jungleFare(quest, atTile(s), start) : 0;
    if (jungleBoat || cure || cureReturn || totemMainland || observatoryEast || (quest === 'cog' && p?.level === 0 && p.worldX >= 2950 && p.worldZ < 3500 && start.level === 0
        // The two boats take about 525 ticks from Shantay Pass. The Ardougne Teleport and its walk take about 100.
        && !packSpellNear(accountWithoutReserve(accountOf(s), reserve), start))) {
        const fares = totemMainland ? 90 : cureReturn ? 30 : jungleBoat || 60;
        const label = jungleBoat ? quest : cure || cureReturn ? 'Scorpion antipoison' : totemMainland ? 'Tribal Totem' : observatoryEast ? 'Observatory' : 'Clock Tower';
        if (countItems(s.sdk.getState()?.inventory ?? [], COINS) < fares) throw Error(`missing 995:${fares} for ${label} boat route`);
        const deps = await walker();
        const deadline = s.tick() + (observatoryEast ? 2700 : 1800);
        const near = (point: { x: number; z: number }, tol: number) => {
            const at = deps.pos();
            return !!at && at.level === 0 && Math.max(Math.abs(at.x - point.x), Math.abs(at.z - point.z)) <= tol;
        };
        const corridor = async (points: readonly Pt[], legTicks = 600) => {
            const r = await walkQuestCorridor(
                { tick: () => s.tick(), stop: () => s.sdk.getState()?.player?.isDead === true, near, walk: (points, opts) => walkPath(deps, points, opts) },
                points.map(([x, z, tol]) => ({ x, z, tol })),
                Math.min(deadline, s.tick() + legTicks),
            );
            if (!r.ok) throw Error(`${label} corridor failed: ${r.detail}`);
        };
        const sail = async (id: string) => {
            const t = loadTravel().find((t) => t.id === id);
            if (!t?.from || !near(t.from, 8)) throw Error(`${label} boat approach unobserved: ${id}`);
            if (s.tick() >= deadline) throw Error(`${label} entry deadline`);
            const coins = countItems(s.sdk.getState()?.inventory ?? [], COINS);
            const r = await route(s, [{ kind: 'travel', travel: t, at: t.from, to: t.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 150 });
            const observed = () => near(t.to, 8) && (!(cure || cureReturn || jungleBoat || totemMainland) || countItems(s.sdk.getState()?.inventory ?? [], COINS) === coins - t.coins);
            if (!r.ok || !(await waitUntil(s, observed, { timeoutTicks: 10 }))) {
                throw Error(`${label} boat failed: ${id} ${r.ok ? 'arrival/fare unobserved' : r.detail}`);
            }
            console.log(`QUEST_SWEEP_BOAT ${JSON.stringify({ id, coins: t.coins })}`);
        };
        if (jungleBoat) {
            await corridor([[2679, 3275, 2]]);
            await sail('npc:captain_barnaby:brimhaven@2679,3275');
            await corridor([...JIMINUA_FROM_BRIMHAVEN, [2800, 3064, 3], [start.x, start.z, 3]]);
            return;
        }
        if (cure) {
            if (cure === 'sarim') {
                await corridor([[SARIM_LANDING.x, SARIM_LANDING.z, 2]]);
                await sail('npc:captain_tobias:karamja-musa-point@3028,3216');
                await corridor([...KARAMJA].reverse());
            } else {
                await corridor([[2644, 3293, 2], [2669, 3284, 2], [2679, 3275, 2]]);
                await sail('npc:captain_barnaby:brimhaven@2679,3275');
            }
            await corridor(JIMINUA_FROM_BRIMHAVEN);
            return;
        }
        if (cureReturn) {
            await corridor([...JIMINUA_FROM_BRIMHAVEN].reverse().concat([[2772, 3231, 2]]));
            await sail('npc:customs_officer:ardougne@2772,3231');
            if (start.level !== 0 || !near(start, 8)) await reachStart(s, world, start, undefined, walker, route, acct);
            return;
        }
        if (totemMainland) {
            if (p.worldZ < 3200) await corridor([[2679, 3275, 2]]);
            else await corridor([[2644, 3293, 2], [2669, 3284, 2], [2679, 3275, 2]]);
            await sail('npc:captain_barnaby:brimhaven@2679,3275');
            await corridor([[2774, 3228, 2], [start.x, start.z, 2]]);
            return;
        }
        if (observatoryEast) {
            await corridor([[SARIM_LANDING.x, SARIM_LANDING.z, 2]], 900);
            await sail('npc:captain_tobias:karamja-musa-point@3028,3216');
            await corridor([...KARAMJA].reverse().concat([[2772, 3231, 2]]));
            await sail('npc:customs_officer:ardougne@2772,3231');
            await corridor([...OBSERVATORY_FROM_ARDOUGNE, [start.x, start.z, 2]]);
            return;
        }
        await corridor([...SARIM_NORTH].reverse().concat([[3029, 3217, 2]]));
        await sail('npc:captain_tobias:karamja-musa-point@3028,3216');
        await corridor([...KARAMJA].reverse().concat([[2772, 3231, 2]]));
        await sail('npc:customs_officer:ardougne@2772,3231');
        await corridor([[2669, 3284, 2], [2644, 3293, 2], [2610, 3290, 3], [2580, 3260, 2], [2575, 3250, 0], [start.x, start.z, 2]]);
        return;
    }
    const dwarf = { x: 2820, z: 3487, level: 0 };
    if (quest === 'fishingcompo' && start.level === 0 && cheb(start, dwarf) <= 8) {
        if (p?.level !== 0) throw Error('Fishing Contest west dwarf approach requires ground entry');
        const deps = await walker();
        const goal = { x: dwarf.x, z: dwarf.z, tol: 2 };
        const near = (t: { x: number; z: number }, tol: number) => {
            const at = deps.pos();
            return !!at && at.level === 0 && Math.max(Math.abs(at.x - t.x), Math.abs(at.z - t.z)) <= tol;
        };
        const r = await walkQuestCorridor(
            { tick: () => s.tick(), stop: () => s.sdk.getState()?.player?.isDead === true, near, walk: (points, options) => walkPath(deps, points, options) },
            [goal],
            s.tick() + 600,
        );
        if (!r.ok) throw Error(`Fishing Contest west dwarf approach failed: ${r.detail}`);
        const observed = () =>
            near(goal, 3) &&
            (s.sdk.getState()?.nearbyNpcs ?? []).some(
                (n) => n.id === 232 && /^mountain dwarf$/i.test(n.name) && Math.max(Math.abs(n.x - goal.x), Math.abs(n.z - goal.z)) <= 4,
            );
        if (!(await waitUntil(s, observed, { timeoutTicks: 10 }))) throw Error('Fishing Contest west dwarf unobserved');
        console.log(`QUEST_SWEEP_DWARF ${JSON.stringify({ at: deps.pos(), observed: true })}`);
        return;
    }
    if (quest === 'horror' && start.z >= 3620 && (!p || p.level !== 0 || p.worldX > 2520 || p.worldZ < 3620)) {
        await crossBasaltRocks(s, world, start, reserve);
        return;
    }
    if (quest === 'trolllove' && start.z > 9000 && (!p || p.worldZ < 9000)) {
        const deps = await walker();
        const st = () => s.sdk.getState() as any;
        const pos = () => st()?.player as { worldX: number; worldZ: number; level: number } | undefined;
        const corridor = async (points: readonly Pt[], legTicks = 600) => {
            const r = await walkQuestCorridor(
                {
                    tick: () => s.tick(),
                    stop: () => st()?.player?.isDead === true,
                    near: (pt, tol) => {
                        const q = pos();
                        return !!q && Math.max(Math.abs(q.worldX - pt.x), Math.abs(q.worldZ - pt.z)) <= tol;
                    },
                    walk: (pts, opts) => walkPath(deps, pts, opts),
                },
                points.map(([x, z, tol]) => ({ x, z, tol })),
                s.tick() + legTicks,
            );
            if (!r.ok) throw Error(`Troll Romance stronghold corridor failed: ${r.detail}`);
        };
        const useLoc = async (label: string, id: number, x: number, z: number, done: () => boolean) => {
            for (let i = 0; i < 6 && !done(); i++) {
                const loc = (st()?.nearbyLocs ?? []).find((l: any) => l.id === id && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1)
                    ?? (st()?.nearbyLocs ?? []).find((l: any) => Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
                if (loc) await s.bot.interactLoc(loc, 1);
                if (await waitUntil(s, done, { timeoutTicks: 15 })) return;
            }
            if (!done()) throw Error(`Troll Romance stronghold step failed: ${label}`);
        };
        const acctNow = accountOf(s);
        const eadgarDone = questFlags(s.client)?.find((f) => f.name === "Eadgar's Ruse")?.state === 'complete';
        const inv = (st()?.inventory ?? []) as Item[];
        const wornIds = (s.sdk.getEquipment?.() ?? []).map((e: { id: number }) => e.id);
        const onTrollheim = (q: { worldX: number; worldZ: number; level: number } | undefined) =>
            !!q && q.level === 0 && q.worldX >= 2835 && q.worldX <= 2905 && q.worldZ >= 3665 && q.worldZ <= 3705;
        if (onTrollheim(pos()) || canCastTrollheimTeleport(acctNow, inv, wornIds, reserve, eadgarDone)) {
            if (!onTrollheim(pos())) {
                const comp = componentId('magic:trollheim_teleport');
                for (let i = 0; i < 2 && !onTrollheim(pos()); i++) {
                    await waitUntil(s, () => !st()?.player?.delayed, { timeoutTicks: 6 });
                    await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' });
                    await waitUntil(s, () => onTrollheim(pos()) && !st()?.player?.delayed, { timeoutTicks: 12 });
                }
            }
            if (onTrollheim(pos())) {
                await corridor([[2841, 3689, 1]]);
                await useLoc('stronghold door', 3771, 2839, 3689, () => (pos()?.worldZ ?? 0) > 10000 && pos()?.level === 2);
                await corridor([[2843, 10107, 1]]);
                await useLoc('l2 stairs', 3789, 2843, 10108, () => pos()?.level === 1);
                await corridor([[start.x, start.z, 2]]);
                return;
            }
        }
        const w = await walkFar(s, world, { x: 2880, z: 3593, level: 0 }, 150, { reserve });
        if (!w.ok) throw Error(`Troll Romance approach failed: ${w.reason} ${w.detail}`);
        const canPray = (acctNow.baseSkills?.prayer ?? acctNow.skills.prayer ?? 1) >= 40 && (st()?.prayers?.prayerPoints ?? 0) > 0;
        const scope = canPray && process.env.PRAYER_GUARD !== '0' ? protectSessionPrayer(s.sdk, 13, 'steady') : null;
        try {
            if (scope) await waitUntil(s, () => st()?.prayers?.activePrayers?.[13] === true, { timeoutTicks: 8 });
            await useLoc('death rocks up', 3723, 2880, 3594, () => (pos()?.worldZ ?? 0) >= 3596);
            await corridor([[2856, 3611, 0]]);
            await useLoc('troll rocks', 3748, 2856, 3612, () => (pos()?.worldZ ?? 0) >= 3613);
        } finally {
            scope?.release();
        }
        await corridor([[2833, 3627, 0]]);
        await useLoc('back rocks', 3748, 2833, 3628, () => (pos()?.worldZ ?? 0) >= 3629);
        await corridor([[2827, 3646, 1]]);
        await useLoc('secret door', 3762, 2827, 3647, () => (pos()?.worldZ ?? 0) > 10000);
        await corridor([[2852, 10105, 1]]);
        await useLoc('l0 stairs', 3788, 2852, 10106, () => pos()?.level === 1);
        await corridor([[2848, 10107, 0]]);
        await useLoc('prison door', 3780, 2848, 10107, () => (pos()?.worldX ?? 9999) < 2848);
        await corridor([[start.x, start.z, 2]]);
        return;
    }
    if (quest === 'biohazard' && inElenaHouse(start) && !(p && inElenaHouse({ x: p.worldX, z: p.worldZ, level: p.level }))) {
        const e = await enterElenaHouse(s, {
            approach: async (to) => {
                const w = await walkFar(s, world, to, 150, { reserve });
                if (!w.ok) return w;
                return walkPath(await walker(), [{ x: to.x, z: to.z, tol: 0 }], { maxTicks: 40 });
            },
        });
        if (!e.ok) throw Error(e.detail);
        return;
    }
    if (isMorytaniaTile(start)) {
        const m = await enterMorytania(s, world, start, reserve);
        if (!m.ok) throw Error(m.detail);
        return;
    }
    // The upstairs landing is within arrival tolerance but outside Lathas's locked room.
    if (start.level === 1 && start.x === 2577 && start.z === 3292) {
        const landing = { x: 2574, z: 3293, level: 1 };
        const inside = () => atTile(s).level === 1 && cheb(atTile(s), start) <= 1;
        if (inside()) return;
        if (p?.level !== 1 || cheb(atTile(s), landing) > 4) {
            const approach = await walkFar(s, world, landing, 150, { reserve });
            if (!approach.ok) throw Error(`Lathas landing failed: ${approach.detail}`);
        }
        if (atTile(s).level !== 1) throw Error('Lathas landing unobserved');
        const shut = () => s.sdk.getState()?.nearbyLocs?.find(l => l.id === 1536 && l.x === 2575 && l.z === 3293);
        const door = shut();
        if (door) {
            await s.bot.openDoor(door);
            if (!await waitUntil(s, () => !shut(), { timeoutTicks: 6 })) throw Error('Lathas door still shut');
        }
        await s.direct({ type: 'walkTo', x: start.x, z: start.z, running: true, reason: 'SDK' });
        if (!await waitUntil(s, inside, { timeoutTicks: 8 })) throw Error('Lathas room entry unobserved');
        return;
    }
    // Dimintheis's estate (3280,3403) sits behind Varrock's east teleport gate (guidorgatelclosed 2050 at 3264,3405,
    // area_varrock/scripts/east_gate.rs2). When staging from outside the estate (e.g. Varrock East Bank 3252,3420),
    // walk to the gate west tile (3263,3405), op 1 to teleport across to x >= 3264, wait for p_delay(0), then walk in.
    if (quest === 'crest' && inDimintheisEstate(start) && !(p && inDimintheisEstate({ x: p.worldX, z: p.worldZ, level: p.level }))) {
        const westTile = { x: VARROCK_EAST_GATE.x - 1, z: VARROCK_EAST_GATE.z, level: 0 } as const;
        const w = await walkFar(s, world, westTile, 150, { reserve });
        if (!w.ok) throw Error(`Varrock east gate approach failed: ${w.reason} ${w.detail}`);
        const deps = await walker();
        if (atTile(s).x !== westTile.x || atTile(s).z !== westTile.z) {
            await walkPath(deps, [{ x: westTile.x, z: westTile.z, tol: 0 }], { maxTicks: 20 });
        }
        for (let i = 0; i < 6 && atTile(s).x < VARROCK_EAST_GATE.x; i++) {
            const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(
                (l: any) => l.id === VARROCK_EAST_GATE.id && l.x === VARROCK_EAST_GATE.x && l.z === VARROCK_EAST_GATE.z,
            );
            if (loc) await s.bot.interactLoc(loc, 1);
            else await s.direct({ type: 'interactLoc', locId: VARROCK_EAST_GATE.id, x: VARROCK_EAST_GATE.x, z: VARROCK_EAST_GATE.z, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => atTile(s).x >= VARROCK_EAST_GATE.x, { timeoutTicks: 8 });
        }
        if (atTile(s).x < VARROCK_EAST_GATE.x) throw Error('Varrock east gate did not open for crest start');
        // east_gate.rs2:49 runs p_delay(0) after p_teleport; wait 1 tick so the follow-up walkTo is not refused.
        await waitTicks(s, 1);
        const r = await walkPath(deps, [{ x: start.x, z: start.z, tol: 2 }], { maxTicks: 60 });
        if (!r.ok) throw Error(`Dimintheis approach failed: ${r.detail}`);
        return;
    }
    const r = await walkFar(s, world, start, 150, { reserve });
    if (!r.ok) throw Error(`start walk failed to ${JSON.stringify(start)}: ${r.reason} ${r.detail}`);
}

export const VARROCK_EAST_GATE = { id: 2050, x: 3264, z: 3405 } as const;

export function inDimintheisEstate(t: { x: number; z: number; level: number }): boolean {
    return t.level === 0 && t.x >= VARROCK_EAST_GATE.x && t.x <= 3285 && t.z >= 3394 && t.z <= 3407;
}

export type HauntedMineArea = 'lift' | 'cartEnd' | 'fungus' | 'north' | 'southLane' | 'upper' | 'southLevel' | 'area1' | 'area2' | 'ledge' | 'landing';
/**
 * The part of the Haunted Mine that holds a tile. No part joins another on foot (the map in quest-hauntedmine.ts), and
 * three parts share the square of the lift. Undefined on the flooded, boss and dark levels and outside the mine.
 */
export function hauntedMineArea({ x, z, level = 0 }: { x: number; z: number; level?: number }): HauntedMineArea | undefined {
    const inside = (x0: number, x1: number, z0: number, z1: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
    if (level !== 0) return undefined;
    if (inside(2752, 2815, 4480, 4543)) {
        if (x < 2785 && z >= 4533) return 'cartEnd';
        return x < 2790 || (x < 2798 && z <= 4522) ? 'fungus' : 'lift';
    }
    if (inside(2688, 2751, 4480, 4543)) return z <= 4518 && (x >= 2725 || z <= 4491 || (x >= 2711 && x <= 2720 && z <= 4495)) ? 'southLane' : 'north';
    if (inside(2752, 2815, 4544, 4607)) return x >= 2778 && z <= 4576 ? 'southLevel' : 'upper';
    if (inside(3400, 3439, 9606, 9655)) return z <= 9626 ? 'area2' : 'area1';
    if (inside(3422, 3434, 3223, 3262) || inside(3424, 3430, 3221, 3222)) return 'ledge';
    return inside(3441, 3444, 3231, 3237) ? 'landing' : undefined;
}
/**
 * The scripted step out of each part that has one way back. The parts of the lift side have their own steps, and the
 * upper level has two ways out (exitMorytaniaPocketsToSurface).
 */
export const HAUNTED_MINE_WAY_OUT: Partial<Record<HauntedMineArea, { stand: { x: number; z: number; tol: number }; loc: { id: number; x: number; z: number }; to?: HauntedMineArea }>> = {
    cartEnd: { stand: { x: 2774, z: 4539, tol: 1 }, loc: { id: 4968, x: 2774, z: 4540 }, to: 'north' },
    fungus: { stand: { x: 2789, z: 4487, tol: 1 }, loc: { id: 4968, x: 2789, z: 4486 }, to: 'southLane' },
    southLane: { stand: { x: 2734, z: 4504, tol: 1 }, loc: { id: 4970, x: 2734, z: 4503 }, to: 'southLevel' },
    southLevel: { stand: { x: 2782, z: 4570, tol: 1 }, loc: { id: 4966, x: 2782, z: 4569 }, to: 'area2' },
    area2: { stand: { x: 3409, z: 9623, tol: 1 }, loc: { id: 4922, x: 3408, z: 9623 }, to: 'ledge' },
    ledge: { stand: { x: 3430, z: 3232, tol: 1 }, loc: { id: 4914, x: 3430, z: 3233 }, to: 'area1' },
    area1: { stand: { x: 3436, z: 9637, tol: 1 }, loc: { id: 4920, x: 3437, z: 9637 }, to: 'landing' },
    landing: { stand: { x: 3444, z: 3236, tol: 0 }, loc: { id: 4918, x: 3445, z: 3236 } },
};
const mineAreaOf = (p: { worldX: number; worldZ: number; level: number } | null | undefined) =>
    p ? hauntedMineArea({ x: p.worldX, z: p.worldZ, level: p.level }) : undefined;
/** Whether the player is on a level under the mine. The entrance caves, the ledge and the tiles behind the cart are not. */
const onMineLevel = (p: { worldX: number; worldZ: number; level: number } | null | undefined) =>
    !!p && p.level === 0 && p.worldX >= 2680 && p.worldX <= 2830 && p.worldZ >= 4410 && p.worldZ <= 4620;
/** Whether the player is in the Haunted Mine, its entrance caves or behind the cart, where only a scripted step leads out. */
export const inHauntedMineGrid = (p: { worldX: number; worldZ: number; level: number }) => onMineLevel(p) || mineAreaOf(p) !== undefined;
const inNatureGrotto = (p: { worldX: number; worldZ: number; level: number }) =>
    (p.level === 0 || p.level === 1) && p.worldX >= 3430 && p.worldX <= 3455 && p.worldZ >= 9725 && p.worldZ <= 9755;
export const inGrottoIsland = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 3430 && p.worldX <= 3455 && p.worldZ >= 3330 && p.worldZ <= 3350;
const inPaterdomusCellar = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 3398 && p.worldX <= 3445 && p.worldZ >= 9880 && p.worldZ <= 9920;
const inMorytaniaSurface = (p: { worldX: number; worldZ: number; level: number }) =>
    isMorytaniaSurfaceTile({ x: p.worldX, z: p.worldZ, level: p.level }) && mineAreaOf(p) === undefined;
/** Whether the player is east of the Salve (the surface, the Paterdomus cellar, the grotto or the Haunted Mine), where the
 * walker has no link west: the Paterdomus trapdoors are scripted steps (enterMorytania, leaveMorytania). */
export const inMorytania = (p: { worldX: number; worldZ: number; level: number }) =>
    inHauntedMineGrid(p) || inNatureGrotto(p) || inGrottoIsland(p) || inPaterdomusCellar(p) || inMorytaniaSurface(p);
/** Whether the player is on the Morytania surface, where Canifis bank is in walking reach. */
export const onMorytaniaSurface = (p: { worldX: number; worldZ: number; level: number }) => inMorytaniaSurface(p);
export const isMorytaniaTile = (t: Tile) =>
    inMorytaniaSurface({ worldX: t.x, worldZ: t.z, level: t.level }) ||
    inPaterdomusCellar({ worldX: t.x, worldZ: t.z, level: t.level });
/** Whether a walk to `to` crosses the Salve eastward, where the walker has no link and enterMorytania leads. */
export const templeWayEast = (p: { worldX: number; worldZ: number; level: number }, to: Tile, priestPerilDone: boolean): boolean =>
    priestPerilDone && !inMorytania(p) && inMorytaniaSurface({ worldX: to.x, worldZ: to.z, level: to.level });
export const CANIFIS_BANK: Tile = { x: 3512, z: 3480, level: 0 };
/** The trapdoor west of Paterdomus, where enterMorytania leaves the walker's map. */
const PATERDOMUS_WEST: Tile = { x: 3405, z: 3506, level: 0 };
/** The last tile that a rune plan for `to` can route to: the walker has no link over the Salve, so a plan to a tile in
 *  Morytania finds no route and stages no teleport for the trip there. */
export const teleportPlanTile = (to: Tile): Tile => isMorytaniaTile(to) ? PATERDOMUS_WEST : to;

/**
 * Whether a quest sweep starting inside Morytania can stage at Canifis Bank (3512, 3480) instead of crossing the
 * Salve to Varrock East Bank and back. Requires Priest in Peril complete (Canifis Bank access) and a Morytania start
 * tile (druidspirit, mortton, routequest, hauntedmine, fenk).
 */
export function canStageInMorytania(
    pos: { worldX: number; worldZ: number; level: number } | null | undefined,
    start: Tile,
    priestPerilComplete: boolean,
): boolean {
    return priestPerilComplete && !!pos && inMorytania(pos) && isMorytaniaTile(start);
}

/**
 * Which Paterdomus cellar gates sit east of `p` on the path toward Drezel / Holy Barrier.
 * Gate 1 (3405, 9895) separates the north trapdoor room (x <= 3431, z >= 9895) from the south corridor;
 * Gate 2 (3431, 9897) separates the west corridor (x <= 3431) from Drezel's east chamber (x > 3431, z 9886..9898).
 * Standing at Drezel (3440, 9896) is already past both gates (`worldX > 3431`).
 */
export function paterdomusCellarEastGates(p: { worldX: number; worldZ: number }): { gate1: boolean; gate2: boolean } {
    const westOfGate2 = p.worldX <= 3431;
    return { gate1: westOfGate2 && p.worldZ >= 9895, gate2: westOfGate2 };
}

async function morytaniaWalk(
    s: Session,
    points: ReadonlyArray<{ x: number; z: number; tol: number }>,
    legTicks = 600,
): Promise<{ ok: boolean; detail?: string }> {
    const deps = await sessionWalker(s);
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const from = pos();
    const res = await walkQuestCorridor(
        {
            tick: () => s.tick(),
            stop: () => pos()?.isDead === true,
            near: (pt, tol) => {
                const q = pos();
                return !!q && Math.max(Math.abs(q.worldX - pt.x), Math.abs(q.worldZ - pt.z)) <= tol;
            },
            walk: (pts, opts) => walkPath(deps, pts, opts),
        },
        [...points],
        s.tick() + legTicks,
    );
    if (!res.ok) {
        return { ok: false, detail: `Morytania walk failed from ${from?.worldX},${from?.worldZ},${from?.level} to ${JSON.stringify(points)} (at ${pos()?.worldX},${pos()?.worldZ},${pos()?.level}): ${res.detail}` };
    }
    return res;
}

async function morytaniaLocStep(
    s: Session,
    label: string,
    locIds: readonly number[],
    x: number,
    z: number,
    opRe: RegExp,
    done: () => boolean,
    tries = 8,
): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    for (let i = 0; i < tries && !done(); i++) {
        const loc = (st()?.nearbyLocs ?? []).find((l) => locIds.includes(l.id) && Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1)
            ?? (st()?.nearbyLocs ?? []).find((l) => Math.abs(l.x - x) <= 1 && Math.abs(l.z - z) <= 1);
        const op = (loc?.optionsWithIndex ?? []).find((o) => opRe.test(o.text))?.opIndex ?? 1;
        const locId = loc?.id ?? locIds[0];
        if (locId !== undefined) {
            await s.direct({ type: 'interactLoc', locId, x: loc?.x ?? x, z: loc?.z ?? z, optionIndex: op, reason: 'SDK' });
        }
        if (await waitUntil(s, done, { timeoutTicks: 12 })) return { ok: true };
        const dlg = st()?.dialog;
        if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
    }
    return done() ? { ok: true } : { ok: false, detail: `Morytania step failed: ${label}` };
}

/** The choices that make Drezel give Nature Spirit (drezel.rs2:248-332). Until then the guard keeps the Mort Myre gate
 *  shut (quest_druidspirit.rs2:4-16), and Mort'ton and the Haunted Mine are behind it. */
export const NATURE_SPIRIT_START = [/anything else interesting/i, /what is it, i may be able to help/i, /yes, i'll go and look for him/i, /yes, i'm sure/i];

/** Beside Drezel with Nature Spirit not started: start it, about 20 ticks, so a sweep of a quest south of the gate can
 *  come before it. */
async function startNatureSpirit(s: Session): Promise<void> {
    const state = (name: string) => questFlags(s.client)?.find((f) => f.name === name)?.state;
    const open = () => state('Priest in Peril') === 'complete' && state('Nature Spirit') === 'not started';
    if (!open()) return;
    const start = s.tick();
    const near = await morytaniaWalk(s, [{ x: 3440, z: 9895, tol: 2 }]);
    if (!near.ok) return;
    for (let talk = 0; talk < 3 && open(); talk++) {
        await s.bot.talkTo(/^drezel$/i).catch(() => undefined);
        await waitUntil(s, () => s.sdk.getState()?.dialog?.isOpen === true, { timeoutTicks: 6 });
        for (let t = 0; t < 90 && s.sdk.getState()?.dialog?.isOpen; t++) {
            const d = s.sdk.getState()!.dialog;
            if (!d.isWaiting) {
                const pick = (d.options ?? []).find((o) => NATURE_SPIRIT_START.some((re) => re.test(o.text ?? '')));
                await s.sdk.sendClickDialog(pick?.index ?? 0).catch(() => undefined);
            }
            await waitTicks(s, 1);
        }
    }
    console.log(`MORYTANIA_NATURE_START ${JSON.stringify({ state: state('Nature Spirit') ?? null, ticks: s.tick() - start })}`);
}

async function passPaterdomusCellarEast(
    s: Session,
    stopInCellarAt?: Tile,
): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const p0 = pos();
    if (!p0 || !inPaterdomusCellar(p0)) return { ok: true };
    const gates = paterdomusCellarEastGates(p0);
    if (gates.gate1) {
        const w1 = await morytaniaWalk(s, [{ x: 3405, z: 9895, tol: 0 }]);
        if (!w1.ok) return w1;
        const g1 = await morytaniaLocStep(s, 'cellar gate 1 in', [3444], 3405, 9895, /^open$/i, () => (pos()?.worldZ ?? 9999) < 9895);
        if (!g1.ok) return g1;
    }
    if (pos() && paterdomusCellarEastGates(pos()!).gate2) {
        const w2 = await morytaniaWalk(s, [{ x: 3431, z: 9897, tol: 0 }]);
        if (!w2.ok) return w2;
        const g2 = await morytaniaLocStep(s, 'cellar gate 2 in', [3445], 3431, 9897, /^open$/i, () => (pos()?.worldX ?? 0) > 3431);
        if (!g2.ok) return g2;
    }
    if (stopInCellarAt) {
        return morytaniaWalk(s, [{ x: stopInCellarAt.x, z: stopInCellarAt.z, tol: 2 }]);
    }
    await startNatureSpirit(s);
    const wb = await morytaniaWalk(s, [{ x: 3440, z: 9887, tol: 1 }]);
    if (!wb.ok) return wb;
    let bar = await morytaniaLocStep(s, 'holy barrier out', [3443], 3440, 9886, /pass/i, () => (pos()?.worldZ ?? 9999) < 9000, 4);
    if (!bar.ok && pos() && inPaterdomusCellar(pos()!)) {
        const wd = await morytaniaWalk(s, [{ x: 3440, z: 9895, tol: 2 }]);
        if (wd.ok) {
            await s.bot.talkTo(/^drezel$/i).catch(() => undefined);
            for (let t = 0; t < 25; t++) {
                const d = st()?.dialog;
                if (!d?.isOpen) break;
                if (!d.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
                await waitTicks(s, 1);
            }
            const wb2 = await morytaniaWalk(s, [{ x: 3440, z: 9887, tol: 1 }]);
            if (wb2.ok) bar = await morytaniaLocStep(s, 'holy barrier retry', [3443], 3440, 9886, /pass/i, () => (pos()?.worldZ ?? 9999) < 9000);
        }
    }
    return bar;
}

export async function crossMortMyreGateNorth(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const p = pos();
    if (!p || !inMorytaniaSurface(p) || p.worldZ >= 3458) return { ok: true };
    const pts = p.worldZ < 3350 ? [{ x: 3452, z: 3350, tol: 4 }, { x: 3443, z: 3457, tol: 1 }] : [{ x: 3443, z: 3457, tol: 1 }];
    const wg = await morytaniaWalk(s, pts);
    if (!wg.ok) return wg;
    return morytaniaLocStep(s, 'mort myre gate out', [3506, 3507], 3444, 3458, /^open$/i, () => (pos()?.worldZ ?? 0) >= 3458);
}

/**
 * The light stairs out of the Haunted Mine boss level (hauntedmine_darkstairs.rs2:53-55). The east pair stands behind
 * the boss door and lands on 2750,4437, 30 tiles from the lift; the west pair lands on 2691,4437. A run that left the
 * fight for food waits at 2808,4453, and its walk through the boss room to the west pair ended at 2775,4459.
 */
export function hauntedMineLightStairs(x: number): { stand: { x: number; z: number; tol: number }; loc: { x: number; z: number } } {
    return x >= 2799 ? { stand: { x: 2811, z: 4454, tol: 1 }, loc: { x: 2812, z: 4452 } }
        : { stand: { x: 2758, z: 4454, tol: 2 }, loc: { x: 2755, z: 4452 } };
}

/** The dark level behind the dark stairs, where a player without a glowing fungus lands (hauntedmine_darkstairs.rs2): the nearest stairs back. */
export function hauntedMineDarkLevelStairs(x: number, z: number): { x: number; z: number } | undefined {
    if (x < 2688 || x > 2751 || z < 4544 || z > 4607) return undefined;
    return [{ x: 2731, z: 4561 }, { x: 2709, z: 4591 }].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
}

/**
 * The way from a tile of the boss room to its door at 2799,4453. East of the crane the room has no way to the west stairs,
 * so a stop at 2788,4454 left the walk to them at 2775,4459. Undefined outside that part. North of the cart track the way
 * goes round it, as in the fight (quest-hauntedmine.ts exitToCenter).
 */
export function hauntedMineBossDoorPath(x: number, z: number): Array<{ x: number; z: number; tol: number }> | undefined {
    if (x < 2775 || x >= 2799 || z < 4450 || z > 4470) return undefined;
    const north: Array<[number, number]> = z < 4457 ? [] : x >= 2790 ? [[2794, 4457], [2794, 4455]] : [...(z >= 4462 ? [[2780, 4461] as [number, number]] : []), [2781, 4461], [2781, 4457]];
    return [...north, [2791, 4454], [2798, 4453]].map(([px, pz], i) => ({ x: px!, z: pz!, tol: i < north.length ? 0 : 1 }));
}

/** Follows the haunted cart of a one-tile lane: its row, and the direction of its last step. */
function watchMineCart(s: Session, lane: number, from: number, to: number) {
    const cart = { z: 0, dir: 0, seen: -1 };
    const stop = s.onTick(() => {
        for (const n of (s.sdk.getState()?.nearbyNpcs ?? []) as any[]) {
            if (!/^mine cart$/i.test(n.name)) continue;
            const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
            if (nx !== lane || nz < from || nz > to) continue;
            if (cart.seen >= 0 && nz !== cart.z) cart.dir = Math.sign(nz - cart.z);
            cart.z = nz; cart.seen = s.tick();
        }
    });
    return { cart, fresh: () => cart.seen === s.tick(), stop };
}

async function runInMine(s: Session, wx: number, wz: number, ticks: number): Promise<boolean> {
    const pos = () => s.sdk.getState()?.player;
    await s.direct({ type: 'walkTo', x: wx, z: wz, running: true, reason: 'SDK' });
    for (let i = 0; i < ticks; i++) {
        const q = pos();
        if (q && q.worldX === wx && q.worldZ === wz) return true;
        await waitTicks(s, 1);
        if (i % 4 === 3) await s.direct({ type: 'walkTo', x: wx, z: wz, running: true, reason: 'SDK' });
    }
    const q = pos();
    return !!q && q.worldX === wx && q.worldZ === wz;
}

/** The lane of cart 1 from the ladder of the fungus area to the north, by its side step (quest-hauntedmine.ts lane1). */
async function mineLaneNorth(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const past = () => (pos()?.worldX ?? 0) >= 2728 && (pos()?.worldZ ?? 0) >= 4503;
    const { cart, fresh, stop } = watchMineCart(s, 2727, 4489, 4511);
    try {
        for (let a = 0; a < 5 && !past(); a++) {
            const w = await morytaniaWalk(s, [{ x: 2726, z: 4488, tol: 0 }]);
            if (!w.ok) return w;
            if (!await waitUntil(s, () => fresh() && cart.dir === 1 && cart.z >= 4497, { timeoutTicks: 80 })) continue;
            if (await runInMine(s, 2728, 4503, 12)) break;
            console.log(`MORYTANIA_LANE1_RETRY try=${a} at=${pos()?.worldX},${pos()?.worldZ} cart=${cart.z}/${cart.dir}`);
        }
        if (!past()) return { ok: false, detail: `Morytania Haunted Mine lane 1 north failed at ${pos()?.worldX},${pos()?.worldZ}` };
        if ((pos()?.worldX ?? 0) === 2728 && (pos()?.worldZ ?? 0) === 4503) {
            await waitUntil(s, () => fresh() && cart.dir === -1 && cart.z <= 4501, { timeoutTicks: 80 });
            await runInMine(s, 2729, 4510, 10);
        }
        return { ok: true };
    } finally {
        stop();
    }
}

/**
 * Recharge prayer at the altar in the Nature Grotto and come back to the south side of its bridge. The start is on the
 * surface of Mort Myre, the quest Nature Spirit is complete, and the altar gives 2 points above the base level.
 */
export async function rechargeAtNatureGrotto(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const agility = () => s.sdk.getSkill('Agility')?.experience ?? 0;
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    const across = () => !!pos() && inGrottoIsland(pos()!);
    // A failed jump leaves the account in the water south of the bridge, 2 to 7 hitpoints lower.
    for (let i = 0; i < 4 && !across(); i++) {
        const w = await morytaniaWalk(s, [{ x: 3440, z: 3327, tol: 1 }]);
        if (!w.ok) return w;
        const startAgilityXp = agility();
        let landedTick: number | undefined;
        await morytaniaLocStep(s, 'grotto bridge north', [3522], 3440, 3329, /jump/i, () => {
            if (across() && landedTick === undefined) landedTick = s.tick();
            return (!across() && agility() > startAgilityXp)
                || druidBridgeJumpSettled({ across: across(), agilityXp: agility(), startAgilityXp, tick: s.tick(), landedTick });
        }, 1);
    }
    if (!across()) return { ok: false, detail: 'Nature Grotto: the bridge jump failed 4 times' };
    const door = await morytaniaLocStep(s, 'grotto door', [3516], 3440, 3337, /enter|open/i, () => !!pos() && inNatureGrotto(pos()!), 3);
    if (!door.ok) return door;
    const base = s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const altar = await morytaniaLocStep(s, 'grotto altar', [3521], 3441, 9740, /pray/i, () => points() >= base, 3);
    const out = await exitMorytaniaPocketsToSurface(s);
    return altar.ok ? out : altar;
}

/**
 * Exit scripted Morytania pockets (Haunted Mine, Nature Grotto level 0/1, Grotto Island) to the Morytania surface.
 * No-op when already on the Morytania surface, in the Paterdomus cellar, or outside Morytania.
 */
export async function exitMorytaniaPocketsToSurface(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const p0 = pos();
    if (!p0) return { ok: true };
    if (inHauntedMineGrid(p0)) {
        // These steps bound one side of a level only, so they are for the levels under the mine.
        if (onMineLevel(p0)) {
            if ((pos()?.worldX ?? 0) >= 2772 && (pos()?.worldZ ?? 9999) < 4450) {
                const w = await morytaniaWalk(s, [{ x: 2772, z: 4449, tol: 1 }]);
                if (!w.ok) return w;
                const d = await morytaniaLocStep(s, 'haunted mine reward door out', [4964, 4963], 2772, 4450, /^open$/i, () => (pos()?.worldZ ?? 0) >= 4450);
                if (!d.ok) return d;
            }
            const dark = hauntedMineDarkLevelStairs(pos()?.worldX ?? 0, pos()?.worldZ ?? 0);
            if (dark) {
                const w = await morytaniaWalk(s, [{ ...dark, tol: 2 }]);
                if (!w.ok) return w;
                const d = await morytaniaLocStep(s, 'haunted mine dark stairs out', [4972], dark.x, dark.z, /./, () => (pos()?.worldZ ?? 9999) <= 4470);
                if (!d.ok) return d;
            }
            const toDoor = hauntedMineBossDoorPath(pos()?.worldX ?? 0, pos()?.worldZ ?? 0);
            if (toDoor) {
                const w = await morytaniaWalk(s, toDoor);
                if (!w.ok) return w;
                const d = await morytaniaLocStep(s, 'haunted mine boss door out', [4962], 2799, 4453, /^open$/i, () => (pos()?.worldX ?? 0) >= 2799);
                if (!d.ok) return d;
            }
            if ((pos()?.worldX ?? 0) >= 2751 && (pos()?.worldZ ?? 9999) <= 4470) {
                const { stand, loc } = hauntedMineLightStairs(pos()!.worldX);
                const w = await morytaniaWalk(s, [stand]);
                if (!w.ok) return w;
                const s1 = await morytaniaLocStep(s, 'haunted mine light stairs', [4973], loc.x, loc.z, /./, () => (pos()?.worldX ?? 9999) <= 2750 && (pos()?.worldZ ?? 9999) <= 4470);
                if (!s1.ok) return s1;
            }
            if ((pos()?.worldX ?? 9999) <= 2750 && (pos()?.worldZ ?? 9999) <= 4470) {
                const w = await morytaniaWalk(s, [{ x: 2725, z: 4453, tol: 2 }]);
                if (!w.ok) return w;
                const s2 = await morytaniaLocStep(s, 'haunted mine lift_flooded', [4942], 2726, 4456, /./, () => (pos()?.worldX ?? 0) >= 2785 && (pos()?.worldZ ?? 0) >= 4480);
                if (!s2.ok) return s2;
            }
        }
        // One step at a time along the parts that have one way back.
        const wayBack = async (parts: readonly HauntedMineArea[]): Promise<{ ok: boolean; detail?: string }> => {
            for (const part of parts) {
                if (mineAreaOf(pos()) !== part) continue;
                if (part === 'southLane') {
                    const lane = await mineLaneNorth(s);
                    if (!lane.ok) return lane;
                }
                const { stand, loc, to } = HAUNTED_MINE_WAY_OUT[part]!;
                const w = await morytaniaWalk(s, [stand]);
                if (!w.ok) return w;
                const step = await morytaniaLocStep(s, `haunted mine ${part} out`, [loc.id], loc.x, loc.z, /./, () => !!pos() && mineAreaOf(pos()) === to);
                if (!step.ok) return step;
            }
            return { ok: true };
        };
        const ended = await wayBack(['cartEnd']);
        if (!ended.ok) return ended;
        if (mineAreaOf(pos()) === 'lift') {
            const w = await morytaniaWalk(s, [{ x: 2796, z: 4530, tol: 2 }]);
            if (!w.ok) return w;
            const s3 = await morytaniaLocStep(s, 'haunted mine wB', [4968], 2796, 4529, /./, () => mineAreaOf(pos()) === 'north');
            if (!s3.ok) return s3;
        }
        if (mineAreaOf(pos()) === 'north') {
            if ((pos()?.worldZ ?? 0) <= 4531) {
                const { cart, fresh, stop } = watchMineCart(s, 2739, 4526, 4533);
                let crossed = false;
                try {
                    for (let a = 0; a < 5 && !crossed; a++) {
                        if ((pos()?.worldZ ?? 0) < 4532) {
                            const w0 = await morytaniaWalk(s, [{ x: 2737, z: 4526, tol: 1 }]);
                            if (!w0.ok) return w0;
                            if (!await runInMine(s, 2738, 4529, 8)) continue;
                            if (!await waitUntil(s, () => fresh() && cart.dir === -1 && cart.z === 4529, { timeoutTicks: 80 })) continue;
                            await runInMine(s, 2740, 4531, 8);
                        }
                        crossed = (await runInMine(s, 2740, 4532, 8)) || (pos()?.worldZ ?? 0) >= 4532;
                        if (!crossed) console.log(`MORYTANIA_LANE4_RETRY try=${a} at=${pos()?.worldX},${pos()?.worldZ} cart=${cart.z}/${cart.dir}`);
                    }
                } finally {
                    stop();
                }
                if (!crossed) return { ok: false, detail: `Morytania Haunted Mine lane4 north failed at ${pos()?.worldX},${pos()?.worldZ}` };
            }
            const w = await morytaniaWalk(s, [{ x: 2733, z: 4536, tol: 2 }]);
            if (!w.ok) return w;
            const s4 = await morytaniaLocStep(s, 'haunted mine neN', [4970], 2733, 4535, /./, () => (pos()?.worldX ?? 0) >= 2760 && (pos()?.worldZ ?? 0) >= 4560);
            if (!s4.ok) return s4;
        }
        // The large doors at 2794,4594 on the way to the main exit open from the east only to a holder of the reward key
        // (4077, hauntedmine_crystals.rs2:7-18). Without it the way out is the way in: the ladder to area 1, the crawl
        // hole and the cart on the path. The crawl turns a glowing fungus to dust (hauntedmine_fungus.rs2:38-46).
        if (mineAreaOf(pos()) === 'upper' && !(st()?.inventory ?? []).some((i: { id: number }) => i.id === 4077)) {
            const w = await morytaniaWalk(s, [{ x: 2774, z: 4577, tol: 1 }]);
            if (!w.ok) return w;
            const l1 = await morytaniaLocStep(s, 'haunted mine ladder to area 1', [4966], 2773, 4577, /./, () => (pos()?.worldZ ?? 0) > 9000);
            if (!l1.ok) return l1;
        }
        const out = await wayBack(['fungus', 'southLane', 'southLevel', 'area2', 'ledge', 'area1', 'landing']);
        if (!out.ok) return out;
        if (onMineLevel(pos())) {
            const w = await morytaniaWalk(s, [{ x: 2792, z: 4592, tol: 2 }]);
            if (!w.ok) return w;
            const s5 = await morytaniaLocStep(s, 'haunted mine main exit', [4923], 2790, 4589, /./, () => (pos()?.worldZ ?? 9999) < 4000);
            if (!s5.ok) return s5;
        }
    }
    if (pos() && inNatureGrotto(pos()!)) {
        const w = await morytaniaWalk(s, [{ x: 3442, z: 9734, tol: 1 }]);
        if (!w.ok) return w;
        const g = await morytaniaLocStep(s, 'grotto exit', [3525, 3526], 3442, 9733, /^exit$/i, () => (pos()?.worldZ ?? 9999) < 9000);
        if (!g.ok) return g;
    }
    if (pos() && inGrottoIsland(pos()!)) {
        const w = await morytaniaWalk(s, [{ x: 3440, z: 3332, tol: 0 }]);
        if (!w.ok) return w;
        const startAgilityXp = s.sdk.getSkill('Agility')?.experience ?? 0;
        let landedTick: number | undefined;
        const b = await morytaniaLocStep(s, 'grotto bridge south', [3522], 3440, 3331, /jump/i, () => {
            const across = (pos()?.worldZ ?? 9999) <= 3329;
            if (across && landedTick === undefined) landedTick = s.tick();
            return druidBridgeJumpSettled({
                across,
                agilityXp: s.sdk.getSkill('Agility')?.experience ?? startAgilityXp,
                startAgilityXp,
                tick: s.tick(),
                landedTick,
            });
        });
        if (!b.ok) return b;
    }
    return { ok: true };
}

/**
 * Walk from any Morytania region (Haunted Mine, Nature Grotto, Grotto Island, Paterdomus Cellar, Mort Myre Swamp, or
 * Canifis surface) to Canifis Bank (3512, 3480) without leaving Morytania across the Salve.
 */
export async function reachCanifisBank(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const pos = () => s.sdk.getState()?.player;
    const p0 = pos();
    if (!p0 || !inMorytania(p0)) return { ok: false, detail: 'reachCanifisBank requires Morytania position' };
    const surfaced = await exitMorytaniaPocketsToSurface(s);
    if (!surfaced.ok) return surfaced;
    if (pos() && inPaterdomusCellar(pos()!)) {
        const bar = await passPaterdomusCellarEast(s);
        if (!bar.ok) return bar;
    }
    const pSurf = pos();
    if (!pSurf || !inMorytaniaSurface(pSurf)) return { ok: false, detail: 'Morytania surface unobserved before Canifis Bank' };
    if (pSurf.worldZ < 3458) {
        const gate = await crossMortMyreGateNorth(s);
        if (!gate.ok) return gate;
    }
    return morytaniaWalk(s, [{ x: CANIFIS_BANK.x, z: CANIFIS_BANK.z, tol: 1 }]);
}

async function enterMorytania(
    s: Session,
    world: World,
    start: Tile,
    reserve?: ReadonlyMap<number, number>,
): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const cur = pos();
    if (!cur) return { ok: false, detail: 'Morytania entry missing player state' };
    const startInCellar = inPaterdomusCellar({ worldX: start.x, worldZ: start.z, level: start.level });
    if (inMorytaniaSurface(cur) && startInCellar) {
        if (cur.worldZ < 3458) {
            const gate = await crossMortMyreGateNorth(s);
            if (!gate.ok) return gate;
        }
        const wt = await morytaniaWalk(s, [{ x: 3423, z: 3485, tol: 1 }]);
        if (!wt.ok) return wt;
        if (!await descendTrapdoor(s, eastTrapdoor, () => !!pos() && inPaterdomusCellar(pos()!), 8))
            return { ok: false, detail: 'Morytania step failed: east trapdoor down' };
    } else if (!inPaterdomusCellar(cur) && !inMorytaniaSurface(cur)) {
        const w = await walkFar(s, world, PATERDOMUS_WEST, 150, { reserve });
        if (!w.ok) return { ok: false, detail: `Morytania Paterdomus approach failed: ${w.reason} ${w.detail}` };
        if (!await descendTrapdoor(s, northTrapdoor, () => !!pos() && inPaterdomusCellar(pos()!), 8))
            return { ok: false, detail: 'Morytania step failed: north trapdoor down' };
    }
    if (pos() && inPaterdomusCellar(pos()!)) {
        const cellar = await passPaterdomusCellarEast(s, startInCellar ? start : undefined);
        if (!cellar.ok || startInCellar) return cellar;
    }
    const pSurf = pos();
    if (!pSurf || !inMorytaniaSurface(pSurf)) return { ok: false, detail: 'Morytania surface unobserved after barrier' };
    if (start.z < 3458 && pSurf.worldZ >= 3458) {
        const wg = await morytaniaWalk(s, [{ x: 3443, z: 3459, tol: 1 }]);
        if (!wg.ok) return wg;
        const gate = await morytaniaLocStep(s, 'mort myre gate south', [3506, 3507], 3444, 3458, /^open$/i, () => (pos()?.worldZ ?? 9999) <= 3457);
        if (!gate.ok) return gate;
    } else if (start.z >= 3458 && pSurf.worldZ < 3458) {
        const gate = await crossMortMyreGateNorth(s);
        if (!gate.ok) return gate;
    }
    const curSurf = pos();
    const pts = (curSurf && Math.max(Math.abs(curSurf.worldX - start.x), Math.abs(curSurf.worldZ - start.z)) > 80 && start.z < 3350 && curSurf.worldZ > 3380)
        ? [{ x: 3452, z: 3350, tol: 4 }, { x: start.x, z: start.z, tol: 2 }]
        : [{ x: start.x, z: start.z, tol: 2 }];
    return morytaniaWalk(s, pts);
}

export async function leaveMorytania(s: Session): Promise<{ ok: boolean; detail?: string }> {
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const p0 = pos();
    if (!p0 || !inMorytania(p0)) {
        return { ok: true };
    }
    const surfaced = await exitMorytaniaPocketsToSurface(s);
    if (!surfaced.ok) return surfaced;
    if (pos() && inMorytaniaSurface(pos()!)) {
        if ((pos()?.worldZ ?? 0) < 3458) {
            const gate = await crossMortMyreGateNorth(s);
            if (!gate.ok) return gate;
        }
        const wt = await morytaniaWalk(s, [{ x: 3423, z: 3485, tol: 1 }]);
        if (!wt.ok) return wt;
        if (!await descendTrapdoor(s, eastTrapdoor, () => !!pos() && inPaterdomusCellar(pos()!), 8))
            return { ok: false, detail: 'Morytania step failed: pipe east trapdoor' };
    }
    if (pos() && inPaterdomusCellar(pos()!)) {
        if ((pos()?.worldX ?? 0) > 3431) {
            const w2 = await morytaniaWalk(s, [{ x: 3432, z: 9897, tol: 0 }]);
            if (!w2.ok) return w2;
            const g2 = await morytaniaLocStep(s, 'cellar gate 2 out', [3445], 3431, 9897, /^open$/i, () => (pos()?.worldX ?? 9999) <= 3431);
            if (!g2.ok) return g2;
        }
        if ((pos()?.worldZ ?? 9999) < 9895) {
            const w1 = await morytaniaWalk(s, [{ x: 3405, z: 9894, tol: 0 }]);
            if (!w1.ok) return w1;
            const g1 = await morytaniaLocStep(s, 'cellar gate 1 out', [3444], 3405, 9895, /^open$/i, () => (pos()?.worldZ ?? 0) >= 9895);
            if (!g1.ok) return g1;
        }
        const wl = await morytaniaWalk(s, [{ x: 3405, z: 9906, tol: 1 }]);
        if (!wl.ok) return wl;
        const up = await morytaniaLocStep(s, 'cellar ladder up', [1755], 3405, 9907, /climb-up/i, () => (pos()?.worldZ ?? 9999) < 9000);
        if (!up.ok) return up;
    }
    return { ok: true };
}

export async function enterMagicGuild(
    s: Session,
    world: World,
    door: Tile,
    walk: (s: Session, world: World, to: Tile, legTimeoutTicks?: number, opts?: { reserve?: ReadonlyMap<number, number> }) => Promise<Walked> = walkFar,
    reserve?: ReadonlyMap<number, number>,
): Promise<Walked> {
    const w = await walk(s, world, door, 100, reserve ? { reserve } : undefined);
    if (!w.ok) return w;
    const inside = () => inMagicGuild(atTile(s)) && atTile(s).level === 0;
    // The walker treats the guild doors as passable, so its walk can cross them and stop inside.
    if (inside()) return { ok: true };
    const shut = () =>
        (s.sdk.getState()?.nearbyLocs ?? []).filter(
            (l) => (MAGIC_GUILD.locs as readonly number[]).includes(l.id) && Math.abs(l.x - door.x) <= 1 && Math.abs(l.z - door.z) <= 1,
        )[0];
    // An opened double door is an unnamed loc for 3 ticks (doubledoors.rs2 open_double_doors_left2), so wait for it to shut.
    await waitUntil(s, () => !!shut() || inside(), { timeoutTicks: 5 });
    if (inside()) return { ok: true };
    const loc = shut();
    if (!loc) return { ok: false, reason: 'transition', detail: `Magic Guild door unobserved at ${door.x},${door.z}` };
    await s.bot.openDoor(loc);
    if (!(await waitUntil(s, () => inMagicGuild(atTile(s)) && atTile(s).level === 0, { timeoutTicks: 10 }))) {
        return { ok: false, reason: 'transition', detail: `Magic Guild door at ${door.x},${door.z} left the bot at ${atTile(s).x},${atTile(s).z},${atTile(s).level}` };
    }
    return { ok: true };
}

// Shared rune shops restock Death (150t) and Nature/Law/Blood (300t) slower than the 110t restock wait. An empty last
// seller of one of these ends the buy with wait_offline=<restock>: the runner waits logged out and reruns the step.
const SLOW_RESTOCK_RUNES = new Map([[560, 150], [561, 300], [563, 300], [565, 300]]);

// The restock waits a buy spends with the shop open at the last seller in reach. Practice waits for every unit. A live
// stage waits logged out (wait_offline), because a logged-out tick costs no board, unless the restock comes sooner than
// a relog pays back (relog-cost.ts relogBeatsWait). The engine restocks a shelf on the world ticks that are multiples of
// its restock interval (World.ts: tick % stockrate === 0), and a client does not see the world tick, so the restock
// after an empty read comes on average (restockTicks + 1) / 2 ticks later; after a restock that another buyer took, the
// next one comes restockTicks later. A wait with the shop open sends a buy each tick and takes the unit on the tick after
// its restock, before a bot that buys when it sees the unit (core/src/shop-stock-wait.ts). Live HaggisIron
// plan-16-dig-site stood 111 and 199 ticks at Jatix's empty vial shelf (100 ticks a vial) and bought none; live IronKilt
// plan-50 stood 111 ticks at the Ardougne gem stall's ruby (60,000 ticks a ruby).
export const LIVE_SHELF_WAITS = 3;
export function shelfWaits(o: { timed: boolean; hasNextSeller: boolean; slowRune: boolean; want: number; restockTicks: number | null }): number {
    if (o.hasNextSeller || o.slowRune) return 0;
    if (!o.timed) return Math.max(2, 2 * o.want);
    const rate = o.restockTicks;
    if (o.want > 1 || !rate || rate <= 0) return 0;
    if (!relogBeatsWait(rate)) return LIVE_SHELF_WAITS;
    return relogBeatsWait((rate + 1) / 2) ? 0 : 1;
}

/** The ticks of one shelf wait: the restock interval and 2 ticks for the state that shows it, at most 110 ticks. */
export const shelfWaitTicks = (restockTicks: number | null): number => (restockTicks && restockTicks > 0 ? Math.min(110, restockTicks + 2) : 110);

/** The failure text of a short buy; a slow rune left short by an empty last seller asks for a logged-out wait. */
export function shortBuyText(bought: number, b: { count: number; name: string }, sellers: number, slowWait: number): string {
    return `bought ${bought} of ${b.count} ${b.name} from ${sellers} sellers${slowWait > 0 ? ` ${waitOfflineText(slowWait)}` : ''}`;
}

/** The failure text when every seller of an item reads drained: no walk, a logged-out wait until the first mark ends. */
export function drainedBuyText(b: { count: number; name: string }, sellers: number, waitTicks: number): string {
    return `bought 0 of ${b.count} ${b.name}: all ${sellers} sellers drained ${waitOfflineText(waitTicks)}`;
}

// A drained mark ends RESTOCK_MARK_SLACK_TICKS after the restock it waits for, so the rerun finds the unit on the shelf.
export const RESTOCK_MARK_SLACK_TICKS = 10;
/**
 * How long a drained shelf stays marked: until it has restocked the units still missing, at most its full stock. A
 * shelf under its stock gains one unit each restockTicks (World.ts: tick % stockrate === 0). Live HaggisIron
 * plan-12: Wydin keeps 1 redberry at 100 ticks a unit, and the default 600 s mark sent it offline for 1499 ticks.
 * A shelf with no known restock keeps the default cooldown.
 */
export function drainedMarkMs(shelf: { stock: number; restockTicks: number | null } | null, missing: number): number {
    if (!shelf?.restockTicks) return DEFAULT_SHOP_DRAINED_COOLDOWN_MS;
    const units = Math.max(1, Math.min(missing, shelf.stock));
    return Math.min(DEFAULT_SHOP_DRAINED_COOLDOWN_MS, offlineWaitMs(shelf.restockTicks * units + RESTOCK_MARK_SLACK_TICKS));
}

/**
 * The logged-out wait, in ticks, until the first drained mark of these sellers ends; 0 when one of them is not drained.
 * A mark lasts the shop memory cooldown (packages/core/src/shop-memory.ts). The server restocks on its own ticks, so a
 * seller whose mark has ended is walked to again.
 * `readEmptyMs` gives the wait for a seller that this run read empty and does not walk to again (buyFromShops emptyAt)
 * when its mark has ended: a live shelf wait of 110 ticks outlasts a 110-tick mark (44 s at 400 ms a tick). Live
 * HaggisIron plan-16-dig-site: the Jatix vial mark ended during the wait, the requeued buy skipped Jatix, and the stage
 * failed "no seller within 800 tiles" in place of a logged-out wait.
 */
export function drainedSellersWait(
    sellers: readonly { npcId: number }[],
    itemId: number,
    nowMs?: number,
    readEmptyMs: (npcId: number) => number = () => 0,
): number {
    let least = Infinity;
    for (const c of sellers) {
        const marked = shopItemDrainedRemainingMs(c.npcId, itemId, nowMs);
        const ms = marked > 0 ? marked : readEmptyMs(c.npcId);
        if (ms <= 0) return 0;
        least = Math.min(least, ms);
    }
    return sellers.length ? Math.max(1, Math.ceil(least / offlineWaitMs(1))) : 0;
}

/**
 * The least coins any shop takes for one unit of an item of value `cost`: shop.rs2 calc_shop_value keeps the sell
 * multiplier at 100/1000 or more, so a unit costs at least a tenth of its value, and never less than 1 coin.
 */
export const leastShopPrice = (cost: number): number => Math.max(1, Math.floor(cost / 10));

/**
 * The coins to take from the bank for a shop trip that is planned to take `take`: the highest price of the whole order
 * when the bank holds it, else all that the bank can spare beside `planned`, the coins that the quest takes. `free` are the
 * coins in the pack that the quest does not need. The coins that stay over go on in the pack.
 */
export const lowShelfTake = (buys: readonly { count: number; cost: number }[], take: number, free: number, planned: number, bank: number): number =>
    Math.max(take, Math.min(sumCounts(buys.map(b => ({ count: b.count * mostShopPrice(b.cost) }))) - free, bank - planned));

/**
 * The failure text when the coins held cannot pay the rest of an order, or null when they can: at any shop, or at this
 * shelf, which still holds `shelfLeft` units that the coins did not pay. The sweep then walks to no further seller. The
 * text names the coins for the rest at the highest price and `later`, the coins of the purchases after this one, and the
 * plan row farms them all in one trip (plan-row-live.ts coinRepairStep).
 */
export function outOfCoinsText(
    bought: number,
    b: { count: number; name: string; atLeast?: number },
    sellers: number,
    coins: number,
    cost: number,
    shelfLeft = 0,
    later = 0,
): string | null {
    const still = (b.atLeast ?? b.count) - bought;
    const unpaid = shelfLeft > 0 && coins < mostShopPrice(cost);
    if (still <= 0 || (coins >= still * leastShopPrice(cost) && !unpaid)) return null;
    return `bought ${bought} of ${b.count} ${b.name} from ${sellers} sellers: out of coins (${coins} left), missing 995:${coins + still * mostShopPrice(cost) + later}`;
}

/** The coins of the purchases `buys` at the prices of the open shelf `open`, and at the value of an item that it does not sell. */
export function laterBuyCoins(
    buys: readonly Pick<Buy, 'id' | 'count' | 'atLeast'>[],
    open: { npcId: number; items: readonly { id: number; count: number }[]; sell: number; delta: number } | null,
): number {
    let coins = 0;
    for (const b of buys) {
        const item = catalogItem(b.id), units = b.atLeast ?? b.count, row = open?.items.find(i => i.id === b.id);
        if (!item || units <= 0) continue;
        const base = row && open ? sellerShelf(open.npcId, item.debugname)?.stock : undefined;
        const last = row && base !== undefined ? shopUnitPrice(item.cost ?? 1, open!.sell, open!.delta, Math.max(1, row.count - units + 1), base) : Math.max(1, item.cost ?? 1);
        coins += units * last;
    }
    return coins;
}

// A seller is in reach within FAR_SELLER tiles of here or of the destination. A seller across the sea counts SEA tiles
// more (travelDistance); with `toKaramja` the Karamja crossing counts only its tiles: the route tables sail it from Port
// Sarim for 30 coins and no quest (Seaman Lorris, Taverley to Jiminua 517 ticks).
export const sellerInRange = (from: Tile, seller: Tile, dest?: Tile, toKaramja = false): boolean => {
    // Rimmington lies on the mainland, inside the box that landmass counts as Karamja.
    const land = (t: Tile) => t.x >= 2905 && t.z >= 3195 && landmass(t) === 'karamja' ? 'mainland' : landmass(t);
    const far = (a: Tile, b: Tile) =>
        travelDistance(a, b) - (crossesSea(a, b) && (land(a) === land(b) || (toKaramja && land(a) !== 'isles' && land(b) !== 'isles')) ? SEA : 0);
    return far(from, seller) <= FAR_SELLER || (!!dest && far(seller, dest) <= FAR_SELLER);
};

/**
 * Whether a buy sails to a Karamja seller: every seller in reach is camped (shelfCamped) and a seller over the sea is
 * not. Live HaggisIron plan-16-dig-site: Jatix had a vial on 3 of 24 opens (0 of 4 in the window), Jiminua on 6 of 6.
 */
export function karamjaSellersOpen(
    sellers: readonly { npcId: number; tile: Tile }[],
    from: Tile,
    dest: Tile | undefined,
    camped: (npcId: number) => boolean,
): boolean {
    const near = sellers.filter(c => sellerInRange(from, c.tile, dest));
    const over = sellers.filter(c => !near.includes(c) && sellerInRange(from, c.tile, dest, true));
    return near.length > 0 && over.length > 0 && near.every(c => camped(c.npcId)) && over.some(c => !camped(c.npcId));
}

/** The buys that ended with a logged-out wait and no unit: other players empty that shelf faster than it fills. */
const dryBuys = new Set<string>();

/**
 * The camped check of one buy. After a wait that gave no unit, a seller whose shelf was seen short counts as camped too,
 * so the next try sails to a seller over the sea. The Ardougne vials of water stand at 0 on 18 of 21 live reads.
 */
export const campedForBuy = (o: { camped: (npcId: number) => boolean; dry: boolean; seenShort: (npcId: number) => boolean }) =>
    (npcId: number): boolean => o.camped(npcId) || (o.dry && o.seenShort(npcId));

/** The default camped check of buyFromShops: the world's open record of the seller's shop (shelfCamped). */
export const campedFor = (account: string | undefined) => (npcId: number, itemId: number): boolean => {
    const item = catalogItem(itemId)?.debugname;
    if (!account || !item) return false;
    return shelfCamped(account, sellersByDistance(item, { x: 0, z: 0, level: 0 }).find(x => x.npcId === npcId)?.title, itemId);
};

/**
 * The default seen-short check of buyFromShops: the account's last open of the seller's shop showed less than `want`
 * of the item, within the time its shelf takes to restock the rest (shelfShortSinceSeen). Live IronKilt plan-70
 * planned 44 chaos runes from Aubury 103 s after an Aubury open with 0 chaos, then went to Betty (0 chaos 190 s
 * before), with the Magic Guild (1000 chaos) last.
 */
export const seenShortFor = (account: string | undefined) => (npcId: number, itemId: number, want: number): boolean => {
    const item = catalogItem(itemId)?.debugname;
    if (!account || !item) return false;
    const seller = sellersByDistance(item, { x: 0, z: 0, level: 0 }).find(x => x.npcId === npcId);
    return shelfShortSinceSeen(account, seller?.title, itemId, want, seller?.restockTicks);
};

/**
 * Buys the first cast-rune swap that the open shelf can fill (castSwapAt), its cast rune first. Another player can empty
 * the shelf in the tick of the clicks: then no other rune of that spell is bought, and the shelf is read again for the
 * next spell. A null swap leaves the buy to the next seller. `short` holds the missing runes of a buy that failed at a
 * shelf that still has them, which a second click would not repair. `lost` holds each spell that did not come whole.
 */
export async function buyCastSwap(
    b: Pick<Buy, 'id' | 'swaps'>,
    missing: () => number,
    io: { held: (id: number) => number; shelf: (id: number) => number; buy: (id: number, want: number) => Promise<unknown> },
): Promise<{ swap: CastSwap | null; short: Item[]; lost: CastSwap[] }> {
    const lost: CastSwap[] = [];
    for (;;) {
        const swap = castSwapAt(b, missing(), io.shelf, io.held);
        if (!swap) return { swap, short: [], lost };
        const runes = [{ id: swap.id, count: swap.count }, ...swap.with];
        const short = () => runes.filter(i => io.held(i.id) < i.count);
        if (lost.includes(swap)) return { swap, short: short(), lost };
        for (const i of runes) {
            const want = i.count - io.held(i.id);
            if (want > 0) await io.buy(i.id, want);
            if (io.held(i.id) < i.count) break;
        }
        if (!short().length) return { swap, short: [], lost };
        lost.push(swap);
    }
}

/**
 * Whether a seller's last seen shelves were short of a buy and of every cast-rune swap of it (castSwapAt): a seller seen
 * short of chaos with mind and air runes on its shelf can still serve a Haunted Mine buy as Fire Strike runes.
 */
export function seenShortForBuy(
    b: Pick<Buy, 'id' | 'count' | 'swaps'>,
    npcId: number,
    seenShort: (npcId: number, itemId: number, want: number) => boolean,
): boolean {
    if (!seenShort(npcId, b.id, b.count)) return false;
    return !(b.swaps ?? []).some((sw) => !seenShort(npcId, sw.id, sw.count) && sw.with.every((w) => !seenShort(npcId, w.id, w.count)));
}

// Fremennik market NPCs refuse trade until The Fremennik Trials is complete (viking.npc / shops).
const VIKING_LOCKED_SHOPS: ReadonlySet<number> = new Set([1282, 1300, 1301, 1303, 1315, 1316]);
// Gu'Tanoth ogre shops require Watchtower completion to pass the city gate (ogre.npc / watchtower).
const WATCHTOWER_LOCKED_SHOPS: ReadonlySet<number> = new Set([873, 874]);
/** Whether a seller refuses the account until it has completed a quest. */
export function sellerLocked(npcId: number, flags: ReturnType<typeof questFlags>): boolean {
    const open = (quest: string) => flags?.find((f) => f.name === quest)?.state === 'complete';
    return (VIKING_LOCKED_SHOPS.has(npcId) && !open(QUEST_NAMES.viking!)) || (WATCHTOWER_LOCKED_SHOPS.has(npcId) && !open(QUEST_NAMES.watchtower!));
}

/**
 * The order in which a buy tries its sellers: the open shop first, then the sellers not marked drained, then the
 * sellers whose last seen shelf was not short (seenShortFor), and a seller near here before one far away.
 */
export function sellerOrder<T extends { npcId: number; tile: Tile }>(
    sellers: readonly T[],
    o: { open: (npcId: number) => boolean; drained: (npcId: number) => boolean; seenShort: (npcId: number) => boolean; here: Tile },
): T[] {
    return [...sellers].sort((a, z) => {
        const aOpen = o.open(a.npcId) ? 0 : 1, zOpen = o.open(z.npcId) ? 0 : 1;
        if (aOpen !== zOpen) return aOpen - zOpen;
        const aEmpty = o.drained(a.npcId) ? 1 : 0, zEmpty = o.drained(z.npcId) ? 1 : 0;
        if (aEmpty !== zEmpty) return aEmpty - zEmpty;
        const aSeen = o.seenShort(a.npcId) ? 1 : 0, zSeen = o.seenShort(z.npcId) ? 1 : 0;
        if (aSeen !== zSeen) return aSeen - zSeen;
        const dA = travelDistance(o.here, a.tile), dZ = travelDistance(o.here, z.tile);
        if ((dA <= 40 && dZ > 100) || (dZ <= 40 && dA > 100)) return dA - dZ;
        return 0;
    });
}

/**
 * A buyFromShops buy of `count` of item `id` from its nearest seller to `at`, with every other seller as an alt, or null
 * for an item that no shop sells. Live HaggisIron plan-66: the Tai Bwo Wannai potion step bought vials of water only from
 * Aemad (0 on the shelf), then killed chaos druids for a 10/128 drop until the anomaly check ended the stage at tick
 * 4093. From Brimhaven, Jiminua's Jungle Store (50 vials) is the nearest seller.
 */
export function sellerBuy(id: number, count: number, at: Tile): Buy | null {
    const item = catalogItem(id);
    const [first, ...rest] = item ? sellersByDistance(item.debugname, at) : [];
    if (!item || !first || count < 1) return null;
    return {
        id,
        name: item.name,
        count,
        npc: first.npc,
        npcId: first.npcId,
        tile: first.tile,
        alts: rest.map(({ npc, npcId, tile }) => ({ npc, npcId, tile })),
    };
}

export async function buyFromShops(
    s: Session,
    world: World,
    buys: readonly Buy[],
    observeScorpionTravel = false,
    approach = reachStart,
    reserve?: ReadonlyMap<number, number> | ((remaining: readonly Buy[]) => ReadonlyMap<number, number>),
    dest?: Tile,
    camped: (npcId: number, itemId: number) => boolean = campedFor(s.name),
    seenShort: (npcId: number, itemId: number, want: number) => boolean = seenShortFor(s.name),
): Promise<string | null> {
    const activeReserve = (rem: readonly Buy[]) => (typeof reserve === 'function' ? reserve(rem) : reserve);
    const st = () => s.sdk.getState() as any;
    const held = (id: number) => countItems((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), id);
    const here = (): Tile => {
        const q = st()?.player;
        return { x: q?.worldX ?? 0, z: q?.worldZ ?? 0, level: q?.level ?? 0 };
    };
    const left = [...buys];
    const emptyAt = new Map<number, Set<number>>();
    const markEmpty = (npcId: number, itemId: number, missing: number) => {
        let sIds = emptyAt.get(npcId);
        if (!sIds) { sIds = new Set<number>(); emptyAt.set(npcId, sIds); }
        sIds.add(itemId);
        const item = catalogItem(itemId)?.debugname;
        markShopItemDrained(npcId, itemId, undefined, drainedMarkMs(item ? sellerShelf(npcId, item) : null, missing));
    };
    const isEmptyHere = (npcId: number, itemId: number) =>
        Boolean(emptyAt.get(npcId)?.has(itemId)) || isShopItemDrained(npcId, itemId);
    // A seller read empty in this run is not walked to again, so its wait is one more restock of its shelf.
    const readEmptyMs = (itemId: number, missing: number) => (npcId: number): number => {
        if (!emptyAt.get(npcId)?.has(itemId)) return 0;
        const item = catalogItem(itemId)?.debugname;
        return drainedMarkMs(item ? sellerShelf(npcId, item) : null, missing);
    };
    const gliderUnlocked = questFlags(s.client)?.find((f) => f.name === 'The Grand Tree')?.state === 'complete';
    let openNpcId: number | null = null;
    try {
        while (left.length) {
            // Keep buying from the currently open shop first (including alt sellers) to avoid closing and walking back.
            const nextIdx: number = openNpcId !== null && st()?.shop?.isOpen
                ? left.findIndex(x =>
                    !emptyAt.get(openNpcId!)?.has(x.id)
                    && (x.npcId === openNpcId || (x.alts ?? []).some(a => a.npcId === openNpcId)))
                : -1;
            const b: Buy = nextIdx >= 0
                ? left.splice(nextIdx, 1)[0]!
                : left.splice(nextBuyIndex(here(), left.map(x => x.tile), dest, gliderUnlocked), 1)[0]!;
            const before = held(b.id);
            const target = before + b.count;
            // Spares alone (rollShopBuys, laterVialBuys): an empty shelf or a shop with no route ends this buy, not the sweep.
            const optional = b.atLeast !== undefined && b.atLeast <= 0;
            const rawSellers = [b, ...(b.alts ?? [])].filter(c => !sellerLocked(c.npcId, questFlags(s.client)));
            const sellers = sellerOrder(rawSellers, {
                open: npcId => openNpcId !== null && !!st()?.shop?.isOpen && npcId === openNpcId && !emptyAt.get(npcId)?.has(b.id),
                drained: npcId => isEmptyHere(npcId, b.id),
                seenShort: npcId => seenShortForBuy(b, npcId, seenShort),
                here: here(),
            });
            if (sellers.some(c => seenShortForBuy(b, c.npcId, seenShort))) {
                console.log(`QUEST_SWEEP_SELLER_ORDER ${JSON.stringify({ item: b.id, count: b.count, order: sellers.map(c => c.npc), seenShort: sellers.filter(c => seenShortForBuy(b, c.npcId, seenShort)).map(c => c.npc) })}`);
            }
            // A seller whose walk or Magic Guild door failed goes once more to the end of the list, so every seller is
            // tried before a logged-out wait. Live IronKilt plan-70: the guild door left the bot at 2597,3088, then
            // Betty and Aubury read 0 death and the sweep ended "bought 0 of 22 Death rune from 2 sellers wait_offline=150".
            const queue = [...sellers];
            const again = new Set<number>();
            const tryAgain = (c: (typeof queue)[number]) => {
                if (again.has(c.npcId)) return;
                again.add(c.npcId);
                queue.push(c);
                console.log(`QUEST_SWEEP_SELLER_AGAIN ${JSON.stringify({ item: b.id, npc: c.npc })}`);
            };
            const dryKey = `${s.name}:${b.id}`;
            const toKaramja = karamjaSellersOpen(rawSellers, here(), dest, campedForBuy({
                camped: npcId => camped(npcId, b.id), dry: dryBuys.has(dryKey), seenShort: npcId => seenShortForBuy(b, npcId, seenShort),
            }));
            if (toKaramja) console.log(`QUEST_SWEEP_SELLERS_CAMPED ${JSON.stringify({ item: b.id, name: b.name, from: here() })}`);
            const inRange = (t: Tile) => sellerInRange(here(), t, dest, toKaramja);
            // The sellers the loop below can use: in range (or on the scorpion cure journey) and not refused at the Magic
            // Guild door. A seller outside them takes no part in the drained wait.
            const usable = () => rawSellers.filter(c =>
                (inRange(c.tile) ||(observeScorpionTravel && scorpionCureJourney(here(), { ...b, ...c })))
                && !magicGuildApproach(c.tile, here(), s.sdk.getSkill('Magic')?.level ?? 1).refused);
            // Every usable seller drained: end with a logged-out wait and no walk. An open seller is still read.
            const openSeller = openNpcId !== null && !!st()?.shop?.isOpen && rawSellers.some(c => c.npcId === openNpcId);
            const usableAtStart = usable();
            const allDrainedWait = openSeller ? 0 : drainedSellersWait(usableAtStart, b.id, undefined, readEmptyMs(b.id, b.count));
            if (allDrainedWait > 0) {
                console.log(`QUEST_SWEEP_SELLERS_DRAINED ${JSON.stringify({ item: b.id, name: b.name, sellers: usableAtStart.map(c => c.npc), waitTicks: allDrainedWait })}`);
                if (optional) continue;
                return drainedBuyText(b, usableAtStart.length, allDrainedWait);
            }
            let walked: { ok: boolean; reason?: string; detail?: string } = { ok: false };
            let tried = 0;
            let slowWait = 0;
            let requeued = false;
            let swapped = false;
            const noRoute = new Set<number>();
            // The first seller walk that hit the live route-plan limit, with the leg the runner plans offline.
            let timedOut: { text: string; trip: ColdTrip | undefined } | null = null;
            for (let k = 0; k < queue.length; k++) {
                const c = queue[k]!;
                if (held(b.id) >= target) break;
                const reuseOpen = openNpcId === c.npcId && !!st()?.shop?.isOpen;
                if (!reuseOpen) {
                    // A shelf marked drained within the cooldown is not walked to; the other sellers come first.
                    if (isEmptyHere(c.npcId, b.id)) {
                        console.log(`QUEST_SWEEP_SELLER_DRAINED ${JSON.stringify({ npc: c.npc, item: b.id })}`);
                        continue;
                    }
                    // A far seller for the rest of a short buy is one more stop of the tour: nextBuyIndex places it among
                    // the other buys.
                    if (tried > 0 && left.length > 0 && travelDistance(here(), c.tile) > REQUEUE_REACH) {
                        const rest = requeueBuy(b, c, requeueAlts(queue, k, npcId => isEmptyHere(npcId, b.id)), held(b.id) - before);
                        console.log(`QUEST_SWEEP_BUY_REQUEUE ${JSON.stringify({ item: b.id, npc: c.npc, tile: c.tile, count: rest.count })}`);
                        left.push(rest);
                        requeued = true;
                        break;
                    }
                    if (openNpcId !== null) {
                        if (st()?.shop?.isOpen) await s.bot.closeShop();
                        openNpcId = null;
                    }
                    const hopReserve = activeReserve([b, ...left]);
                    const outside = await exitTreeFor(s, world, c.tile, hopReserve);
                    if (!outside.ok) return outside.detail ?? 'Grand Tree exit failed';
                    let cure = observeScorpionTravel && scorpionCureJourney(here(), { ...b, ...c });
                    const exit = observeScorpionTravel && !cure ? scorpionCureExit(here()) : null;
                    if (exit && scorpionCureJourney(exit, { ...b, ...c })) {
                        const out = await walkFar(s, world, exit, 100, { reserve: hopReserve });
                        cure = out.ok && scorpionCureJourney(here(), { ...b, ...c });
                        console.log(`QUEST_SWEEP_CURE_EXIT ${JSON.stringify({ to: exit, at: here(), ok: out.ok, cure })}`);
                    }
                    if (!cure && !inRange(c.tile)) {
                        console.log(`QUEST_SWEEP_SELLER_FAR ${JSON.stringify({ npc: c.npc, tile: c.tile, from: here() })}`);
                        continue;
                    }
                    const guild = magicGuildApproach(c.tile, here(), s.sdk.getSkill('Magic')?.level ?? 1);
                    if (guild.refused || guild.door) {
                        walked = guild.door ? await enterMagicGuild(s, world, guild.door, undefined, hopReserve) : { ok: false, reason: 'precondition', detail: guild.refused };
                        console.log(`QUEST_SWEEP_GUILD ${JSON.stringify({ npc: c.npc, door: guild.door, at: here(), ...walked })}`);
                        if (!walked.ok) {
                            if (guild.door) tryAgain(c);
                            continue;
                        }
                    }
                    const coinsBeforeTravel = held(COINS);
                    const from = here();
                    if (cure) {
                        await approach(s, world, c.tile, 'scorpion');
                        walked = { ok: true };
                    } else {
                        walked = await walkFar(s, world, c.tile, 100, { reserve: hopReserve });
                    }
                    if (!walked.ok) {
                        if (!timedOut && routeTimedOut(walked)) {
                            timedOut = { text: `shop walk to ${c.npc} at ${c.tile.x},${c.tile.z} failed: ${walked.detail}`, trip: coldTripScope.getStore()?.trip };
                        } else tryAgain(c);
                        if (/^no route\b/.test(walked.detail ?? '')) noRoute.add(c.npcId);
                        continue;
                    }
                    if (observeScorpionTravel && b.id === 175) {
                        console.log(`QUEST_SWEEP_TRAVEL_COST ${JSON.stringify({ phase: 'shop', item: b.id, coinsBefore: coinsBeforeTravel, coins: held(COINS), from, at: here(), observed: true })}`);
                    }
                    const npc = (st()?.nearbyNpcs ?? []).filter((n: any) => n.id === c.npcId).sort((x: any, y: any) => x.distance - y.distance)[0];
                    if (!npc) return `${c.npc} not in sight at ${c.tile.x},${c.tile.z}`;
                    const shopOpen = () => (st()?.shop?.isOpen ? Promise.resolve(true) : waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 }));
                    const talked = async () => {
                        const choices = SHOP_TALK[c.npcId]!;
                        const t: any = await s.bot.talkTo(npc);
                        if (!t?.success) return false;
                        for (let i = 0, next = 0; i < 30 && !st()?.shop?.isOpen; i++) {
                            const tBefore = s.tick();
                            const dlg: any = s.sdk.getDialog();
                            if (dlg?.isOpen && !dlg.isWaiting) {
                                const opts: any[] = dlg.options ?? [];
                                const idx = next < choices.length && opts.some((o) => choices[next]!.test(o.text)) ? next : undefined;
                                if (idx !== undefined) {
                                    await s.sdk.clickDialogByText(choices[idx]!);
                                    next = idx + 1;
                                } else {
                                    await s.sdk.sendClickDialog(0);
                                }
                                if (st()?.shop?.isOpen) break;
                            }
                            if (s.tick() === tBefore) await waitTicks(s, 1);
                        }
                        return !!st()?.shop?.isOpen;
                    };
                    const opened = async () => (SHOP_TALK[c.npcId] ? talked() : (await s.bot.openShop(npc)).success && (await shopOpen()));
                    if (!(await opened())) {
                        const door = (await s.bot.openDoor(/door/i)).success;
                        const shopTile = typeof npc.x === 'number' && typeof npc.z === 'number' ? { x: npc.x, z: npc.z, level: here().level } : c.tile;
                        await goToReserved(s, world, shopTile, { legTimeoutTicks: 40, planBudgetMs: SWEEP_PLAN_BUDGET_MS }, hopReserve).catch(() => {});
                        console.log(`QUEST_SWEEP_SHOP_DOOR ${JSON.stringify({ npc: c.npc, at: here(), door })}`);
                        if (!(await opened())) {
                            if (k + 1 < queue.length) continue;
                            return `${c.npc} shop did not open`;
                        }
                    }
                    openNpcId = c.npcId;
                }
                // A cast rune that this shelf cannot fill: buy the next spell's runes here, with no restock wait.
                const shelfNow = (id: number): number => (st()?.shop?.shopItems ?? []).find((x: any) => x.id === id)?.count ?? 0;
                // The open interface can arrive a tick before its items (core/src/shop-seen.ts).
                if (b.swaps?.length && !(st()?.shop?.shopItems ?? []).length) await waitUntil(s, () => (st()?.shop?.shopItems ?? []).length > 0, { timeoutTicks: 3 });
                const coinsAtSwap = held(COINS), noShelf = shelfNow(b.id) <= 0;
                const { swap, short, lost } = await buyCastSwap(b, () => target - held(b.id), {
                    held, shelf: shelfNow,
                    buy: async (id, want) => {
                        const row = (st()?.shop?.shopItems ?? []).find((x: any) => x.id === id), had = held(id);
                        if (!row) return;
                        await s.bot.buyFromShop(row, want);
                        await waitUntil(s, () => held(id) >= had + want || shelfNow(id) < had + want - held(id), { timeoutTicks: 10 });
                    },
                });
                if (lost.length) console.log(`QUEST_SWEEP_SWAP_LOST ${JSON.stringify({ item: b.id, npc: c.npc, lost: lost.map(w => ({ id: w.id, held: held(w.id), shelf: shelfNow(w.id) })), next: swap?.id ?? null, coinsBefore: coinsAtSwap, coins: held(COINS) })}`);
                if (swap) {
                    if (noShelf) markEmpty(c.npcId, b.id, target - held(b.id));
                    console.log(`QUEST_SWEEP_CAST_SWAP ${JSON.stringify({ from: b.id, to: swap.id, count: swap.count, with: swap.with, npc: c.npc, shelf: shelfNow(b.id), coinsBefore: coinsAtSwap, coins: held(COINS), short })}`);
                    if (short.length) {
                        const most = (id: number) => mostShopPrice(catalogItem(id)?.cost ?? 0);
                        const unpaid = short.some((i) => shelfNow(i.id) > 0 && held(COINS) < most(i.id));
                        const lacking = short.reduce((sum, i) => sum + most(i.id) * (i.count - held(i.id)), 0);
                        return `bought ${held(swap.id)} of ${swap.count} ${swap.name} in place of ${b.name}: short ${short.map((i) => `${i.id}:${i.count - held(i.id)}`).join(',')}` +
                            (unpaid ? `, missing 995:${held(COINS) + lacking}` : '');
                    }
                    b.onSwap?.(swap);
                    swapped = true;
                    break;
                }
                tried++;
                const magicLv = s.sdk.getSkill('Magic')?.level ?? 1;
                const hasNextSeller = queue.slice(k + 1).some((alt) =>
                    inRange(alt.tile) && !magicGuildApproach(alt.tile, here(), magicLv).refused);
                const had0 = held(b.id);
                // The last seller in reach buys until the count is held: a shop that keeps 1 and restocks 1 each 100
                // ticks (port_sarim.inv wydinstore redberries,1,100) needs a buy and a restock wait for each unit. A
                // wait does not use up a buy round (route run 47669596109: "bought 2 of 3 Redberries from 1 sellers").
                const rounds = hasNextSeller ? 1 : Math.max(3, target - had0);
                const timed = process.env.IRONMAN_LIVE_STAGE === '1';
                const shelfItem = catalogItem(b.id)?.debugname;
                const restockTicks = SLOW_RESTOCK_RUNES.get(b.id) ?? (shelfItem ? sellerShelf(c.npcId, shelfItem)?.restockTicks ?? null : null);
                const maxWaits = shelfWaits({ timed, hasNextSeller, slowRune: SLOW_RESTOCK_RUNES.has(b.id), want: target - had0, restockTicks });
                const coinsBefore = held(COINS);
                let stock: number | null = null;
                let restockWaits = 0;
                for (let i = 0; i < rounds && held(b.id) < target; i++) {
                    const shopItems: any[] = st()?.shop?.shopItems ?? [];
                    const row = shopItems.find((x: any) => x.id === b.id);
                    stock = row?.count ?? null;
                    if (!row && shopItems.length > 0) break;
                    if (!row || row.count < 1) {
                        markEmpty(c.npcId, b.id, target - held(b.id));
                        if (!hasNextSeller) slowWait = timed && b.id === 1891 && c.npcId === 571
                            ? 800 * Math.min(3, target - held(b.id))
                            : SLOW_RESTOCK_RUNES.get(b.id) ?? (timed ? 110 : 0);
                        if (hasNextSeller || (b.atLeast !== undefined && held(b.id) - before >= b.atLeast) || restockWaits >= maxWaits) break;
                        restockWaits++;
                        // Send a buy each tick until a unit is held or shows (or the shop closes): a camped shelf goes to
                        // the buyer whose request is in when the unit restocks. 110 ticks covers a 100-tick restock.
                        const shelf = await waitShelfBuying(s, { itemId: b.id, held: () => held(b.id), timeoutTicks: timed ? shelfWaitTicks(restockTicks) : 110 });
                        if (shelf.end === 'held') clearShopItemDrained(c.npcId, b.id);
                        if (!st()?.shop?.isOpen) {
                            openNpcId = null;
                            break;
                        }
                        if (shelf.end === 'timeout') break;
                        i--; // maxWaits bounds the loop
                        continue;
                    }
                    const want = Math.min(target - held(b.id), row.count);
                    const had = held(b.id);
                    const coinsNow = held(COINS);
                    const bought = await s.bot.buyFromShop(row, want);
                    if (bought?.success !== false && held(b.id) < had + want) {
                        await waitUntil(s, () => held(b.id) >= had + want, { timeoutTicks: 10 });
                    }
                    if (held(b.id) > had) clearShopItemDrained(c.npcId, b.id);
                    const afterCount = (st()?.shop?.shopItems ?? []).find((x: any) => x.id === b.id)?.count ?? 0;
                    if (afterCount <= 0 && held(b.id) < target) markEmpty(c.npcId, b.id, target - held(b.id));
                    if (held(b.id) <= had && held(COINS) === coinsNow && bought?.reason !== 'out_of_stock' && afterCount > 0) break;
                }
                console.log(`QUEST_SWEEP_BUY ${JSON.stringify({ item: b.id, name: b.name, count: b.count, npc: c.npc, before: had0, after: held(b.id), coinsBefore, coins: held(COINS), stock })}`);
                const broke = outOfCoinsText(held(b.id) - before, b, tried, held(COINS), catalogItem(b.id)?.cost ?? 0, shelfNow(b.id),
                    laterBuyCoins(left, shelfNow(b.id) > 0 ? { npcId: c.npcId, items: st().shop.shopItems, sell: st().shop.shopConfig?.sellMultiplier ?? 1000, delta: st().shop.shopConfig?.haggle ?? 10 } : null));
                if (broke) return broke;
                const moreAtSameShop = held(b.id) >= target && left.some(x =>
                    !emptyAt.get(c.npcId)?.has(x.id)
                    && (x.npcId === c.npcId || (x.alts ?? []).some(a => a.npcId === c.npcId)));
                if (!moreAtSameShop) {
                    if (st()?.shop?.isOpen) await s.bot.closeShop();
                    openNpcId = null;
                }
            }
            if (swapped) continue;
            if (requeued) {
                if (st()?.shop?.isOpen) await s.bot.closeShop();
                openNpcId = null;
                continue;
            }
            if (timedOut && held(b.id) - before < (b.atLeast ?? b.count)) {
                // A later walk can replace the remembered leg: live HaggisIron plan-16 timed out to Jiminua, then to
                // Obli, which has no route.
                const scope = coldTripScope.getStore();
                if (scope) scope.trip = timedOut.trip;
                return timedOut.text;
            }
            if (held(b.id) > before) dryBuys.delete(dryKey);
            else if (tried) dryBuys.add(dryKey);
            if (held(b.id) - before < (b.atLeast ?? b.count)) {
                const usableNow = usable();
                const drainedWait = drainedSellersWait(usableNow, b.id, undefined, readEmptyMs(b.id, target - held(b.id)));
                if (drainedWait > slowWait) return tried ? shortBuyText(held(b.id) - before, b, tried, drainedWait) : drainedBuyText(b, usableNow.length, drainedWait);
            }
            if (!tried) {
                if (optional) continue;
                // A seller with no route sells nothing now. The others are only empty, and a shelf fills again.
                const reached = usable().filter(c => !noRoute.has(c.npcId));
                const restock = noRoute.size && reached.length ? drainedSellersWait(reached, b.id, undefined, readEmptyMs(b.id, target - held(b.id))) : 0;
                if (restock > 0) return drainedBuyText(b, reached.length, restock);
                return `shop walk to ${b.npc} at ${b.tile.x},${b.tile.z} and ${b.alts?.length ?? 0} more failed: ${walked.reason ? `${walked.reason} ${walked.detail}` : `no seller within ${FAR_SELLER} tiles`}`;
            }
            if (held(b.id) - before < (b.atLeast ?? b.count)) {
                return shortBuyText(held(b.id) - before, b, tried, slowWait);
            }
        }
    } finally {
        if (openNpcId !== null && st()?.shop?.isOpen) await s.bot.closeShop();
    }
    return null;
}

export async function raiseFare(s: Session, world: World): Promise<boolean> {
    const st = () => s.sdk.getState() as any;
    const coins = () => countItems((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), COINS);
    const here = (): Tile => {
        const p = st()?.player;
        return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 };
    };
    const start = coins();
    for (const store of generalStores(here()).slice(0, 3)) {
        const walked = await goTo(s, world, store.tile, accountOf(s), { legTimeoutTicks: 100 });
        console.log(`QUEST_SWEEP_FARE_WALK ${JSON.stringify({ npc: store.npc, to: store.tile, ok: walked.ok, detail: 'detail' in walked ? walked.detail : undefined })}`);
        if (!walked.ok) continue;
        const npc = (st()?.nearbyNpcs ?? []).filter((n: any) => n.id === store.npcId).sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!npc || !(await s.bot.openShop(npc)).success) continue;
        await waitUntil(s, () => !!st()?.shop?.isOpen, { timeoutTicks: 10 });
        const items = [...(st()?.inventory ?? [])].filter((i: any) => i.id !== COINS).sort((a: any, b: any) => (catalogItem(a.id)?.cost ?? 0) - (catalogItem(b.id)?.cost ?? 0));
        for (const i of items) {
            const before = coins();
            await s.bot.sellToShop(i, 'all');
            await waitUntil(s, () => coins() > before, { timeoutTicks: 10 });
        }
        await s.bot.closeShop();
        console.log(`QUEST_SWEEP_FARE ${JSON.stringify({ npc: store.npc, before: start, after: coins() })}`);
        return coins() > start;
    }
    return false;
}

export async function trainFishing(s: Session, world: World, level: number): Promise<string | null> {
    const st = () => s.sdk.getState() as any;
    const lvl = () => st()?.skills?.find((k: any) => k.name === 'Fishing')?.baseLevel ?? 1;
    const caught = () =>
        countItems((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), RAW_SHRIMPS) +
        countItems((st()?.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count })), RAW_ANCHOVIES);
    const spot = () =>
        (st()?.nearbyNpcs ?? [])
            .filter(
                (n: any) =>
                    /^fishing spot$/i.test(n.name) &&
                    n.optionsWithIndex?.some((o: any) => /^net$/i.test(o.text)) &&
                    n.optionsWithIndex?.some((o: any) => /^bait$/i.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
    if (!(st()?.inventory ?? []).some((i: any) => i.id === NET)) return `fishing training needs a small net (${NET}) in the pack`;
    if (!spot()) {
        const w = await walkFar(s, world, CATHERBY_BEACH, 100);
        if (!w.ok) return `fishing spot walk failed: ${w.reason} ${w.detail}`;
    }
    const dialog = () => {
        const d: any = s.sdk.getDialog();
        return !!d?.isOpen && !d.isWaiting;
    };
    const t0 = s.tick();
    const from = lvl();
    let casts = 0;
    while (lvl() < level && s.tick() - t0 < TRAIN_TICKS) {
        if (dialog()) {
            await s.sdk.sendClickDialog(0);
            await waitTicks(s, 1);
            continue;
        }
        const n = spot();
        if (!n) {
            await waitTicks(s, 5);
            continue;
        }
        if ((st()?.inventory?.length ?? 0) >= 28) return `fishing training: pack full at Fishing ${lvl()}`;
        const before = caught();
        await s.direct({
            type: 'interactNpc',
            npcIndex: n.index,
            optionIndex: n.optionsWithIndex.find((o: any) => /^net$/i.test(o.text))!.opIndex,
            reason: 'SDK',
        });
        casts++;
        await waitUntil(s, () => caught() > before || lvl() >= level || dialog(), { timeoutTicks: 30 });
    }
    console.log(`QUEST_SWEEP_TRAIN ${JSON.stringify({ skill: 'Fishing', from, to: lvl(), target: level, casts, caught: caught(), ticks: s.tick() - t0 })}`);
    return lvl() >= level ? null : `Fishing ${lvl()} of ${level} after ${s.tick() - t0} ticks`;
}

/**
 * The quest's first talk before the sweep's buys and gathers (resume.ts QuestOpener): walk to the NPC, take the
 * choices in order and continue the other pages until the journal of `questName` reads started. Null on success, else
 * the failure text.
 */
export async function talkOpener(
    s: Session,
    world: World,
    opener: { readonly npc: RegExp; readonly tile: Tile; readonly choices: readonly RegExp[] },
    questName: string,
    reserve?: ReadonlyMap<number, number>,
): Promise<string | null> {
    const st = () => s.sdk.getState() as any;
    const started = () => {
        const state = questFlags(s.client)?.find((f) => f.name === questName)?.state;
        return state === 'started' || state === 'complete';
    };
    const walked = await walkFar(s, world, opener.tile, 100, { reserve });
    if (!walked.ok) return `opener walk failed: ${walked.reason ?? ''} ${walked.detail ?? ''}`.trim();
    const npc = (st()?.nearbyNpcs ?? []).filter((n: any) => opener.npc.test(n.name ?? '')).sort((a: any, b: any) => a.distance - b.distance)[0];
    if (!npc) return `opener ${opener.npc.source} not in sight at ${opener.tile.x},${opener.tile.z}`;
    const refusal = await talkToWalking(s, npc);
    if (refusal !== null) return `opener ${npc.name} did not talk: ${refusal}`;
    for (let i = 0, next = 0; i < 60 && !started(); i++) {
        const dlg: any = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) {
            const opts: any[] = dlg.options ?? [];
            const idx = [next, ...Array.from({ length: next }, (_, k) => next - 1 - k)].find((k) => k < opener.choices.length && opts.some((o) => opener.choices[k]!.test(o.text)));
            if (idx !== undefined) {
                await s.sdk.clickDialogByText(opener.choices[idx]!);
                next = idx + 1;
            } else {
                await s.sdk.sendClickDialog(0);
            }
        }
        await waitTicks(s, 1);
    }
    // The last page can stay open after the varp is set: it closes before the prep walks on.
    for (let i = 0; i < 10 && s.sdk.getDialog()?.isOpen; i++) {
        await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
    return started() ? null : `opener ${npc.name}: journal not started after the talk`;
}

/**
 * The import name that runs a quest script again in one process. Bun drops the query of a `file:` URL, so a second import
 * of the same URL runs nothing and the step ends with no quest; a path keeps its query.
 */
export function freshScript(script: string, fresh?: string): string {
    if (!fresh) return script;
    const path = script.startsWith('file:') ? fileURLToPath(script) : script;
    return `${path.replace(/\\/g, '/')}?${fresh}`;
}

let handoff: Promise<void> = Promise.resolve();
export function handOver(s: Session, script: string, fresh?: string): Promise<unknown> {
    const g = globalThis as { QUEST_SESSION?: Session; QUEST_SESSION_TAKEN?: () => void; QUEST_SCRIPT_ID?: string };
    let started!: (p: Promise<unknown>) => void;
    const run = new Promise<Promise<unknown>>((r) => {
        started = r;
    });
    handoff = handoff.then(
        () =>
            new Promise<void>((release) => {
                const done = () => {
                    clearTimeout(timer);
                    if (g.QUEST_SESSION === s) delete g.QUEST_SESSION;
                    if (g.QUEST_SESSION_TAKEN === done) delete g.QUEST_SESSION_TAKEN;
                    release();
                };
                const timer = setTimeout(done, 60_000);
                g.QUEST_SESSION = s;
                g.QUEST_SESSION_TAKEN = done;
                g.QUEST_SCRIPT_ID = questScriptId(script);
                started(
                    import(freshScript(script, fresh)).finally(() => {
                        if (g.QUEST_SESSION_TAKEN === done) done();
                    }),
                );
            }),
    );
    return run.then((p) => p);
}

export type AmikIO = {
    pos: () => Tile | undefined;
    travel: (to: Tile) => Promise<{ ok: boolean; detail?: string }>;
    climb: (loc: { id: number; x: number; z: number }, level: number) => Promise<boolean>;
    talk: () => Promise<string>;
    complete: () => boolean;
};

export async function finishBlackKnight(io: AmikIO): Promise<{ ok: boolean; detail?: string }> {
    const to = { x: 2955, z: 3337, level: 0 };
    const r = await io.travel(to);
    const p = io.pos();
    if (!r.ok || !p || p.level !== 0 || Math.max(Math.abs(p.x - to.x), Math.abs(p.z - to.z)) > 2) {
        return { ok: false, detail: `Amik castle leg to 2955,3337,0 failed: ${r.detail ?? 'arrival unobserved'}` };
    }
    for (const [x, level] of [
        [2954, 1],
        [2960, 2],
    ] as const) {
        if (!(await io.climb({ id: 1738, x, z: 3338 }, level)) || io.pos()?.level !== level) {
            return { ok: false, detail: `Amik stairs leg at ${x},3338 to level ${level} unobserved` };
        }
    }
    const dialogue = await io.talk();
    return io.complete() ? { ok: true } : { ok: false, detail: `Sir Amik did not complete quest; observed dialogue: ${JSON.stringify(dialogue)}` };
}

export function amikIO(s: Session, world: World): AmikIO {
    const st = () => s.sdk.getState();
    const initial = st()?.player;
    const state = () => questFlags(s.client)?.find((f) => f.name === "Black Knight's Fortress")?.state;
    const text: string[] = [];
    const messages = new Set((st()?.gameMessages ?? []).map((m) => m));
    let questComplete = false;
    const observe = () => {
        const d = st()?.dialog;
        const page = [d?.text ?? '', ...(d?.allComponents ?? []).map((c) => c.text)].filter(Boolean).join('\n');
        if (d?.isOpen && page && text.at(-1) !== page) text.push(page);
        if ((st()?.gameMessages ?? []).some((m) => !messages.has(m) && /quest complete/i.test(m.text))) questComplete = true;
    };
    const live = () => {
        if (!st()?.inGame || sessionDied(initial, st()?.player) || (s.sdk.getSkill('Hitpoints')?.level ?? 0) <= 0) {
            throw Error('Amik return session interrupted or died');
        }
    };
    return {
        pos: () => {
            const p = st()?.player;
            return p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined;
        },
        travel: async (to) => {
            const r = await goTo(s, world, to, accountOf(s), { legTimeoutTicks: 150, maxRetriesPerLeg: 1 });
            return r.ok ? { ok: true } : { ok: false, detail: `${r.reason} ${r.detail}` };
        },
        climb: async (loc, level) => {
            live();
            const r = await walkPath(await sessionWalker(s), [{ x: loc.x, z: loc.z, tol: 1 }], { maxTicks: 60 });
            if (!r.ok) return false;
            const l = st()?.nearbyLocs.find((l) => l.x === loc.x && l.z === loc.z);
            if (!l) return false;
            await s.bot.interactLoc(l, /climb/i);
            return waitUntil(s, () => st()?.player?.level === level, { timeoutTicks: 20 });
        },
        talk: async () => {
            const off = s.onTick(observe);
            try {
                live();
                const r = await walkPath(await sessionWalker(s), [{ x: 2960, z: 3336, tol: 1 }], { maxTicks: 60 });
                if (!r.ok) return 'Sir Amik approach 2960,3336,2 failed';
                await s.bot.talkTo(/^sir amik varze$/i);
                for (let i = 0; i < 60; i++) {
                    live();
                    observe();
                    if (state() === 'complete' && questComplete) return text.join('\n');
                    const d = st()?.dialog;
                    if (d?.isOpen && !d.isWaiting) {
                        if (d.options.some((o) => !/click here to continue/i.test(o.text))) {
                            return text.concat(d.options.map((o) => o.text)).join('\n');
                        }
                        const reply = await s.sdk.sendClickDialog(0);
                        if (!reply.success) return text.concat(reply.message ?? 'dialogue click refused').join('\n');
                    }
                    await waitTicks(s, 1);
                }
                return text.join('\n');
            } finally {
                off();
            }
        },
        complete: () => state() === 'complete' && questComplete,
    };
}
