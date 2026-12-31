// Shared banking, shopping, equipment, and ground-pickup helpers for strict quest preparation.
import { getWorld, relogAllowed, relogSession } from '../../../core/src/bot';
import { ensureBankOpen, walkFromBank, withdrawBatchFast, type BankTargetPoint } from '../../../core/src/bank-trip';
import { UNBANKABLE, depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../../core/src/loot';
import { USE_SOURCES, gatherItems } from '../../../core/src/gather';
import { countById } from '../../../core/src/inventory-count';
import { clearShopItemDrained, isShopItemDrained, markShopItemDrained } from '../../../core/src/shop-memory';
import { readQuestJournalStage } from '../../../core/src/quest-journal';
import { questFlags } from '../../../core/src/quest-status';
import { offMap } from '../../../core/src/shop-index';
import { noteShort } from '../../../core/src/shop-seen';
import { waitUntil } from '../../../core/src/ticks';
import { offlineClock } from '../../../core/src/wait-offline';
import { itemStackable } from '../bank-artisan/catalog';
import { dropSlotsBurst } from '../gather/knife-reset';
import { loadoutSlotsNeeded, PACK_SLOTS } from '../logistics/loadout-space';
import { QUEST_RESUME } from './resume';
import { fireMeleeWeapon } from './sweep-plan';
import { altarExit } from '../runecraft/altars';
import { MINING_PICKAXES_DESC } from '../gather/tools';

/**
 * The failure text of a quest that cannot pay: `need` is the sum that the account must own, not the gap. The row runner reads
 * "missing 995:<need>" (plan-row-live.ts coinRepairStep), farms the coins and plays the step again. Any other words end the row.
 */
export const coinsMissing = (what: string, have: number, need: number): string => `${what} has ${have} coins: missing 995:${need}`;

export interface QuestPrepHandle {
    s: Session;
    st: () => any;
    pos: () => { worldX: number; worldZ: number; level: number } | undefined;
    inv: () => Array<{ id: number; name: string; count: number; slot: number; optionsWithIndex?: Array<{ text: string; opIndex: number }> }>;
    hp: () => number;
    xp: (skill: string) => number;
    cnt: (id: number) => number;
    has: (id: number) => boolean;
    slot: (id: number) => number | undefined;
    cheb: (x: number, z: number) => number;
    near: (x: number, z: number, tol?: number) => boolean;
    lvl: () => number;
    dialogOpen: () => boolean;
    milestone: (label: string) => void;
    guard: (label: string) => Promise<void>;
    walk: (label: string, pts: Array<{ x: number; z: number; tol?: number }>) => Promise<void>;
    travel: (label: string, to: { x: number; z: number; level?: number; tol?: number }, opts?: { reserve?: ReadonlyMap<number, number> }) => Promise<void>;
    // quest-lib keepForQuest: item counts that every later router walk of the quest keeps for a later step.
    keepForQuest?: (keep?: ReadonlyMap<number, number>) => void;
    keptForQuest?: () => ReadonlyMap<number, number> | undefined;
    opLoc: (loc: any, op?: number) => Promise<unknown>;
    findLoc: (pred: (l: any) => boolean) => any;
    talkTo: (npc: any) => Promise<unknown>;
    opIndex: (target: any, re: RegExp) => number;
    useOnLoc: (itemId: number, loc: any) => Promise<unknown>;
    useOnItem: (a: number, b: number) => Promise<unknown>;
    attackNpc: (npc: any) => Promise<unknown>;
    waitTicks: (ticks?: number) => Promise<void>;
    waitUntil: (pred: () => boolean, ticks?: number) => Promise<boolean>;
    fail: (msg: string) => Promise<never>;
    /** Waits `ticks` world ticks logged out and goes on with a new session behind the same handle (relogWait below). False
     *  when no relog is possible: the session is still logged in and nothing has changed. Read `q.s` again after it. */
    relogWait?: (label: string, ticks: number) => Promise<boolean>;
}

type KeepsItems = Pick<QuestPrepHandle, 'keepForQuest' | 'keptForQuest'>;
/** One quest handle for the length of a quest, which `swap` moves to the handle of a new login. */
export function relogHandle<Q extends object>(first: Q): { q: Q; swap: (next: Q) => void } {
    let live = first;
    return {
        q: new Proxy(first, { get: (_, key) => Reflect.get(live, key), set: (_, key, value) => Reflect.set(live, key, value) }),
        swap: (next) => {
            (next as KeepsItems).keepForQuest?.((live as KeepsItems).keptForQuest?.());
            live = next;
        },
    };
}

/**
 * Logs the session `old` out for `ticks` world ticks and gives the new session. Null when the session has no relog, the live
 * release gate is shut or the server refused the logout: `old` then goes on. A failed login throws.
 */
export async function relogWait(old: Session, label: string, ticks: number): Promise<Session | null> {
    const clock = offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => old.tick() });
    if (!clock || !await relogAllowed(old)) {
        console.log(`QUEST_RELOG_WAIT ${JSON.stringify({ label, asked: ticks, refused: clock ? 'relog' : 'clock' })}`);
        return null;
    }
    let ended = false;
    void old.ended.then(() => { ended = true; }, () => { ended = true; });
    try {
        const port = Number(process.env.PRACTICE_TICK_PORT);
        const next = await relogSession(old, { beforeLogin: async () => {
            await clock.wait(Math.max(0, ticks - clock.elapsed() - clock.dialTicks));
            // A practice world that others run must show that the wait was logged out, because a board counts each tick online.
            if (port > 0 && (await (await fetch(`http://127.0.0.1:${port}/online/${encodeURIComponent(old.name)}`)).json() as { online?: boolean }).online) throw Error('the wait was not logged out');
        } });
        (next as { questReserved?: unknown }).questReserved = (old as { questReserved?: unknown }).questReserved;
        console.log(`QUEST_RELOG_WAIT ${JSON.stringify({ label, asked: ticks, elapsed: Math.round(clock.elapsed()) })}`);
        return next;
    } catch (error) {
        console.log(`QUEST_RELOG_WAIT ${JSON.stringify({ label, asked: ticks, ended, error: String(error).slice(0, 160) })}`);
        if (ended) throw error;
        return null;
    }
}

/**
 * The journal stage of the quest `slug` (resume.ts QUEST_RESUME) for its prep: 0 before the start, the last stage of a
 * complete quest. A started quest whose journal names no stage counts as its first stage: the prep then fetches all that
 * the quest can still take, because a missing item costs more than a second prep.
 */
