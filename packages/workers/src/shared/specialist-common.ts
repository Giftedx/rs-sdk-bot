// Shared specialist helpers extracted from script-level runners: catalog validation,
// modal dismissal, jewelry teleports, food/energy consumption, burst drops, and bank restock.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Session } from '../../../core/src/inprocess';
import { depositBatchFast, ensureBankOpen, isInstantBankAmount, withdrawBatchFast } from '../../../core/src/bank-trip';
import { accountOf, getWorld } from '../../../core/src/bot';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { goTo, sessionWalker, walkPath } from '../../../core/src/walk';
import { itemsById } from '../../../knowledge/src/runtime-catalog';

export const TRADE_OFFER_INV = 3322;
export const TRADE_MAIN_ACCEPT = 3420;
export const TRADE_CONFIRM_ACCEPT = 3546;
export const LUMBRIDGE_COURTYARD = { x: 3222, z: 3222, level: 0 } as const;
export const HELPER_SPAWN = { x: 3223, z: 3222, level: 0 } as const;
export const GLORY_IDS = [1712, 1710, 1708, 1706] as const;
export const GAMES_NECKLACE_IDS = [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867] as const;
export const RING_OF_DUELING_IDS = [2552, 2554, 2556, 2558, 2560, 2562, 2564, 2566] as const;
export const ENERGY_POTION_IDS = [3016, 3018, 3020, 3022] as const;

export const CWARS_TO_ARDY_ZOO_WAYPOINTS: readonly [number, number, number][] = [
    [2451, 3151, 3],
    [2463, 3178, 3],
    [2478, 3190, 2],
    [2476, 3197, 3],
    [2486, 3214, 3],
    [2506, 3233, 4],
    [2555, 3234, 3],
    [2603, 3234, 1],
];

export const CWARS_TO_ARDY_MARKET_WAYPOINTS: readonly [number, number, number][] = [
    [2451, 3151, 3],
    [2463, 3178, 3],
    [2478, 3190, 2],
    [2476, 3197, 3],
    [2486, 3214, 3],
    [2506, 3233, 4],
    [2555, 3234, 3],
    [2598, 3235, 3],
    [2621, 3293, 2],
];

export interface SupplyEntry {
    itemId: number;
    item: string;
    count: number;
}

export interface SpecialistCatalogItemRow {
    id: number;
    name: string;
    debugname?: string;
    tradeable?: boolean;
}

const DEFAULT_REPO_ROOT = resolve(import.meta.dir, '..', '..', '..', '..');
const customCatalogCache = new Map<string, Map<number, SpecialistCatalogItemRow>>();

export function loadSpecialistItemCatalog(base?: string): Map<number, SpecialistCatalogItemRow> {
    if (!base || resolve(base) === DEFAULT_REPO_ROOT) {
        return itemsById() as unknown as Map<number, SpecialistCatalogItemRow>;
    }
    const key = resolve(base);
    let cached = customCatalogCache.get(key);
    if (!cached) {
        const rows = JSON.parse(readFileSync(resolve(key, 'knowledge/items.json'), 'utf8')) as SpecialistCatalogItemRow[];
        cached = new Map(rows.map(r => [r.id, r]));
        customCatalogCache.set(key, cached);
    }
    return cached;
}

export function assertCatalogItems(entries: readonly SupplyEntry[], base?: string): void {
    const catalog = loadSpecialistItemCatalog(base);
    for (const entry of entries) {
        if (!Number.isSafeInteger(entry.itemId) || entry.itemId < 1 || !Number.isSafeInteger(entry.count) || entry.count < 1) {
            throw Error(`invalid supply entry ${JSON.stringify(entry)}`);
        }
        const row = catalog.get(entry.itemId);
        if (!row) throw Error(`supply itemId ${entry.itemId} (${entry.item}) absent from knowledge/items.json`);
        if (!row.tradeable) throw Error(`supply itemId ${entry.itemId} (${entry.item}) is untradeable`);
    }
}

export const chebDist = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export function countItem(inv: readonly { id: number; count: number }[], id: number): number {
    let total = 0;
    for (const item of inv) if (item.id === id) total += item.count;
    return total;
}

export const itemQty = (s: Session, id: number): number => countItem(s.sdk.getInventory(), id);

