// Unified herblore worker combining brew-potions and druid-meats.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { depositBatchFast, ensureBankOpen, fastBankWaitUntil, hasFastBankDirect } from '../../../core/src/bank-trip';
import { accountOf, finish, getWorld, openBot, sessionDied } from '../../../core/src/bot';
import { depositObserved } from '../../../core/src/deposit';
import { ledgerPhaseOf, setLedgerPhase } from '../../../core/src/ledger';
import { COWS } from '../../../core/src/gather';
import { sellersByDistance } from '../../../core/src/shop-index';
import { opportunisticShopDecision, shelfStop } from '../../../core/src/shop-seen';
import { waitUntil } from '../../../core/src/ticks';
import { goTo, sessionWalker, walkPath, type PathDeps } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { abortable, executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import {
    burstUseItemOnItem,
    depositItemsBatchFast,
    dismissDialogs,
    hasDirectChannel,
    reserveUserEvents,
    USER_EVENT_CAP,
    withdrawItemsBatchFast,
} from './burst';
import { isItemStackable, REPO_ROOT } from './catalog';
import { isStopFilePresent } from '../stop';
import { nearestBank, productionStopRequested } from './runtime';
import { walkCloseBank } from './magic';
import type { Session } from './types';
import {
    GRINDABLE_SECONDARIES,
    PESTLE_AND_MORTAR,
    PVP_DECANT_FAMILIES,
    PVP_POTION_KEYS,
    RECIPES,
    effectiveSecondaryCount,
    selectRecipe,
    type BrewRecipe,
    type DecantFamily,
    type Stock,
} from './herblore-recipes';
import { countById } from '../../../core/src/inventory-count';

const CLIMB_DOWN_RE = /^climb-down$/i;

// ---- Brew Potions (brew-potions.ts) ----

export async function boundedHerbloreMove(
    s: Session,
    move: (signal: AbortSignal) => ReturnType<typeof goTo>,
    timeoutTicks: number,
): ReturnType<typeof goTo> {
    const start = s.tick();
    const controller = new AbortController();
    const deadline = Error(`travel exceeded ${timeoutTicks} ticks`);
    const parent = executionContext.getStore();
    const signal = parent ? AbortSignal.any([parent.signal, controller.signal]) : controller.signal;
    const timer = waitUntil(s, () => false, { timeoutTicks, signal: controller.signal }).then(() => {
        if (!controller.signal.aborted) controller.abort(deadline);
    });
    void timer.catch(error => controller.abort(error));
    try {
        return await executionContext.run({ ...parent, signal }, () => abortable(move(signal)));
    } catch (error) {
        if (error === deadline) return { ok: false, reason: 'timeout', detail: deadline.message, ticks: s.tick() - start };
        throw error;
    } finally {
        controller.abort('travel settled');
        await timer.catch(() => {});
    }
}

export function tracedWalker<T extends Pick<Session, 'direct' | 'bot'>>(s: T) {
    let sent = 0;
    const walker = Object.create(s) as T;
    walker.direct = action => {
        sent++;
        return s.direct(action);
    };
    walker.bot = new Proxy(s.bot, {
        get(target, key) {
            const value = Reflect.get(target, key);
            return typeof value === 'function'
                ? (...args: unknown[]) => {
                      sent++;
                      return value.apply(target, args);
                  }
                : value;
        },
    });
    return { walker, sent: () => sent };
}

export async function observeHerbloreStep<T>(
    step: string,
    s: Pick<Session, 'tick' | 'sdk'>,
    action: () => Promise<T>,
    log: (line: string) => void = console.log,
): Promise<T> {
    const report = (phase: string, error?: string) => {
        const state = s.sdk.getState();
        const p = state?.player;
        log(
            `HERBLORE_STEP ${JSON.stringify({
                step,
                phase,
                tick: s.tick(),
                position: p ? { x: p.worldX, z: p.worldZ, level: p.level } : null,
                bank: state?.bank?.isOpen,
                interface: state?.interface?.isOpen,
                coins: countById(s.sdk.getInventory(), 995),
                error,
            })}`,
        );
    };
    report('enter');
    try {
        const result = await action();
        report('return');
        return result;
    } catch (error) {
        report('throw', String(error));
        throw error;
    }
}

export async function reachSeller(
    item: string,
    at: Tile,
    reach: (tile: Tile) => Promise<{ ok: boolean; reason?: string; detail?: string }>,
) {
    const sellers = sellersByDistance(item, at);
    let detail = 'no stocked sellers on this level';
    for (const seller of sellers) {
        const result = await reach(seller.tile);
        if (result.ok) return seller;
        detail = `${seller.npc} at ${seller.tile.x},${seller.tile.z},${seller.tile.level}: ${result.reason} ${result.detail}`;
    }
    throw Error(`no reachable seller for ${item} (${sellers.length} tried): ${detail}`);
}

export {
    BOUGHT_SECONDARY,
    BREW_STOCK_IDS,
    GRINDABLE_SECONDARIES,
    PESTLE_AND_MORTAR,
    PVP_DECANT_FAMILIES,
    PVP_POTION_KEYS,
    RECIPES,
    brewShortfall,
    effectiveSecondaryCount,
    selectRecipe,
} from './herblore-recipes';
export type { BrewRecipe, DecantFamily } from './herblore-recipes';

export function shopBuyChunk(remaining: number, stock: number, affordable: number): 10 | 5 | 1 | 0 {
    const max = Math.min(remaining, stock, affordable);
    if (max >= 10) return 10;
    if (max >= 5) return 5;
    if (max >= 1) return 1;
    return 0;
}

export function planDecantPair(stock: Stock, family: DecantFamily): { a: number; b: number } | undefined {
    if ((stock[family.dose3] ?? 0) >= 1 && (stock[family.dose1] ?? 0) >= 1) return { a: family.dose3, b: family.dose1 };
    if ((stock[family.dose2] ?? 0) >= 2) return { a: family.dose2, b: family.dose2 };
    if ((stock[family.dose3] ?? 0) >= 2) return { a: family.dose3, b: family.dose3 };
    if ((stock[family.dose2] ?? 0) >= 1 && (stock[family.dose1] ?? 0) >= 1) return { a: family.dose2, b: family.dose1 };
    if ((stock[family.dose1] ?? 0) >= 2) return { a: family.dose1, b: family.dose1 };
    return undefined;
}

export async function decantInventoryPotions(
    s: Pick<Session, 'sdk' | 'tick' | 'onTick' | 'ended'> & Partial<Pick<Session, 'direct'>>,
    family: DecantFamily,
    stop: () => boolean = () => false,
): Promise<number> {
    let decanted = 0;
    const doseIds = new Set([family.dose1, family.dose2, family.dose3]);
    const doseOf = (id: number) => (id === family.dose1 ? 1 : id === family.dose2 ? 2 : id === family.dose3 ? 3 : 0);
    while (!stop()) {
        const inv = s.sdk.getInventory();
        const counts = stockMap(inv);
        if (!planDecantPair(counts, family)) break;
        if (hasDirectChannel(s)) {
            const pairs: { sourceSlot: number; targetSlot: number }[] = [];
            const usedSlots = new Set<number>();
            const items = inv.filter(i => doseIds.has(i.id));
            for (let i = 0; i < items.length && pairs.length < USER_EVENT_CAP; i++) {
                const a = items[i]!;
                if (usedSlots.has(a.slot)) continue;
                const da = doseOf(a.id);
                const wantPartner = items.find(b => !usedSlots.has(b.slot) && b.slot !== a.slot && da + doseOf(b.id) === 4)
                    ?? items.find(b => !usedSlots.has(b.slot) && b.slot !== a.slot && da + doseOf(b.id) <= 4)
                    ?? items.find(b => !usedSlots.has(b.slot) && b.slot !== a.slot);
                if (!wantPartner) continue;
                usedSlots.add(a.slot);
                usedSlots.add(wantPartner.slot);
                pairs.push({ sourceSlot: a.slot, targetSlot: wantPartner.slot });
            }
            if (!pairs.length) break;
            const before4 = counts[family.dose4] ?? 0;
            const before3 = counts[family.dose3] ?? 0;
            const before2 = counts[family.dose2] ?? 0;
            const before1 = counts[family.dose1] ?? 0;
            await burstUseItemOnItem(s, pairs, pairs.length);
            const now = stockMap(s.sdk.getInventory());
            const changed = (now[family.dose4] ?? 0) !== before4
                || (now[family.dose3] ?? 0) !== before3
                || (now[family.dose2] ?? 0) !== before2
                || (now[family.dose1] ?? 0) !== before1;
            if (!changed || stop()) break;
            decanted += pairs.length;
            continue;
        }
        const pair = planDecantPair(counts, family)!;
        const first = inv.find(i => i.id === pair.a);
        const second = inv.find(i => i.id === pair.b && i.slot !== first?.slot);
        if (!first || !second) break;
        const before4 = counts[family.dose4] ?? 0;
        const beforeA = counts[pair.a] ?? 0;
        await s.sdk.sendUseItemOnItem(first.slot, second.slot);
        const settled = await waitUntil(
            s,
            () => {
                if (stop()) return true;
                const now = stockMap(s.sdk.getInventory());
                return (now[family.dose4] ?? 0) > before4 || (now[pair.a] ?? 0) < beforeA;
            },
            { timeoutTicks: 6 },
        );
        if (!settled || stop()) break;
        decanted++;
    }
    return decanted;
}

export function supplyPlan(herbs: number, vials: number, eyes: number, coins: number, vialBudget: number, eyeBudget: number) {
    const v = Math.max(0, herbs - vials);
    const e = Math.max(0, herbs - eyes);
    if (v * 4 > vialBudget) throw Error('vial budget cannot cover shortfall');
    if (e * 3 > eyeBudget) throw Error('secondary budget cannot cover shortfall');
    const reserve = v * 4 + e * 3;
    if (reserve > coins) throw Error('owned coins cannot cover supply shortfall');
    return { vials: v, eyes: e, reserve };
}

export const workingBatch = (herbs: number, unf: number, secondaries: number) => Math.min(27, herbs + unf, secondaries);

export function brewTripPlan(r: BrewRecipe, bankStock: Stock, mode: string): { input: number; count: number; needsVial: boolean; needsSec: boolean } {
    if (mode === 'unf') {
        const input = (bankStock[r.clean] ?? 0) > 0 ? r.clean : r.dirty;
        return { input, count: Math.min(14, bankStock[input] ?? 0, bankStock[227] ?? 0), needsVial: true, needsSec: false };
    }
    if ((bankStock[r.unf] ?? 0) > 0) {
        return { input: r.unf, count: Math.min(14, bankStock[r.unf] ?? 0, bankStock[r.sec] ?? 0), needsVial: false, needsSec: true };
    }
    const input = (bankStock[r.clean] ?? 0) > 0 ? r.clean : r.dirty;
    return { input, count: Math.min(9, bankStock[input] ?? 0, bankStock[227] ?? 0, bankStock[r.sec] ?? 0), needsVial: true, needsSec: true };
}

export function supplyPurchases(o: { batch: number; make: number; vials: number; eyes: number; buyEyes: boolean }): [227 | 221, number][] {
    if (!(o.make > 0 && o.vials < 1) && !(o.buyEyes && o.eyes < 1)) return [];
    return (
        [
            [221, o.buyEyes ? Math.max(0, o.batch - o.eyes) : 0],
            [227, Math.max(0, o.make - o.vials)],
        ] as [227 | 221, number][]
    ).filter(([, n]) => n > 0);
}

export function reconcile(before: Stock, after: Stock, delta: Stock) {
    for (const k in before) {
        const id = +k;
        if ((after[id] ?? 0) !== (before[id] ?? 0) + (delta[id] ?? 0)) return false;
    }
    for (const k in after) {
        if (k in before) continue;
        const id = +k;
        if ((after[id] ?? 0) !== (delta[id] ?? 0)) return false;
    }
    for (const k in delta) {
        if (k in before || k in after) continue;
        if ((delta[+k] ?? 0) !== 0) return false;
    }
    return true;
}

export function herbloreOptions(args: string[], env: Record<string, string | undefined> = process.env) {
    const [name, capArg, recipeArg] = args;
    const cap = Number(capArg ?? env.CAP ?? 15000);
    const target = Number(env.TARGET_LEVEL ?? 50);
    const vialBudget = Number(env.VIAL_BUDGET ?? 1000);
    const secondaryBudget = Number(env.SECONDARY_BUDGET ?? 1000);
    const recipe = (recipeArg ?? env.RECIPE ?? 'auto').toLowerCase();
    if (
        !name ||
        !Number.isSafeInteger(cap) ||
        cap <= 0 ||
        !Number.isInteger(target) ||
        target < 1 ||
        target > 99 ||
        ![vialBudget, secondaryBudget].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000) ||
        !['auto', 'unf', ...Object.keys(RECIPES)].includes(recipe)
    ) {
        throw Error('invalid account, CAP, TARGET_LEVEL, recipe or budgets (0..1000 coins)');
    }
    return { name, cap, target, recipe, vialBudget, secondaryBudget };
}

