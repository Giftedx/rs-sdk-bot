// Pure logistics helpers for couriers, allocation, routing, funding, payout preparation, and fleet orders.
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { COOKED_FOOD_BASE_IDS, foodStock, hasDelivery, hasPayout, selectCookedFoodSource, type DemandNear } from '../../../core/src/bank-demand';
import { depositBatchFast, ensureBankOpen, fastBankWaitUntil, hasFastBankDirect, isInstantBankAmount, withdrawBatchFast } from '../../../core/src/bank-trip';
import { countItems, serverFromEnv } from '../../../core/src/bot';
import { cargoAccountServer, exactItem } from '../../../core/src/cargo';
import { depositObserved } from '../../../core/src/deposit';
import { FLEET_DIR } from '../../../core/src/fleet';
import {
    clearPreloginFailure,
    orderLines,
    readPreloginFailure,
    validOrder,
    writePreloginFailure,
    writeTradeReceipt,
    type Order,
    type PreloginFailure,
    type Receipt,
    type TradeLine,
    type TradeReceipt,
    type TradeRole,
} from '../../../core/src/fleet-trade-settlement';
import type { Session } from '../../../core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../../core/src/ledger';
import { laterProcessHolds, processStartTimes } from '../../../core/src/proc';
import { liveLogoutRef } from '../../../core/src/session-admission';
import { fleetStateFile } from '../../../core/src/practice-paths';
import { readLogoutProof } from '../../../core/src/session-lifecycle';
import { loadItems } from '../../../knowledge/src/runtime-catalog';
import { pidAlive } from '../../../core/src/session-takeover';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { ARDY_BANK, DRAYNOR_BANK, type CourierTile } from './courier-banks';
import { ownedAccounts } from '../../../core/src/tradeguard';
import type { Tile } from '../../../core/src/world';
import { withExecutionDeadline } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { TradeItem, TradeResult } from '../../../../vendor/rs-sdk/sdk/types';
import { meetingTiles } from './location';
import { ACCOUNT_NAME_RE, parseCoins, parseFanin, parseFanout, parseHandoff } from './preflight';
import {
    TRADE_CONFIRM_ACCEPT,
    TRADE_MAIN_ACCEPT,
    TRADE_OFFER_INV,
    fastDualTrade,
    fastServeTrade,
    fastTradeSession,
    hasFastTradeDirect,
} from './trade-fast';
import { REPO_ROOT } from './types';

export {
    TRADE_CONFIRM_ACCEPT,
    TRADE_MAIN_ACCEPT,
    TRADE_OFFER_INV,
    clearPreloginFailure,
    fastDualTrade,
    fastServeTrade,
    fastTradeSession,
    hasFastTradeDirect,
    orderLines,
    parseCoins,
    parseFanin,
    parseFanout,
    readPreloginFailure,
    validOrder,
    writePreloginFailure,
    writeTradeReceipt,
    type Order,
    type PreloginFailure,
    type Receipt,
    type TradeLine,
    type TradeReceipt,
    type TradeRole,
};

export async function withTradeWaitPhase<T>(s: object, fn: () => Promise<T>): Promise<T> {
    const prev = ledgerPhaseOf(s);
    setLedgerPhase(s, 'trade-wait');
    try {
        return await fn();
    } finally {
        setLedgerPhase(s, prev);
    }
}

export function partnerStatusInactive(
    name: string,
    server: string,
    rootDir = REPO_ROOT,
    options: { maxAgeMs?: number; near?: { x: number; z: number; level?: number; maxDist: number } } = {},
): boolean {
    if (existsSync(join(rootDir, '.practice', `stop-${name}`))) return true;
    const file = join(rootDir, '.practice', 'status', `${name}.json`);
    if (!existsSync(file)) return false;
    try {
        const st = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof st?.name === 'string' && st.name.toLowerCase() !== name.toLowerCase()) return false;
        if (typeof st?.server === 'string' && st.server.toLowerCase() !== server.toLowerCase()) return false;
        if (st?.result) return true;
        if (Number.isFinite(st?.at) && Date.now() - st.at > (options.maxAgeMs ?? 45_000)) return true;
        if (options.near && st?.pos && Number.isFinite(st.pos.x) && Number.isFinite(st.pos.z)) {
            const levelOk = (options.near.level ?? 0) === (st.pos.level ?? 0);
            const dist = Math.max(Math.abs(st.pos.x - options.near.x), Math.abs(st.pos.z - options.near.z));
            if (!levelOk || dist > options.near.maxDist) return true;
        }
        return false;
    } catch {
        return false;
    }
}

// --- Coin / Fan-out / Fan-in / Note-Courier Preflight Helpers ---

const coinsIn = (items: { id: number; count: number }[]) => items.filter(i => i.id === 995).reduce((n, i) => n + i.count, 0);
export type CoinState = { bank: number; pack: number };

export function exactCoinDelta(before: CoinState[], after: CoinState[], amount: number, reserve = 0): boolean {
    return Number.isSafeInteger(amount) && amount > 0 && before.length === 2 && after.length === 2
        && Number.isSafeInteger(reserve) && reserve >= 0 && reserve <= 2147483647 && after[0]!.bank >= reserve
        && [...before, ...after].every(s => Number.isSafeInteger(s.bank) && s.bank >= 0 && Number.isSafeInteger(s.pack) && s.pack >= 0)
        && before[0]!.bank - after[0]!.bank === amount && after[1]!.bank - before[1]!.bank === amount
        && before.every((s, i) => s.pack === after[i]!.pack);
}

export async function prepareCoinSlot(s: Session, check: () => void) {
    check();
    const pack = s.sdk.getInventory();
    if (coinsIn(pack) || pack.length < 28) return;
    const item = pack.find(i => pack.filter(other => other.id === i.id).length === 1) ?? pack.at(-1)!;
    await depositObserved(s, item);
    if (!await waitUntil(s, () => { check(); return s.sdk.getInventory().length < 28; }, { timeoutTicks: 20 })) {
        throw Error(`coin pack full: ${s.name}`);
    }
}

export function coinTradeObservation(s: Session, partnerName: string) {
    const state = s.sdk.getState(), player = state?.player;
    const partner = s.sdk.findNearbyPlayer(exactItem(partnerName));
    const bank = s.bankObservation?.();
    return {
        account: s.name,
        tick: s.tick(),
        position: player ? { x: player.worldX, z: player.worldZ, level: player.level } : null,
        partner: partner ? { name: partner.name, index: partner.index, x: partner.x, z: partner.z, distance: partner.distance, reachable: partner.reachable ?? null } : null,
        bankOpen: state?.bank?.isOpen ?? null,
        bank: bank ? { generation: bank.generation, coins: coinsIn(bank.items) } : null,
        pack: coinsIn(s.sdk.getInventory()),
        trade: s.sdk.getTradeState(),
    };
}

export function courierRecord(c: { donor: string; receiver: string }, argv: string[], env: Record<string, string | undefined>) {
    const normalizedArgv = argv[0] === 'coin-courier' ? argv : ['coin-courier', ...argv];
    return { script: 'scripts/aio-logistics.ts', argv: normalizedArgv, env: { ...env, COORDINATOR_PARTICIPANTS: JSON.stringify([c.donor, c.receiver]) } };
}

export const heldItems = (items: readonly { id: number; count: number }[], id: number) => {
    let total = 0;
    for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.id === id) total += item.count;
    }
    return total;
};

// --- Courier Cargo, Separation, Allocation, Route & Purchase Helpers ---

type CargoItem = { id?: number; name: string; count: number };
type SlotItem = { id: number; name: string; count: number; slot: number };
export interface SeparationDeps {
    inventory(): readonly SlotItem[];
    bank(): readonly SlotItem[] | null;
    openBank(): Promise<boolean>;
    closeBank(): Promise<boolean>;
    deposit(item: SlotItem): Promise<boolean>;
    withdraw(item: SlotItem, count: number): Promise<boolean>;
    tradeNotes(count: number): Promise<{ success: boolean; given: number }>;
    observed(predicate: () => boolean): Promise<boolean>;
}

export async function separateTroutNotes(d: SeparationDeps): Promise<number> {
    const count = (items: readonly SlotItem[], id: number) => items.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const food = count(d.inventory(), 333), notes = count(d.inventory(), 334);
    const fail = (why: string) => new Error(`no delivery progress: need-bank-separation ${why}`);
    if (!food || !notes || d.inventory().some(i => /^trout$/i.test(i.name) && i.id !== 333 && i.id !== 334)) throw fail('identity unknown');
    if (!await d.openBank() || !d.bank()) throw fail('bank readiness unknown');
    const bankBefore = count(d.bank()!, 333);
    let problem: unknown;
    try {
        const item = d.inventory().find(i => i.id === 333);
        if (!item || !await d.deposit(item) || !await d.observed(() => count(d.inventory(), 333) === 0
            && count(d.inventory(), 334) === notes && !!d.bank() && count(d.bank()!, 333) === bankBefore + food)) throw fail('deposit not conserved');
        if (!await d.closeBank()) throw fail('cannot close bank');
        const trade = await d.tradeNotes(notes);
        if (!trade.success || trade.given !== notes || !await d.observed(() => count(d.inventory(), 333) === 0 && count(d.inventory(), 334) === 0)) {
            throw fail('notes transfer not verified');
        }
    } catch (e) {
        problem = e;
    } finally {
        const missing = food - count(d.inventory(), 333);
        if (missing < 0) throw fail('restore inventory changed');
        if (missing > 0) {
            if (!await d.openBank() || !d.bank() || count(d.bank()!, 333) !== bankBefore + missing) throw fail('restore bank delta unknown; food remains banked');
            const item = d.bank()!.find(i => i.id === 333);
            if (!item || !await d.withdraw(item, missing) || !await d.observed(() => count(d.inventory(), 333) === food
                && !!d.bank() && count(d.bank()!, 333) === bankBefore)) throw fail('restore incomplete; inspect banked working food');
        } else if (!d.bank() || count(d.bank()!, 333) !== bankBefore) {
            throw fail('bank conservation unknown');
        }
        if (!await d.closeBank()) throw fail('restore cannot close bank');
    }
    if (problem) throw problem;
    return notes;
}