export const slotOfId = (s: Session, id: number): number | undefined =>
    s.sdk.getInventory().find(i => i.id === id)?.slot;

export function playerPos(s: Session) {
    return s.sdk.getState()?.player ?? null;
}

export function nearTile(s: Session, x: number, z: number, tol = 2, level = 0): boolean {
    const p = playerPos(s);
    return !!p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= tol;
}

export async function clearBlockingModal(s: Session): Promise<void> {
    const st = s.sdk.getState();
    if (st?.dialog?.isOpen && !st?.trade?.isOpen) {
        await s.direct({ type: 'closeModal', reason: 'SDK' });
    }
}

export async function dismissModalsAndDialogs(s: Session, stop: () => boolean, maxTicks = 6): Promise<void> {
    for (let i = 0; i < maxTicks && !stop(); i++) {
        const st = s.sdk.getState();
        const dlg = s.sdk.getDialog();
        if (!st?.modalOpen && !st?.interface?.isOpen && !dlg?.isOpen) return;
        if (st?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        if (dlg?.isOpen && !dlg.isWaiting) {
            if (dlg.options.length === 0 || dlg.options[0]?.buttonType === 6) {
                await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
            } else {
                break;
            }
        }
        await waitTicks(s, 1);
    }
}

const HEALING_FOOD_IDS = [2303, 2301, 1901, 1899, 1897, 1895, 1893, 1891, 2309, 385] as const;
const FOOD_BITES_BY_ID: Readonly<Record<number, number>> = {
    2303: 1,
    2301: 2,
    1901: 1,
    1899: 2,
    1897: 3,
    1895: 1,
    1893: 2,
    1891: 3,
    2309: 1,
    385: 1,
};

export async function eatSharkIfHurt(s: Session, minMissing = 3): Promise<boolean> {
    const p = s.sdk.getState()?.player;
    if (!p || p.hp > p.maxHp - minMissing) return false;
    const slot = slotOfId(s, 385);
    if (slot === undefined) return false;
    await s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
    return true;
}

export async function drinkEnergyIfLow(s: Session, maxEnergy = 78): Promise<boolean> {
    const p = s.sdk.getState()?.player;
    if (!p || p.runEnergy > maxEnergy) return false;
    const item = s.sdk.getInventory().find(it => (ENERGY_POTION_IDS as readonly number[]).includes(it.id));
    if (!item) return false;
    await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
    return true;
}

export async function eatPineapplePizza(s: Session): Promise<boolean> {
    const slot = slotOfId(s, 2303) ?? slotOfId(s, 2301);
    if (slot === undefined) return false;
    await s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
    return true;
}

export const foodBitesCount = (s: Session): number =>
    s.sdk.getInventory().reduce((sum, item) => sum + (FOOD_BITES_BY_ID[item.id] ?? 0) * item.count, 0);

export const hasAnyFood = (s: Session): boolean =>
    HEALING_FOOD_IDS.some(id => slotOfId(s, id) !== undefined);

export async function eatAnyFood(s: Session): Promise<boolean> {
    for (const id of HEALING_FOOD_IDS) {
        const slot = slotOfId(s, id);
        if (slot !== undefined) {
            await s.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
            return true;
        }
    }
    return false;
}

export async function dropItemsFast(
    s: Session,
    keepIds: ReadonlySet<number>,
    deadlineTick: number,
    leaveCount = 0,
): Promise<number[]> {
    while (s.tick() < deadlineTick) {
        const dropSlots = s.sdk.getInventory().filter(i => !keepIds.has(i.id)).map(i => i.slot);
        if (dropSlots.length <= leaveCount) return dropSlots;
        const toDrop = Math.min(5, dropSlots.length - leaveCount);
        await Promise.all(
            dropSlots.slice(0, toDrop).map(slot => s.direct({ type: 'dropItem', slot, reason: 'SDK' })),
        );
        await waitTicks(s, 1);
    }
    throw Error('dropItemsFast exceeded cap');
}

export async function dropTutorialJunk(s: Session, stop: () => boolean, dropSlotsNeeded: number): Promise<void> {
    let left = dropSlotsNeeded;
    for (let tick = 0; tick < 10 && left > 0 && !stop(); tick++) {
        const inv = s.sdk.getInventory();
        const batch = inv.slice(0, Math.min(5, left));
        if (!batch.length) return;
        left -= batch.length;
        await Promise.all(batch.map(item => s.direct({ type: 'dropItem', slot: item.slot, reason: 'SDK' })));
        if (left > 0) await waitTicks(s, 1);
    }
}

export interface NavigateOptions {
    /** Chebyshev distance on one level within which a direct walk is tried before a route search. Default 24. */
    directRadius?: number;
    /** Tick cap of that direct walk. Default timeoutTicks clamped to 10..120. */
    directMaxTicks?: number;
    /** Route search options. Default one retry a leg and timeoutTicks a leg. */
    route?: Omit<NonNullable<Parameters<typeof goTo>[4]>, 'signal'>;
}

// Walks to a world tile: a direct walk when it is near, else a route search. An aborted signal stops both and
// returns without an error; a failed route that does not end near the tile throws.
export async function navigateWorld(
    s: Session,
    x: number,
    z: number,
    level = 0,
    timeoutTicks = 250,
    signal?: AbortSignal,
    opts: NavigateOptions = {},
): Promise<void> {
    if (signal?.aborted || nearTile(s, x, z, 2, level)) return;
    const p = playerPos(s);
    if (p && p.level === level && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= (opts.directRadius ?? 24)) {
        const maxTicks = opts.directMaxTicks ?? Math.max(10, Math.min(120, timeoutTicks));
        const quick = await walkPath(await sessionWalker(s), [{ x, z, tol: 2 }], { maxTicks, signal });
        if (signal?.aborted || quick.ok || nearTile(s, x, z, 2, level)) return;
    }
    const route = opts.route ?? { maxRetriesPerLeg: 1, legTimeoutTicks: Math.max(10, timeoutTicks) };
    const res = await goTo(s, await getWorld(), { x, z, level }, accountOf(s), { ...route, signal });
    if (signal?.aborted) return;
    if (!res.ok && !nearTile(s, x, z, 2, level)) {
        throw Error(`goTo failed to ${x},${z},${level}: ${res.detail}`);
    }
}

export async function rubJewelryTeleport(
    s: Session,
    itemIds: number | readonly number[],
    choiceRegex: RegExp,
    arrived: () => boolean,
    deadlineTick: number,
): Promise<void> {
    const wanted = typeof itemIds === 'number' ? [itemIds] : itemIds;
    while (s.tick() < deadlineTick) {
        if (arrived()) return;
        const d = s.sdk.getDialog();
        if (d?.isOpen) {
            if (d.isWaiting) {
                await waitTicks(s, 1);
                continue;
            }
            const opt = d.options.find((o: any) => choiceRegex.test(o.text));
            if (opt) {
                await s.direct({ type: 'clickDialogOption', optionIndex: opt.index, reason: 'SDK' });
            } else {
                await s.direct({ type: 'clickDialogOption', optionIndex: d.options[0]?.index ?? 0, reason: 'SDK' });
            }
            await waitTicks(s, 1);
            continue;
        }
        const item = s.sdk.getInventory().find(i => wanted.includes(i.id));
        if (!item) throw Error(`jewelry item ${wanted.join('/')} missing for teleport`);
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 4, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    throw Error(`jewelry teleport ${wanted.join('/')} exceeded cap`);
}

export async function rubTeleport(
    s: Session,
    itemIds: readonly number[],
    choice: number | RegExp,
    inDest: (p: { worldX: number; worldZ: number; level: number }) => boolean,
    stop: () => boolean,
): Promise<void> {
    const startP = s.sdk.getState()?.player;
    if (startP && inDest(startP)) return;
    let rubbed = false;
    for (let i = 0; i < 20 && !stop(); i++) {
        const st = s.sdk.getState();
        if (st?.player && inDest(st.player)) return;
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) {
            const matched = choice instanceof RegExp
                ? dlg.options.find(o => choice.test(o.text))?.index
                : (dlg.options.length >= choice && dlg.options[choice - 1] ? choice : undefined);
            await s.direct({ type: 'clickDialogOption', optionIndex: matched ?? 0, reason: 'SDK' });
        } else if (!rubbed || i % 6 === 0) {
            const slot = s.sdk.getInventory().find(it => itemIds.includes(it.id))?.slot;
            if (slot === undefined) throw Error(`teleport item missing (${itemIds.join(',')})`);
            rubbed = true;
            if (st?.dialog?.isOpen || st?.modalOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
            }
            await s.direct({ type: 'useInventoryItem', slot, optionIndex: 4, reason: 'SDK' });
        }
        await waitTicks(s, 1);
    }
    const end = s.sdk.getState()?.player;
    if (end && inDest(end)) return;
    throw Error(`rubTeleport failed for items ${itemIds.join(',')}`);
}

export async function restockAtBank(
    s: Session,
    bankTile: { x: number; z: number; level?: number },
    itemId: number,
    targetCount: number,
    keepIds: ReadonlySet<number>,
    done: () => boolean,
    deadline: number,
    signal?: AbortSignal,
): Promise<boolean> {
    if (countItem(s.sdk.getInventory(), itemId) >= targetCount) return true;
    const ticks = Math.max(10, deadline - s.tick());
    await navigateWorld(s, bankTile.x, bankTile.z, bankTile.level ?? 0, ticks, signal,
        { directRadius: 40, directMaxTicks: Math.min(ticks, 180), route: {} });
    while (!done() && !signal?.aborted && s.tick() < deadline && !s.sdk.getState()?.bank?.isOpen) {
        const gen = s.bankObservation?.()?.generation ?? -1;
        const res = await ensureBankOpen(s);
        if (s.sdk.getState()?.bank?.isOpen) break;
        const sentTick = s.tick();
        if (res.ok) {
            await waitUntil(s, () => s.tick() > sentTick && !!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen, {
                timeoutTicks: 6,
            });
        } else {
            await waitTicks(s, 1);
        }
    }
    if (done() || signal?.aborted || s.tick() >= deadline || !s.sdk.getState()?.bank?.isOpen) return false;

    const unwantedIds = [...new Set(s.sdk.getInventory().filter(item => item.id !== itemId && !keepIds.has(item.id)).map(item => item.id))];
    if (unwantedIds.length) {
        const pred = (fn: () => boolean, timeout: number) =>
            waitUntil(s, () => fn() || done() || !!signal?.aborted || s.tick() >= deadline, { timeoutTicks: timeout });
        const depRes = await depositBatchFast(s, unwantedIds.map(id => ({ id, amount: -1 })), pred, { timeoutTicks: 6 });
        if (!depRes.ok) {
            for (const id of unwantedIds) {
                const current = s.sdk.getInventory().find(i => i.id === id);
                if (current) await s.bot.depositItem(current, -1);
            }
        }
    }

    const bankItem = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === itemId);
    if (bankItem && bankItem.count > 0) {
        const need = Math.min(targetCount - countItem(s.sdk.getInventory(), itemId), bankItem.count);
        if (need > 0) {
            if (s.sdk.getState()?.bank?.noteMode) {
                await s.direct({ type: 'clickComponent', componentId: 5387, reason: 'SDK' }).catch(() => undefined);
                await waitUntil(s, () => !s.sdk.getState()?.bank?.noteMode, { timeoutTicks: 4 });
            }
            const free = Math.max(0, 28 - s.sdk.getInventory().length);
            const useAll = !s.sdk.getState()?.bank?.noteMode && need >= free && free > 0 && bankItem.count <= need;
            const withdrawAmount = useAll ? -1 : need;
            if (isInstantBankAmount(withdrawAmount) && !s.sdk.getState()?.bank?.noteMode) {
                await withdrawBatchFast(
                    s,
                    [{ id: itemId, amount: withdrawAmount }],
                    (fn, timeout) => waitUntil(s, () => fn() || done() || !!signal?.aborted || s.tick() >= deadline, { timeoutTicks: timeout }),
                    { timeoutTicks: 5 },
                );
            } else {
                const sentTick = s.tick();
                await s.bot.withdrawItem(bankItem, need, { asNote: false });
                await waitUntil(s, () => s.tick() > sentTick && countItem(s.sdk.getInventory(), itemId) >= targetCount, { timeoutTicks: 5 });
            }
        }
    }
    if (s.sdk.getState()?.bank?.isOpen) {
        await s.bot.closeBank();
        const closeTick = s.tick();
        await waitUntil(s, () => s.tick() > closeTick && !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 4 });
    }
    return countItem(s.sdk.getInventory(), itemId) > 0;
}