const stockMap = (rows: { id: number; count: number }[]) =>
    rows.reduce<Stock>((out, i) => {
        out[i.id] = (out[i.id] ?? 0) + i.count;
        return out;
    }, {});

export async function brew(s: Session, o: ReturnType<typeof herbloreOptions> & { stop?: () => boolean }) {
    const start = s.tick();
    const world = await getWorld();
    const delta: Stock = {};
    const spent: Stock = { 227: 0, 221: 0 };
    let brewed = 0;
    let ended = false;
    void s.ended?.then(() => { ended = true; });
    const inv = () => s.sdk.getInventory();
    const held = (id: number) => stockMap(inv())[id] ?? 0;
    const bankRows = () => s.sdk.getBankItems();
    const totals = () => stockMap([...inv(), ...bankRows()]);
    const here = () => {
        const p = s.sdk.getState()!.player!;
        return { x: p.worldX, z: p.worldZ, level: p.level };
    };
    const level = () => s.sdk.getSkill('Herblore')!.baseLevel;
    const check = () => {
        if (ended || productionStopRequested(s.name, o.stop)) throw Error('herblore stopped');
        if (s.tick() - start >= o.cap) throw Error(`CAP ${o.cap} reached`);
    };
    const observed = async (pred: () => boolean, detail: string) => {
        check();
        if (!await waitUntil(s, pred, { timeoutTicks: Math.min(15, Math.max(1, o.cap - (s.tick() - start))) })) throw Error(`${detail} unobserved`);
        check();
    };
    const add = (id: number, n: number) => {
        delta[id] = (delta[id] ?? 0) + n;
    };
    const attemptMove = async (to: Tile) => {
        check();
        const coins = totals()[995] ?? 0;
        const from = here();
        const trace = tracedWalker(s);
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        let r: Awaited<ReturnType<typeof goTo>> | undefined;
        try {
            r = await boundedHerbloreMove(
                s,
                signal => goTo(trace.walker, world, to, accountOf(s), { legTimeoutTicks: 100, signal }),
                Math.min(300, o.cap - (s.tick() - start)),
            );
            check();
            return r;
        } finally {
            setLedgerPhase(s, prevPhase);
            const change = (totals()[995] ?? 0) - coins;
            add(995, change);
            const doors = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => (l.options ?? []).some(x => /^open$/i.test(x)))
                .slice(0, 8)
                .map(l => `${l.name} ${l.x},${l.z}`);
            console.log(`HERBLORE_TRAVEL ${JSON.stringify({ to, coins: change, from, at: here(), result: r, sent: trace.sent(), doors })}`);
        }
    };
    const move = async (to: Tile) => {
        const r = await attemptMove(to);
        if (!r.ok) throw Error(`travel failed: ${r.reason} ${r.detail}`);
    };
    const openBank = async () => {
        check();
        await dismissDialogs(s);
        if (s.sdk.isBankOpen()) return;
        const tryOpen = async () =>
            hasFastBankDirect(s)
                ? await ensureBankOpen(s, { targetBank: nearestBank(here()), boundsRadius: 6 })
                : await s.bot.openBank().then(r => ({ ok: r.success, message: r.message }));
        if (!(await tryOpen()).ok) {
            await move(nearestBank(here()));
            if (!(await tryOpen()).ok) throw Error('bank unavailable');
        }
        await observed(() => s.sdk.isBankOpen(), 'bank');
    };
    const deposit = async () => {
        const ids = [...new Set(inv().map(i => i.id))];
        if (!ids.length) return;
        if (hasDirectChannel(s)) {
            check();
            const beforeBank = stockMap(bankRows());
            const heldBefore = new Map(ids.map(id => [id, held(id)]));
            const res = await depositItemsBatchFast(s, ids.map(id => ({ id, amount: -1 })), { stop: () => false, timeoutTicks: 8 });
            if (!res.ok) throw Error(`deposit ${ids.join(',')}`);
            await observed(
                () => ids.every(id => held(id) === 0 && (stockMap(bankRows())[id] ?? 0) === (beforeBank[id] ?? 0) + (heldBefore.get(id) ?? 0)),
                `deposit ${ids.join(',')}`,
            );
            return;
        }
        for (const id of ids) {
            check();
            const row = inv().find(i => i.id === id)!;
            const n = held(id);
            const b = stockMap(bankRows())[id] ?? 0;
            await s.bot.depositItem(row, -1);
            await observed(() => held(id) === 0 && (stockMap(bankRows())[id] ?? 0) === b + n, `deposit ${id}`);
        }
    };
    const withdrawBatch = async (reqs: readonly { id: number; n: number }[]) => {
        const active = reqs.filter(req => req.n > 0);
        if (!active.length) return;
        for (const req of active) {
            const row = bankRows().find(i => i.id === req.id);
            if (!row || row.count < req.n) throw Error(`bank missing ${req.id}:${req.n}`);
        }
        if (hasDirectChannel(s)) {
            const before = new Map(active.map(req => [req.id, held(req.id)]));
            let remFree = Math.max(0, 28 - inv().length);
            const batchReqs: { id: number; amount: number; fillAllIfFreeSlotsMatch?: boolean }[] = [];
            for (let idx = 0; idx < active.length; idx++) {
                const req = active[idx]!;
                const isLast = idx === active.length - 1;
                const stackable = isItemStackable(req.id);
                const fillAll = isLast && !stackable && req.n === remFree && remFree > 0;
                batchReqs.push({ id: req.id, amount: req.n, fillAllIfFreeSlotsMatch: fillAll });
                const slotsUsed = stackable ? (held(req.id) > 0 ? 0 : 1) : req.n === -1 ? remFree : req.n;
                remFree = Math.max(0, remFree - slotsUsed);
            }
            const res = await withdrawItemsBatchFast(s, batchReqs, { timeoutTicks: 8 });
            if (!res.ok) throw Error(`withdraw ${active.map(r => r.id).join(',')}`);
            await observed(() => active.every(req => held(req.id) === (before.get(req.id) ?? 0) + req.n), `withdraw ${active.map(r => r.id).join(',')}`);
            return;
        }
        for (const req of active) {
            const row = bankRows().find(i => i.id === req.id)!;
            const b = held(req.id);
            await s.bot.withdrawItem(row, req.n);
            await observed(() => held(req.id) === b + req.n, `withdraw ${req.id}`);
        }
    };
    const withdraw = (id: number, n: number) => withdrawBatch([{ id, n }]);
    const combineBurst = async (a: number, b: number, c: number, maxActions = Number.MAX_SAFE_INTEGER): Promise<number> => {
        if (!hasDirectChannel(s)) {
            const aa = held(a);
            const bb = held(b);
            const cc = held(c);
            check();
            await s.sdk.sendUseItemOnItem(inv().find(i => i.id === a)!.slot, inv().find(i => i.id === b)!.slot);
            await observed(() => held(a) === aa - 1 && held(b) === bb - 1 && held(c) === cc + 1, `mix ${a}+${b}->${c}`);
            add(a, -1);
            add(b, -1);
            add(c, 1);
            return 1;
        }
        check();
        const rowsA = inv().filter(i => i.id === a);
        const rowsB = inv().filter(i => i.id === b);
        if (!rowsA.length || !rowsB.length) return 0;
        const aa = held(a);
        const bb = held(b);
        const cc = held(c);
        const stackable = isItemStackable(a) || isItemStackable(b);
        const cap = Math.min(USER_EVENT_CAP, maxActions, aa, bb);
        const pairs = stackable
            ? Array.from({ length: cap }, () => ({ sourceSlot: rowsA[0]!.slot, targetSlot: rowsB[0]!.slot }))
            : Array.from({ length: Math.min(cap, rowsA.length, rowsB.length) }, (_, k) => ({
                  sourceSlot: rowsA[k]!.slot,
                  targetSlot: rowsB[k]!.slot,
              }));
        if (!pairs.length) return 0;
        await burstUseItemOnItem(s, pairs, pairs.length);
        const actual = Math.min(aa - held(a), bb - held(b), held(c) - cc);
        if (actual <= 0 || aa - held(a) !== actual || bb - held(b) !== actual || held(c) - cc !== actual) {
            throw Error(`mix ${a}+${b}->${c} mismatch`);
        }
        add(a, -actual);
        add(b, -actual);
        add(c, actual);
        return actual;
    };
    const buy = async (id: 227 | 221, n: number) => {
        if (n <= 0) return 0;
        const startingSpend = spent[id] ?? 0;
        const budget = (id === 227 ? o.vialBudget : o.secondaryBudget) - startingSpend;
        if (n * (id === 227 ? 4 : 3) > budget) throw Error(`${id === 227 ? 'vial' : 'secondary'} budget cannot cover shortfall`);
        const step = <T>(name: string, action: () => Promise<T>) => observeHerbloreStep(`buy ${id}: ${name}`, s, action);
        await step('withdraw coins', () => withdraw(995, Math.min(totals()[995] ?? 0, budget)));
        await step('close bank', () => s.bot.closeBank());
        const itemName = id === 227 ? 'vial_water' : 'eye_of_newt';
        const allSellers = sellersByDistance(itemName, here());
        const acct = s.name;
        const preferred = allSellers.filter(seller =>
            opportunisticShopDecision({ account: acct, shop: seller.title, itemId: id, ticksSaved: 150, detourTicks: 60 }).visit,
        );
        const sellers = preferred.length ? preferred : allSellers;
        let bought = 0;
        let lastSeller = sellers[0]?.npc ?? 'none';
        let lastDetail = 'no stocked sellers on this level';
        for (const seller of sellers) {
            if (bought >= n || 28 - inv().length <= 0) break;
            check();
            lastSeller = seller.npc;
            const moved = await step(`goTo ${seller.tile.x},${seller.tile.z},${seller.tile.level}`, () => attemptMove(seller.tile));
            if (!moved.ok) {
                lastDetail = `${seller.npc} at ${seller.tile.x},${seller.tile.z},${seller.tile.level}: ${moved.reason} ${moved.detail}`;
                continue;
            }
            const npc = s.sdk.getState()?.nearbyNpcs.find(x => x.id === seller.npcId);
            if (!npc || !(await s.bot.openShop(npc)).success) {
                lastDetail = `shop unavailable: ${seller.npc}`;
                continue;
            }
            await observed(() => !!s.sdk.getState()?.shop?.isOpen, 'shop');
            while (bought < n) {
                check();
                const row = s.sdk.getState()?.shop?.shopItems.find(i => i.id === id);
                const coins = held(995);
                const before = held(id);
                const left = budget - ((spent[id] ?? 0) - startingSpend);
                if (!row || row.count < 1) break;
                if (!Number.isSafeInteger(row.buyPrice) || row.buyPrice < 0 || row.buyPrice > left || row.buyPrice > coins) {
                    if (bought > 0) break;
                    await step('close shop', () => s.bot.closeShop());
                    throw Error(`${id === 227 ? 'vial' : 'secondary'} budget or coins exhausted`);
                }
                const unitPrice = Math.max(1, row.buyPrice);
                const affordable = Math.floor(Math.min(left, coins) / unitPrice);
                const freeSlots = Math.max(0, 28 - inv().length);
                const chunk = shopBuyChunk(Math.min(n - bought, freeSlots), row.count, affordable);
                if (chunk < 1) break;
                await s.bot.buyFromShop(row, chunk);
                await observed(() => held(id) > before && held(995) <= coins, 'purchase');
                const got = held(id) - before;
                const cost = coins - held(995);
                if (cost > left) throw Error('shop exceeded quoted budget');
                spent[id] = (spent[id] ?? 0) + cost;
                add(id, got);
                add(995, -cost);
                bought += got;
                console.log(`HERBLORE_BUY ${JSON.stringify({ id, count: got, cost, seller: seller.npc, shop: seller.shop })}`);
            }
            await step('close shop', () => s.bot.closeShop());
        }
        await step('open bank', openBank);
        await step('deposit', deposit);
        if (bought < 1) throw Error(shelfStop(s.name, id, n, `shop ${lastSeller} out of stock ${id} (${lastDetail})`));
        return bought;
    };
    const grindSecondary = async (secId: number, needed: number) => {
        const grind = GRINDABLE_SECONDARIES[secId];
        if (!grind || needed < 1) return 0;
        const bankStock = stockMap(bankRows());
        const availRaw = bankStock[grind.raw] ?? 0;
        const hasPestle = (bankStock[grind.tool] ?? 0) > 0 || held(grind.tool) > 0;
        const countToGrind = Math.min(27, needed, availRaw);
        if (!hasPestle || countToGrind < 1) return 0;
        await withdrawBatch([
            ...(held(grind.tool) < 1 ? [{ id: grind.tool, n: 1 }] : []),
            { id: grind.raw, n: countToGrind },
        ]);
        await s.bot.closeBank();
        let ground = 0;
        while (held(grind.raw) > 0 && ground < countToGrind) {
            check();
            const pestle = inv().find(i => i.id === grind.tool);
            const rawRows = inv().filter(i => i.id === grind.raw);
            if (!pestle || !rawRows.length) break;
            const r0 = held(grind.raw);
            const s0 = held(secId);
            if (hasDirectChannel(s)) {
                const cap = Math.min(USER_EVENT_CAP, countToGrind - ground, rawRows.length);
                await burstUseItemOnItem(
                    s,
                    rawRows.slice(0, cap).map(row => ({ sourceSlot: pestle.slot, targetSlot: row.slot })),
                    cap,
                );
                const actual = r0 - held(grind.raw);
                if (actual <= 0 || held(secId) - s0 !== actual) throw Error(`grind ${grind.raw}->${secId} mismatch`);
                add(grind.raw, -actual);
                add(secId, actual);
                ground += actual;
            } else {
                await s.sdk.sendUseItemOnItem(pestle.slot, rawRows[0]!.slot);
                await observed(() => held(grind.raw) === r0 - 1 && held(secId) === s0 + 1, `grind ${grind.raw}->${secId}`);
                add(grind.raw, -1);
                add(secId, 1);
                ground++;
            }
        }
        await openBank();
        await deposit();
        return ground;
    };
    await observed(() => !!s.sdk.getState()?.player && !!s.sdk.getSkill('Herblore'), 'entry');
    await openBank();
    const before = totals();
    const xp = s.sdk.getSkillXp('Herblore')!;
    const worn = JSON.stringify(s.sdk.getState()?.equipment ?? []);
    await deposit();
    let suppliesExhausted = false;
    let exhaustionDetail = '';
    try {
        if (level() >= o.target) throw Error(`target already met: ${level()} >= ${o.target}`);
        while (level() < o.target) {
            check();
            let r: BrewRecipe;
            try {
                r = selectRecipe(level(), totals(), o.recipe);
            } catch (err) {
                if (brewed > 0 && o.recipe === 'auto') {
                    suppliesExhausted = true;
                    exhaustionDetail = err instanceof Error ? err.message : String(err);
                    break;
                }
                throw err;
            }
            let all = totals();
            let herbs = (all[r.dirty] ?? 0) + (all[r.clean] ?? 0);
            let unf = all[r.unf] ?? 0;
            if (r.sec !== 221 && o.recipe !== 'unf' && (all[r.sec] ?? 0) < 1 && effectiveSecondaryCount(r.sec, all) > 0) {
                await grindSecondary(r.sec, Math.min(27, herbs + unf));
                all = totals();
                herbs = (all[r.dirty] ?? 0) + (all[r.clean] ?? 0);
                unf = all[r.unf] ?? 0;
            }
            const secondaries = r.sec === 221 || o.recipe === 'unf' ? 27 : (all[r.sec] ?? 0);
            const batch = workingBatch(herbs, unf, secondaries);
            const make = Math.max(0, batch - Math.min(batch, unf));
            const purchases = supplyPurchases({ batch, make, vials: all[227] ?? 0, eyes: all[221] ?? 0, buyEyes: r.sec === 221 && o.recipe !== 'unf' });
            if (purchases.length) {
                supplyPlan(make, all[227] ?? 0, r.sec === 221 ? Math.max(0, (all[221] ?? 0) - Math.min(unf, batch)) : make, all[995] ?? 0, o.vialBudget - (spent[227] ?? 0), o.secondaryBudget - (spent[221] ?? 0));
            }
            if (secondaries < 1) {
                if (brewed > 0 && o.recipe === 'auto') {
                    suppliesExhausted = true;
                    exhaustionDetail = `secondary missing ${r.sec}`;
                    break;
                }
                throw Error(`secondary missing ${r.sec}`);
            }
            for (const [id, n] of purchases) await buy(id, n);
            const current = stockMap(bankRows());
            const plan = brewTripPlan(r, current, o.recipe);
            const input = plan.input;
            const n = plan.count;
            if (n < 1) {
                if (brewed > 0 && o.recipe === 'auto') {
                    suppliesExhausted = true;
                    exhaustionDetail = `bank missing supplies for ${r.key}`;
                    break;
                }
                throw Error(`bank missing supplies for ${r.key}`);
            }
            await withdrawBatch([
                { id: input, n },
                ...(plan.needsVial ? [{ id: 227, n }] : []),
                ...(plan.needsSec ? [{ id: r.sec, n }] : []),
            ]);
            if (hasDirectChannel(s)) {
                while (level() < o.target) {
                    check();
                    const curInv = inv();
                    const dirtyRows = input === r.dirty ? curInv.filter(i => i.id === r.dirty) : [];
                    const cleanRows = plan.needsVial ? curInv.filter(i => i.id === r.clean) : [];
                    const vialRows = plan.needsVial ? curInv.filter(i => i.id === 227) : [];
                    const unfRows = plan.needsSec ? curInv.filter(i => i.id === r.unf) : [];
                    const secRows = plan.needsSec ? curInv.filter(i => i.id === r.sec) : [];
                    const secStackable = plan.needsSec && isItemStackable(r.sec);
                    const availClean = dirtyRows.length;
                    const availUnf = Math.min(cleanRows.length, vialRows.length);
                    const availPot = secStackable
                        ? Math.min(unfRows.length, held(r.sec))
                        : Math.min(unfRows.length, secRows.length);
                    if (availClean + availUnf + availPot === 0) break;

                    const bankOpenNow = s.sdk.isBankOpen();
                    const pClose = bankOpenNow ? s.sdk.getState()?.player : undefined;
                    const useWalkClose = Boolean(bankOpenNow && pClose);
                    let budget = useWalkClose ? USER_EVENT_CAP - 1 : USER_EVENT_CAP;

                    // Pack remaining tick slots across clean -> unf -> pot using disjoint slots present at tick start.
                    const takeClean = Math.min(budget, availClean);
                    budget -= takeClean;
                    const takeUnf = Math.min(budget, availUnf);
                    budget -= takeUnf;
                    const takePot = Math.min(budget, availPot);

                    const d0 = held(r.dirty);
                    const c0 = held(r.clean);
                    const v0 = held(227);
                    const u0 = held(r.unf);
                    const s0 = held(r.sec);
                    const p0 = held(r.pot);

                    const totalPackets = (useWalkClose ? 1 : 0) + takeClean + takeUnf + takePot;
                    await reserveUserEvents(s, totalPackets);
                    const sentTick = s.tick();
                    if (useWalkClose) {
                        await walkCloseBank(s, { reserve: false }).catch(() => false);
                    }
                    const actions: Promise<unknown>[] = [];
                    for (let k = 0; k < takeClean; k++) {
                        actions.push(
                            s.direct({ type: 'useInventoryItem', slot: dirtyRows[k]!.slot, optionIndex: 1, reason: 'SDK' }).catch(() => undefined),
                        );
                    }
                    for (let k = 0; k < takeUnf; k++) {
                        actions.push(
                            s.direct({ type: 'useItemOnItem', sourceSlot: cleanRows[k]!.slot, targetSlot: vialRows[k]!.slot, reason: 'SDK' }).catch(() => undefined),
                        );
                    }
                    for (let k = 0; k < takePot; k++) {
                        actions.push(
                            s.direct({
                                type: 'useItemOnItem',
                                sourceSlot: unfRows[k]!.slot,
                                targetSlot: secStackable ? secRows[0]!.slot : secRows[k]!.slot,
                                reason: 'SDK',
                            }).catch(() => undefined),
                        );
                    }
                    await Promise.all(actions);
                    await waitUntil(s, () => s.tick() > sentTick, { timeoutTicks: 2 });

                    const d1 = held(r.dirty);
                    const c1 = held(r.clean);
                    const v1 = held(227);
                    const u1 = held(r.unf);
                    const s1 = held(r.sec);
                    const p1 = held(r.pot);
                    const cleaned = d0 - d1;
                    const unfed = plan.needsVial ? v0 - v1 : 0;
                    const potted = plan.needsSec ? p1 - p0 : 0;
                    if (useWalkClose && cleaned + unfed + potted === 0 && s.sdk.isBankOpen()) {
                        await s.bot.closeBank();
                        continue;
                    }
                    if (useWalkClose && s.sdk.isBankOpen()) await s.bot.closeBank();
                    const valid =
                        cleaned >= 0 &&
                        cleaned <= takeClean &&
                        unfed >= 0 &&
                        unfed <= takeUnf &&
                        potted >= 0 &&
                        potted <= takePot &&
                        c1 - c0 === cleaned - unfed &&
                        u1 - u0 === unfed - potted &&
                        (!plan.needsSec || s0 - s1 === potted) &&
                        cleaned + unfed + potted > 0;
                    if (!valid) {
                        throw Error(`brew tick conservation mismatch (clean=${cleaned}/${takeClean} unf=${unfed}/${takeUnf} pot=${potted}/${takePot})`);
                    }
                    if (cleaned > 0) {
                        add(r.dirty, -cleaned);
                        add(r.clean, cleaned);
                    }
                    if (unfed > 0) {
                        add(r.clean, -unfed);
                        add(227, -unfed);
                        add(r.unf, unfed);
                    }
                    if (potted > 0) {
                        add(r.unf, -potted);
                        add(r.sec, -potted);
                        add(r.pot, potted);
                        brewed += potted;
                    }
                }
            } else {
                await s.bot.closeBank();
                if (input === r.dirty) {
                    while (held(r.dirty) > 0 && level() < o.target) {
                        check();
                        const d0 = held(r.dirty);
                        const c0 = held(r.clean);
                        await s.sdk.sendUseItem(inv().find(i => i.id === r.dirty)!.slot, 1);
                        await observed(() => held(r.dirty) === d0 - 1 && held(r.clean) === c0 + 1, `clean ${r.dirty}`);
                        add(r.dirty, -1);
                        add(r.clean, 1);
                    }
                }
                if (plan.needsVial) {
                    while (held(r.clean) > 0 && held(227) > 0 && level() < o.target) {
                        const mixed = await combineBurst(r.clean, 227, r.unf);
                        if (mixed <= 0) break;
                    }
                }
                if (plan.needsSec) {
                    while (held(r.unf) > 0 && held(r.sec) > 0 && level() < o.target) {
                        const mixed = await combineBurst(r.unf, r.sec, r.pot);
                        if (mixed <= 0) break;
                        brewed += mixed;
                    }
                }
            }
            await openBank();
            await deposit();
            if (o.recipe === 'unf') throw Error('unfinished-only output does not meet a Herblore target');
        }
        const after = totals();
        const assets = reconcile(before, after, delta);
        const gained = s.sdk.getSkillXp('Herblore')! - xp;
        const equipment = worn === JSON.stringify(s.sdk.getState()?.equipment ?? []);
        const goalSatisfied = level() >= o.target || (suppliesExhausted && o.recipe === 'auto');
        const result = {
            ok: goalSatisfied && brewed > 0 && gained > 0 && assets && equipment,
            target: o.target,
            level: level(),
            brewed,
            xp: gained,
            ticks: s.tick() - start,
            before,
            after,
            delta,
            spent,
            assets,
            equipment,
            ...(suppliesExhausted ? { exhausted: true, exhaustionDetail } : {}),
        };
        console.log(`HERBLORE_RESULT ${JSON.stringify(result)}`);
        if (!result.ok) throw Error('target, XP or asset reconciliation failed');
        return result;
    } catch (e) {
        if (s.sdk.isBankOpen()) await deposit();
        console.log(`HERBLORE_REFUSAL ${JSON.stringify({ reason: String(e), assets: reconcile(before, totals(), delta), delta, spent })}`);
        throw e;
    }
}