export async function questPrepStage(q: Pick<QuestPrepHandle, 's' | 'waitUntil'>, slug: string, read = readQuestJournalStage): Promise<number> {
    const r = QUEST_RESUME[slug];
    if (!r) throw Error(`${slug} has no resume entry (packages/workers/src/quest/resume.ts)`);
    const flag = () => questFlags((q.s as { client?: unknown }).client)?.find((f) => r.title.test(f.name))?.state ?? 'unknown';
    await q.waitUntil(() => flag() !== 'unknown', 20);
    if (flag() === 'complete') return r.complete;
    if (flag() !== 'started') return 0;
    try {
        return await read(q as never, r.key, r.title, r.stage);
    } catch (e) {
        console.log(`QUEST_PREP_STAGE_UNREAD ${JSON.stringify({ quest: slug, error: String(e).slice(0, 120) })}`);
        return 1;
    }
}

export function bankCounts(s: Session): Record<number, number> {
    const out: Record<number, number> = {};
    for (const row of s.sdk.getState()?.bank?.items ?? []) {
        out[row.id] = (out[row.id] ?? 0) + row.count;
    }
    return out;
}

// The tiles a change of floor costs in the bank choice: a stair or ladder is a few steps.
export const BANK_FLOOR_TILES = 10;
// The z offset of the underground plane from the surface above it (trip.ts lower bounds use the same offset).
export const UNDERGROUND_Z = 6400;
/**
 * The bank nearest to `p` by Chebyshev tiles plus BANK_FLOOR_TILES for each floor between them. A choice among banks on
 * the same floor alone sent live IronKilt from the Yanille Magic Guild upper floor to the Gnome Stronghold bank (level
 * 1, about 150 tiles) past the Yanille bank 18 tiles off on the ground floor. An underground tile (z 6400 and up) counts
 * at its surface z: by raw z, live IronKilt in the Troll Stronghold (2827,10065,1) chose the Mage Arena cellar bank
 * (z 4714) over Seers Village and walked to it with no route. A tile in a rune altar counts at the exit of the altar: the
 * altars lie off the map.
 */
export function nearestBankRecord<B extends { x: number; z: number; level: number }>(banks: readonly B[], at: { worldX: number; worldZ: number; level: number }): B | undefined {
    const exit = altarExit(at), p = exit ? { worldX: exit.x, worldZ: exit.z, level: exit.level } : at;
    const surfaceZ = (z: number) => z >= UNDERGROUND_Z ? z - UNDERGROUND_Z : z;
    const cost = (b: B) => Math.max(Math.abs(b.x - p.worldX), Math.abs(surfaceZ(b.z) - surfaceZ(p.worldZ))) + BANK_FLOOR_TILES * Math.abs((b.level ?? 0) - p.level);
    return [...banks].sort((a, b) => cost(a) - cost(b))[0];
}

/**
 * The banks openBankChecked walks to: no Duel Arena, chest or Mage Bank site, and none off the walker's map (shop-index
 * offMap: the Mage Arena cellar bank has no route in).
 */
export function openableBankRecords<B extends { site?: string; x?: number; z?: number; level?: number }>(banks: readonly B[]): B[] {
    return banks.filter((b) => !/duel-arena|chest|mage-bank/i.test(b.site ?? '')
        && !(b.x !== undefined && b.z !== undefined && offMap({ x: b.x, z: b.z, level: b.level ?? 0 })));
}

/**
 * The bank to walk to after an open with no target failed: the nearest openable bank. A loc or NPC named like a bank
 * within 10 tiles is not always one that opens (route chain 50031089695 seed 9: the knight farm ended at 2666,3312, the
 * open found "No banker NPC or bank booth found nearby", and the Lundail trip failed at 0 ticks).
 */
export function bankRetryTarget<B extends { x: number; z: number; level: number; site?: string }>(
    tried: BankTargetPoint | undefined,
    banks: readonly B[],
    p: { worldX: number; worldZ: number; level: number } | undefined,
): B | undefined {
    return tried || !p ? undefined : nearestBankRecord(openableBankRecords(banks), p);
}

export async function openBankChecked(q: QuestPrepHandle, label: string, targetBank?: BankTargetPoint, reserve?: ReadonlyMap<number, number>): Promise<Record<number, number>> {
    await q.guard(`open bank: ${label}`);
    let resolvedTarget = targetBank;
    if (!resolvedTarget) {
        const hasNearbyBank =
            (q.st()?.nearbyLocs ?? []).some((l: any) => /bank/i.test(l.name ?? '') && (l.distance ?? 99) <= 10) ||
            (q.st()?.nearbyNpcs ?? []).some((n: any) => /banker/i.test(n.name ?? '') && (n.distance ?? 99) <= 10);
        if (!hasNearbyBank) {
            const p = q.pos();
            if (p) {
                const { knownBankRecordsFor } = await import('../../../core/src/trip');
                resolvedTarget = nearestBankRecord(openableBankRecords(knownBankRecordsFor({ x: p.worldX, z: p.worldZ, level: p.level })), p);
            }
        }
    }
    const reach = async (target: BankTargetPoint) => {
        if (q.lvl() === (target.level ?? 0) && q.cheb(target.x, target.z) <= 6) return;
        if (q.cheb(target.x, target.z) > 40 || q.lvl() !== (target.level ?? 0)) {
            await q.travel(`travel ${label}`, { x: target.x, z: target.z, level: target.level ?? 0, tol: 3 }, reserve ? { reserve } : undefined);
        } else {
            await q.walk(`walk ${label}`, [{ x: target.x, z: target.z, tol: 3 }]);
        }
    };
    const open = (target: BankTargetPoint | undefined) => ensureBankOpen(q.s, {
        targetBank: target ?? null,
        boundsRadius: 10,
        waitUntilFn: (pred, ticks) => q.waitUntil(pred, ticks),
        timeoutTicks: 16,
    });
    if (resolvedTarget) await reach(resolvedTarget);
    let res = await open(resolvedTarget);
    if (!res.ok) {
        const { knownBankRecordsFor } = await import('../../../core/src/trip');
        const p = q.pos();
        const retry = bankRetryTarget(resolvedTarget, knownBankRecordsFor(p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined), p);
        if (retry) {
            await reach(retry);
            res = await open(retry);
        }
    }
    if (!res.ok) await q.fail(`bank open failed (${label}): ${res.message ?? 'unknown'}`);
    await q.waitUntil(() => Boolean(q.st()?.bank?.isOpen) && Array.isArray(q.st()?.bank?.items), 8);
    return bankCounts(q.s);
}

