// A trip may stop at a bank first: an account with its coins in the bank cannot pay a boat until it takes
// fares out. planTrip compares the direct route with "walk to a bank, take what the route needs, go on" for
// the nearest banks, and keeps the cheaper. It takes coins for fares and the runes, jewellery and passes the
// route after the bank uses.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { itemsByDebugname, itemsById } from '../../knowledge/src/catalog-items';
import { BANK_BATCH_MAX, bankLeftThisTick, bankOpenNow, decomposeBankPresets, ensureBankOpen, hasFastBankDirect, withdrawBatchFast } from './bank-trip';
import { isLocalServer } from './localserver';
import { practiceRoot, simStatusDir, statusReadDirs } from './practice-paths';
import { findCoveringStaff, staffCovers, staffCoversAny } from './travel';
import type { Account, Leg, RouteOptions, Tile, World } from './world';
import { abortable, executionContext, throwIfExecutionAborted } from '../../../vendor/rs-sdk/sdk/execution-context';
import { inZanaris, surfaceTile } from './zanaris';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
export const BANK_STOP_COST = 10; // estimate in ticks: open the bank, withdraw, close
export const DEFAULT_BANK_STOP_TICKS = 50; // 30,000 ms at LIVE_TICK_MS (600 ms/tick); keeps lockstep and live bounds aligned
export const TRIP_COINS = 1000;   // the most coins a plan counts on taking for fares
const DIRECT_GOOD_ENOUGH = 60;    // a direct route this cheap is not compared with bank stops when bank coins/items exist
const TIE_EPSILON = 1e-6;         // route caps are exclusive (search.ts maxCost): a cap this far above a cost keeps that cost
// The fare float: coins a bank stop leaves in the pack for the fares of later walks. Workers bank the whole pack, and
// an account that stands on the Lumbridge side with no coins walks round the Al Kharid toll fence (307 ticks against
// 125 through the gate): no bank on that side gives it the 10 coins. An account whose bank holds FARE_FLOAT_AFFORD
// keeps FARE_FLOAT (or FARE_FLOAT_RICH when holding >= FARE_FLOAT_RICH_AFFORD); a poorer one takes the fares twice.
export const FARE_FLOAT = 300, FARE_FLOAT_AFFORD = 3000;
export const FARE_FLOAT_RICH = 1000, FARE_FLOAT_RICH_AFFORD = 10_000;
export function fareFloatTake(held: number, bankCoins: number, fares: number): number {
    const baseFloat = bankCoins >= FARE_FLOAT_RICH_AFFORD ? FARE_FLOAT_RICH : FARE_FLOAT;
    const want = bankCoins >= FARE_FLOAT_AFFORD ? Math.max(baseFloat, 2 * fares) : 2 * fares;
    return Math.max(0, Math.min(bankCoins, want - held));
}
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export type BankStock = { coins: number; items?: Record<string, number> };
export type TripPlan = { cost: number; legs: Leg[]; bank?: { at: Tile; coins: number; items: Record<string, number>; then: Leg[] } };
export const BANK_ITEM_CAP = 100; // runes or passes a plan may count on taking from the bank

export function bankStopSlotsNeeded(
    acct: Pick<Account, 'coins' | 'counts' | 'items' | 'packSlots'>,
    coins: number,
    items: Readonly<Record<string, number>>,
): number {
    let slots = 0;
    if (coins > 0 && (acct.coins ?? 0) === 0) slots += 1;
    for (const [name, n] of Object.entries(items)) {
        if (n <= 0) continue;
        const info = itemsByDebugname().get(name);
        if (info?.stackable) {
            if ((acct.counts?.[name] ?? 0) === 0) slots += 1;
        } else {
            slots += n;
        }
    }
    return slots;
}

