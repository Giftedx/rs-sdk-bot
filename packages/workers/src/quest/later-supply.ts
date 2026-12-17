// The stackable shop items that the quest sweeps of later plan stages need, bought on a shelf that the current sweep
// visits anyway. Live IronKilt waited logged out at Aubury, Betty and the Magic Guild (`bought 0 of 24 Death rune from 3
// sellers`, plan-50-family-crest) after plan-44's sweeps bought 100 fire, water and earth runes at those shops with death
// runes on the shelf. The live Ironman runner (scripts/ironman-live-run/plan-row-live.ts) names the later sweeps in
// QUEST_PLAN_LATER and the coins that the current stage does not need in QUEST_PLAN_SPARE_COINS. Without them the sweep
// buys only for its own quest and the row's next sweeps (QUEST_CHAIN_NEXT).
//
// Only stackable items ride along: a stack takes at most one pack slot, and a stack of runes, arrows or feathers is spent
// by the quest that holds it, so the later needs add up. A tool (a hammer, a tinderbox) is kept after its quest, and a
// later need for it is not a reason to buy a second one. An added count is never waited for: an item that the current
// quest also buys keeps its own `atLeast`, and an item that only later quests need is a buy at a shop already open
// (`onlyOpen`), never a walk.
import { sellerShelf } from '../../../core/src/shop-index';
import { isItemStackable } from '../bank-artisan/catalog';
import { questSweepNeeds } from './bank-needs';
import { type Buy, catalogItem, COINS, PRESTAGE_SPARE_SLOTS, STACKS } from './sweep-plan';

type Item = { id: number; count: number };

export const LATER_QUESTS_ENV = 'QUEST_PLAN_LATER';
export const LATER_COINS_ENV = 'QUEST_PLAN_SPARE_COINS';
// The bank's slots (interface_bank/configs/bank.constant ^bank_total_slots = 576).
export const BANK_SLOTS = 576;
/** The supplies that ran out mid-stage in the strict runs (research/ironman-run-lessons.md, fix 2). */
export const SCARCE_SUPPLY_IDS: readonly number[] = [563, 560, 554, 562, 227, 229];
// The coins that the sweep plans for each added item: three times its value, as prestageRouteBuys and
// prestageSharedHubItems plan for a shelf that has run down. A bulk buy pays about that: practice plan-44 (hosted run
// 50000321400, seed 7) paid 1,026 more coins at Betty for 88 more air runes (value 4).
export const laterUnitCoins = (cost: number): number => 3 * Math.max(1, cost);

const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** The later sweeps and the coin budget from the environment; no budget without both variables. */
export function laterSupplyEnv(env: Record<string, string | undefined> = process.env): { later: string[]; coins: number } {
    const later = list(env[LATER_QUESTS_ENV]);
    const coins = Number(env[LATER_COINS_ENV]);
    return later.length && Number.isFinite(coins) && coins > 0 ? { later, coins: Math.floor(coins) } : { later: [], coins: 0 };
}

const countOf = (items: readonly Item[], id: number) => items.reduce((n, i) => n + (i.id === id ? i.count : 0), 0);

export const isStackable = (id: number): boolean => STACKS.has(id) || isItemStackable(id);

/**
 * The stackable shop items of the quest sweeps `quests` (each counted once, `current` left out), summed by item. A row
 * that serves another preset item (`for`) is left out when the account holds that item.
 */
export function laterShelfDemand(
    quests: readonly string[],
    current: string,
    level: (skill: string) => number,
    owned: (id: number) => number,
    stackable: (id: number) => boolean = isStackable,
    needsOf: typeof questSweepNeeds = questSweepNeeds,
): Map<number, number> {
    const demand = new Map<number, number>();
    for (const quest of new Set(quests)) {
        if (quest === current) continue;
        for (const r of needsOf(quest, level).shop) {
            if (r.id === COINS || !stackable(r.id)) continue;
            if (r.for !== r.id && owned(r.for) >= r.forCount) continue;
            demand.set(r.id, (demand.get(r.id) ?? 0) + r.count);
        }
    }
    return demand;
}

export type LaterSupplyAdd = { id: number; count: number; npc: string; contested: boolean; kind: 'more' | 'open' };