type DeliveryJob = { account?: string; accounts?: string[]; script?: string; args?: string[]; goal?: string; enabled?: boolean; env?: Record<string, string> };

export function retainedTrout(env: Record<string, string | undefined> = {}): number {
    const raw = env.RETAIN_TROUT ?? '2';
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new Error('invalid RETAIN_TROUT');
    return Number(raw);
}

function pathBasename(p: string): string {
    const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    return idx >= 0 ? p.slice(idx + 1) : p;
}

function jobHasLowerAccount(job: { account?: unknown; accounts?: readonly unknown[] } | null | undefined, lowerName: string): boolean {
    if (!job) return false;
    if (typeof job.account === 'string' && job.account.toLowerCase() === lowerName) return true;
    const list = job.accounts;
    if (Array.isArray(list)) {
        for (let i = 0; i < list.length; i++) {
            const entry = list[i];
            if (typeof entry === 'string' && entry.toLowerCase() === lowerName) return true;
        }
    }
    return false;
}

export function courierCargo(inventory: readonly CargoItem[], reserve: number): { items: { name: string; count: number }[]; blocked: string[] } {
    const valid: CargoItem[] = [];
    let unnotedTrout = 0;
    let hasOtherTrout = false;
    for (let i = 0; i < inventory.length; i++) {
        const item = inventory[i];
        if (!item || typeof item.name !== 'string' || !Number.isSafeInteger(item.count) || item.count <= 0) continue;
        if (item.name.length === 5 && item.name.toLowerCase() === 'coins') continue;
        valid.push(item);
        if (reserve > 0 && item.name.length === 5 && item.name.toLowerCase() === 'trout') {
            if (!Number.isSafeInteger(item.id)) return { items: [], blocked: ['Trout: identity unknown'] };
            if (item.id === 333) unnotedTrout += item.count;
            else hasOtherTrout = true;
        }
    }
    if (reserve > 0 && unnotedTrout > 0 && hasOtherTrout) return { items: [], blocked: ['Trout: need-bank-separation'] };
    const amounts = new Map<string, { name: string; count: number }>();
    let left = reserve;
    for (let i = 0; i < valid.length; i++) {
        const item = valid[i]!;
        const kept = item.id === 333 ? Math.min(left, item.count) : 0;
        left -= kept;
        const count = item.count - kept;
        if (count <= 0) continue;
        const key = item.name.toLowerCase();
        const prior = amounts.get(key);
        if (prior) prior.count += count;
        else amounts.set(key, { name: item.name, count });
    }
    return { items: Array.from(amounts.values()), blocked: [] };
}

export function courierDeliveryWaiting(
    names: readonly string[],
    near?: DemandNear,
    jobs?: readonly DeliveryJob[],
    readStatus = (name: string): any => JSON.parse(readFileSync(resolve(REPO_ROOT, '.practice/status', `${name}.json`), 'utf8')),
    now = Date.now(),
): boolean {
    if (!jobs) {
        try {
            const plan = JSON.parse(readFileSync(resolve(REPO_ROOT, 'swarm.json'), 'utf8'));
            if (!Array.isArray(plan.jobs)) throw new Error('missing jobs');
            jobs = plan.jobs;
        } catch {
            console.warn('DELIVERY demand unknown: cannot read swarm plan');
            return false;
        }
    }
    for (let nIdx = 0; nIdx < names.length; nIdx++) {
        const name = names[nIdx]!;
        if (!ACCOUNT_NAME_RE.test(name)) continue;
        try {
            const status = readStatus(name);
            const lowerName = name.toLowerCase();
            const jobList = jobs!;
            let job: DeliveryJob | undefined;
            for (let jIdx = 0; jIdx < jobList.length; jIdx++) {
                const candidate = jobList[jIdx]!;
                if (jobHasLowerAccount(candidate, lowerName)) {
                    job = candidate;
                    break;
                }
            }
            const script = job?.script ? pathBasename(job.script) : undefined;
            let role: string | undefined;
            if (script === 'aio-logistics.ts' && job?.args) {
                for (let aIdx = 0; aIdx < job.args.length; aIdx++) {
                    const a = job.args[aIdx]!;
                    if (!a.includes('=') && !a.startsWith('-')) {
                        role = a.toLowerCase();
                        break;
                    }
                }
            }
            const isFoodCourier = script === 'foodcourier.ts' || role === 'food-courier';
            const isNoteCourier = script === 'note-courier.ts' || role === 'note-courier';
            if (isFoodCourier && job?.env?.OUTBOUND_ONLY === '1') continue;
            if (!isNoteCourier) {
                if (hasDelivery(status, now, near)) return true;
                continue;
            }
            const goal = typeof status?.goal === 'string' ? status.goal.trim() : '';
            const goalFile = goal ? pathBasename(goal) : '';
            const matchesGoalScript = !!goal && (
                goalFile === script
                || (script === 'aio-logistics.ts' && goalFile === 'note-courier.ts')
            );
            if (!goal || !(matchesGoalScript || (!goal.endsWith('.ts') && goal === job?.goal?.trim()))) continue;
            const cargo = courierCargo(status?.inventory ?? [], retainedTrout(job?.env));
            if (cargo.blocked.length === 0 && hasDelivery({ ...status, inventory: cargo.items }, now, near)) return true;
        } catch {
            continue;
        }
    }
    return false;
}

export function courierFoodAllocation(counts: readonly number[], need: number, perType = 0, total = 0): number[] {
    if ([need, perType, total, ...counts].some(n => !Number.isSafeInteger(n) || n < 0)) throw Error('Invalid courier food budget');
    let remaining = Math.min(need, total > 0 ? total : Infinity);
    return counts.map(count => {
        const amount = Math.min(remaining, count, perType > 0 ? perType : Infinity);
        remaining -= amount;
        return amount;
    });
}

export function noteCourierPreflight(
    argv: readonly string[],
    env: Record<string, string | undefined> = process.env,
    deps: { serverOf: (name: string) => string; owned: (server: string) => ReadonlySet<string> } = { serverOf: cargoAccountServer, owned: ownedAccounts },
) {
    const courierName = argv[0] ?? 'Bigpackage', bankerName = argv[1] ?? 'Moneyshot';
    if (![courierName, bankerName].every(name => ACCOUNT_NAME_RE.test(name)) || courierName.toLowerCase() === bankerName.toLowerCase()) {
        throw Error('note courier requires distinct valid courier and banker accounts');
    }
    const cap = Number(argv[2] ?? env.CAP ?? 15000), maxDeliveries = env.MAX_DELIVERIES === undefined ? undefined : Number(env.MAX_DELIVERIES);
    if (!Number.isSafeInteger(cap) || cap < 1 || maxDeliveries !== undefined && (!Number.isSafeInteger(maxDeliveries) || maxDeliveries < 1)) {
        throw Error('note courier CAP and MAX_DELIVERIES must be positive safe integers');
    }
    const reserve = retainedTrout(env), server = deps.serverOf(courierName);
    if (deps.serverOf(bankerName).toLowerCase() !== server.toLowerCase()) throw Error('note courier and banker must use the same server');
    if (!deps.owned(server).has(bankerName.toLowerCase())) throw Error('note courier banker must be an authenticated owned account on its server');
    return { courierName, bankerName, cap, maxDeliveries, reserve, server };
}

export function noteCourierOwned(
    courierName: string,
    bankerName: string,
    server: string,
    actualServer: string | undefined,
    lookup: (server: string) => ReadonlySet<string> = ownedAccounts,
): ReadonlySet<string> {
    if (actualServer?.toLowerCase() !== server.toLowerCase()) throw Error('note courier authenticated endpoint mismatch');
    const owned = lookup(server);
    if (!owned.has(courierName.toLowerCase()) || !owned.has(bankerName.toLowerCase())) {
        throw Error('note courier and banker must be authenticated owned accounts on their server');
    }
    return owned;
}

export { ARDY_BANK, DRAYNOR_BANK, type CourierTile };

export const NORTH_BANK: CourierTile = { x: 2619, z: 3332 };
export const SARIM: CourierTile = { x: 3029, z: 3217 };
export const NORTH_TO_SOUTH: CourierTile = { x: 2644, z: 3293 };
export const BOAT_FARES_OUT = 60;
export const BOAT_FARES_ROUND = 120;
export type OutboundStart = 'boat-south' | 'boat-north' | 'land' | 'refuse';
export type RoutePoint = [number, number, number];
export const LUMBRIDGE_TO_DRAYNOR: RoutePoint[] = [
    [3226, 3250, 2], [3180, 3258, 3], [3100, 3285, 3],
    [3089, 3266, 2], [3092, 3250, 1], [DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2],
];

