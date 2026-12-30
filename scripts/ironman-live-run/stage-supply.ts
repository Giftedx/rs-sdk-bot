// The supply count of a plan stage, made before its first step: the law, death, fire and chaos runes, the vials and
// the food that its quest sweeps take, against what the account holds, and the coins that the shop part costs at the
// least. The needs are the quest sweep's own (packages/workers/src/quest/bank-needs.ts questSweepNeeds, and the
// preset food of sweep-needs.ts needs()); a shelf that the shop memory (packages/core/src/shop-memory.ts) marks
// drained at every seller is named, because the sweep then waits logged out for it. A rune that an owned elemental
// staff supplies for casting still counts when the quest consumes it as a physical item.
import { shopSellers } from '../../packages/core/src/shop-index';
import { isShopItemDrained } from '../../packages/core/src/shop-memory';
import { levelForXp } from '../../packages/core/src/xp-curve';
import type { Tile } from '../../packages/core/src/world';
import { questSweepCoins, questSweepNeeds, questSweepRowCount, questSweepStaffRunes } from '../../packages/workers/src/quest/bank-needs';
import {
    ANTIPOISONS, AXE_LEVEL, PICKAXE_LEVEL, catalogItem, presetFor, scorpionBarcrawlNeeds, withOwnedAxe, withOwnedPickaxe, wormbrainKill, WORMBRAIN_PRICE,
} from '../../packages/workers/src/quest/sweep-plan';
import { isEdible, needs } from '../../packages/workers/src/quest/sweep-needs';
import { physicalStaffRuneCount, staffMetRunes, staffWieldable } from '../../packages/workers/src/quest/cast-staff';
import { resolveHorrorCastRunes } from '../../packages/workers/src/quest/sweep';

/** The supplies that ran out mid-stage in the strict runs (research/ironman-run-lessons.md, fix 2). */
export const SCARCE_SUPPLY_IDS: readonly number[] = [563, 560, 554, 562, 227, 229];

const isRune = (id: number) => id >= 554 && id <= 566;
const COINS_ID = 995;

/**
 * The price of a rune against its value on the shelves that Horror from the Deep buys from. A shelf that other players
 * bought from sells at up to 6 times the value (catalog-shops.ts mostShopPrice). In ten plays of qp-mid-late on such
 * shelves (run 52723361446), the whole order cost 3.3 to 5.0 times its value. The floor prices the 80 mind runes at 1,200
 * coins and not the 50 chaos runes at 3,750: from the full guild shelf, where three of the ten plays bought them, those cost
 * about 920. That shelf held fewer than 700 of its 1,000 at 7 of 32 live looks. The row then farms again, which costs less
 * than 2,550 more coins in each run.
 */
export const LOW_SHELF_PRICE = 5;

/**
 * The runes that Horror from the Deep takes at the bank (sweep.ts resolveHorrorCastRunes) in place of `need`, with the mind
 * runes that its sweep buys on a shelf without chaos runes, less those that an owned staff stands in for. Null when the
 * account owns its cast rune, because the sweep then keeps it.
 */
function horrorRunes(need: ReadonlyMap<number, number>, owned: (id: number) => number, level: (skill: string) => number): Map<number, number> | null {
    const runes = new Map([...need].filter(([id]) => isRune(id)));
    const held = Array.from({ length: 13 }, (_, i) => ({ id: 554 + i, count: owned(554 + i) }));
    const taken = resolveHorrorCastRunes(runes, held, level('Magic'), { liveServer: true, chaosBuyable: false });
    if (!taken.has(558) && !taken.has(562)) return null;
    const staff = staffMetRunes('horror', taken, owned, id => staffWieldable(id, level));
    return new Map([...taken].map(([id, count]) => [id, staff.has(id) ? physicalStaffRuneCount('horror', id) : count]));
}

export interface StageSupplyItem {
    id: number;
    name: string;
    /** Sum over the stage's open quest sweeps. */
    need: number;
    owned: number;
    short: number;
    /** A shop sells it (the sweep buys the shortfall); otherwise the bank or a gather plan supplies it. */
    sold: boolean;
    /** Every seller's shelf is marked drained in the shop memory. */
    drained: boolean;
}

export interface StageSupply {
    quests: string[];
    items: StageSupplyItem[];
    /** `held`: pack and bank coins. `floor`: the least coins that the sweeps spend (stageSupply). */
    coins: { held: number; floor: number };
}

/**
 * The supply count of the quest sweeps `quests`. `skills` holds XP by skill name, `owned` counts an item in the pack,
 * the last observed bank and the worn slots. `coins.floor` is the preset coins plus the lacking shop items at their
 * value: a shop at its base stock sells at the value or more (shop.rs2 calc_shop_value), so the sweep cannot buy the
 * order with fewer coins. Horror from the Deep is the exception: its floor counts the runes that its sweep buys in
 * place of the blood runes, at LOW_SHELF_PRICE. The floor also counts what each sweep pays on its way: the fees of the
 * lacking gather items, the boat fares from `from` (questSweepCoins), and the Scorpion sweep's barcrawl drinks and
 * antipoison, which it adds at run time (sweep.ts scorpionBarcrawlNeeds, scorpionAntipoisonNeeds). `killsWormbrain`: the
 * sweep has DS_WORMBRAIN_KILL=1, and an account with the runes of that kill does not pay him.
 */