// ---- Druidic Ritual Meats (druid-meats.ts) ----

export const MEATS = [
    { item: 2132, npc: 81, x: 2660, z: 3344, name: 'raw beef' },
    { item: 2134, npc: 86, x: 2517, z: 3184, name: 'raw rat meat' },
    { item: 2136, npc: 105, x: 3159, z: 3233, name: 'raw bear meat' },
    { item: 2138, npc: 41, x: 2691, z: 3273, name: 'raw chicken' },
] as const;

// The NPC ids that a meat comes from. Bears are only the grizzly of BEAR_SPAWNS.
const MEAT_NPCS: Readonly<Record<(typeof MEATS)[number]['item'], readonly number[]>> = { 2132: COWS, 2134: [86, 87, 446], 2136: [105], 2138: [41] };

type Meat = Omit<(typeof MEATS)[number], 'x' | 'z'> & { x: number; z: number };

const DRAYNOR_MEATS: readonly Meat[] = MEATS.map(m => ({
    ...m,
    ...{ 2132: { x: 3154, z: 3325 }, 2134: { x: 3192, z: 3207 }, 2136: { x: 3159, z: 3233 }, 2138: { x: 3185, z: 3277 } }[m.item],
}));

type SpawnBox = readonly [number, number, number, number];
export const BEAR_SPAWNS = [
    [2691, 3341],
    [2692, 3333],
    [2484, 3155],
    [2477, 3143],
    [3159, 3233],
    [3176, 3223],
    [3230, 3500],
] as const;