export function selectFoodSource(names: readonly string[], statuses: readonly any[], owned: ReadonlySet<string>, now: number, minimum = 1, server = 'rs-sdk-demo.fly.dev'): string | undefined {
    if (names.some(n => typeof n !== 'string')) return undefined;
    return selectCookedFoodSource(names, statuses, owned, now, minimum, server);
}

export function featherPurchaseAmount(cap: number, name: string, status: any, now: number, server = 'rs-sdk-demo.fly.dev'): number {
    if (typeof status?.name !== 'string' || status.name.toLowerCase() !== name.toLowerCase() || status.server !== server
        || status.result || !Number.isFinite(status.at) || now - status.at < 0 || now - status.at >= 30000
        || !Array.isArray(status.inventory) || !status.inventory.every((i: any) => Number.isSafeInteger(i?.id) && i.id >= 0 && Number.isSafeInteger(i.count) && i.count > 0)) {
        return cap;
    }
    const stock = status.inventory.filter((i: any) => i.id === 314).reduce((n: number, i: any) => n + i.count, 0);
    return Number.isSafeInteger(stock) ? Math.min(cap, Math.max(0, 1000 - stock)) : cap;
}

export function foodDeficit(name: string, status: any, now: number, buffer = 80, server = 'rs-sdk-demo.fly.dev'): number | undefined {
    const rows = (v: any) => Array.isArray(v) && v.every(i => Number.isSafeInteger(i?.id) && i.id >= 0 && Number.isSafeInteger(i.count) && i.count > 0);
    if (!Number.isSafeInteger(buffer) || buffer < 1 || typeof status?.name !== 'string' || status.name.toLowerCase() !== name.toLowerCase()
        || status.server !== server || status.result || !Number.isFinite(status.at) || now - status.at < 0 || now - status.at >= 30000
        || !Number.isFinite(status.bankAt) || status.bankAt <= 0 || status.bankAt > now || !rows(status.bank) || !rows(status.inventory)) {
        return undefined;
    }
    const food = foodStock(status.bank.filter((i: { id: number }) => COOKED_FOOD_BASE_IDS.has(i.id))) + foodStock(status.inventory);
    return Number.isSafeInteger(food) ? Math.max(0, buffer - food) : undefined;
}

export function foodRestockAmount(name: string, status: any, now: number, server = 'rs-sdk-demo.fly.dev'): number | undefined {
    const deficit = foodDeficit(name, status, now, 80, server);
    return deficit === undefined ? undefined : deficit > 0 ? deficit + 80 : 0;
}

export function deliveryRecipientAtBank(p: { worldX: number; worldZ: number; level: number } | null | undefined, players: readonly { name: string; distance: number }[], name: string, bank: CourierTile): boolean {
    return p?.level === 0 && Math.max(Math.abs(p.worldX - bank.x), Math.abs(p.worldZ - bank.z)) <= 2
        && players.some(other => other.name.toLowerCase() === name.toLowerCase() && Number.isFinite(other.distance) && other.distance >= 0 && other.distance <= 2);
}

export function deliveryResume(p: { worldX: number; worldZ: number; level: number } | null | undefined, notes: number, farmers: number): 'bank' | 'karamja' | null {
    if (!Number.isSafeInteger(notes) || notes < 1 || !Number.isSafeInteger(farmers) || farmers < 1) return null;
    if (onKaramja(p)) return 'karamja';
    if (p?.level === 0 && Math.max(Math.abs(p.worldX - 2653), Math.abs(p.worldZ - 3302)) <= 16) return 'bank';
    const start = outboundStart(p);
    if (start === 'boat-south' || start === 'boat-north') return 'bank';
    return null;
}

export function onKaramja(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    return !!p && p.level === 0 && p.worldX >= 2760 && p.worldX <= 2965 && p.worldZ >= 3130 && p.worldZ <= 3235;
}

export function draynorApproach(p: { worldX: number; worldZ: number; level: number } | null | undefined): RoutePoint[] {
    if (p && p.level === 0 && p.worldX >= 3110) return LUMBRIDGE_TO_DRAYNOR;
    return [[DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2]];
}

const courierCheb = (a: CourierTile, p: { worldX: number; worldZ: number }) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));

export function outboundStart(p: { worldX: number; worldZ: number; level: number } | null | undefined): OutboundStart {
    if (!p || p.level !== 0) return 'refuse';
    if (courierCheb(ARDY_BANK, p) <= 10) return 'boat-south';
    if (courierCheb(NORTH_BANK, p) <= 10) return 'boat-north';
    if (p.worldX >= 2950 && courierCheb(SARIM, p) < courierCheb(ARDY_BANK, p)) return 'land';
    return 'refuse';
}

export function courierIslandProblem(combat: number | undefined): string | null {
    return Number.isSafeInteger(combat) && (combat ?? 0) >= 29
        ? null
        : 'Courier prerequisite: combat29 required for the Karamja scorpion crossing';
}

export function featherBatchAmount(coins: number, remaining: number): number {
    if (!Number.isSafeInteger(coins) || coins < 0 || !Number.isSafeInteger(remaining) || remaining < 0) return 0;
    return Math.max(0, Math.min(50, remaining, Math.floor((coins - BOAT_FARES_OUT) / 12)));
}

export function featherPurchaseEffect(beforeCoins: number, beforeFeathers: number, afterCoins: number, afterFeathers: number, requested: number) {
    if ([beforeCoins, beforeFeathers, afterCoins, afterFeathers, requested].some(n => !Number.isSafeInteger(n) || n < 0) || requested < 1 || requested > 50) {
        throw Error('Feather purchase observation unavailable');
    }
    const bought = afterFeathers - beforeFeathers, cost = beforeCoins - afterCoins;
    if (bought < 0 || bought > requested || cost < 0 || (bought === 0 ? cost !== 0 : cost < 1 || cost > bought * 12) || afterCoins < BOAT_FARES_OUT) {
        throw Error('Feather purchase debit/credit or return fares unconfirmed');
    }
    return { bought, cost };
}

// --- Banker Payout Helpers ---

export type PayoutItem = { name: string; count: number };

export function payoutItems(raw: unknown): PayoutItem[] {
    if (!Array.isArray(raw) || !raw.length) throw new Error('no payout progress: invalid empty payout');
    const items = new Map<string, PayoutItem>();
    for (const w of raw) {
        if (!w || typeof w.name !== 'string' || !w.name.trim() || !Number.isSafeInteger(w.count) || w.count <= 0) {
            throw new Error('no payout progress: invalid requested item/count');
        }
        const key = w.name.toLowerCase(), prior = items.get(key);
        const count = (prior?.count ?? 0) + w.count;
        if (!Number.isSafeInteger(count)) throw new Error('no payout progress: requested count overflow');
        items.set(key, { name: prior?.name ?? w.name, count });
    }
    return [...items.values()];
}

export async function preparePayout(s: Session, raw: unknown, notes = false, keep: RegExp | null = null) {
    const want = payoutItems(raw);
    if (want.some(w => { if (!keep) return false; keep.lastIndex = 0; return keep.test(w.name); })) {
        throw new Error('no payout progress: requested item overlaps protected KEEP kit');
    }
    const inv = () => s.sdk.getInventory();
    const count = (name: string) => inv().filter(i => i.name.toLowerCase() === name.toLowerCase()).reduce((n, i) => n + i.count, 0);
    const original = new Map<number, number>();
    for (const i of inv()) original.set(i.id, (original.get(i.id) ?? 0) + i.count);
    const opened = hasFastBankDirect(s)
        ? await ensureBankOpen(s)
        : await (async () => { const r = await s.bot.openBank(); return { ok: r.success, opened: r.success, message: r.message }; })();
    if (!opened.ok) throw new Error(`no payout progress: bank open failed ${opened.message}`);
    try {
        if (!notes && hasFastBankDirect(s) && want.every(w => isInstantBankAmount(w.count))) {
            const resolved = want.map(w => {
                const row = (s.sdk.getState()?.bank?.items ?? []).find((i: any) => exactItem(w.name).test(i.name));
                return { w, row, before: count(w.name) };
            });
            if (resolved.every(r => !!r.row)) {
                const res = await withdrawBatchFast(s, resolved.map(r => ({ id: r.row!.id, amount: r.w.count })), fastBankWaitUntil(s), { timeoutTicks: 10, asNote: false });
                if (!res.ok) throw new Error('no payout progress: fast batch withdrawal incomplete');
                for (const r of resolved) {
                    const actual = count(r.w.name) - r.before;
                    if (actual !== r.w.count) throw new Error(`no payout progress: withdrawal incomplete ${r.w.name} requested=${r.w.count} actual=${actual}`);
                }
                return { want, notes, withdrawn: want.reduce((n, w) => n + w.count, 0) };
            }
        }
        for (const w of want) {
            const before = count(w.name);
            if (notes) await s.bot.withdrawItem(exactItem(w.name), w.count, { asNote: true });
            else await s.bot.withdrawItem(exactItem(w.name), w.count);
            const actual = count(w.name) - before;
            if (actual !== w.count) throw new Error(`no payout progress: withdrawal incomplete ${w.name} requested=${w.count} actual=${actual}`);
        }
        return { want, notes, withdrawn: want.reduce((n, w) => n + w.count, 0) };
    } catch (error) {
        for (const id of new Set(inv().map(i => i.id))) {
            const actual = inv().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
            const surplus = actual - (original.get(id) ?? 0);
            if (surplus > 0) {
                await s.bot.depositItem(inv().find(i => i.id === id)!, surplus);
                const left = inv().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
                if (left !== (original.get(id) ?? 0)) throw new Error(`no payout progress: partial withdrawal cleanup failed id=${id}; ${String(error)}`);
            }
        }
        throw error;
    } finally {
        await s.bot.closeBank();
    }
}