// Items the legs use up or need in the pack: spell runes, one charged jewellery item, consumed passes. A rune that a
// `worn` staff gives is not one of them: the route search counted on the staff (travel.ts travelAllowed), and a bank
// stop for that rune fails when the bank holds none.
export function itemsFor(legs: Leg[], counts: Record<string, number>, worn?: readonly string[], heldItems?: readonly string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const l of legs) {
        if (l.kind !== 'travel') continue;
        const missingWithWorn = l.travel.runes.filter(r => !staffCovers(r.item, worn) && (counts[r.item] ?? 0) < (out[r.item] ?? 0) + r.count);
        if (missingWithWorn.length > 0) {
            const missingRaw = l.travel.runes.filter(r => (counts[r.item] ?? 0) < (out[r.item] ?? 0) + r.count).map(r => r.item);
            const hasStaff = (st: string) => !!heldItems?.includes(st) || (counts[st] ?? 0) > 0;
            const staff = findCoveringStaff(missingRaw, st => !!heldItems?.includes(st))
                ?? findCoveringStaff(missingRaw, hasStaff);
            if (staff) {
                for (const r of l.travel.runes) {
                    if (!staffCovers(r.item, [staff])) out[r.item] = (out[r.item] ?? 0) + r.count;
                }
                if (!heldItems?.includes(staff)) out[staff] = Math.max(out[staff] ?? 0, 1);
            } else {
                for (const r of l.travel.runes) {
                    if (!staffCoversAny(r.item, worn, heldItems)) out[r.item] = (out[r.item] ?? 0) + r.count;
                }
            }
        } else {
            for (const r of l.travel.runes) {
                if (!staffCovers(r.item, worn) && !staffCoversAny(r.item, worn, heldItems)) {
                    out[r.item] = (out[r.item] ?? 0) + r.count;
                }
            }
        }
        for (const n of l.travel.needs) if ('held' in n && !(n.orWorn && worn?.includes(n.held))) out[n.held] = Math.max(out[n.held] ?? 0, n.count);
        if (l.travel.run.how === 'rub') {
            const j = l.travel.run.items.find(i => (counts[i] ?? 0) > 0 && !worn?.includes(i));
            const alreadyHeldOrWorn = l.travel.run.items.some(i => (counts[i] ?? 0) > 0 && (worn?.includes(i) || heldItems?.includes(i)));
            if (!alreadyHeldOrWorn && j) out[j] = Math.max(out[j] ?? 0, 1);
        }
    }
    return out;
}

// The runes that the casts of the legs take from the pack. A rune that a worn or held staff gives is not taken.
export function runesSpent(legs: readonly Leg[], worn?: readonly string[], heldItems?: readonly string[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const l of legs) {
        if (l.kind !== 'travel') continue;
        for (const r of l.travel.runes) if (!staffCoversAny(r.item, worn, heldItems)) out[r.item] = (out[r.item] ?? 0) + r.count;
    }
    return out;
}

// The bank stand tiles from knowledge/banks.json (or haggis-travel.json fallback). Only open banks count by default:
// a record whose every requirement set is non-empty (Fishing Guild, Zanaris, Canifis, ...) needs a skill, quest or
// item that callers outside that area do not check, and a walk there fails or wastes a route search.
// Standing on the Morytania surface already implies Priest in Peril access, so knownBankRecordsFor / knownBanksFor
// include Canifis Bank (bank:canifis-bank:0) for departures from Morytania surface. Shilo Village works the same way: its
// gates open only after the quest, so an account inside the walls can use its bank (live HaggisBTW plan-25 stood at that
// bank and went 172 ticks to Draynor).
export const isMorytaniaSurfaceTile = (t: Tile): boolean =>
    t.level === 0 && ((t.x >= 3423 && t.x <= 3720 && t.z >= 3150 && t.z <= 3600) ||
        // The ground floor of the Slayer Tower extends west of the Paterdomus exit (m53_55.jm2).
        (t.x >= 3408 && t.x < 3423 && t.z >= 3536 && t.z <= 3579));
/** Inside the walls of Shilo Village: its bank, shops, river, gem rocks and mine stairs, without the yards at its two gates. */
export const inShiloVillage = (t: Tile): boolean => t.level === 0 && t.x >= 2818 && t.x <= 2877 && t.z >= 2948 && t.z <= 3006
    && !(t.x > 2867 && t.z < 2962) && !(t.x < 2821 && t.z > 3003);