/** Leave the open bank and walk in the same tick (bank-trip.ts walkFromBank). closeBankChecked waits a tick first. */
export const fromBank = <T>(q: QuestPrepHandle, walk: () => Promise<T>): Promise<T> => walkFromBank(q.s, walk);

export async function closeBankChecked(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 6 && q.st()?.bank?.isOpen; i++) {
        await q.s.direct({ type: 'closeModal', reason: 'SDK close bank' });
        await q.waitUntil(() => !q.st()?.bank?.isOpen, 4);
    }
}

export async function depositAllExcept(q: QuestPrepHandle, keepIds: ReadonlySet<number>): Promise<void> {
    if (!q.inv().some((it) => !keepIds.has(it.id))) return;
    if (!q.st()?.bank?.isOpen) await openBankChecked(q, 'reopen for deposit');
    await depositPack(q.s, (it) => keepIds.has(it.id));
    await q.waitUntil(() => !q.inv().some((it) => !keepIds.has(it.id)), 8);
}

export async function withdrawIdsChecked(
    q: QuestPrepHandle,
    requests: ReadonlyArray<{ id: number; amount: number }>,
): Promise<void> {
    const filtered = requests.filter((r) => r.amount > 0);
    if (!filtered.length) return;
    const res = await withdrawBatchFast(q.s, filtered, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
    if (!res.ok && res.missing !== undefined) {
        await q.fail(`bank withdraw short on item ${res.missing}`);
    }
}

/** The free slots that the worn pieces need: a stackable piece joins its stack in the pack (equip.rs2 unequip, inv_itemspace2). */
const wornSlots = (q: QuestPrepHandle, worn: readonly { id: number }[]): number =>
    worn.filter((e) => !(q.inv().some((i) => i.id === e.id) && itemStackable(q.s.client, e.id))).length;

/** The item to bank for `need` more free slots: the smallest group that frees them all, else the largest. Null when nothing can go. */
export function roomDeposit(pack: readonly { id: number }[], need: number, keep: ReadonlySet<number>): number | null {
    const groups = new Map<number, number>();
    for (const i of pack) if (!keep.has(i.id) && !UNBANKABLE.has(i.id)) groups.set(i.id, (groups.get(i.id) ?? 0) + 1);
    const ranked = [...groups].sort((a, b) => a[1] - b[1]);
    return (ranked.find(([, slots]) => slots >= need) ?? ranked.at(-1))?.[0] ?? null;
}

/** How far a closed bank may be for unequipAll to go there: the distance that openBankChecked walks without the router. */
const UNEQUIP_BANK_TILES = 40;

/** Opens the bank in reach of the account. False when there is none. */
async function openBankInReach(q: QuestPrepHandle): Promise<boolean> {
    const p = q.pos();
    if (!p) return false;
    const { knownBankRecordsFor } = await import('../../../core/src/trip');
    const bank = nearestBankRecord(openableBankRecords(knownBankRecordsFor({ x: p.worldX, z: p.worldZ, level: p.level })), p);
    if (!bank || (bank.level ?? 0) !== p.level || q.cheb(bank.x, bank.z) > UNEQUIP_BANK_TILES) return false;
    await openBankChecked(q, 'room to unequip', bank);
    return true;
}

/**
 * Takes all worn gear off. The server moves a piece only into a free slot, so a pack without room for all pieces first
 * banks as much as is missing, and never an item of `keep`: what the caller laid out for its next step. `open` opens the
 * bank that the caller goes to next; without it a closed bank counts only in reach. It fails when there is no room and no
 * bank, or when a piece stays on. An open bank is open again at the end, a closed one is closed.
 */
export async function unequipAll(q: QuestPrepHandle, opts: { keep?: ReadonlySet<number>; open?: () => Promise<unknown> } = {}): Promise<void> {
    const worn = () => (q.s.sdk.getEquipment?.() ?? []).filter((e) => e && Number.isInteger(e.slot));
    if (!worn().length) return;
    const wasBankOpen = Boolean(q.st()?.bank?.isOpen);
    const free = () => PACK_SLOTS - q.inv().length;
    const short = () => wornSlots(q, worn()) - free();
    for (let missing = short(); missing > 0; ) {
        const why = `unequipAll: ${worn().length} worn, ${free()} free slots`;
        // A worn stack joins the stack in the pack, so that one stays too.
        const id = roomDeposit(q.inv(), missing, new Set([...(opts.keep ?? []), ...worn().map((e) => e.id)]));
        if (id === null) return q.fail(`${why} and nothing in the pack may go to the bank`);
        if (!q.st()?.bank?.isOpen) {
            if (opts.open) await opts.open();
            else if (!(await openBankInReach(q))) return q.fail(`${why} and no bank in reach`);
        }
        await depositPack(q.s, (it) => it.id !== id);
        await q.waitUntil(() => !q.has(id), 8);
        const left = short();
        if (left >= missing) return q.fail(`${why}, and the deposit of ${id} freed none`);
        missing = left;
    }
    if (q.st()?.bank?.isOpen) await closeBankChecked(q);
    // A click can get lost, so what is still worn gets a second one.
    for (let tries = 0; tries < 2 && worn().length; tries++) {
        for (const eq of worn()) await q.s.sdk.sendUseEquipmentItem(eq.slot, 1);
        await q.waitUntil(() => worn().length === 0, 5);
    }
    if (worn().length) return q.fail(`unequipAll: still worn: ${worn().map((e) => e.name).join(', ')} with ${free()} free slots`);
    if (wasBankOpen) await (opts.open ? opts.open() : openBankChecked(q, 'reopen after unequip'));
}

/**
 * A prep's melee weapon tier: the best melee weapon that the account owns (bank counts, pack, worn) and can wield, by
 * the sweep's rule (sweep-plan fireMeleeWeapon). One-handed, so the prep's shield still fits. With `slash`, only a
 * weapon that slashes a web. Never a pickaxe: the preps withdraw it as the mining tool. Empty when the account owns none.
 */
export function prepMeleeTier(q: QuestPrepHandle, bank: Readonly<Record<number, number>>, opts: { slash?: boolean } = {}): number[] {
    const tools = new Set<number>(MINING_PICKAXES_DESC);
    const owned = [
        ...Object.entries(bank).map(([id, count]) => ({ id: Number(id), count })),
        ...q.inv().map((i) => ({ id: i.id, count: i.count ?? 1 })),
        ...(q.st()?.equipment ?? []).filter((e: any) => typeof e?.id === 'number').map((e: any) => ({ id: e.id as number, count: 1 })),
    ];
    const id = fireMeleeWeapon(owned.filter((i) => !tools.has(i.id)), (skill) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1, { oneHanded: true, slash: opts.slash });
    return id === undefined ? [] : [id];
}

export async function equipFirstOwned(q: QuestPrepHandle, candidates: readonly number[]): Promise<number | undefined> {
    const worn = new Set<number>((q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown) => typeof id === 'number'));
    for (const id of candidates) {
        if (worn.has(id)) return id;
        const item = q.inv().find((it) => it.id === id);
        if (!item) continue;
        await q.s.bot.equipItem(item as any);
        if (await q.waitUntil(() => (q.st()?.equipment ?? []).some((e: any) => e?.id === id), 5)) return id;
        // A refused wield leaves the account unarmed for the fight: say so, and let the caller see no weapon.
        console.log(`EQUIP_REFUSED ${JSON.stringify({ id, candidates })}`);
        return undefined;
    }
    return undefined;
}