export function ourAccounts(server = 'rs-sdk-demo.fly.dev', lookup: (server: string) => ReadonlySet<string> = ownedAccounts): string[] {
    return [...lookup(server)];
}

// --- Courier Funding Helpers ---

const TOKEN_RE = /^[a-f0-9-]{36}$/i;
const FUND_BANK = { x: 2654, z: 3283, radius: 6 };
export const FUND_AMOUNT = 5000;
export const FUND_BELOW = 1500;
export const FUND_RESERVE = 10000;
const defaultFundingDir = join(REPO_ROOT, '.practice/courier-funding');
type FundingOptions = { dir?: string; owned?: ReadonlySet<string>; readStatus?: (name: string) => any };
type FundingRequest = { token: string; funder: string; items: { name: string; count: number }[] };
type FundingReceipt = { token: string; from: string; to: string; amount: number; state: 'prepared' | 'paid' | 'failed' | 'declined' | 'unknown'; at: number; detail?: string };
const coinCount = (s: Session) => s.sdk.getInventory().filter(i => i.id === 995).reduce((n, i) => n + i.count, 0);
const readFundingJSON = (file: string, limit = 4096) => {
    if (statSync(file).size > limit) throw Error('funding record too large');
    return JSON.parse(readFileSync(file, 'utf8'));
};
const fundingStatus = (name: string, o: FundingOptions) =>
    o.readStatus ? o.readStatus(name) : readFundingJSON(join(REPO_ROOT, '.practice/status', `${name}.json`), 256 * 1024);
const fundingPaths = (courier: string, o: FundingOptions) => {
    if (!ACCOUNT_NAME_RE.test(courier)) throw Error('invalid funding courier');
    const dir = o.dir ?? defaultFundingDir;
    return { dir, request: join(dir, `${courier}.json`), claim: join(dir, `${courier}.claimed.json`) };
};
const fundingReceiptPath = (dir: string, token: string) => {
    if (!TOKEN_RE.test(token)) throw Error('invalid funding token');
    return join(dir, `${token}.result.json`);
};
function writeFundingReceipt(dir: string, r: FundingReceipt) {
    mkdirSync(dir, { recursive: true });
    const file = fundingReceiptPath(dir, r.token), temp = `${file}.tmp-${process.pid}`;
    writeFileSync(temp, JSON.stringify({ ...r, detail: r.detail?.slice(0, 500) }));
    renameSync(temp, file);
    console.log('FUNDING ' + JSON.stringify(r));
}

export function fundingRequestValid(funder: string, courier: string, s: any, r: any, at: number, server: string, owned: ReadonlySet<string>, now = Date.now()): boolean {
    return ACCOUNT_NAME_RE.test(funder) && ACCOUNT_NAME_RE.test(courier) && owned.has(funder.toLowerCase()) && owned.has(courier.toLowerCase())
        && typeof r?.funder === 'string' && r.funder.toLowerCase() === funder.toLowerCase() && typeof r.token === 'string' && TOKEN_RE.test(r.token)
        && r.items?.length === 1 && r.items[0]?.name === 'Coins' && r.items[0]?.count === FUND_AMOUNT
        && hasPayout(courier, s, r, at, now, FUND_BANK, server) && Array.isArray(s.inventory)
        && s.inventory.every((i: any) => Number.isSafeInteger(i?.id) && i.id >= 0 && Number.isSafeInteger(i.count) && i.count > 0)
        && s.inventory.filter((i: any) => i.id === 995).reduce((n: number, i: any) => n + i.count, 0) < FUND_BELOW;
}

function settlePriorClaim(funder: string, courier: string, o: FundingOptions): void {
    const p = fundingPaths(courier, o);
    if (!existsSync(p.claim)) return;
    let claim: any;
    try { claim = readFundingJSON(p.claim); } catch { throw Error('no courier progress: unreadable funding claim'); }
    if (typeof claim?.funder !== 'string' || claim.funder.toLowerCase() !== funder.toLowerCase()) throw Error('no courier progress: funding claim has another owner');
    let r: FundingReceipt | undefined;
    try { r = readFundingJSON(fundingReceiptPath(p.dir, claim.token)); } catch { /* ignore */ }
    if (!r || r.token !== claim.token || typeof r.from !== 'string' || typeof r.to !== 'string' || r.from.toLowerCase() !== funder.toLowerCase() || r.to.toLowerCase() !== courier.toLowerCase()
        || r.amount !== FUND_AMOUNT || !['paid', 'failed', 'declined'].includes(r.state)) {
        throw Error('no courier progress: unresolved funding claim');
    }
    if (existsSync(p.request) && readFundingJSON(p.request).token === claim.token) rmSync(p.request);
    rmSync(p.claim);
}

function pendingRecord(funder: string, courier: string, server: string, o: FundingOptions) {
    settlePriorClaim(funder, courier, o);
    try {
        const p = fundingPaths(courier, o), request: FundingRequest = readFundingJSON(p.request), client = fundingStatus(courier, o), at = statSync(p.request).mtimeMs;
        return fundingRequestValid(funder, courier, client, request, at, server, o.owned ?? ownedAccounts(server))
            && !existsSync(fundingReceiptPath(p.dir, request.token))
            ? { request, client, at }
            : null;
    } catch {
        return null;
    }
}

export function pendingCourierFunding(funder: string, courier: string, server: string, o: FundingOptions = {}): boolean {
    return !!pendingRecord(funder, courier, server, o);
}

export async function serviceCourierFunding(s: Session, courier: string, server: string, o: FundingOptions = {}): Promise<FundingReceipt | null> {
    const pending = pendingRecord(s.name, courier, server, o);
    if (!pending) return null;
    const p = fundingPaths(courier, o);
    try {
        copyFileSync(p.request, p.claim, constants.COPYFILE_EXCL);
    } catch (e) {
        if (['ENOENT', 'EEXIST'].includes((e as NodeJS.ErrnoException).code ?? '')) return null;
        throw Error(`no courier progress: funding claim failed: ${String(e)}`);
    }
    let request: FundingRequest;
    try { request = readFundingJSON(p.claim); } catch { rmSync(p.claim); return null; }
    if (request.token !== pending.request.token || !fundingRequestValid(s.name, courier, pending.client, request, pending.at, server, o.owned ?? ownedAccounts(server))) {
        rmSync(p.claim);
        return null;
    }
    if (existsSync(fundingReceiptPath(p.dir, request.token))) {
        settlePriorClaim(s.name, courier, o);
        return null;
    }
    try {
        if (readFundingJSON(p.request).token === request.token) rmSync(p.request, { force: true });
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw Error(`no courier progress: funding claim cleanup failed: ${String(e)}`);
    }
    const base = { token: request.token, from: s.name, to: courier, amount: FUND_AMOUNT };
    let withdrawn = false, dispatched = false;
    const original = coinCount(s);
    const done = (state: FundingReceipt['state'], detail?: string) => {
        const r = { ...base, state, detail, at: Date.now() };
        writeFundingReceipt(p.dir, r);
        if (state !== 'unknown' && state !== 'prepared') rmSync(p.claim);
        return r;
    };
    try {
        if (!(await s.bot.openBank()).success) return done('declined', 'bank unavailable');
        await waitTicks(s, 1);
        const bank = s.sdk.getState()?.bank.items.find(i => i.id === 995)?.count ?? 0;
        if (!Number.isSafeInteger(bank) || bank < FUND_RESERVE + FUND_AMOUNT) {
            await s.bot.closeBank();
            return done('declined', 'bank reserve');
        }
        await preparePayout(s, request.items);
        withdrawn = true;
        if (!(await s.bot.openBank()).success) return done('unknown', 'reserve bank unavailable');
        await waitTicks(s, 1);
        if ((s.sdk.getState()?.bank.items.find(i => i.id === 995)?.count ?? 0) < FUND_RESERVE) {
            await s.bot.openBank();
            await s.bot.depositItem(/^coins$/i, FUND_AMOUNT);
            await waitTicks(s, 1);
            await s.bot.closeBank();
            if (coinCount(s) !== original) return done('unknown', 'reserve refund not confirmed');
            withdrawn = false;
            return done('declined', 'bank reserve after withdrawal');
        }
        await s.bot.closeBank();
        writeFundingReceipt(p.dir, { ...base, state: 'prepared', at: Date.now() });
        const before = coinCount(s);
        dispatched = true;
        const result = await withTradeWaitPhase(s, () => hasFastTradeDirect(s)
            ? fastServeTrade(s, { from: new RegExp(`^${courier}$`, 'i'), give: [{ item: /^coins$/i, amount: FUND_AMOUNT }], maxTrades: 1, timeoutMs: 60000, proactive: true, proactiveAfterTicks: 2 })
            : s.bot.serveTrades({ from: new RegExp(`^${courier}$`, 'i'), give: [{ item: /^coins$/i, amount: FUND_AMOUNT }], maxTrades: 1, timeout: 60000 }));
        const confirmed = result.trades.some(t => t.success && t.gave.filter(i => /^coins$/i.test(i.name)).reduce((n, i) => n + i.count, 0) === FUND_AMOUNT);
        if (confirmed) await waitUntil(s, () => coinCount(s) === before - FUND_AMOUNT, { timeoutTicks: 8 });
        const debit = before - coinCount(s);
        if (confirmed && debit === FUND_AMOUNT) return done('paid');
        if (debit !== 0 || confirmed) return done('unknown', 'trade and wallet do not agree');
        if (!(await s.bot.openBank()).success) return done('unknown', 'refund bank unavailable');
        await s.bot.depositItem(/^coins$/i, FUND_AMOUNT);
        await waitTicks(s, 1);
        await s.bot.closeBank();
        if (coinCount(s) !== original) return done('unknown', 'refund not confirmed');
        withdrawn = false;
        return done('failed', result.message);
    } catch (e) {
        if (withdrawn || dispatched) {
            try { writeFundingReceipt(p.dir, { ...base, state: 'unknown', at: Date.now(), detail: String(e) }); } catch { /* ignore */ }
            throw Error(`no courier progress: funding settlement uncertain: ${String(e)}`);
        }
        await s.bot.closeBank();
        return done('failed', String(e));
    }
}