/** Banks that need a quest, with the area where the account has proved that quest. */
const LOCAL_BANKS: readonly { site: string; from: (t: Tile) => boolean }[] = [
    { site: 'bank:canifis-bank:0', from: isMorytaniaSurfaceTile },
    { site: 'bank:shilo-village-bank:0', from: inShiloVillage },
];
let bankRecordsCache: Array<Tile & { site?: string }> | undefined;
let banks: Tile[] | undefined;
const localBanks = new Map<string, Tile & { site?: string }>();
const withLocal = new Map<string, { records: Array<Tile & { site?: string }>; tiles: Tile[] }>();
type BankRecordRow = Tile & { site?: string; requires?: unknown };
const openBank = (b: BankRecordRow) => !Array.isArray(b.requires) || b.requires.some(r => Array.isArray(r) && r.length === 0);
export function knownBankRecords(): Array<Tile & { site?: string }> {
    if (bankRecordsCache) return bankRecordsCache;
    const dedicated = join(repoRoot, 'knowledge', 'banks.json');
    if (existsSync(dedicated)) {
        const parsed = JSON.parse(readFileSync(dedicated, 'utf8')) as unknown;
        const inner = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? (parsed as { banks?: unknown }).banks ?? parsed : undefined;
        const rows = Array.isArray(inner) ? inner as BankRecordRow[] : inner && typeof inner === 'object' ? Object.values(inner as Record<string, BankRecordRow>) : undefined;
        if (rows) {
            for (const { site } of LOCAL_BANKS) {
                const row = rows.find(r => r.site === site);
                if (row) localBanks.set(site, row);
            }
            return bankRecordsCache = rows.filter(openBank);
        }
    }
    return bankRecordsCache = Object.values((JSON.parse(readFileSync(join(repoRoot, 'packages', 'planner', 'src', 'haggis-travel.json'), 'utf8')) as { banks: Record<string, Tile & { site?: string }> }).banks);
}
export function knownBankRecordsFor(from?: Tile): Array<Tile & { site?: string }> {
    return withLocalBank(from)?.records ?? knownBankRecords();
}
function withLocalBank(from?: Tile) {
    const open = knownBankRecords();
    const site = from && LOCAL_BANKS.find(b => b.from(from))?.site, row = site && localBanks.get(site);
    if (!row) return undefined;
    const seen = withLocal.get(site);
    if (seen) return seen;
    const made = { records: [...open, row], tiles: [...knownBanks(), { x: row.x, z: row.z, level: row.level }] };
    withLocal.set(site, made);
    return made;
}
export function knownBanks(): Tile[] {
    return banks ??= knownBankRecords().map(b => ({ x: b.x, z: b.z, level: b.level }));
}
export function knownBanksFor(from?: Tile): Tile[] {
    return withLocalBank(from)?.tiles ?? knownBanks();
}

export type PlanFailureReason = 'no_route' | 'budget';
// `truncated`: a search ran out of time before the plan was found or before a cheaper bank stop was ruled out, so the
// plan is not known to be the cheapest.
export type PlanTripOutcome = { plan: TripPlan; reason?: undefined; truncated?: true } | { plan: null; reason: PlanFailureReason };