const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
export const STALL_TICKS = 20;
export const HOP = 150;

const MEAT_BANKS = [
    { x: 2619, z: 3332 },
    { x: 2654, z: 3283 },
    { x: 2612, z: 3093 },
    { x: 3092, z: 3243 },
] as const;
const HUBS = [...MEAT_BANKS, ...MEATS.filter(m => m.npc !== 105).map(({ x, z }) => ({ x, z })), ...DRAYNOR_MEATS.map(({ x, z }) => ({ x, z }))];

export function waypointChain(from: { x: number; z: number }, to: { x: number; z: number }, hubs: readonly { x: number; z: number }[] = HUBS, hop = HOP) {
    const nodes = [...hubs, to];
    const dist = nodes.map(n => (cheb(from, n) <= hop ? cheb(from, n) : Infinity));
    const prev = nodes.map(() => -1);
    const done = nodes.map(() => false);
    for (;;) {
        let i = -1;
        for (let k = 0; k < nodes.length; k++) if (!done[k] && dist[k]! < Infinity && (i < 0 || dist[k]! < dist[i]!)) i = k;
        if (i < 0) return null;
        if (i === nodes.length - 1) {
            const chain: { x: number; z: number }[] = [];
            for (let k = i; k >= 0; k = prev[k]!) chain.unshift(nodes[k]!);
            return chain;
        }
        done[i] = true;
        for (let k = 0; k < nodes.length; k++) {
            const d = cheb(nodes[i]!, nodes[k]!);
            if (!done[k] && d <= hop && dist[i]! + d < dist[k]!) {
                dist[k] = dist[i]! + d;
                prev[k] = i;
            }
        }
    }
}