export interface ShopBuySpec {
    id: number;
    pattern: RegExp;
    wantTotal: number;
    /** Stock to leave on the shelf for a later buyer (a later row of the same account). */
    leave?: number;
}

/** The units to buy: the need, up to the shelf less what must stay on it. */
export function shopBuyAmount(need: number, shelf: number, leave = 0): number {
    return Math.max(0, Math.min(need, shelf - leave));
}

export function findNearestNpc(q: Pick<QuestPrepHandle, 'st'>, pred: (n: any) => boolean): any {
    return (q.st()?.nearbyNpcs ?? [])
        .filter(pred)
        .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999))[0];
}

/** The pack slots that buying each shortfall takes: a stackable id the pack does not hold takes one, an unstackable
 *  unit one each. */
export function shopBuySlots(
    pack: readonly { id: number }[],
    needs: readonly { id: number; need: number }[],
    stackable: (id: number) => boolean,
): number {
    return needs.reduce((n, b) => n + loadoutSlotsNeeded(b.id, b.need, pack, stackable(b.id)), 0);
}

/** The slots of `junk` items to drop so the pack has `required` free slots, fewest first: none when it has them. */
export function shopRoomDrops(pack: readonly { id: number; slot: number }[], required: number, junk: ReadonlySet<number>): number[] {
    const short = required - (PACK_SLOTS - pack.length);
    if (short <= 0) return [];
    return pack.filter((i) => junk.has(i.id)).slice(0, short).map((i) => i.slot);
}

/** The most units, up to `need`, that `coins` buy one at a time: `price` is the unit price at a shelf count. */
export function unitsWithin(coins: number, need: number, shelf: number, price: (shelf: number) => number): number {
    let left = coins;
    for (let n = 0; n < need; n++) {
        left -= price(shelf - n);
        if (left < 0) return n;
    }
    return need;
}

export interface ShopBuyOptions {
    /** Coins that stay in the pack: each buy stops at the unit whose live shelf price would go under `keep`. */
    coins?: { keep: number; price: (id: number, shelf: number) => number };
    /** Items the caller does not need: dropped, before the shop opens, when the pack has no room for the buy. */
    junk?: ReadonlySet<number>;
    /** Called with the shelf count of each item before its purchase, 0 for an empty shelf. */
    onShelf?: (id: number, count: number) => void;
}

// crest-prep (route chain 50253846552 seed 8) went to Jiminua with 27 items, 9 of them big-net by-catch: the first
// Antipoison(3) took the last slot and the second had no room, so the row failed. The pack is made to fit every
// shortfall before the shop opens (the shop's own inventory panel hides the pack, and a drop under it is refused).
// A person who talks to the bot shuts the shop: in route chain 51578887401 the king's messenger of Regicide came while
// Lowe's shop was open, the bow was not bought, and the row failed. A shop that shut before its purchases opens again.
export async function buyFromNpcShop(q: QuestPrepHandle, npcPattern: RegExp, specs: readonly ShopBuySpec[], opts: ShopBuyOptions = {}): Promise<void> {
    for (let visit = 0; visit < 3; visit++) {
        if (await buyShopVisit(q, npcPattern, specs, opts)) return;
        console.log(`SHOP_BUY_REOPEN ${JSON.stringify({ shop: String(npcPattern), visit: visit + 1 })}`);
    }
}

/** The shut door or gate closest to a target with no route, within 10 tiles of it, that the player can walk to. */
export function shutDoorNear<L extends { name?: string; x: number; z: number; reachable?: boolean; optionsWithIndex?: { text: string }[] }>(locs: readonly L[], target: { x: number; z: number }): L | undefined {
    const far = (l: L) => Math.max(Math.abs(l.x - target.x), Math.abs(l.z - target.z));
    return locs.filter(l => /door|gate/i.test(l.name ?? '') && l.reachable !== false && far(l) <= 10 && (l.optionsWithIndex ?? []).some(o => /^open$/i.test(o.text)))
        .sort((a, b) => far(a) - far(b))[0];
}

async function openNpcShop(q: QuestPrepHandle, npcPattern: RegExp): Promise<void> {
    for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
        await q.guard('open shop');
        if (attempt > 0) {
            await q.s.bot.openShop(npcPattern).catch(() => undefined);
            if (q.st()?.shop?.isOpen) break;
        }
        const keeper = findNearestNpc(q, (n: any) => npcPattern.test(n.name ?? ''));
        if (!keeper) { await q.waitTicks(2); continue; }
        // A keeper can stand behind the shut door of a back room. A click with no route sends nothing, so the door opens first.
        const door = keeper.reachable === false ? shutDoorNear(q.st()?.nearbyLocs ?? [], keeper) : undefined;
        if (door) {
            const shut = () => findNearestNpc(q, (n: any) => npcPattern.test(n.name ?? ''))?.reachable === false;
            console.log(`SHOP_DOOR ${JSON.stringify({ shop: String(npcPattern), x: door.x, z: door.z })}`);
            await q.opLoc(door, q.opIndex(door, /^open$/i));
            await q.waitUntil(() => !shut() || q.dialogOpen(), 10);
            if (shut()) continue;
        }
        const tradeOp = q.opIndex(keeper, /^trade$/i);
        if (tradeOp > 0) await q.s.direct({ type: 'interactNpc', npcIndex: keeper.index, optionIndex: tradeOp, reason: 'open shop' });
        else await q.talkTo(keeper);
        await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen) || q.dialogOpen(), 10);
        if (q.dialogOpen() && !q.st()?.shop?.isOpen) {
            await q.s.direct({ type: 'closeModal', reason: 'close keeper dialog' });
            await q.waitTicks(1);
        }
    }
    if (!q.st()?.shop?.isOpen) await q.fail(`failed opening shop matching ${npcPattern}`);
}