export async function requestCourierFunding(s: Session, funder: string, server: string, o: FundingOptions = {}): Promise<{ received: number; reason: string }> {
    if (coinCount(s) >= FUND_BELOW) return { received: 0, reason: 'sufficient' };
    const owned = o.owned ?? ownedAccounts(server), p0 = s.sdk.getState()?.player;
    if (!ACCOUNT_NAME_RE.test(funder) || !owned.has(funder.toLowerCase()) || !owned.has(s.name.toLowerCase())) throw Error('no courier progress: funding identity is not owned');
    if (!p0 || p0.level !== 0 || Math.max(Math.abs(p0.worldX - FUND_BANK.x), Math.abs(p0.worldZ - FUND_BANK.z)) > FUND_BANK.radius) return { received: 0, reason: 'away from funding bank' };
    let donor: any;
    try { donor = fundingStatus(funder, o); } catch { return { received: 0, reason: 'funder unavailable' }; }
    if (typeof donor?.name !== 'string' || donor.name.toLowerCase() !== funder.toLowerCase() || donor.server !== server || donor.result || !Number.isFinite(donor.at)
        || Date.now() - donor.at < 0 || Date.now() - donor.at >= 30000 || donor.pos?.level !== 0
        || Math.max(Math.abs(donor.pos.x - FUND_BANK.x), Math.abs(donor.pos.z - FUND_BANK.z)) > 45) return { received: 0, reason: 'funder unavailable' };
    const p = fundingPaths(s.name, o);
    mkdirSync(p.dir, { recursive: true });
    if (existsSync(p.request) || existsSync(p.claim)) return { received: 0, reason: 'funding request already owned' };
    const token = randomUUID(), request: FundingRequest = { token, funder, items: [{ name: 'Coins', count: FUND_AMOUNT }] }, before = coinCount(s);
    writeFileSync(p.request, JSON.stringify(request), { flag: 'wx' });
    console.log(`MILESTONE funding-request ${funder} token=${token}`);
    try {
        const near = () => s.sdk.getState()?.nearbyPlayers.some(p => p.name.toLowerCase() === funder.toLowerCase() && p.distance <= 6
            && Math.max(Math.abs(p.x - FUND_BANK.x), Math.abs(p.z - FUND_BANK.z)) <= 6);
        const progress = () => { try { return readFundingJSON(fundingReceiptPath(p.dir, token)) as FundingReceipt; } catch { return undefined; } };
        const terminal = () => ['paid', 'declined', 'failed', 'unknown'].includes(progress()?.state ?? '');
        const funderGone = () => {
            try {
                const st = fundingStatus(funder, o);
                return !!st?.result || !Number.isFinite(st?.at) || Date.now() - st.at >= 45_000;
            } catch { return false; }
        };
        await withTradeWaitPhase(s, () => waitUntil(s, () => (!!near() && progress()?.state === 'prepared') || terminal() || funderGone(), { timeoutTicks: 60 }));
        let r: FundingReceipt | undefined;
        try { r = readFundingJSON(fundingReceiptPath(p.dir, token)); } catch { /* ignore */ }
        if (r && ['declined', 'failed', 'unknown'].includes(r.state)) return { received: 0, reason: r.state };
        if (!near() || r?.state !== 'prepared') return { received: 0, reason: 'funder not ready' };
        const trade = await withTradeWaitPhase(s, () => hasFastTradeDirect(s)
            ? fastTradeSession(s, new RegExp(`^${funder}$`, 'i'), { want: [{ item: /^coins$/i, amount: FUND_AMOUNT }], timeoutMs: 30000, requestTimeoutMs: 15000, retryOnBusy: true })
            : s.bot.trade(new RegExp(`^${funder}$`, 'i'), { want: [{ item: /^coins$/i, amount: FUND_AMOUNT }], timeout: 60000, requestTimeout: 30000, retryOnBusy: true }));
        if (trade.success) await waitUntil(s, () => coinCount(s) - before === FUND_AMOUNT, { timeoutTicks: 8 });
        const got = coinCount(s) - before;
        if (trade.success && got === FUND_AMOUNT) {
            console.log(`MILESTONE funding-received ${got} from=${funder} token=${token}`);
            return { received: got, reason: 'paid' };
        }
        if (got !== 0) throw Error('no courier progress: funding receipt uncertain');
        return { received: 0, reason: trade.message };
    } finally {
        try { if (!existsSync(p.claim) && readFundingJSON(p.request).token === token && !existsSync(p.claim)) rmSync(p.request, { force: true }); }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && existsSync(p.request)) throw e; }
    }
}

// --- Cross-Side Fleet Trade Helpers ---

export async function runOrderWork<T>(order: Pick<Order, 'end'>, work: () => Promise<T>, now = Date.now): Promise<T> {
    const remaining = order.end - now();
    if (!Number.isFinite(remaining) || remaining > 2147483647) {
        throw Error('unsupported order window: remaining time must be finite and at most 2147483647 ms');
    }
    if (remaining <= 0) throw Error('order window ended before work');
    return withExecutionDeadline(remaining, work, () => { throw Error('order window ended during work'); });
}

export function pickOrder(orders: readonly Order[], receipts: readonly Receipt[], account: string, now: number, lead = 10 * 60_000): { order: Order; role: 'from' | 'to' } | null {
    const me = account.toLowerCase();
    for (const order of [...orders].sort((a, b) => a.start - b.start)) {
        const role = order.from.toLowerCase() === me ? 'from' : order.to.toLowerCase() === me ? 'to' : null;
        if (!role || now >= order.end || order.start - now > lead) continue;
        const other: TradeRole = role === 'from' ? 'to' : 'from';
        if (receipts.some(r => r.id === order.id && (r.role === role || (r.role === other && r.version === 2 && (r.state === 'failed' || r.state === 'reconcile'))))) continue;
        return { order, role };
    }
    return null;
}

const tradePlanFile = (base: string) => resolve(process.env.SWARM_PLAN ?? join(base, 'swarm.json'));

function readTradePlan(file: string) {
    const plan = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(plan?.jobs)) throw Error('fleet trade: invalid swarm plan');
    return plan;
}

export function readAgentJobs(file = tradePlanFile(REPO_ROOT)): readonly any[] {
    return readTradePlan(file).jobs;
}

export function swarmBusy(jobs: readonly any[]): Set<string> {
    const busy = new Set<string>();
    for (let i = 0; i < jobs.length; i++) {
        const j = jobs[i];
        if (!j?.enabled) continue;
        if (typeof j.account === 'string') busy.add(j.account.toLowerCase());
        if (Array.isArray(j.accounts)) {
            for (let k = 0; k < j.accounts.length; k++) {
                const n = j.accounts[k];
                if (typeof n === 'string') busy.add(n.toLowerCase());
            }
        }
    }
    return busy;
}