const boxDistance = (x: number, z: number, [x1, z1, x2, z2]: SpawnBox) => Math.max(x1 - x, 0, x - x2, z1 - z, 0, z - z2);

function spawnApproaches(m: Meat, x: number, z: number) {
    const boxes: readonly SpawnBox[] = [[m.x, m.z, m.x, m.z]];
    return [...boxes]
        .sort((a, b) => boxDistance(x, z, a) - boxDistance(x, z, b))
        .flatMap(box => {
            const [x1, z1, x2, z2] = box;
            const tiles: { x: number; z: number }[] = [];
            for (let tx = x1 - 1; tx <= x2 + 1; tx++) for (let tz = z1 - 1; tz <= z2 + 1; tz++) tiles.push({ x: tx, z: tz });
            tiles.sort((a, b) => Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) - Math.max(Math.abs(b.x - x), Math.abs(b.z - z)));
            const ordered = m.x >= x1 && m.x <= x2 && m.z >= z1 && m.z <= z2 ? [{ x: m.x, z: m.z }, ...tiles.filter(t => t.x !== m.x || t.z !== m.z)] : tiles;
            return ordered.map(tile => ({ ...tile, box }));
        });
}

type Item = { id: number; count: number };
const countList = (items: readonly Item[], id: number) => countById(items, id);
export const missingMeats = (pack: readonly Item[], bank: readonly Item[]) => MEATS.filter(m => countList(pack, m.item) + countList(bank, m.item) < 1);