/** Opens the shop, which records its shelf (SHOP_SEEN), and buys nothing. */
export async function lookAtNpcShop(q: QuestPrepHandle, npcPattern: RegExp): Promise<{ id: number; count: number }[]> {
    await openNpcShop(q, npcPattern);
    const shelf = ((q.st()?.shop?.shopItems ?? []) as { id: number; count: number }[]).map(({ id, count }) => ({ id, count }));
    await q.s.bot.closeShop();
    await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
    return shelf;
}

/** One visit to the shop. False when the shop shut by itself before every purchase was tried. */
async function buyShopVisit(q: QuestPrepHandle, npcPattern: RegExp, specs: readonly ShopBuySpec[], opts: ShopBuyOptions): Promise<boolean> {
    const pending = specs.filter((s) => q.cnt(s.id) < s.wantTotal);
    if (!pending.length) return true;
    const required = shopBuySlots(q.inv(), pending.map((s) => ({ id: s.id, need: s.wantTotal - q.cnt(s.id) })), (id) => itemStackable(q.s.client, id));
    const drops = opts.junk ? shopRoomDrops(q.inv(), required, opts.junk) : [];
    if (drops.length) {
        const before = q.inv().length;
        await dropSlotsBurst((a) => q.s.direct(a), drops, { step: () => q.waitTicks(1), reason: 'shop room' });
        await q.waitUntil(() => q.inv().length <= before - drops.length, 4);
    }
    const free = PACK_SLOTS - q.inv().length;
    if (free < required) console.log(`SHOP_BUY_ROOM_SHORT ${JSON.stringify({ shop: String(npcPattern), required, free, dropped: drops.length })}`);
    await openNpcShop(q, npcPattern);
    try {
        for (const spec of pending) {
            const need = spec.wantTotal - q.cnt(spec.id);
            if (need <= 0) continue;
            if (!q.st()?.shop?.isOpen) return false;
            const shopItems = (q.st()?.shop?.shopItems ?? []) as Array<{ id: number; name: string; count: number }>;
            const match = shopItems.find((si) => si.id === spec.id || spec.pattern.test(si.name ?? ''));
            noteShort(q.s.name, spec.id, need);
            opts.onShelf?.(spec.id, match?.count ?? 0);
            if (!match || match.count <= 0) {
                markShopItemDrained(npcPattern, spec.id);
                continue;
            }
            const shelfAmt = shopBuyAmount(need, match.count, spec.leave);
            const buyAmt = opts.coins && shelfAmt > 0
                ? unitsWithin(q.cnt(995) - opts.coins.keep, shelfAmt, match.count, (shelf) => opts.coins!.price(spec.id, shelf))
                : shelfAmt;
            if (shelfAmt > 0 && buyAmt <= 0) {
                console.log(`SHOP_BUY_COINS_SHORT ${JSON.stringify({ id: spec.id, shelf: match.count, coins: q.cnt(995), keep: opts.coins?.keep })}`);
                continue;
            }
            if (buyAmt <= 0) {
                console.log(`SHOP_BUY_LEAVE ${JSON.stringify({ id: spec.id, shelf: match.count, leave: spec.leave ?? 0 })}`);
                continue;
            }
            const before = q.cnt(spec.id);
            await q.s.bot.buyFromShop(spec.pattern, buyAmt);
            const bought = await q.waitUntil(() => q.cnt(spec.id) > before, 6);
            noteShort(q.s.name, spec.id, spec.wantTotal - q.cnt(spec.id));
            if (bought) clearShopItemDrained(npcPattern, spec.id);
            else if (!q.st()?.shop?.isOpen) return false;
        }
        return true;
    } finally {
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop();
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
        }
    }
}

// Jatix's Herblore Shop is the ground floor under Sanfew, so Druidic Ritual passes it twice. The Digsite Quest needs an
// empty vial and a pestle and mortar (sweep-plan.ts dig), and its own shop trip leaves Varrock for them: the sweep staged
// the quest at 598 and 593 ticks when Jatix had the vial (live DeadHaggis and MoreHaggis plan-18-dig-site) and at 926 when
// only the Karamja shops did (NotHaggis). Other players keep the vial shelf low, in stock on 8 of 42 live opens
// (.practice/live/shop-seen/jatixs-herblore-shop.jsonl), so a caller looks when it passes and never waits for a restock.
const JATIX = /^jatix$/i;
const DIG_SHOP_KIT: readonly { id: number; price: number }[] = [{ id: 229, price: 12 }, { id: 233, price: 6 }];

/** The items of the Digsite shop kit that no row holds and that the pack coins cover, in shelf order. */
export function digShopKitShort(rows: readonly { id: number; count: number }[], packCoins: number): number[] {
    let left = packCoins;
    return DIG_SHOP_KIT.filter((i) => countById(rows, i.id) === 0 && (left -= i.price) >= 0).map((i) => i.id);
}

/** Buys what `wanted` lists and Jatix's shelf holds. A shut shop or an empty shelf is logged, not a failure. */
export async function buyPassingJatix(q: Pick<QuestPrepHandle, 'st' | 's' | 'has'> & { waitUntil: (done: () => boolean, ticks: number) => Promise<unknown> }, wanted: readonly number[]): Promise<void> {
    if (!wanted.length || !findNearestNpc(q, (n: any) => JATIX.test(n.name ?? ''))) return;
    const opened = await q.s.bot.openShop(JATIX);
    const shelf: Record<number, number> = {};
    if (opened.success) {
        await q.waitUntil(() => (q.st()?.shop?.shopItems?.length ?? 0) > 0, 6);
        for (const id of wanted) {
            const row = ((q.st()?.shop?.shopItems ?? []) as Array<{ id: number; name: string; count: number }>).find((i) => i.id === id);
            shelf[id] = row?.count ?? 0;
            if (!row || row.count <= 0) continue;
            await q.s.bot.buyFromShop(new RegExp(`^${row.name}$`, 'i'), 1);
            await q.waitUntil(() => q.has(id), 6);
        }
        await q.s.bot.closeShop();
    }
    console.log(`QUEST_PASSING_SHOP ${JSON.stringify({ shop: 'Jatix', opened: opened.success, shelf, bought: wanted.filter((id) => q.has(id)) })}`);
}

/** The shops with vials of water on the way south from Ardougne. Jatix in Taverley sells only the empty vial. */
export const VIAL_OF_WATER_SHOPS: ReadonlyArray<{ label: string; pattern: RegExp; tile: { x: number; z: number; tol: number } }> = [
    { label: 'to aemad vials', pattern: /^aemad$/i, tile: { x: 2613, z: 3294, tol: 2 } },
    { label: 'to jiminua vials', pattern: /^jiminua$/i, tile: { x: 2767, z: 3122, tol: 2 } },
];