/**
 * Adds the later demand to `buys`. For an item that a buy already takes, the buy's count grows and its `atLeast` stays
 * the current quest's count. For an item that the primary seller of a buy also stocks, a new buy with `onlyOpen` and
 * `atLeast: 0` goes to that seller. The count is what the account lacks after the current quest takes `currentNeed` from
 * the pack, the bank and the planned buys. Contested items (a seller's shelf drained or camped in the shop memory) come
 * first for the coins, then SCARCE_SUPPLY_IDS, then the rest in demand order. Each added item costs laterUnitCoins out of `coins`, a new stack one slot out of `freeSlots` less
 * PRESTAGE_SPARE_SLOTS, and an item the bank does not hold one bank slot out of `bankSlots`.
 */
export function laterShelfBuys(o: {
    demand: ReadonlyMap<number, number>;
    buys: readonly Buy[];
    currentNeed: ReadonlyMap<number, number>;
    pack: readonly Item[];
    bank: readonly Item[];
    freeSlots: number;
    coins: number;
    contested: (id: number) => boolean;
    sellsAt?: (npcId: number, id: number) => boolean;
    item?: (id: number) => { name: string; cost: number; debugname?: string } | undefined;
    bankSlots?: number;
}): { buys: Buy[]; extraCoins: number; added: LaterSupplyAdd[] } {
    const item = o.item ?? catalogItem;
    const sellsAt = o.sellsAt ?? ((npcId: number, id: number) => {
        const name = item(id)?.debugname;
        return !!name && (sellerShelf(npcId, name)?.stock ?? 0) >= 1;
    });
    const buys = o.buys.map((b) => ({ ...b }));
    const added: LaterSupplyAdd[] = [];
    let coins = Math.max(0, o.coins), extraCoins = 0;
    let slots = o.freeSlots - PRESTAGE_SPARE_SLOTS;
    let bankFree = (o.bankSlots ?? BANK_SLOTS) - new Set(o.bank.filter((i) => i.count > 0).map((i) => i.id)).size;
    const planned = (id: number) => buys.reduce((n, b) => n + (b.id === id ? b.count : 0), 0);
    // Practice plan-44 (hosted run 50000321400, seed 7) spent its 1,056 spare coins on air runes, which every rune shop
    // stocks in thousands, and bought none of Family Crest's 24 death runes.
    const rank = (id: number, contested: boolean) => (contested ? 0 : SCARCE_SUPPLY_IDS.includes(id) ? 1 : 2);
    const order = [...o.demand].filter(([, n]) => n > 0)
        .map(([id, n]) => ({ id, n, contested: o.contested(id) }))
        .sort((a, z) => rank(a.id, a.contested) - rank(z.id, z.contested));
    for (const { id, n, contested } of order) {
        const it = item(id);
        if (!it) continue;
        const surplus = countOf(o.pack, id) + countOf(o.bank, id) + planned(id) - (o.currentNeed.get(id) ?? 0);
        const lack = n - Math.max(0, surplus);
        if (lack <= 0) continue;
        const count = Math.min(lack, Math.floor(coins / laterUnitCoins(it.cost)));
        if (count <= 0) continue;
        const newBank = countOf(o.bank, id) <= 0;
        if (newBank && bankFree <= 0) continue;
        const same = buys.find((b) => b.id === id);
        if (same) {
            same.atLeast = same.atLeast ?? same.count;
            same.count += count;
            same.extra = (same.extra ?? 0) + count;
            added.push({ id, count, npc: same.npc, contested, kind: 'more' });
        } else {
            const at = buys.find((b) => !b.onlyOpen && sellsAt(b.npcId, id));
            if (!at) continue;
            const newStack = countOf(o.pack, id) <= 0;
            if (newStack && slots <= 0) continue;
            if (newStack) slots--;
            buys.push({ id, count, name: it.name, npcId: at.npcId, npc: at.npc, tile: at.tile, alts: [], atLeast: 0, extra: count, onlyOpen: true });
            added.push({ id, count, npc: at.npc, contested, kind: 'open' });
        }
        if (newBank) bankFree--;
        coins -= count * laterUnitCoins(it.cost);
        extraCoins += count * laterUnitCoins(it.cost);
    }
    return { buys, extraCoins, added };
}