export function stageSupply(
    quests: readonly string[],
    skills: Readonly<Record<string, number>>,
    owned: (id: number) => number,
    coinsHeld: number,
    drained: (npcId: number, itemId: number) => boolean = (npcId, itemId) => isShopItemDrained(npcId, itemId),
    from?: Tile,
    killsWormbrain = false,
): StageSupply {
    const level = (skill: string) => levelForXp(skills[skill] ?? 0);
    const need = new Map<number, number>();
    const sold = new Map<number, boolean>();
    let presetCoins = 0;
    const add = (id: number, n: number, isSold: boolean) => {
        need.set(id, (need.get(id) ?? 0) + n);
        sold.set(id, (sold.get(id) ?? false) || isSold);
    };
    for (const quest of quests) {
        const n = questSweepNeeds(quest, level);
        presetCoins += n.coins - (quest === 'dragon' && wormbrainKill(level('Magic'), owned, killsWormbrain) ? WORMBRAIN_PRICE : 0);
        const staff = questSweepStaffRunes(n, owned, level);
        for (const [rows, isSold] of [[n.bank, false], [n.shop, true]] as const) {
            for (const r of rows) {
                const count = questSweepRowCount(quest, r, owned, staff);
                if (count && SCARCE_SUPPLY_IDS.includes(r.id)) add(r.id, count, isSold);
            }
        }
        let food: Map<number, number>;
        try { food = needs(presetFor(quest), true, quest); } catch { continue; }
        for (const [id, count] of food) if (isEdible(id) && !isRune(id)) add(id, count, false);
    }
    // The shop part of the floor counts every lacking shop item of the sweeps, not only the scarce ones.
    let floor = presetCoins;
    const shopNeed = new Map<number, number>();
    const tools = [...Object.keys(PICKAXE_LEVEL), ...Object.keys(AXE_LEVEL)].map(Number)
        .map(id => ({ id, count: owned(id) })).filter(item => item.count > 0);
    for (const quest of quests) {
        const n = questSweepNeeds(quest, level);
        const shop = n.shop;
        const staff = questSweepStaffRunes(n, owned, level);
        // Match the sweep's actual tool selection before charging the preset tool to the coin floor.
        const requested = new Map(shop.map(r => [r.id, r.count]));
        const picks = withOwnedPickaxe(requested, tools, level('Mining'));
        const actual = withOwnedAxe(picks, tools, level('Woodcutting'), quest);
        const runes = quest === 'horror' ? horrorRunes(requested, owned, level) : null;
        for (const [id, count] of runes ?? []) {
            const lack = Math.max(0, count - owned(id));
            floor += lack * (LOW_SHELF_PRICE - 1) * Math.max(1, catalogItem(id)?.cost ?? 1);
            shopNeed.set(id, (shopNeed.get(id) ?? 0) + count);
        }
        for (const r of shop) {
            if (!actual.has(r.id) || (runes && isRune(r.id))) continue;
            const count = questSweepRowCount(quest, r, owned, staff);
            if (count) shopNeed.set(r.id, (shopNeed.get(r.id) ?? 0) + count);
        }
    }
    for (const [id, n] of shopNeed) floor += Math.max(0, n - owned(id)) * Math.max(1, catalogItem(id)?.cost ?? 1);
    const levels = Object.fromEntries(Object.keys(skills).map(skill => [skill.toLowerCase(), level(skill)]));
    for (const quest of quests) {
        const n = questSweepNeeds(quest, level);
        floor += Math.max(0, questSweepCoins(n, owned, from, levels) - questSweepCoins({ ...n, fees: [] }, owned));
        // HaggisIron's live Scorpion sweep paid 432 for an Antipoison(3) and 60 in fares from 739 coins, then failed the
        // barcrawl at the Dragon Inn holding 9: the floor counted none of the three.
        if (quest === 'scorpion') {
            floor += scorpionBarcrawlNeeds(new Map(), undefined).get(COINS_ID) ?? 0;
            if (![...ANTIPOISONS, 2446].some(id => owned(id) > 0)) floor += Math.max(1, catalogItem(175)?.cost ?? 1);
        }
    }

    const items: StageSupplyItem[] = [];
    for (const [id, n] of need) {
        const it = catalogItem(id);
        const have = owned(id);
        const sellers = it ? shopSellers().get(it.debugname) ?? [] : [];
        items.push({
            id,
            name: it?.name ?? String(id),
            need: n,
            owned: have,
            short: Math.max(0, n - have),
            sold: sold.get(id) ?? false,
            drained: sellers.length > 0 && sellers.every((s) => drained(s.npcId, id)),
        });
    }
    items.sort((a, b) => b.short - a.short || a.id - b.id);
    return { quests: [...quests], items, coins: { held: coinsHeld, floor } };
}

/** The coins that the stage's sweeps lack at the least, 0 when the account holds enough. */
export const supplyCoinShort = (s: StageSupply): number => Math.max(0, s.coins.floor - s.coins.held);