const VIAL_OF_WATER = 227, EMPTY_VIAL = 229;
/** A sink or fountain farther than this from the player is no cheaper than the shop walk. */
export const VIAL_FILL_REACH = 60;

/** The empty vials to take from the bank before a trip for `want` vials of water: each fills on a sink or fountain. */
export const emptyVialsToFill = (bank: Readonly<Record<number, number>>, want: number): { id: number; amount: number } =>
    ({ id: EMPTY_VIAL, amount: Math.max(0, Math.min(want, bank[EMPTY_VIAL] ?? 0)) });

type VialFill = (q: QuestPrepHandle, count: number) => Promise<string | null>;
/** The shared use step (gather/execute.ts): it opens a shut door in front of the water, as at the sink 2658,3273. */
const fillAtWater: VialFill = async (q, count) => gatherItems(q.s, await getWorld(), [{ id: VIAL_OF_WATER, count, how: 'use' }]);

/**
 * Fills the held empty vials on a sink or fountain (water_sources.rs2 oplocu _watersource) until the pack holds
 * `wantTotal` vials of water. Aemad's shelf is mostly empty, and the next shop is on Karamja: 243 ticks for a boat trip
 * from East Ardougne and back (live HaggisNew plan-59), with two empty vials in the bank.
 */
export async function fillEmptyVials(q: QuestPrepHandle, wantTotal: number, fill: VialFill = fillAtWater): Promise<number> {
    const me = q.pos();
    const count = Math.min(q.cnt(EMPTY_VIAL), wantTotal - q.cnt(VIAL_OF_WATER));
    if (!me || me.level !== 0 || count <= 0 || !USE_SOURCES[VIAL_OF_WATER]!.tiles.some(t =>
        Math.max(Math.abs(t.x - me.worldX), Math.abs(t.z - me.worldZ)) <= VIAL_FILL_REACH)) return q.cnt(VIAL_OF_WATER);
    const why = await fill(q, count);
    console.log(`VIALS_FILLED ${JSON.stringify({ held: q.cnt(VIAL_OF_WATER), want: wantTotal, why })}`);
    return q.cnt(VIAL_OF_WATER);
}

/** Gets vials of water (227): held empty vials filled first, then the fallback shops, without shelves recently seen drained. */
export async function buyVialsOfWaterWithFallback(
    q: QuestPrepHandle,
    wantTotal: number,
    shops = VIAL_OF_WATER_SHOPS,
    fill: VialFill = fillAtWater,
): Promise<number> {
    if (await fillEmptyVials(q, wantTotal, fill) >= wantTotal) return q.cnt(VIAL_OF_WATER);
    const fresh = shops.filter((sh) => !isShopItemDrained(sh.pattern, VIAL_OF_WATER));
    const order = fresh.length ? fresh : shops;
    for (const sh of order) {
        if (q.cnt(VIAL_OF_WATER) >= wantTotal) break;
        await q.travel(sh.label, sh.tile);
        await buyFromNpcShop(q, sh.pattern, [{ id: VIAL_OF_WATER, pattern: /^vial of water$/i, wantTotal }]);
        await fillEmptyVials(q, wantTotal, fill);
    }
    return q.cnt(VIAL_OF_WATER);
}

/**
 * Opens a make menu with `open`, clicks its `button` and waits for the product. True when `made` holds.
 * It waits for the button and not for any box: the kitten of Gertrude's Cat asks for food in a box of its own, and a click
 * before the menu shows is lost. A menu that is still open gets the click with no new `open`, which would close it.
 * Cases extra:sweep-fenk (the lightning conductor) and extra:legends-prep-orb (the unpowered orb).
 */
export async function makeFromMenu(s: Session, button: number, open: () => Promise<unknown>, made: () => boolean, tries = 5): Promise<boolean> {
    const shown = () => !!s.sdk.getDialog()?.options?.some(o => o.componentId === button);
    for (let t = 0; t < tries && !made(); t++) {
        if (!shown()) await open();
        if (!(await waitUntil(s, () => made() || shown(), { timeoutTicks: 6 })) || made()) continue;
        await s.sdk.sendClickComponent(button);
        await waitUntil(s, made, { timeoutTicks: 8 });
    }
    return made();
}

export async function pickupGroundItem(
    q: QuestPrepHandle,
    label: string,
    itemId: number,
    area: { x: number; z: number; tol?: number },
    wantTotal: number,
    maxWaitTicks = 80,
): Promise<boolean> {
    if (q.cnt(itemId) >= wantTotal) return true;
    await q.travel(label, { x: area.x, z: area.z, tol: area.tol ?? 2 });
    const deadline = q.s.tick() + maxWaitTicks;
    const failedLootUntil = new Map<string, number>();
    while (q.cnt(itemId) < wantTotal && q.s.tick() < deadline) {
        await q.guard(label);
        const curTick = q.s.tick();
        const g = (q.st()?.groundItems ?? [])
            .filter((it: any) =>
                it.id === itemId
                && Math.max(Math.abs(it.x - area.x), Math.abs(it.z - area.z)) <= 10
                && canSessionLootGroundItem(q.s, it)
                && (failedLootUntil.get(`${it.id}:${it.x}:${it.z}`) ?? 0) <= curTick,
            )
            .sort((a: any, b: any) => Math.max(Math.abs(a.x - (q.pos()?.worldX ?? 0)), Math.abs(a.z - (q.pos()?.worldZ ?? 0))) - Math.max(Math.abs(b.x - (q.pos()?.worldX ?? 0)), Math.abs(b.z - (q.pos()?.worldZ ?? 0))))[0];
        if (g) {
            const before = q.cnt(itemId);
            const r: any = await q.s.bot.pickupItem(g);
            if (!r?.success || !(await q.waitUntil(() => q.cnt(itemId) > before, 10))) {
                failedLootUntil.set(`${g.id}:${g.x}:${g.z}`, q.s.tick() + (isOwnKillLootBlockedResult(r) ? 300 : 12));
            }
        } else {
            await q.waitTicks(2);
        }
    }
    return q.cnt(itemId) >= wantTotal;
}
type QuestRunner = Omit<QuestPrepHandle, 'near' | 'opLoc' | 'waitTicks' | 'waitUntil'> & {
    near: (x: number, z: number, tol: number) => boolean;
    opLoc: (loc: any, op: number) => Promise<unknown>;
    waitTicks: (ticks: number) => Promise<void>;
    waitUntil: (pred: () => boolean, ticks: number) => Promise<boolean>;
};