export function bearRefusal(hp: number, attack: number, strength: number, defence: number) {
    return [hp, attack, strength, defence].every(Number.isFinite) && hp >= 60 && attack >= 40 && strength >= 40 && defence >= 40
        ? null
        : 'too-weak-for-bear: requires current HP60, Attack40, Strength40, Defence40';
}

type Floor = { x: number; z: number; level: number };
type Transport = { from: Floor; to: Floor };
type ExitLoc = { id: number; x: number; z: number; optionsWithIndex: readonly { text: string; opIndex: number }[] };
let transportRows: { key: string; checkedAt: number; rows: readonly Transport[] } | undefined;
const downTransportIndex = new WeakMap<readonly Transport[], Set<number>>();
const packDownCoord = (level: number, x: number, z: number) => level * 268_435_456 + (x & 0x3fff) * 16_384 + (z & 0x3fff);

const transports = (): readonly Transport[] => {
    const now = Date.now();
    if (transportRows && now >= transportRows.checkedAt && now - transportRows.checkedAt < 1000) return transportRows.rows;
    const path = join(REPO_ROOT, 'knowledge/transports.json');
    const st = statSync(path);
    const key = `${st.mtimeMs}:${st.size}`;
    if (transportRows && transportRows.key === key) {
        transportRows.checkedAt = now;
        return transportRows.rows;
    }
    const rows = Object.freeze(JSON.parse(readFileSync(path, 'utf8')) as Transport[]);
    transportRows = { key, checkedAt: now, rows };
    return rows;
};

function downCoordsFor(rows: readonly Transport[]): Set<number> {
    let index = downTransportIndex.get(rows);
    if (!index) {
        index = new Set<number>();
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i]!;
            if (r.to.level < r.from.level) {
                index.add(packDownCoord(r.from.level, r.from.x, r.from.z));
            }
        }
        downTransportIndex.set(rows, index);
    }
    return index;
}

export function floorExit<L extends ExitLoc>(at: Floor, locs: readonly L[], rows: readonly Transport[] = transports()) {
    const downIndex = downCoordsFor(rows);
    let best: { loc: L; opIndex: number; known: boolean; stand: { x: number; z: number } } | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < locs.length; i++) {
        const loc = locs[i]!;
        let opIndex = -1;
        const opts = loc.optionsWithIndex;
        for (let j = 0; j < opts.length; j++) {
            if (CLIMB_DOWN_RE.test(opts[j]!.text)) {
                opIndex = opts[j]!.opIndex;
                break;
            }
        }
        if (opIndex < 0) continue;
        const known = downIndex.has(packDownCoord(at.level, loc.x, loc.z));
        const dist = cheb(at, loc);
        if (!best || (known && !best.known) || (known === best.known && dist < bestDist)) {
            best = { loc, opIndex, known, stand: { x: loc.x, z: loc.z } };
            bestDist = dist;
        }
    }
    return best;
}

export const nearestMeatBank = (x: number, z: number) => {
    let best: (typeof MEAT_BANKS)[number] = MEAT_BANKS[0];
    let bestDist = Math.max(Math.abs(best.x - x), Math.abs(best.z - z));
    for (let i = 1; i < MEAT_BANKS.length; i++) {
        const b = MEAT_BANKS[i]!;
        const d = Math.max(Math.abs(b.x - x), Math.abs(b.z - z));
        if (d < bestDist) {
            best = b;
            bestDist = d;
        }
    }
    return best;
};