export function assertTradeAdmission(order: Order, account: string, server: string, {
    base = REPO_ROOT, planFile = tradePlanFile(base), receipts = join(FLEET_DIR(), 'receipts'), orders = join(FLEET_DIR(), 'orders'), now = Date.now(),
    starts = processStartTimes as (pids: readonly number[]) => ReadonlyMap<number, number> | null,
}: { base?: string; planFile?: string; receipts?: string; orders?: string; now?: number; starts?: (pids: readonly number[]) => ReadonlyMap<number, number> | null } = {}): void {
    const name = account.toLowerCase();
    const role = order.from.toLowerCase() === name ? 'from' : order.to.toLowerCase() === name ? 'to' : null;
    if (!role) throw Error('fleet trade: account is outside the order');
    if (server.toLowerCase() !== order.server.toLowerCase()) throw Error('fleet trade: account server differs from order server');
    if (now < order.start || now >= order.end) throw Error('fleet trade: outside order window');
    // A withdrawn order has no file (scripts/fleet-order.ts --withdraw). The login runs this check again after it takes
    // the trade claim, so a withdrawal that comes before the claim stops the trade.
    if (!existsSync(join(orders, `${order.id}.json`))) throw Error('fleet trade: order withdrawn');
    const practice = join(base, '.practice');
    if (existsSync(practice)) {
        const files = readdirSync(practice);
        const stopName = 'stop-' + name;
        for (let i = 0; i < files.length; i++) {
            const lower = files[i]!.toLowerCase();
            if (lower === 'stop-swarm') throw Error('fleet trade: swarm is paused');
            if (lower === stopName) throw Error('fleet trade: account has an owner stop file');
        }
    }
    const plan = readTradePlan(planFile);
    const statePath = fleetStateFile(base);
    const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null;
    if (state?.accounts?.[name]?.paused === true) throw Error('fleet trade: account is paused for controller rollout');
    let hasEnabledJob = false;
    for (let i = 0; i < plan.jobs.length; i++) {
        const job = plan.jobs[i];
        if (!jobHasLowerAccount(job, name)) continue;
        if ((!job.script && job.trades !== true) || /fresh.clock|24 boards|main simultaneous/i.test(job.goal ?? '')) {
            throw Error('fleet trade: reserved account');
        }
        if (job?.enabled) hasEnabledJob = true;
    }
    if (hasEnabledJob || state?.accounts?.[name]?.activeJob != null) throw Error('fleet trade: account has an enabled swarm job');
    const runsFile = join(practice, 'swarm-runs.json');
    if (existsSync(runsFile)) {
        const runs = JSON.parse(readFileSync(runsFile, 'utf8'));
        if (!Array.isArray(runs)) throw Error('fleet trade: account has an unsettled swarm worker');
        const answering: any[] = [];
        const pids: number[] = [];
        for (let i = 0; i < runs.length; i++) {
            const run = runs[i];
            if (jobHasLowerAccount(run, name) && pidAlive(run.pid)) {
                answering.push(run);
                pids.push(run.pid);
            }
        }
        const table = pids.length ? starts(pids) : null;
        for (let i = 0; i < answering.length; i++) {
            const run = answering[i];
            if (!laterProcessHolds(run.pid, run.started, table)) {
                throw Error('fleet trade: account has an unsettled swarm worker');
            }
        }
    }
    if (existsSync(join(receipts, `${order.id}.${role}.json`))) throw Error('fleet trade: order receipt already exists');
    if (server === 'rs-sdk-demo.fly.dev') liveLogoutRef(account, base, false, now);
    else {
        const proof = readLogoutProof(account, server, { root: join(practice, 'session-lifecycle') });
        if (proof.state !== 'none' && proof.state !== 'confirmed') throw Error('fleet trade: account logout is not confirmed');
    }
}

export type FleetTradeProgress = Pick<TradeReceipt, 'count' | 'inventory' | 'bank' | 'screen'> & { uncertain: boolean; lines?: Pick<TradeLine, 'count' | 'inventory' | 'bank'>[] };

export function watchTradeScreen(s: { onTick(cb: () => void): () => void; sdk: { getState(): { trade?: { isOpen: boolean } } | null } }, progress: FleetTradeProgress) {
    const look = () => { const trade = s.sdk.getState()?.trade; if (trade) progress.screen = !!progress.screen || trade.isOpen; };
    look();
    return s.onTick(look);
}

const requestRefusal = (result: TradeResult) => !result.success && !result.partner
    && ['player_not_found', 'no_response', 'busy'].includes(result.reason ?? '')
    && !result.gave.length && !result.received.length && !result.possiblyDropped?.length;

// A failed or reconcile receipt of the partner ends its side for good. A refused login of the partner counts only when
// it is not older than `since`, the start of this run: the agent starts both parties again after a refused login, and
// a party that obeys the earlier refusal leaves its partner to wait out the window alone.
export function partnerFailed(dir: string, order: Order, role: TradeRole, preloginDir = join(dirname(dir), 'prelogin-failed'), since = -Infinity): boolean {
    const other: TradeRole = role === 'from' ? 'to' : 'from';
    try {
        const receipt = JSON.parse(readFileSync(join(dir, `${order.id}.${other}.json`), 'utf8'));
        if (receipt?.version === 2 && receipt.id === order.id && (receipt.state === 'failed' || receipt.state === 'reconcile')) return true;
    } catch { /* absent or unreadable */ }
    const refused = readPreloginFailure(preloginDir, order, other);
    return refused !== null && !(refused.at < since);
}

// A giver at the meet waits this long for a taker on another side to show that it started.
export const TAKER_GRACE_MS = 5 * 60_000;

// Watches a taker on another side from the meet. The taker shows that it started by its receipt of this order (the
// prepared receipt comes at its claim, and fleet-sync brings it here) or by its trade claim for this order. A giver
// whose taker shows neither TAKER_GRACE_MS after it reached the meet ends with the returned reason, and does not wait
// for "order window ended during work". A claim authority that cannot be read gives no reason.
export function absentTakerWatch(o: {
    order: Pick<Order, 'id'>;
    partner: string;
    partnerSide: string;
    receipts: string;
    readClaims: () => readonly { orderId: string }[];
    now?: () => number;
    graceMs?: number;
    everyMs?: number;
}): { arrived(): void; why(): string | undefined } {
    const now = o.now ?? Date.now, grace = o.graceMs ?? TAKER_GRACE_MS, every = o.everyMs ?? 60_000;
    let arrivedAt: number | undefined, present = false, checked = -Infinity, absent: string | undefined;
    return {
        arrived: () => { arrivedAt ??= now(); },
        why: () => {
            if (present || absent || arrivedAt === undefined || now() - arrivedAt < grace) return absent;
            if (existsSync(join(o.receipts, `${o.order.id}.to.json`))) { present = true; return undefined; }
            if (now() - checked < every) return undefined;
            checked = now();
            try { present = o.readClaims().some(c => c.orderId === o.order.id); }
            catch { return undefined; }
            if (!present) absent = `taker ${o.partner} on side ${o.partnerSide} showed no claim or receipt for this order ${Math.round((now() - arrivedAt) / 60_000)} min after the giver reached the meet`;
            return absent;
        },
    };
}

export const giverReadyFile = (base: string, id: string) => join(base, '.practice', 'fleet-ready', `${id}.ready`);
export function markGiverReady(base: string, id: string) {
    mkdirSync(join(base, '.practice', 'fleet-ready'), { recursive: true });
    writeFileSync(giverReadyFile(base, id), String(Date.now()));
}

export function releaseWatch(read: () => string, pin: string | undefined, { now = Date.now, everyMs = 20_000 } = {}): () => boolean {
    let checked = -Infinity, moved = false;
    return () => {
        if (!pin || moved || now() - checked < everyMs) return moved;
        checked = now();
        try { moved = read() !== pin; } catch { moved = false; }
        return moved;
    };
}

export const TAKER_WAIT_POLL_MS = 250;
export const TRADE_REQUEST_TIMEOUT_MS = 8_000;

export async function waitForGiver(
    order: Order,
    { ready, failed, now = Date.now, sleep = (ms: number) => Bun.sleep(ms), maxMs = Number(process.env.TAKER_WAIT_MS ?? 30 * 60_000) }:
    { ready: () => boolean; failed: () => boolean; now?: () => number; sleep?: (ms: number) => Promise<unknown>; maxMs?: number },
): Promise<'ready' | 'failed' | 'deadline'> {
    const deadline = Math.min(now() + maxMs, order.end - 5 * 60_000);
    for (;;) {
        if (ready()) return 'ready';
        if (failed()) return 'failed';
        if (now() >= deadline) return 'deadline';
        await sleep(Math.min(TAKER_WAIT_POLL_MS, Math.max(1, deadline - now())));
    }
}

export const itemDefinition = (s: Session, id: number) =>
    (s.client as { objType?: (id: number) => { stackable: boolean; certtemplate?: number; certlink?: number } } | undefined)?.objType?.(id);

const isNoteDef = (def: { certtemplate?: number; certlink?: number } | undefined): def is { certtemplate: number; certlink: number } =>
    typeof def?.certtemplate === 'number' && def.certtemplate !== -1 && typeof def.certlink === 'number' && def.certlink >= 0;
const clientNotes = new WeakMap<object, Map<number, number>>();

// The client cache sets certlink only on a note. The engine packer writes the base item's link to its note into the
// server pack only (engine/tools/pack/config/ObjConfig.ts), so a base item reads certlink -1 although the bank notes it.
// This finds the note from the note side: one scan of the client's item list, kept for the client.
export function noteIdOf(s: Session, id: number): number | undefined {
    const def = itemDefinition(s, id);
    if (!def || def.stackable || (typeof def.certtemplate === 'number' && def.certtemplate !== -1)) return undefined;
    if (typeof def.certlink === 'number' && def.certlink >= 0) return def.certlink;
    const count = (def.constructor as { numDefinitions?: unknown } | undefined)?.numDefinitions;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) {
        const next = itemDefinition(s, id + 1);
        return isNoteDef(next) && next.certlink === id ? id + 1 : undefined;
    }
    let notes = clientNotes.get(s.client as object);
    if (!notes) {
        notes = new Map();
        for (let noteId = 0; noteId < count; noteId++) {
            const note = itemDefinition(s, noteId);
            if (isNoteDef(note)) notes.set(note.certlink, noteId);
        }
        clientNotes.set(s.client as object, notes);
    }
    return notes.get(id);
}