export function prepHandle(q: QuestRunner): QuestPrepHandle {
    return {
        ...q,
        near: (x, z, tol = 2) => q.near(x, z, tol),
        opLoc: (loc, op = 1) => q.opLoc(loc, op),
        waitTicks: (ticks = 1) => q.waitTicks(ticks),
        waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
    };
}

export const CHOMPY_MELEE_WEAPONS: readonly [number, number][] = [
    [4587, 60],
    [1333, 40],
    [1331, 30],
    [1329, 20],
    [35, 20],
    [1351, 1],
];

/**
 * Target ogre arrow batch for Big Chompy Bird Hunting: Rantz takes 6 arrows, so making 12 (when feathers allow)
 * leaves 6 hunt arrows instead of 3 and avoids a ~250t mid-hunt wolf/arrow refill.
 */
export function chompyNeedArrows(equippedArrows: number, feathers: number, headless: number, packArrows: number): number {
    if (equippedArrows >= 6) return 6;
    const craftable = Math.floor(Math.max(0, feathers) / 4) + Math.max(0, headless) + Math.max(0, packArrows);
    return Math.max(9, Math.min(12, craftable));
}

/** Best wieldable melee weapon in the pack for Big Chompy Bird Hunting wolf kills (Attack-gated, prefers scimitars/Excalibur over Bronze axe). */
export function chompyWolfWeaponId(has: (id: number) => boolean, attackLevel = 99): number | undefined {
    return CHOMPY_MELEE_WEAPONS.find(([id, req]) => attackLevel >= req && has(id))?.[0];
}

/**
 * Picks the active wolf target for Big Chompy Bird Hunting: strictly prefers a wolf already targeting our player slot
 * (`targetIndex === 32768 + selfIndex` in Rev 289 protocol) or engaged with us over idle wolves so re-clicking after
 * prayer toggles never hits `"I'm already under attack!"`.
 */
export function pickChompyWolf<W extends { index: number; inCombat?: boolean; targetIndex?: number }>(
    wolves: readonly W[],
    opts: { selfIndex?: number; lockedIndex?: number; avoidIndex?: number; engaged?: (w: W) => boolean; dist: (w: W) => number },
): W | undefined {
    const selfTarget = opts.selfIndex !== undefined && Number.isInteger(opts.selfIndex) && opts.selfIndex >= 0
        ? 32768 + opts.selfIndex
        : undefined;
    const rank = (w: W): number => {
        if (selfTarget !== undefined && w.targetIndex === selfTarget) return 0;
        if (opts.avoidIndex !== undefined && w.index === opts.avoidIndex) return 5;
        if (opts.engaged?.(w)) return 1;
        if (opts.lockedIndex !== undefined && w.index === opts.lockedIndex) return 2;
        if (w.targetIndex !== undefined && w.targetIndex >= 32768 && w.targetIndex !== selfTarget) return 5;
        return w.inCombat ? 4 : 3;
    };
    return [...wolves].sort((a, b) => rank(a) - rank(b) || opts.dist(a) - opts.dist(b))[0];
}

export interface ChompyWolfPrayerInput {
    protectOn: boolean;
    activeOffence: readonly number[];
    offence: readonly number[];
    points: number;
    needFlick: boolean;
}

/** Tick-exact zero-drain 3-prayer melee toggles for Chompy wolf combat (<= 4 toggles/tick, PFM 14 always on at tick end). */
export function chompyWolfPrayerOps(i: ChompyWolfPrayerInput): { toggles: number[]; flicked: boolean } {
    const PFM = 14;
    if (i.points <= 0) return { toggles: [], flicked: false };
    if (!i.protectOn) return { toggles: [PFM], flicked: false };
    const canOffence = i.points > 4 && i.offence.length > 0;
    if (i.needFlick) {
        if (i.activeOffence.length === 0) {
            const add = canOffence ? i.offence : [];
            return { toggles: [PFM, PFM, ...add], flicked: true };
        }
        return { toggles: [...i.activeOffence, PFM, PFM], flicked: true };
    }
    if (!canOffence) {
        return i.activeOffence.length > 0 ? { toggles: [...i.activeOffence], flicked: false } : { toggles: [], flicked: false };
    }
    return { toggles: i.offence.filter(p => !i.activeOffence.includes(p)), flicked: false };
}

// Bloated toad placement (bloated_toad.rs2:78-79: p_delay(0) + ~push_player(coord) -> p_teleport + p_delay(0)) keeps
// player.delayed = true for 2 ticks after inv_del(bloated_toad) arrives on T+1 (first accepted op/walk is T+3).
export const CHOMPY_TOAD_PUSH_DELAY_TICKS = 2;
// The server removes a placed toad after 101 ticks (bloated_toad.rs2: npc_add(coord, bloated_toad, 101)); it calls a bird
// at one of 4 rolls, one each 25 ticks.
export const CHOMPY_TOAD_LIFE_TICKS = 101;
/** The planned wait for a chompy (status.ts declarePlannedWait): one a bait round, for the life of the last toad placed. */
export function chompyBaitWait(declare: (maxTicks: number) => (outcome: string) => void) {
    let until = -Infinity, end: ((outcome: string) => void) | undefined;
    const finish = (outcome: string): void => { end?.(outcome); end = undefined; };
    return {
        placed(tick: number): void { finish('new toad'); until = tick + CHOMPY_TOAD_LIFE_TICKS; },
        wait(tick: number): void { if (!end && until > tick) end = declare(until - tick); },
        end: finish,
    };
}
// Quest chompy spit-roast (raw_chompy.rs2:204-207, 217-218) runs p_delay(1) (2 ticks) after inv_add(cooked/ruined_chompy).
export const CHOMPY_ROAST_POST_COOK_DELAY_TICKS = 2;

// quest_druidspirit.rs2:60-61: ~agility_exactmove updates coord to $dest_coord ~5-6 ticks before its p_delay clears,
// then stat_advance(agility, 150) runs on the final tick as delayed clears. Wait until Agility XP advances (or 6 ticks
// after landing as a fallback) so post-jump moves/pickups fire on the first delayed=false tick (0 extra ticks).
export const DRUID_BRIDGE_POST_LAND_FALLBACK_TICKS = 6;
export function druidBridgeJumpSettled(i: {
    across: boolean;
    agilityXp: number;
    startAgilityXp: number;
    tick: number;
    landedTick: number | undefined;
}): boolean {
    if (!i.across) return false;
    if (i.agilityXp > i.startAgilityXp) return true;
    return i.landedTick !== undefined && i.tick - i.landedTick >= DRUID_BRIDGE_POST_LAND_FALLBACK_TICKS;
}