export async function runDruidMeats(
    s: Session,
    o: { cap?: number; stop?: () => boolean; travel?: (x: number, z: number, signal: AbortSignal) => Promise<void> } = {},
) {
    const cap = o.cap ?? 4000;
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid CAP: positive tick budget required');
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    if (!await waitUntil(s, () => !!state()?.player && hp() > 0, { timeoutTicks: 20 })) throw Error('entry-state-timeout');
    const initial = { ...state()!.player! };
    const start = s.tick();
    const ac = new AbortController();
    let ended = false;
    let died = false;
    let admitted = false;
    let hpMin = hp();
    let failure = '';
    let kills = 0;
    let bankTrips = 0;
    const acquired: number[] = [];
    const skipped: number[] = [];
    void s.ended.then(() => {
        ended = true;
        ac.abort('session-ended');
    });
    const observe = () => {
        hpMin = Math.min(hpMin, hp());
        died ||= sessionDied(initial, state()?.player);
        failure ||= died ? 'life-lost' : ended ? 'session-ended' : o.stop?.() ? 'stop-requested' : s.tick() - start >= cap ? 'tick-budget' : admitted && hp() < 35 ? 'low-hp-cutoff' : '';
        if (failure && !ac.signal.aborted) ac.abort(failure);
    };
    const off = s.onTick(observe);
    const check = () => {
        observe();
        if (failure) throw Error(failure);
    };
    const near = (x: number, z: number) => {
        const p = state()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= 2;
    };
    const leg = async (x: number, z: number) => {
        for (let attempt = 0; ; attempt++) {
            check();
            const p = state()!.player!;
            const from = `${p.worldX},${p.worldZ}`;
            console.log(`DRUID_MEATS_TRAVEL ${x},${z}`);
            const legAc = new AbortController();
            const abort = () => legAc.abort(ac.signal.reason);
            ac.signal.addEventListener('abort', abort, { once: true });
            let mx = p.worldX;
            let mz = p.worldZ;
            let ml = p.level;
            let moved = s.tick();
            let stalled = false;
            let error: unknown;
            const watch = s.onTick(() => {
                const q = state()?.player;
                if (!q || stalled) return;
                if (q.worldX !== mx || q.worldZ !== mz || q.level !== ml) {
                    mx = q.worldX;
                    mz = q.worldZ;
                    ml = q.level;
                    moved = s.tick();
                } else if (s.tick() - moved >= STALL_TICKS) {
                    stalled = true;
                    legAc.abort('stall');
                }
            });
            try {
                if (o.travel) await o.travel(x, z, legAc.signal);
                else {
                    const r = await goTo(s, await getWorld(), { x, z, level: 0 }, accountOf(s), { maxRetriesPerLeg: 2, legTimeoutTicks: 400, signal: legAc.signal });
                    if (!r.ok) error = Error(`route-failed ${x},${z}: ${r.detail ?? r.reason}`);
                }
            } catch (e) {
                error = e;
            } finally {
                watch();
                ac.signal.removeEventListener('abort', abort);
            }
            check();
            stalled ||= !near(x, z) && s.tick() - moved >= STALL_TICKS;
            if (stalled) {
                if (attempt === 0) {
                    console.log(`DRUID_MEATS_STALL ${from}->${x},${z} retry`);
                    continue;
                }
                throw Error(`travel-stalled leg ${from}->${x},${z}: no movement for ${STALL_TICKS} ticks after one retry`);
            }
            if (error) throw error;
            if (!near(x, z)) throw Error(`arrival-unobserved ${x},${z}`);
            return;
        }
    };
    const travel = async (x: number, z: number) => {
        check();
        if (near(x, z)) return;
        const p = state()!.player!;
        const chain = waypointChain({ x: p.worldX, z: p.worldZ }, { x, z });
        if (!chain) throw Error(`route-failed ${x},${z}: no route to ${x},${z},0 within ${HOP}-tile hops`);
        for (const hop of chain) if (!near(hop.x, hop.z)) await leg(hop.x, hop.z);
    };
    const bankCount = (id: number) => countList(s.bankObservation?.()?.items ?? [], id);
    let cachedWalker: Promise<PathDeps> | null = null;
    const open = async () => {
        check();
        if (state()?.bank?.isOpen && s.bankObservation?.()) return;
        if (hasFastBankDirect(s)) {
            const res = await ensureBankOpen(s, { requireObservation: true, timeoutTicks: 25 });
            check();
            if (!res.ok || !state()?.bank?.isOpen || !s.bankObservation?.()) {
                throw Error(res.message === 'bank observation unavailable' ? 'bank-observation-unavailable' : 'bank-observation-timeout');
            }
            return;
        }
        const gen = s.bankObservation?.()?.generation ?? 0;
        await s.bot.openBank();
        if (!await waitUntil(s, () => (!!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen) || !!failure, { timeoutTicks: 25 })) {
            throw Error('bank-observation-timeout');
        }
        check();
        if (!state()?.bank?.isOpen || !s.bankObservation?.()) throw Error('bank-observation-unavailable');
    };
    const bank = async () => {
        const p = state()!.player!;
        const b = nearestMeatBank(p.worldX, p.worldZ);
        await travel(b.x, b.z);
        await open();
        bankTrips++;
        const meatIds = [...new Set(MEATS.map(m => m.item).filter(id => inv().some(i => i.id === id)))];
        if (meatIds.length > 0 && hasFastBankDirect(s)) {
            await depositBatchFast(s, meatIds.map(id => ({ id, amount: -1 })), fastBankWaitUntil(s), { timeoutTicks: 10, requireObservation: true });
        }
        for (const m of MEATS) {
            check();
            const item = inv().find(i => i.id === m.item);
            if (item) await depositObserved(s, item);
        }
    };
    try {
        for (let floors = 0; state()!.player!.level > 0; floors++) {
            check();
            const p = state()!.player!;
            const level = p.level;
            const here = { x: p.worldX, z: p.worldZ, level };
            const fail = (why: string) => {
                check();
                console.log(`DRUID_MEATS_FLOOR_EXIT failed ${why}`);
                return Error(`upper-floor-exit-failed ${here.x},${here.z},${here.level}`);
            };
            const cur = () => {
                const q = state()!.player!;
                return { x: q.worldX, z: q.worldZ, level: q.level };
            };
            if (floors >= 3) throw fail('floor bound 3');
            await waitUntil(s, () => !!floorExit(cur(), state()!.nearbyLocs) || !!failure, { timeoutTicks: 15 });
            check();
            const exit = floorExit(cur(), state()!.nearbyLocs);
            if (!exit) throw fail('no climb-down loc observed');
            console.log(`DRUID_MEATS_FLOOR_EXIT ${exit.loc.x},${exit.loc.z},${level} stand=${exit.stand ? `${exit.stand.x},${exit.stand.z}` : 'interact'}`);
            if (exit.stand) {
                const stand = exit.stand;
                const at = () => {
                    const q = cur();
                    return q.level === level && cheb(q, stand) <= 1;
                };
                for (let attempt = 0; attempt < 2 && !at(); attempt++) {
                    let walkMsg = '';
                    if (typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client)) {
                        const walker = await (cachedWalker ??= sessionWalker(s, { noFareFloat: true }));
                        const wr = await walkPath(walker, [{ x: stand.x, z: stand.z, tol: 1 }]);
                        walkMsg = wr.detail ?? '';
                    } else {
                        const r = await s.bot.walkTo(stand.x, stand.z, 1, { timeout: 60000 });
                        walkMsg = r.message ?? '';
                    }
                    check();
                    if (at()) break;
                    const door = state()!
                        .nearbyLocs.filter(l => l.reachable !== false && l.optionsWithIndex.some(o => /^open$/i.test(o.text)) && cheb(cur(), l) <= 1)
                        .sort((a, b) => cheb(cur(), a) - cheb(cur(), b))[0];
                    if (!door || attempt > 0) throw fail(`stand ${stand.x},${stand.z} unreached: ${walkMsg}`);
                    await s.bot.openDoor(door);
                    check();
                }
                if (!at()) throw fail(`stand ${stand.x},${stand.z} unreached`);
            }
            const loc = state()!.nearbyLocs.find(l => l.id === exit.loc.id && l.x === exit.loc.x && l.z === exit.loc.z);
            if (!loc) throw fail(`exit ${exit.loc.id} unobserved at stand`);
            const r = await s.bot.interactLoc(loc, exit.opIndex);
            await waitUntil(s, () => (state()?.player?.level ?? level) < level || !!failure, { timeoutTicks: 30 });
            check();
            if (state()!.player!.level >= level) throw fail(`level ${level} unchanged after ${exit.loc.id} op${exit.opIndex}: ${r.message}`);
        }
        if (!state()?.bank?.isOpen) {
            const p = state()!.player!;
            const b = nearestMeatBank(p.worldX, p.worldZ);
            await travel(b.x, b.z);
        }
        await open();
        const missing = missingMeats(inv(), s.bankObservation!()!.items);
        if (!missing.length) throw Error('all-meats-owned');
        if (missing.some(m => m.item === 2136)) {
            const reason = bearRefusal(hp(), ...(['Attack', 'Strength', 'Defence'] as const).map(k => s.sdk.getSkill(k)?.level ?? 0) as [number, number, number]);
            if (reason) throw Error(reason);
        }
        skipped.push(...MEATS.filter(m => !missing.includes(m)).map(m => m.item));
        admitted = true;
        check();
        for (const m of MEATS) {
            const item = inv().find(i => i.id === m.item);
            if (item) await depositObserved(s, item);
        }
        await s.bot.closeBank();
        const p = state()!.player!;
        const sources = nearestMeatBank(p.worldX, p.worldZ).x === 3092 ? DRAYNOR_MEATS : MEATS;
        const pending: Meat[] = missing.map(m => sources.find(source => source.item === m.item)!);
        while (pending.length) {
            const here = state()!.player!;
            const at = { x: here.worldX, z: here.worldZ };
            const reach = (m: Meat) => (m.npc === 105 ? Math.min(...BEAR_SPAWNS.map(([x, z]) => cheb(at, { x, z }))) : cheb(at, m));
            pending.sort((a, b) => reach(a) - reach(b));
            const m = pending.shift()!;
            check();
            if (inv().length >= 28) throw Error('pack-full: need one meat slot');
            let anchor: { x: number; z: number } = m;
            const target = () =>
                state()?.nearbyNpcs.find(
                    n =>
                        MEAT_NPCS[m.item].includes(n.id) &&
                        ((m.npc !== 105 && m.npc !== 41) || n.reachable === true) &&
                        !n.inCombat &&
                        (n.hp == null || n.maxHp == null || n.hp >= n.maxHp) &&
                        Math.max(Math.abs((n.tileX ?? n.x) - anchor.x), Math.abs((n.tileZ ?? n.z) - anchor.z)) <= 12,
                );
            if (m.npc === 105) {
                let found = false;
                const untried = [...BEAR_SPAWNS];
                while (untried.length) {
                    const pNow = state()!.player!;
                    const from = { x: pNow.worldX, z: pNow.worldZ };
                    untried.sort((a, b) => cheb(from, { x: a[0], z: a[1] }) - cheb(from, { x: b[0], z: b[1] }));
                    const [x, z] = untried.shift()!;
                    check();
                    anchor = { x, z };
                    try {
                        await travel(x, z);
                    } catch (error) {
                        check();
                        if (!(error instanceof Error) || !error.message.startsWith('route-failed ')) throw error;
                        continue;
                    }
                    const seen = await waitUntil(s, () => !!target() || !!failure, { timeoutTicks: 12 });
                    check();
                    if (seen && target()) {
                        found = true;
                        break;
                    }
                }
                if (!found) throw Error('target-unobserved 105: open bear boxes exhausted');
            } else if (m.npc === 41) {
                const pNow = state()!.player!;
                const approaches = spawnApproaches(m, pNow.worldX, pNow.worldZ);
                let arrived = false;
                for (const tile of approaches) {
                    check();
                    try {
                        await travel(tile.x, tile.z);
                        const after = state()!.player!;
                        if (boxDistance(after.worldX, after.worldZ, tile.box) > 1) continue;
                        anchor = tile;
                        arrived = true;
                        break;
                    } catch (error) {
                        check();
                        if (!(error instanceof Error) || !/^route-failed \d+,\d+: no route to \d+,\d+,0( within \d+-tile hops)?$/.test(error.message)) {
                            throw error;
                        }
                    }
                }
                if (!arrived) throw Error(`route-failed spawn ${m.npc}: no routable approach`);
            } else {
                await travel(m.x, m.z);
            }
            if (!await waitUntil(s, () => !!target() || !!failure, { timeoutTicks: 40 })) throw Error(`target-unobserved ${m.npc}`);
            check();
            const npc = target();
            if (!npc) throw Error(`target-unavailable ${m.npc}`);
            const beforeXp = ['Attack', 'Strength', 'Defence', 'Hitpoints'].reduce((n, k) => n + (s.sdk.getSkillXp(k) ?? 0), 0);
            const ground = new Map<string, number>();
            for (const i of state()?.groundItems ?? []) {
                if (i.id === m.item) {
                    const key = `${i.x},${i.z}`;
                    ground.set(key, (ground.get(key) ?? 0) + i.count);
                }
            }
            let lastX = npc.tileX ?? npc.x;
            let lastZ = npc.tileZ ?? npc.z;
            const drop = () =>
                state()?.groundItems.find(
                    i => i.id === m.item && i.count > (ground.get(`${i.x},${i.z}`) ?? 0) && Math.max(Math.abs(i.x - lastX), Math.abs(i.z - lastZ)) <= 3,
                );
            if (!(await s.bot.attack(npc)).success) throw Error(`attack-failed ${m.npc}`);
            const killed = () => {
                const current = state()?.nearbyNpcs.find(n => n.index === npc.index);
                if (current) {
                    lastX = current.tileX ?? current.x;
                    lastZ = current.tileZ ?? current.z;
                }
                const xpNow = ['Attack', 'Strength', 'Defence', 'Hitpoints'].reduce((n, k) => n + (s.sdk.getSkillXp(k) ?? 0), 0);
                return !current && xpNow > beforeXp && !!drop();
            };
            if (!await waitUntil(s, () => killed() || !!failure, { timeoutTicks: 180 })) throw Error(`kill-drop-timeout ${m.npc}`);
            check();
            if (!killed()) throw Error(`kill-uncredited ${m.npc}`);
            kills++;
            const item = drop()!;
            const before = countList(inv(), m.item);
            await s.bot.pickupItem(item);
            if (!await waitUntil(s, () => countList(inv(), m.item) === before + 1 || !!failure, { timeoutTicks: 15 })) {
                throw Error(`meat-pickup-unobserved ${m.item}`);
            }
            check();
            if (countList(inv(), m.item) !== before + 1) throw Error(`meat-pickup-mismatch ${m.item}`);
            acquired.push(m.item);
            await bank();
            await s.bot.closeBank();
        }
        await open();
        check();
        if (MEATS.some(m => bankCount(m.item) < 1)) throw Error('final-bank-meats-missing');
        const result = {
            ok: true,
            kills,
            acquired,
            skipped,
            bankTrips,
            hpMin,
            died,
            ticks: s.tick() - start,
            bank: Object.fromEntries(MEATS.map(m => [m.item, bankCount(m.item)])),
        };
        await s.bot.closeBank();
        return result;
    } finally {
        off();
    }
}