export const matchesLineId = (s: Session, id: number | undefined, itemId: number | undefined): boolean => {
    if (itemId === undefined) return true;
    if (id === undefined) return false;
    const def = itemDefinition(s, id);
    if (def && typeof def.certtemplate === 'number') {
        const base = def.certtemplate !== -1 && typeof def.certlink === 'number' && def.certlink >= 0 ? def.certlink : id;
        return base === itemId;
    }
    return id === itemId;
};

export const countLineItems = (s: Session, re: RegExp, itemId?: number) =>
    itemId === undefined
        ? countItems(s, re)
        : s.sdk.getInventory().filter(i => re.test(i.name) && matchesLineId(s, i.id, itemId)).reduce((n, i) => n + i.count, 0);

type TradeItemIndex = { byId: Map<number, number[]>; byName: Map<string, number[]> };
let tradeItemsIndex: TradeItemIndex | undefined;

function getTradeItemsIndex(): TradeItemIndex {
    if (tradeItemsIndex) return tradeItemsIndex;
    const raw = loadItems();
    const byId = new Map<number, number[]>();
    const byName = new Map<string, number[]>();
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i]!;
        if (!item.tradeable) continue;
        let idList = byId.get(item.id);
        if (!idList) {
            idList = [];
            byId.set(item.id, idList);
        }
        idList.push(item.id);
        const lower = item.name.toLowerCase();
        let nameList = byName.get(lower);
        if (!nameList) {
            nameList = [];
            byName.set(lower, nameList);
        }
        nameList.push(item.id);
    }
    tradeItemsIndex = { byId, byName };
    return tradeItemsIndex;
}

function receiverReservation(s: Session, order: Order): number {
    const index = getTradeItemsIndex();
    const pack = s.sdk.getInventory();
    const lines = orderLines(order);
    let slots = 0;
    for (let l = 0; l < lines.length; l++) {
        const line = lines[l]!;
        const ids = line.itemId !== undefined ? index.byId.get(line.itemId) : index.byName.get(line.item.toLowerCase());
        if (ids && ids.length > 0) {
            let allStackable = true;
            for (let k = 0; k < ids.length; k++) {
                if (itemDefinition(s, ids[k]!)?.stackable !== true) {
                    allStackable = false;
                    break;
                }
            }
            if (allStackable) {
                let allInPack = true;
                for (let k = 0; k < ids.length; k++) {
                    const id = ids[k]!;
                    let found = false;
                    for (let p = 0; p < pack.length; p++) {
                        if (pack[p]!.id === id) {
                            found = true;
                            break;
                        }
                    }
                    if (!found) {
                        allInPack = false;
                        break;
                    }
                }
                slots += allInPack ? 0 : 1;
                continue;
            }
        }
        slots += line.count > 28 ? 1 : line.count;
    }
    return slots < 28 ? slots : 28;
}

function receiverSpace(s: Session, offer: readonly Pick<TradeItem, 'id' | 'count'>[]) {
    const pack = s.sdk.getInventory(), totals = new Map<number, number>();
    for (const item of offer) {
        if (!Number.isSafeInteger(item.id) || item.id < 0 || !Number.isSafeInteger(item.count) || item.count < 1) throw Error('receiver offer item shape is invalid');
        totals.set(item.id, (totals.get(item.id) ?? 0) + item.count);
    }
    let required = 0;
    for (const [id, count] of totals) {
        const definition = itemDefinition(s, id);
        if (typeof definition?.stackable !== 'boolean') throw Error(`receiver item metadata unavailable: ${id}`);
        if (definition.stackable) {
            const held = pack.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
            if (held + count > 2147483647) throw Error(`receiver stack limit exceeded: ${id}`);
            if (!held) required++;
        } else required += count;
    }
    return { required, free: 28 - pack.length };
}

export const PARTNER_NO_SHOW_TICKS = 200;