export function planTripOutcome(world: World, from: Tile, to: Tile, acct: Account, stock: BankStock | undefined, bankTiles: Tile[] = knownBanksFor(from), nearest = 3, routeOpts?: RouteOptions): PlanTripOutcome {
    const held = acct.coins ?? 0, take = Math.min(stock?.coins ?? 0, Math.max(0, TRIP_COINS - held));
    const banked = Object.entries(stock?.items ?? {}).filter(([, n]) => n > 0);
    const directOnly = (): PlanTripOutcome => {
        const d = world.route(from, to, acct, routeOpts);
        return d.ok ? { plan: { cost: d.cost, legs: d.legs } } : { plan: null, reason: d.reason === 'budget' ? 'budget' : 'no_route' };
    };
    if (take <= 0 && !banked.length) return directOnly();
    // Bank detours start on the departure plane. With no eligible bank
    // (e.g. the Watchtower top), skip the capped probe and bank bounds.
    const sameLevelBanks = bankTiles.filter(b => b.level === from.level);
    if (!sameLevelBanks.length) return directOnly();
    const counts = { ...acct.counts };
    for (const [i, n] of banked) counts[i] = (counts[i] ?? 0) + Math.min(n, BANK_ITEM_CAP);
    const richer: Account = {
        ...acct,
        coins: held + take,
        counts,
        items: [...new Set([...acct.items, ...banked.map(([i]) => i)])],
        packSlots: acct.packSlots ?? acct.items.length,
    };
    // With no fare coins to take and no travel or key door that the bank's items open, a bank stop gives the same routes
    // as the direct search plus a detour, so it is never cheaper. Each bank search costs a full route search (about 10 s
    // from Varrock West to Port Sarim; the 3 banks made the plan 40 s against 11 s direct, with the same cost).
    // This holds when the direct search found no route as well: the banks cannot open one, so the bank searches would
    // only run until the route budget ends (819 WALK_NO_ROUTE lines, each after up to 45 s).
    if (take <= 0 && world.routeGain && !world.routeGain(acct, richer)) return directOnly();
    // A direct route this cheap is not compared with bank stops. The search capped just above DIRECT_GOOD_ENOUGH finds
    // it when it exists, and it ends early when it does not.
    const cheap = world.route(from, to, acct, { ...routeOpts, maxCost: DIRECT_GOOD_ENOUGH + TIE_EPSILON });
    if (cheap.ok && cheap.cost <= DIRECT_GOOD_ENOUGH) return { plan: { cost: cheap.cost, legs: cheap.legs } };
    let best: TripPlan | null = null;
    let budgetHit = !cheap.ok && cheap.reason === 'budget';
    // Underground coordinates sit at z >= 6400 (surface z + 6400): project to surface z when ranking surface banks so
    // dungeon starts compare nearby local banks instead of northernmost Wilderness/Zanaris banks.
    const bankDist = (b: Tile) => {
        const at = (from.z >= 6400 && b.z < 6400) || (inZanaris(from) && !inZanaris(b)) ? surfaceTile(from) : from;
        return Math.max(Math.abs(b.x - at.x), Math.abs(b.z - at.z));
    };
    const freeSlots = Math.max(0, 28 - (acct.packSlots ?? acct.items.length));
    const lb = world.lowerBounds?.(from, to, acct, richer);
    const minGainTo = lb?.gainToGoal?.();
    const gainToFloor = minGainTo !== undefined && Number.isFinite(minGainTo) ? minGainTo : 0;
    // The banks are ranked before any full search, with no cap. A bank stop only beats direct if its post-bank leg uses
    // a bank-funded travel or door (`>= gainToFloor`), so a bank beside `to` (`lbTo ~ 0`) cannot outrank departure banks
    // and trigger an uncapped full-map search to the destination without coins or runes.
    const ranked = lb
        ? sameLevelBanks
            .map(b => {
                const lbFrom = lb.fromStart(b);
                const lbTo = Number.isFinite(lbFrom) ? lb.toGoal(b) : Infinity;
                const effTo = Math.max(lbTo, gainToFloor);
                return { b, lbFrom, lbTo, effTo, total: lbFrom + lbTo, effTotal: lbFrom + effTo };
            })
            .filter(x => Number.isFinite(x.total))
            .sort((a, b) => a.effTotal - b.effTotal || a.lbFrom - b.lbFrom || bankDist(a.b) - bankDist(b.b))
            .slice(0, 8)
        : undefined;
    const candidates = ranked
        ? ranked.map(x => x.b)
        : [...sameLevelBanks].sort((a, b) => bankDist(a) - bankDist(b)).slice(0, 8);
    // A bank stop beats the direct route only by a travel or door that the bank's coins or items open (lb.gain), and it
    // costs at least its bank's two bounds plus BANK_STOP_COST. So no bank below beats a direct route that costs no more
    // than the larger of the two floors (the direct route wins a tie), and a direct search capped there returns the
    // plan the bank searches would return, without them. On IronKilt's 202 logged walks of 150 tiles or less, bank
    // searches took 82.9 s of 128.5 s of search, and a bank stop won 5 of the 202 plans.
    if (ranked && (routeOpts?.deadline === undefined || performance.now() < routeOpts.deadline)) {
        const banksFloor = ranked.length ? ranked[0]!.effTotal + BANK_STOP_COST : Infinity;
        const floor = Math.max(banksFloor, (lb?.gain?.() ?? -Infinity) + BANK_STOP_COST);
        const direct = world.route(from, to, acct, Number.isFinite(floor) ? { ...routeOpts, maxCost: floor + TIE_EPSILON } : routeOpts);
        if (direct.ok) {
            if (direct.cost <= floor + TIE_EPSILON) return budgetHit ? { plan: { cost: direct.cost, legs: direct.legs }, truncated: true } : { plan: { cost: direct.cost, legs: direct.legs } };
        } else {
            if (!Number.isFinite(floor)) return { plan: null, reason: budgetHit || direct.reason === 'budget' ? 'budget' : 'no_route' };
            if (direct.reason === 'budget') budgetHit = true;
        }
    }
    const initial = Math.min(candidates.length, Math.max(0, Math.floor(nearest)));
    let bankRouteFound = false;
    let foundCost: number | undefined; // the cost of the last bank route found, before the free-slot check
    // A bank stop with a route item from the bank often costs far less than the direct route: the direct search with no
    // cap then measures a long walk around every teleport it lacks (17 s for 2618,3332 to 3092,3496, cost 586, against a
    // bank route of cost 211). The first-ranked bank is searched first, and its cost caps the direct search. The direct
    // route still wins a tie, as before: the cap sits just above the bank route's cost.
    const bankStop = (bank: Tile, cap: number | undefined, options = routeOpts): TripPlan | null | 'budget' => {
        const thereBound = cap !== undefined ? cap - BANK_STOP_COST : undefined;
        if (thereBound !== undefined && thereBound <= 0) return null;
        let thereMax = thereBound;
        if (lb) {
            const lbFrom = lb.fromStart(bank, thereBound);
            if (!Number.isFinite(lbFrom) || (thereBound !== undefined && lbFrom >= thereBound)) return null;
            const onCap = thereBound !== undefined ? thereBound - lbFrom : undefined;
            const lbTo = lb.toGoal(bank, onCap);
            if (!Number.isFinite(lbTo) || (onCap !== undefined && lbTo >= onCap)) return null;
            if (thereMax !== undefined && lbTo > 0) thereMax -= lbTo;
        }
        const there = world.route(from, bank, acct, thereMax !== undefined ? { ...options, maxCost: thereMax } : options);
        if (!there.ok) return there.reason === 'budget' ? 'budget' : null;
        if (cap !== undefined && there.cost + BANK_STOP_COST >= cap) return null;
        if (options?.deadline !== undefined && performance.now() >= options.deadline) return 'budget';
        const onBound = cap !== undefined ? cap - BANK_STOP_COST - there.cost : undefined;
        // A cast on the way to the bank spends pack runes, so the legs after the bank count only the runes left. Live:
        // HaggisIron with 3 air and 1 law cast Varrock Teleport to Edgeville bank, took 2 air for Camelot Teleport, and
        // stood at the bank with 2 air and no law ("Camelot teleport: cannot cast now (needs 5 airrune, 1 lawrune)").
        const spent = runesSpent(there.legs, acct.worn, acct.items);
        const onCounts = { ...counts }, packLeft: Record<string, number> = { ...acct.counts };
        for (const [i, n] of Object.entries(spent)) {
            onCounts[i] = Math.max(0, (onCounts[i] ?? 0) - n);
            packLeft[i] = Math.max(0, (packLeft[i] ?? 0) - n);
        }
        const on = world.route(bank, to, { ...richer, counts: onCounts }, onBound !== undefined ? { ...options, maxCost: onBound } : options);
        if (!on.ok) return on.reason === 'budget' ? 'budget' : null;
        foundCost = there.cost + BANK_STOP_COST + on.cost;
        bankRouteFound = true;
        const want = itemsFor(on.legs, onCounts, acct.worn, acct.items), items: Record<string, number> = {};
        for (const [i, n] of Object.entries(want)) { const short = n - (packLeft[i] ?? 0); if (short > 0) items[i] = short; }
        // Fares for the legs after the bank, twice over for the way back, within what the bank holds.
        const fares = on.legs.reduce((n, l) => n + (l.kind === 'travel' ? l.travel.coins : 0), 0);
        const bankCoins = Math.min(take, fares > 0 ? fareFloatTake(held, stock?.coins ?? 0, fares) : 0);
        if (bankStopSlotsNeeded(acct, bankCoins, items) > freeSlots) return null;
        return { cost: there.cost + BANK_STOP_COST + on.cost, legs: there.legs, bank: { at: bank, coins: bankCoins, items, then: on.legs } };
    };
    const deadlinePassed = () => routeOpts?.deadline !== undefined && performance.now() >= routeOpts.deadline;
    // The first bank is searched once: with no cap, a bank with no route or too few free slots has none under any cap.
    const probed = candidates.length > 0 && !deadlinePassed();
    // Reserve half the remaining search time for the direct route. A bank probe that hits its limit can
    // retry below with the direct cost cap and the original deadline.
    const now = performance.now();
    const probeOptions = routeOpts?.deadline === undefined ? routeOpts
        : { ...routeOpts, deadline: now + (routeOpts.deadline - now) / 2 };
    const first = probed ? bankStop(candidates[0]!, undefined, probeOptions) : null;
    const firstFound = foundCost;
    if (first === 'budget') budgetHit = true;
    const probe = first && first !== 'budget' ? first : null;
    if (!deadlinePassed()) {
        const direct = world.route(from, to, acct, probe ? { ...routeOpts, maxCost: probe.cost + TIE_EPSILON } : routeOpts);
        if (direct.ok) best = { cost: direct.cost, legs: direct.legs };
        else if (direct.reason === 'budget') budgetHit = true;
    } else budgetHit = true;
    if (probe && (!best || probe.cost < best.cost)) best = probe;
    // A found bank route ends the search at the initial group only when it beats the direct route, as when the first
    // bank was searched under the direct route's cap.
    if (firstFound !== undefined && best && !best.bank && firstFound >= best.cost) bankRouteFound = false;
    for (let index = probed && first !== 'budget' ? 1 : 0; index < candidates.length; index++) {
        if (index === initial && bankRouteFound) break;
        if (deadlinePassed()) { budgetHit = true; break; }
        const r = bankStop(candidates[index]!, best?.cost);
        if (r === 'budget') budgetHit = true;
        else if (r && (!best || r.cost < best.cost)) best = r;
        if (best && best.cost - BANK_STOP_COST <= 0) break;
    }
    if (best) return budgetHit ? { plan: best, truncated: true } : { plan: best };
    return { plan: null, reason: budgetHit ? 'budget' : 'no_route' };
}