export async function runHerbloreCli(
    method: string,
    botName: string,
    restArgs: readonly string[],
    env: Record<string, string | undefined> = process.env,
) {
    if (method === 'meats') {
        if (!botName) {
            throw Error('Usage: bun scripts/aio-skiller.ts <account> artisan herblore meats');
        }
        const s = await openBot(botName).catch(e => finish([], false, `login: ${String(e)}`));
        try {
            const r = await runDruidMeats(s, {
                cap: Number(env.CAP ?? 4000),
                stop: () => isStopFilePresent(botName),
            });
            console.log(`DRUID_MEATS_RESULT ${JSON.stringify(r)}`);
            await finish([s], true, 'mode=druid-meats banked=2132,2134,2136,2138');
        } catch (e) {
            await finish([s], false, `mode=druid-meats ${String(e)}`);
        }
        return;
    }
    let s: Session | undefined;
    let stopped = false;
    try {
        const o = herbloreOptions([botName, ...restArgs], env);
        s = await openBot(o.name, { onStop: async () => { stopped = true; } });
        const r = await brew(s, { ...o, stop: () => stopped });
        await finish([s], true, `Herblore ${r.level} target ${r.target} brewed=${r.brewed} assets=${r.assets}`);
    } catch (e) {
        await finish(s ? [s] : [], false, `herblore ${String(e)}`);
    }
}