// flamtaer_temple.rs2:2 runs p_arrivedelay (1t delayed) before anim(human_pickuptable, 0) on line 29.
// When walking from >1 tile away (Qual #15 t=125856..125859 at 3508,3313), arrival takes t+1, p_arrivedelay runs on t+2,
// and anim=832 is observed on t+3, so 4 ticks of actionInterrupted grace avoids a refused duplicate OpLoc into p_arrivedelay.
export const MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS = 4;

// routequest_hollow.rs2:137-138, 199-202 calls ~forcemove(movecoord(coord, 0, 0, 1)) -> agility.rs2:37-41 p_teleport + p_delay(0).
// z() advances by +1 while player.delayed stays true for 1 more tick; waiting 1 tick avoids a refused OpLoc and its 8t waitUntil timeout.
export const ROUTEQUEST_RUNG_POST_MOVE_DELAY_TICKS = 1;

// hauntedmine_boss_ghost.rs2:54-72 spawns Treus Dayth (npc_add), then runs p_delay(1)+p_delay(1)+p_delay(2) (7 ticks)
// before cam_reset clears player.delayed and fades the ghost.
export const HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS = 7;

// traiborn.rs2:209-211 runs inv_add(silverlight_key_1, 1) followed by p_delay(2) (3 ticks) before ~chatplayer opens.
export const TRAIBORN_KEY_POST_ADD_DELAY_TICKS = 3;

// route_cutscene.rs2:39,208-213 teleports the player to roomnum 1..4 on level 1 or 2 and plays ~chatnc_cutscene +
// p_delay(3..4) captions with zero pause buttons until bailout_route_cutscene returns to level 0.
/**
 * The pack slot to drop so that a sickle's three blossoms fit (quest_druidspirit.rs2: a fungus needs a free slot, and the
 * pouch takes three at once), or undefined when they fit or nothing spare is held. `spare` items go before food.
 */
export function bloomDropSlot(inv: readonly { id: number; slot: number; name?: string }[], harvested: number, spare: readonly number[] = []): number | undefined {
    if (28 - inv.length >= Math.max(1, 3 - harvested)) return undefined;
    return (inv.find(it => spare.includes(it.id))
        ?? inv.find(it => /rotten food|trout|salmon|lobster|cake|bread|swordfish|shark|tuna|bass/i.test(it.name ?? '')))?.slot;
}

/** The ground spawn of the empty druid pouch beside the altar of the grotto, on level 0 and level 1 (maps/m53_152.jm2). */
export const POUCH_SPAWN = { x: 3443, z: 9741 };
/** What the grotto gives back after a death: the blessing of a silver sickle (quest_druidspirit.rs2:367-386) and the pouch. */
export function grottoWork(have: { blessed: boolean; silver: boolean; pouch: boolean }): { bless: boolean; pouch: boolean } | null {
    const bless = !have.blessed && have.silver, pouch = !have.pouch;
    return bless || pouch ? { bless, pouch } : null;
}
/** The respawn of the pouch: 100 ticks at most (engine ObjType respawnrate, less with more players), and some ticks of margin. */
export const POUCH_WAIT_TICKS = 105;
/** The part of a quest session that grottoRestock uses. */
export interface GrottoQuest {
    has(id: number): boolean;
    st(): unknown;
    s: { direct(action: any): Promise<unknown> };
    useOnLoc(item: number, loc: any): unknown;
    waitTicks(ticks: number): Promise<unknown>;
    dialogOpen(): boolean;
    converse(answers: RegExp[], done: () => boolean, ticks: number): Promise<unknown>;
    step(label: string, act: () => unknown, done: () => boolean, ticks: number, tries: number): Promise<unknown>;
}
/**
 * In the grotto: blesses a silver sickle at `altar` and takes the empty pouch from the floor, when a death took them. The
 * wait for a pouch that another player took is in game: a new login starts the quest again from its bank, which costs more.
 * Returns what it did, or null when the account holds both.
 */
export async function grottoRestock(q: GrottoQuest, altar: any): Promise<ReturnType<typeof grottoWork>> {
    const BLESSED = 2963, SILVER = 2961, EMPTY = 2957, POUCH = 2958;
    const work = grottoWork({ blessed: q.has(BLESSED), silver: q.has(SILVER), pouch: q.has(POUCH) || q.has(EMPTY) });
    if (work?.bless && altar) {
        await q.step('bless the sickle', () => q.useOnLoc(SILVER, altar), () => q.has(BLESSED), 10, 4);
        await q.converse([], () => !q.dialogOpen(), 10);
    }
    if (work?.pouch) {
        const lying = () => ((q.st() as any)?.groundItems ?? []).find((i: any) => i.id === EMPTY && i.x === POUCH_SPAWN.x && i.z === POUCH_SPAWN.z);
        for (let t = 0; t < POUCH_WAIT_TICKS && !lying(); t++) await q.waitTicks(1);
        await q.step('take the druid pouch', () => { const g = lying(); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); },
            () => q.has(EMPTY), 12, 6);
    }
    return work;
}

export function isMyrequeCutsceneLevel(level: number): boolean {
    return level === 1 || level === 2;
}

/**
 * The visible ghast in combat at `reach` tiles or less. The charge of a druid pouch makes a ghast visible when it attacks
 * (ghast.rs2 [ai_opplayer2,ghast_invis]), and then it strikes each 4 ticks. Each strike closes the chat box
 * (npc_combat_melee.rs2 [proc,playerhit_n_melee]), so a talk of more than 4 ticks does not end while it fights the account.
 */
export function strikingGhast<T extends { index: number; name: string; combatLevel?: number; inCombat?: boolean; distance: number }>(npcs: readonly T[], reach = 2): T | undefined {
    return npcs.filter(n => /^ghast$/i.test(n.name) && (n.combatLevel ?? 0) > 0 && !!n.inCombat && n.distance <= reach).sort((a, b) => a.distance - b.distance)[0];
}

/**
 * The tiles of the two uncut rubies that the Skeleton Hellhound of In Search of the Myreque gives to its killer
 * (routequest_myreque.rs2:604-605). They lie two tiles east of its south-west tile, so beside its two by two body.
 */
export function hellhoundRubyTiles(npc: { x: number; z: number; tileX?: number; tileZ?: number }): Array<{ x: number; z: number }> {
    const x = (npc.tileX ?? npc.x) + 2, z = npc.tileZ ?? npc.z;
    return [{ x, z }, { x, z: z - 1 }];
}