export function planTrip(world: World, from: Tile, to: Tile, acct: Account, stock: BankStock | undefined, bankTiles: Tile[] = knownBanksFor(from), nearest = 3, routeOpts?: RouteOptions): TripPlan | null {
    return planTripOutcome(world, from, to, acct, stock, bankTiles, nearest, routeOpts).plan;
}

// The last bank snapshot the status file holds (packages/core/src/status.ts writes it when a bank is open).
export function bankStock(name: string, opts: { server?: string; base?: string } = {}): BankStock | undefined {
    const base = opts.base ?? repoRoot;
    const dirs = opts.server && isLocalServer(opts.server)
        ? [simStatusDir(base), join(practiceRoot(base), 'status')]
        : statusReadDirs(base);
    for (const dir of dirs) {
        try {
            const st = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as { server?: string; bank?: { id: number; count: number }[] };
            if (opts.server && st.server && (isLocalServer(opts.server) ? st.server !== opts.server : isLocalServer(st.server))) continue;
            if (!Array.isArray(st.bank)) return undefined;
            const items: Record<string, number> = {};
            let coins = 0;
            for (const i of st.bank) {
                if (i.id === 995) { coins += i.count; continue; }
                const n = itemName(i.id);
                if (n) items[n] = (items[n] ?? 0) + i.count;
            }
            return { coins, items };
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
            return undefined;
        }
    }
    return undefined;
}