export async function performFleetTransfer(s: Session, order: Order, role: TradeRole, progress: FleetTradeProgress, {
    now = Date.now, wait = waitUntil, deposit = depositObserved, gone = () => false, arrivalTimeoutTicks = PARTNER_NO_SHOW_TICKS,
}: { now?: () => number; wait?: typeof waitUntil; deposit?: typeof depositObserved; gone?: () => boolean; arrivalTimeoutTicks?: number } = {}) {
    const left = () => order.end - now();
    const partner = role === 'from' ? order.to : order.from, peer = exactItem(partner);
    if (left() <= 0) throw Error('order window ended before trade');
    if (role === 'to' && 28 - s.sdk.getInventory().length < receiverReservation(s, order)) {
        if (!(await s.bot.openBank()).success || !await wait(s, () => !!s.bankObservation?.(), { timeoutTicks: 20 })) {
            throw Error('receiver capacity bank observation unavailable');
        }
        const incoming = orderLines(order).map(line => exactItem(line.item));
        const rank = (item: { id: number; name: string }) => item.id === 995 ? 3 : incoming.some(re => re.test(item.name)) ? 2
            : s.sdk.getInventory().filter(i => i.id === item.id).length === 1 ? 0 : 1;
        const candidates = [...s.sdk.getInventory()].sort((a, b) => rank(a) - rank(b));
        for (const id of new Set(candidates.map(i => i.id))) {
            if (28 - s.sdk.getInventory().length >= receiverReservation(s, order)) break;
            if (left() <= 0 || gone()) throw Error('receiver capacity preparation ended before trade');
            const rows = s.sdk.getInventory().filter(i => i.id === id), item = rows[0];
            if (!item) continue;
            progress.uncertain = true;
            if (await deposit(s, item) !== rows.reduce((n, i) => n + i.count, 0) || s.sdk.getInventory().some(i => i.id === id)) {
                throw Error('receiver capacity deposit was not confirmed');
            }
            progress.uncertain = false;
        }
        if (!(await s.bot.closeBank()).success) throw Error('receiver capacity bank did not close');
        if (28 - s.sdk.getInventory().length < receiverReservation(s, order)) throw Error('receiver capacity unavailable before trade');
    }
    const lines = orderLines(order).map(line => {
        const re = exactItem(line.item), before = countLineItems(s, re, line.itemId);
        return { re, itemId: line.itemId, count: line.count, before, diff: () => role === 'from' ? before - countLineItems(s, re, line.itemId) : countLineItems(s, re, line.itemId) - before };
    });
    const matchesLine = (item: { id?: number; name: string }, l: { re: RegExp; itemId?: number }) => l.re.test(item.name) && matchesLineId(s, item.id, l.itemId);
    const lineOf = (item: { id?: number; name: string }) => lines.findIndex(l => matchesLine(item, l));
    const pack = () => s.sdk.getInventory().filter(i => lineOf(i) >= 0);
    const beforeById = new Map<number, number>();
    for (const row of pack()) beforeById.set(row.id, (beforeById.get(row.id) ?? 0) + row.count);
    const moved = () => lines.every(l => l.diff() === l.count), still = () => lines.every(l => l.diff() === 0);
    const exactOffer = (offer: readonly { id?: number; name: string; count: number }[]) => offer.every(o => lineOf(o) >= 0)
        && lines.every(l => offer.filter(o => matchesLine(o, l)).reduce((n, o) => n + o.count, 0) === l.count);
    let result: TradeResult | undefined, capacityDetail: string | undefined;
    if (left() <= 0) throw Error('order window ended before trade');
    let noShow = false;
    await withTradeWaitPhase(s, async () => {
        const useFast = hasFastTradeDirect(s);
        let waitStartTick = typeof s.tick === 'function' ? s.tick() : undefined;
        let waitStartMs = now();
        const partnerMissing = () => typeof s.sdk.findNearbyPlayer === 'function' && !s.sdk.findNearbyPlayer(peer);
        const arrivalTimedOut = () => {
            if (!partnerMissing()) {
                waitStartTick = typeof s.tick === 'function' ? s.tick() : undefined;
                waitStartMs = now();
                return false;
            }
            if (waitStartTick !== undefined && typeof s.tick === 'function' && s.tick() - waitStartTick >= arrivalTimeoutTicks) return true;
            return now() - waitStartMs >= arrivalTimeoutTicks * 600;
        };
        if (role === 'from') {
            progress.uncertain = true;
            const served = useFast
                ? await fastServeTrade(s, {
                    from: peer,
                    give: lines.map(l => ({ item: l.re, amount: l.count })),
                    accept: offer => offer.length === 0,
                    maxTrades: 1,
                    proactive: true,
                    proactiveAfterTicks: 2,
                    timeoutMs: left(),
                    tradeTimeoutMs: Math.min(60_000, left()),
                    onTrade: trade => { result = trade; },
                    until: () => result !== undefined || gone() || (noShow = arrivalTimedOut()),
                    now,
                })
                : await s.bot.serveTrades({
                    from: peer, give: lines.map(l => ({ item: l.re, amount: l.count })), accept: offer => offer.length === 0,
                    maxTrades: 1, timeout: left(), onTrade: trade => { result = trade; }, until: () => result !== undefined || gone() || (noShow = arrivalTimedOut()),
                });
            if (!result && (served.reason === 'timeout' || served.reason === 'until') && !served.trades.length && still()) progress.uncertain = false;
            if (!result && noShow && !progress.uncertain) throw Error(`partner_no_show: partner did not arrive within ${arrivalTimeoutTicks} ticks`);
            if (!result && gone() && !progress.uncertain) throw Error('partner failed: no trade');
        } else {
            let ended = false;
            void s.ended.then(() => { ended = true; });
            for (let round = 0; !ended && left() > 0; round++) {
                if (gone()) throw Error('partner failed: no trade');
                // Avoid sending trade requests and pacing when the partner is not yet visible on screen.
                if (typeof s.sdk.findNearbyPlayer === 'function' && !s.sdk.findNearbyPlayer(peer)) {
                    if (arrivalTimedOut()) {
                        progress.uncertain = false;
                        throw Error(`partner_no_show: partner did not arrive within ${arrivalTimeoutTicks} ticks`);
                    }
                    const remTicks = waitStartTick !== undefined && typeof s.tick === 'function'
                        ? Math.max(1, arrivalTimeoutTicks - (s.tick() - waitStartTick))
                        : (useFast ? 20 : 10);
                    await wait(s, () => ended || gone() || left() <= 0 || !!s.sdk.findNearbyPlayer(peer), { timeoutTicks: Math.min(useFast ? 20 : 10, remTicks) });
                    if (ended || left() <= 0) break;
                    if (gone()) throw Error('partner failed: no trade');
                    if (!s.sdk.findNearbyPlayer(peer)) {
                        if (arrivalTimedOut()) {
                            progress.uncertain = false;
                            throw Error(`partner_no_show: partner did not arrive within ${arrivalTimeoutTicks} ticks`);
                        }
                        continue;
                    }
                }
                waitStartTick = typeof s.tick === 'function' ? s.tick() : undefined;
                waitStartMs = now();
                progress.uncertain = true;
                const acceptPolicy = (offer: readonly { id?: number; name: string; count: number }[]) => {
                    capacityDetail = undefined;
                    if (!offer.length || !exactOffer(offer)) return false;
                    try {
                        const { required, free } = receiverSpace(s, offer as any);
                        if (free >= required) return true;
                        capacityDetail = `receiver capacity: ${free} free, ${required} required`;
                    } catch (error) { capacityDetail = String(error); }
                    return false;
                };
                if (useFast) {
                    // Only role==='from' sends proactive/reRequest OpPlayer packets; role==='to' responds passively to avoid declined: Other races.
                    const served = await fastServeTrade(s, {
                        from: peer,
                        accept: acceptPolicy,
                        maxTrades: 1,
                        proactive: false,
                        timeoutMs: Math.min(60_000, left()),
                        tradeTimeoutMs: Math.min(60_000, left()),
                        onTrade: trade => { result = trade; },
                        until: () => result !== undefined || gone() || ended || left() <= 0 || (noShow = arrivalTimedOut()),
                        now,
                    });
                    if (!result && (served.reason === 'timeout' || served.reason === 'until') && !served.trades.length && still()) progress.uncertain = false;
                    if (!result && noShow && !progress.uncertain) throw Error(`partner_no_show: partner did not arrive within ${arrivalTimeoutTicks} ticks`);
                } else {
                    result = await s.bot.trade(peer, {
                        accept: acceptPolicy,
                        requestTimeout: Math.min(TRADE_REQUEST_TIMEOUT_MS, left()), timeout: Math.min(60_000, left()),
                    });
                }
                if (gone() && !result?.success && still()) {
                    progress.uncertain = false;
                    throw Error('partner failed: no trade');
                }
                if (!result || !requestRefusal(result) || !still()) break;
                progress.uncertain = false;
                const nearby = typeof s.sdk.findNearbyPlayer === 'function' ? s.sdk.findNearbyPlayer(peer) : null;
                if (!useFast || !nearby || nearby.distance > 1 || round % 4 === 3) {
                    const tile = (order.meet ?? meetingTiles({ x: 3185, z: 3436 })!)[1];
                    if (!ended && left() > 0 && !gone()) await s.bot.walkTo(tile.x + (round % 2 === 0 ? 1 : 0), tile.z, 0);
                }
            }
        }
    });
    if (result?.success) await wait(s, moved, { timeoutTicks: 10 });
    const counts = lines.map(l => l.diff());
    lines.forEach((l, i) => {
        const line = { inventory: { before: l.before, after: l.before + (role === 'from' ? -counts[i]! : counts[i]!) }, count: Math.max(0, counts[i]!) };
        if (i === 0) Object.assign(progress, line);
        else (progress.lines ??= [])[i - 1] = { ...progress.lines?.[i - 1], ...line };
    });
    const transferred = role === 'from' ? result?.gave : result?.received;
    const opposite = role === 'from' ? result?.received : result?.gave;
    if (!result?.success || !result.partner || !peer.test(result.partner) || result.possiblyDropped?.length
        || lines.some((l, i) => counts[i] !== l.count) || opposite?.length || !transferred?.length || !exactOffer(transferred)) {
        const detail = [!result?.success && result?.reason, !result?.success && result?.message, capacityDetail].filter(Boolean).join(': ');
        throw Error((progress.uncertain ? 'transfer requires reconciliation' : 'no matching trade completed') + (detail ? ': ' + detail : ''));
    }
    if (role === 'from') return;
    if (!(await s.bot.openBank()).success || !await wait(s, () => !!s.bankObservation?.(), { timeoutTicks: 20 })) {
        throw Error('receiver bank observation unavailable');
    }
    const credited = lines.map(() => 0), bankAt = lines.map(() => 0);
    for (const id of new Set(transferred.map(i => i.id))) {
        const rows = s.sdk.getInventory().filter(i => i.id === id), stack = rows[0];
        const incoming = transferred.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const amount = rows.reduce((n, i) => n + i.count, 0), line = lineOf(transferred.find(i => i.id === id)!);
        if (!stack || amount - (beforeById.get(id) ?? 0) !== incoming) throw Error('receiver item delta differs from trade');
        if (await deposit(s, stack) !== amount) throw Error('receiver bank credit was not confirmed');
        const observation = s.bankObservation?.();
        if (!observation) throw Error('receiver bank credit observation unavailable');
        bankAt[line] = Math.max(bankAt[line]!, observation.at);
        credited[line]! += incoming;
    }
    lines.forEach((_, i) => {
        const bank = { count: credited[i]!, at: bankAt[i]! };
        if (i === 0) progress.bank = bank;
        else progress.lines![i - 1]!.bank = bank;
    });
    await s.bot.closeBank();
}

export function fleetTradeOutcome(
    prepared: TradeReceipt,
    progress: FleetTradeProgress,
    ok: boolean,
    logout: ReturnType<typeof readLogoutProof>,
    attemptId: string | undefined,
    at: number,
    detail: string,
): TradeReceipt {
    const proof = logout.state === 'confirmed' && logout.attemptId === attemptId && logout.loggedOutAt >= prepared.at
        && logout.account.toLowerCase() === prepared.account.toLowerCase() && logout.server.toLowerCase() === prepared.server.toLowerCase()
        ? { attemptId: logout.attemptId, at: logout.loggedOutAt, sha256: logout.receiptSha256 }
        : undefined;
    const lines = prepared.lines?.map((line, i) => {
        const p = progress.lines?.[i];
        return {
            item: line.item,
            requested: line.requested,
            count: p?.count ?? 0,
            ...(p?.inventory ? { inventory: p.inventory } : {}),
            ...(p?.bank ? { bank: p.bank } : {}),
        };
    });
    const all = [{ requested: prepared.requested, count: progress.count, bank: progress.bank }, ...(lines ?? [])];
    const exactBank = prepared.role === 'from' || all.every(l => l.bank?.count === l.requested);
    const state = proof && ok && all.every(l => l.count === l.requested) && exactBank
        ? 'settled'
        : proof && !progress.uncertain && all.every(l => l.count === 0)
            ? 'failed'
            : 'reconcile';
    return {
        ...prepared,
        state,
        ok: state === 'settled',
        count: progress.count,
        inventory: progress.inventory,
        bank: progress.bank,
        logout: proof,
        at,
        detail,
        ...(progress.screen === undefined ? {} : { screen: progress.screen }),
        ...(lines ? { lines } : {}),
    };
}

export function fleetTradeRecord(
    dir: string,
    order: Order,
    account: string,
    argv: string[] = process.argv.slice(2),
    env: Record<string, string | undefined> = process.env,
) {
    if (![order.from, order.to].some(n => n.toLowerCase() === account.toLowerCase())) throw Error(`fleet trade record: ${account} is not in order ${order.id}`);
    const file = join(dir, 'orders', order.id + '.json');
    if (!existsSync(file)) throw Error('fleet trade record: no order file ' + file);
    const normalizedArgv = argv[0] === 'fleet-trade' ? argv : ['fleet-trade', ...argv];
    return { script: 'scripts/aio-logistics.ts', argv: normalizedArgv, workArgs: ['fleet-trade', file], env: { ...env, COORDINATOR_PARTICIPANTS: JSON.stringify([order.from, order.to]) } };
}