export const itemName = (id: number) => itemsById().get(id)?.debugname;
export const itemIdOf = (name: string) => itemsByDebugname().get(name)?.id;

type BankObservation={generation:number;items:{id:number;count:number}[]};
type BankSession = { tick(): number; onTick?(cb: () => void): () => void; sdk: { getState(): any }; bankObservation?():BankObservation|null; bot: { openBank(): Promise<{ success: boolean; message?: string }>; withdrawItem(row: unknown, count: number): Promise<unknown>; closeBank(): Promise<unknown> } };
type BankTakeResult={ok:boolean;detail:string;shortfalls?:Record<number,number>;unknown?:boolean};
function countRowsById(rows: readonly { id: number; count: number }[] | undefined, id: number): number {
    if (!rows) return 0;
    let total = 0;
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]!;
        if (row.id === id) total += row.count;
    }
    return total;
}
// Bounds a bank stop by both game ticks (for fast lockstep parity with live) and wall clock (for dead sockets).
async function withBankStopDeadline<T>(
    s: Pick<BankSession, 'tick' | 'onTick'>,
    wallMs: number,
    maxTicks: number,
    work: () => Promise<T>,
    onTimeout: () => T,
): Promise<T> {
    throwIfExecutionAborted();
    const startTick = s.tick();
    if (maxTicks <= 0) return onTimeout();
    const parent = executionContext.getStore();
    const controller = new AbortController();
    const timedOut = new Error('Deadline exceeded');
    const abortParent = () => controller.abort(parent?.signal.reason);
    parent?.signal.addEventListener('abort', abortParent, { once: true });
    const timer = setTimeout(() => controller.abort(timedOut), Math.max(0, wallMs));
    const offTick = typeof s.onTick === 'function'
        ? s.onTick(() => { if (s.tick() - startTick >= maxTicks) controller.abort(timedOut); })
        : undefined;
    try {
        return await executionContext.run({ ...parent, signal: controller.signal }, () => abortable(work()));
    } catch (error) {
        if (error === timedOut) return onTimeout();
        throw error;
    } finally {
        clearTimeout(timer);
        offTick?.();
        parent?.signal.removeEventListener('abort', abortParent);
        if (!controller.signal.aborted) controller.abort(new Error('Action finished'));
    }
}
// Takes the whole route supply only after a current bank observation funds every line. Each withdrawal needs paired
// bank debit and pack credit in a newer bank generation; an unresolved action is never sent again here.
/**
 * A withdrawal of n is done when the pack gained exactly n and the bank view, if the bank still reads open, shows the
 * debit. A bank that reads closed after the withdrawal (the server closed it in the tick of the withdrawal, as after a
 * leaveBank of the same tick) has no view to read: the exact pack gain is the proof. Route chain 03-thieve-knights, the
 * elena walk from the Ardougne north bank: "withdraw outcome unknown 563:1/1" in 10 of 10 runs, the law in the pack.
 */
export function settledTake(after: BankObservation | null, beforeGeneration: number, gained: number, n: number, debited: () => boolean): boolean {
    if (gained !== n) return false;
    return !after || after.generation > beforeGeneration && debited();
}

export async function takeItems(s: BankSession, coins: number, want: Record<string, number>, waitTicks: (n: number) => Promise<unknown>, options:{stop?:()=>boolean;deadline?:number;timeoutTicks?:number;keepOpen?:boolean}={}): Promise<BankTakeResult> {
    const held = (id: number) => countRowsById(s.sdk.getState()?.inventory, id);
    const list = [...(coins > 0 ? [[995, coins] as const] : []), ...Object.entries(want).map(([n, c]) => [itemIdOf(n), c] as const)];
    if (list.some(([id]) => id === undefined)) return { ok: false, detail: `unknown item in ${JSON.stringify(want)}` };
    if(!Number.isSafeInteger(coins)||coins<0||list.some(([,n])=>!Number.isSafeInteger(n)||n<1))return {ok:false,detail:'invalid bank route supply count'};
    const required=new Map<number,number>();for(const[id,n]of list as [number,number][])required.set(id,(required.get(id)??0)+n);
    const startTick=s.tick(),maxTicks=options.timeoutTicks??DEFAULT_BANK_STOP_TICKS;
    const stopped=()=>options.stop?.()||executionContext.getStore()?.signal.aborted||s.tick()-startTick>=maxTicks||options.deadline!==undefined&&performance.now()>=options.deadline;
    // In the tick that leaveBank closed the bank, CLOSE_MODAL already used 1 of the 5 USER_EVENT packets
    // (CloseModal.ts:5, NetworkPlayer.ts:70), so the server still serves up to BANK_BATCH_MAX - 1 instant preset
    // withdrawals of that tick before it closes the bank (route chain 03-thieve-knights, the elena walk: closeModal and
    // bankWithdraw 1 at tick 38820). Anything needing more packets or Withdraw-X waits for the next tick so the close
    // does not drop a spilled packet or remove the count dialog (bench extra:legends-wall-resume-laws).
    const canBatch=hasFastBankDirect(s);
    const decomposed=canBatch?[...required.values()].map(n=>decomposeBankPresets(n,BANK_BATCH_MAX)):[];
    const leaveBudget=BANK_BATCH_MAX-1-(s.sdk.getState()?.bank?.noteMode===true?1:0);
    const leavePackets=canBatch&&decomposed.every((d):d is number[]=>d!==null)?decomposed.reduce((sum,d)=>sum+d.length,0):Infinity;
    const inLeaveTick=canBatch&&leavePackets<=leaveBudget&&bankLeftThisTick(s);
    const current=()=>(inLeaveTick&&bankLeftThisTick(s)?!!s.sdk.getState()?.bank?.isOpen:bankOpenNow(s))?s.bankObservation?.()??null:null;
    const stored=(observation:BankObservation,id:number)=>countRowsById(observation.items,id);
    return withBankStopDeadline(s,Math.max(0,(options.deadline??performance.now()+30_000)-performance.now()),maxTicks,async()=>{
        let opening=false,dispatched=false,result:BankTakeResult;
        const perform=async():Promise<BankTakeResult>=>{
            if(stopped())return {ok:false,detail:'bank stop stopped'};
            // A bank left in this tick (leaveBank) reads open and closes at the end of the tick, with any bank opened in it.
            if(bankLeftThisTick(s)&&!inLeaveTick)await waitTicks(1);
            const prior=s.bankObservation?.(),alreadyCurrent=current(),wasCurrent=!!alreadyCurrent,generation=prior?.generation??-1;
            opening=true;
            if(!wasCurrent){
                if(canBatch){
                    const opened=await ensureBankOpen(s as any,{stop:stopped});
                    if(!opened.ok)return {ok:false,detail:`bank did not open: ${opened.message??''}`};
                }else{
                    const opened=await s.bot.openBank();
                    if(!opened.success)return {ok:false,detail:`bank did not open: ${opened.message??''}`};
                }
            }
            const fresh=()=>{const observation=current();return observation&&(wasCurrent||observation.generation>generation)?observation:null;};
            for(let i=0;i<10&&!fresh()&&!stopped();i++)await waitTicks(1);
            const observation=fresh();if(!observation||stopped())return {ok:false,detail:'bank observation unavailable',unknown:true};
            const obsCounts=new Map<number,number>();
            for(let i=0;i<observation.items.length;i++){const row=observation.items[i]!;obsCounts.set(row.id,(obsCounts.get(row.id)??0)+row.count);}
            const shortfalls:Record<number,number>={};
            for(const[id,n]of required){const short=n-(obsCounts.get(id)??0);if(short>0)shortfalls[id]=short;}
            if(Object.keys(shortfalls).length)return {ok:false,detail:'withdraw short '+JSON.stringify(shortfalls),shortfalls};
            // The SDK resolves exact bank slots from its own snapshot. Index rows once before the first dispatch.
            const bankRows=new Map<number,any>();
            const rawBankItems:any[]=s.sdk.getState()?.bank?.items??[];
            for(let i=0;i<rawBankItems.length;i++){const row=rawBankItems[i];if(row&&!bankRows.has(row.id))bankRows.set(row.id,row);}
            for(const id of required.keys())if(!bankRows.has(id))return {ok:false,detail:'bank withdrawal rows unavailable',unknown:true};
            const instantReqs:[number,number][]=[],customReqs:[number,number][]=[];
            for(const entry of required){
                if(canBatch&&decomposeBankPresets(entry[1],BANK_BATCH_MAX)!==null)instantReqs.push(entry);
                else customReqs.push(entry);
            }
            if(instantReqs.length){
                if(stopped())return {ok:false,detail:'bank stop stopped'};
                const before=current();
                if(!before)return {ok:false,detail:'bank observation unavailable before withdrawal',unknown:true};
                const snap=instantReqs.map(([id,n])=>({id,n,packBefore:held(id),bankBefore:stored(before,id)}));
                for(const r of snap)if(r.bankBefore<r.n)return {ok:false,detail:'bank stock changed before withdrawal '+r.id,shortfalls:{[r.id]:r.n-r.bankBefore}};
                const beforeGeneration=before.generation;
                dispatched=true;
                await withdrawBatchFast(s as any,snap.map(r=>({id:r.id,amount:r.n})),(pred,limit)=>new Promise<boolean>(async resolve=>{
                    if(pred())return resolve(true);
                    for(let k=0;k<limit&&!stopped();k++){await waitTicks(1);if(pred())return resolve(true);}
                    resolve(pred());
                }),{timeoutTicks:5,requireObservation:true});
                const after=current();
                for(const r of snap){
                    const ok=settledTake(after,beforeGeneration,held(r.id)-r.packBefore,r.n,()=>stored(after!,r.id)===r.bankBefore-r.n);
                    if(ok)continue;
                    // Only fall back to 10-tick withdrawItem when observation confirms zero debit and zero credit occurred.
                    const untouched=!!after&&held(r.id)===r.packBefore&&stored(after,r.id)===r.bankBefore;
                    if(untouched){
                        const liveItems:any[]=s.sdk.getState()?.bank?.items??[];
                        let row=bankRows.get(r.id);
                        if(!row||!liveItems.includes(row))row=liveItems.find((i:any)=>i.id===r.id);
                        if(row){
                            const retryGen=after.generation;
                            try{await s.bot.withdrawItem(row,r.n);}catch{/* Reconcile a dispatch whose reply was lost. */}
                            const matched=()=>{const cur=current();return !!cur&&cur.generation>retryGen&&held(r.id)===r.packBefore+r.n&&stored(cur,r.id)===r.bankBefore-r.n;};
                            for(let i=0;i<10&&!matched()&&!stopped();i++)await waitTicks(1);
                            if(matched())continue;
                        }
                    }
                    return {ok:false,detail:`withdraw outcome unknown ${r.id}:${held(r.id)-r.packBefore}/${r.n}`,unknown:true};
                }
            }
            for(const[id,n]of customReqs){
                if(stopped())return {ok:false,detail:'bank stop stopped'};
                const liveItems:any[]=s.sdk.getState()?.bank?.items??[];
                let row=bankRows.get(id);
                if(!row||!liveItems.includes(row))row=liveItems.find((i:any)=>i.id===id);
                const before=current();
                if(!row||!before)return {ok:false,detail:'bank observation unavailable before withdrawal',unknown:true};
                const packBefore=held(id),bankBefore=stored(before,id),beforeGeneration=before.generation;
                if(bankBefore<n)return {ok:false,detail:'bank stock changed before withdrawal '+id,shortfalls:{[id]:n-bankBefore}};
                dispatched=true;try{await s.bot.withdrawItem(row,n);}catch{/* Reconcile a dispatch whose reply was lost. */}
                const matched=()=>{const after=current();return settledTake(after,beforeGeneration,held(id)-packBefore,n,()=>stored(after!,id)===bankBefore-n);};
                for(let i=0;i<5&&!matched()&&!stopped();i++)await waitTicks(1);
                if(!matched())return {ok:false,detail:`withdraw outcome unknown ${id}:${held(id)-packBefore}/${n}`,unknown:true};
            }
            return {ok:true,detail:`took ${[...required].map(([id,n])=>`${id}x${n}`).join(',')}`};
        };
        try{result=await perform();}catch(error){if(executionContext.getStore()?.signal.aborted)throw error;result={ok:false,detail:'bank stop '+String(error),unknown:dispatched||opening};}
        if(opening&&!options.keepOpen&&!executionContext.getStore()?.signal.aborted)try{await s.bot.closeBank();}catch(error){result={...result,ok:false,detail:result.detail+'; bank close '+String(error),unknown:true};}
        return result;
    },()=>({ok:false,detail:'bank stop deadline',unknown:true}));
}
