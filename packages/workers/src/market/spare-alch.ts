// Spare gear for coins: one High Alchemy cast on each banked item that no later row needs pays 60% of its cost.
// The coins replace a knight farm (plan-row-live.ts), so the plan runs only for a coin shortfall of a row that names it.
import { ensureBankOpen, findNearestBank } from '../../../core/src/bank-trip';
import { accountOf, finish, getWorld, openBot, sessionDied } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { objPack } from '../../../core/src/obj-pack';
import { stopFilePaths } from '../../../core/src/practice-paths';
import { waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';
import { itemMagicRecipe, runItemMagic } from '../bank-artisan/magic';
import { withdrawFastOrBot } from '../combat/tick-combat';
import { isStopFilePresent } from '../stop';
import { PROFILES } from './preflight';
import { shopUnitPrice } from './shop-price';

const COINS = 995, FIRE_RUNE = 554, NATURE_RUNE = 561, FIRE_PER_CAST = 5;
/** magic_guild.npc magic_store_owner: shop_sell_multiplier 1000, shop_delta 10; magic_guild.inv naturerune 1,000; runes.obj cost 20. */
const NATURE_STOCK = 1000;
const naturePrice = (bought: number) => shopUnitPrice(20, 1000, 10, NATURE_STOCK - bought, NATURE_STOCK);
/** The price of a nature rune on a shelf that other players emptied: 120 coins. */
const NATURE_MAX_PRICE = naturePrice(NATURE_STOCK);
/** Two teleports out and back: Watchtower (2 laws, 2 earths), Ardougne (2 laws, 2 waters), or a city one (3 airs). */
const TELEPORT_RUNES = [{ id: 563, amount: 6 }, { id: 557, amount: 4 }, { id: 555, amount: 4 }, { id: 556, amount: 6 }] as const;
/** Coins that stay in the pack for a gate or a ferry on the way to Yanille. */
const FARE = 100;
/** A smaller gain does not pay for the trip to the store: about 245 ticks of the knight farm at 20.39 coins a tick. */
export const SPARE_ALCH_MIN_GAIN = 5_000;

/**
 * Gear that is spare when its skills and Magic are at 99 and its quests are complete. At Magic 99 the talisman, Curse kit
 * and Curse rows after slayer-99 are skipped (plan-stages.ts CURSE_SUPPLY_DONE). `cost` is the server's obj cost
 * (special_items.obj, pickaxes.obj, axes.obj). The diamond is not here: the Zanaris market takes one for the dagger trip.
 * Nor is a staff of fire: the cast wields it for its runes.
 */
export const SPARE_ALCH_ITEMS: readonly { id: number; name: string; cost: number; skills: readonly string[]; quests: readonly string[] }[] = [
    { id: 1409, name: 'Staff of iban', cost: 42_500, skills: ['Magic'], quests: ['underground pass', 'regicide'] },
    { id: 1275, name: 'Rune pickaxe', cost: 32_000, skills: ['Mining', 'Runecraft', 'Smithing'], quests: [] },
    { id: 1359, name: 'Rune axe', cost: 12_800, skills: ['Woodcutting', 'Firemaking', 'Fletching'], quests: [] },
    { id: 2568, name: 'Ring of forging', cost: 2_025, skills: ['Smithing'], quests: [] },
    { id: 861, name: 'Magic shortbow', cost: 1_600, skills: ['Ranged', 'Fletching'], quests: [] },
    { id: 413, name: 'Oyster pearls', cost: 1_400, skills: ['Fletching', 'Ranged'], quests: [] },
];
const alchCoins = (cost: number) => Math.max(1, Math.floor(cost * 6 / 10));

export interface SpareAlchView {
    skills: Readonly<Record<string, number>>;
    completeQuests: ReadonlySet<string>;
    coins: number;
    ownedCounts?: ReadonlyMap<number, number>;
}
export interface SpareAlchPlan { items: number[]; gain: number; natures: number; atStore: boolean }

/** The fewest spare items, dearest first, that cover `short` coins, or null when the trip does not pay or cannot start. */
export function spareAlchPlan(view: SpareAlchView, short: number): SpareAlchPlan | null {
    const own = (id: number) => view.ownedCounts?.get(id) ?? 0;
    const xp99 = xpForLevel(99);
    if (short <= 0 || (view.skills.Magic ?? 0) < xp99) return null;
    const spare = SPARE_ALCH_ITEMS.filter(i => own(i.id) > 0
        && i.skills.every(k => (view.skills[k] ?? 0) >= xp99) && i.quests.every(q => view.completeQuests.has(q)));
    const items: number[] = [];
    let gain = 0, natureCost = 0;
    const held = own(NATURE_RUNE);
    for (const i of spare) {
        if (gain - natureCost >= short || own(FIRE_RUNE) < (items.length + 1) * FIRE_PER_CAST) break;
        items.push(i.id);
        gain += alchCoins(i.cost);
        if (items.length > held) natureCost += naturePrice(items.length - held);
    }
    const atStore = items.length > held;
    if (gain - natureCost < SPARE_ALCH_MIN_GAIN || (atStore && view.coins < NATURE_MAX_PRICE + FARE)) return null;
    return { items, gain: gain - natureCost, natures: items.length, atStore };
}

/** The runes that the shelf and the coins allow. The price climbs with each rune, so a batch leaves a fifth for that. */
export const affordableNatures = (want: number, stock: number, price: number, coins: number): number => price <= 0 ? 0
    : Math.max(0, Math.min(want, stock, Math.max(coins >= price ? 1 : 0, Math.floor(coins / (price * 1.2)))));

/** Withdraws the planned items, buys the nature runes short of one a cast at the Magic Guild store, and casts. */
export async function runSpareAlch(s: Session, ids: readonly number[], stop: () => boolean = () => false) {
    const start = s.tick(), store = PROFILES.magic_guild!;
    const items = ids.map(id => SPARE_ALCH_ITEMS.find(i => i.id === id) ?? (() => { throw Error('Not a spare item: ' + id); })());
    if (!items.length) throw Error('Spare alchemy needs an item');
    const born = s.sdk.getState()?.player;
    const over = () => { const p = s.sdk.getState()?.player; return stop() || !p || !born || sessionDied(born, p) || p.isDead; };
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const walk = async (to: { x: number; z: number; level?: number }, radius: number) => {
        const ac = new AbortController(), off = s.onTick(() => { if (over()) ac.abort(); });
        try {
            const r = await goTo(s, await getWorld(), { level: 0, ...to }, accountOf(s), { legTimeoutTicks: 160, signal: ac.signal });
            const p = s.sdk.getState()?.player;
            if (over()) throw Error('Spare alchemy stopped');
            if (!r.ok && !(p && p.level === (to.level ?? 0) && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= radius)) {
                throw Error(`Spare alchemy walk failed: ${r.reason} ${r.detail ?? ''}`);
            }
        } finally { off(); }
    };
    for (const worn of s.sdk.getEquipment().filter(e => items.some(i => i.id === e.id))) await s.bot.unequipItem(worn);
    const p = s.sdk.getState()!.player!;
    const natures = held(NATURE_RUNE) + countById(s.bankView?.() ?? [], NATURE_RUNE);
    const atStore = natures < items.length;
    const bank = atStore ? store.bankSpot! : findNearestBank({ x: p.worldX, z: p.worldZ, level: p.level }).coord;
    if (!s.sdk.getState()?.bank.isOpen) await walk(bank, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop: over })).ok || over()) throw Error('Spare alchemy bank unavailable');
    const need = [...items.map(i => ({ id: i.id, amount: 1 })), { id: FIRE_RUNE, amount: items.length * FIRE_PER_CAST }, { id: NATURE_RUNE, amount: items.length }];
    const runes = atStore ? TELEPORT_RUNES : [];
    try {
        await depositPack(s, i => i.id === COINS || [...need, ...runes].some(n => n.id === i.id));
        const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
        const take = [...need, ...runes, { id: COINS, amount: atStore ? countById(rows, COINS) : 0 }]
            .map(n => ({ id: n.id, amount: Math.min(countById(rows, n.id), n.id === COINS ? n.amount : n.amount - held(n.id)) })).filter(n => n.amount > 0);
        if (take.length && !(await withdrawFastOrBot(s, take)).ok) throw Error('Spare alchemy withdrawal short');
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    if (held(FIRE_RUNE) < items.length * FIRE_PER_CAST) throw Error('Spare alchemy fire runes short');
    if (atStore) await walk(store.npcSpot!, 3);
    // The shelf and the coins can be short of one rune a cast. The dearest item goes first, and its coins buy the next runes.
    const buyNatures = async (want: number) => {
        if (!(await s.bot.openShop(store.npc)).success) return 0;
        const before = held(NATURE_RUNE);
        try {
            const row = s.sdk.getState()?.shop.shopItems.find(i => i.id === NATURE_RUNE);
            const n = affordableNatures(want, row?.count ?? 0, row?.buyPrice ?? 0, held(COINS));
            if (row && n > 0) {
                await s.bot.buyFromShop(row, n);
                await waitUntil(s, () => held(NATURE_RUNE) > before, { timeoutTicks: 8 });
            }
        } finally { await s.bot.closeShop(); }
        return held(NATURE_RUNE) - before;
    };
    const coins = held(COINS), queue = items.filter(i => held(i.id));
    let casts = 0;
    while (queue.length && !over()) {
        if (!held(NATURE_RUNE) && (!atStore || !await buyNatures(queue.length))) break;
        const r = await runItemMagic(s, itemMagicRecipe('high-alch', objPack().get(queue.shift()!.id)!), { count: 1, cap: 40, stop: over });
        casts += r.casts;
    }
    if (!casts) throw Error('Spare alchemy made no cast: no nature rune on the Magic Guild shelf or in the bank');
    // The next step banks its kit, so the walk back to the bank is on its way.
    return { ok: true, casts, left: queue.map(i => i.id), coins: held(COINS) - coins, ticks: s.tick() - start };
}

export async function runSpareAlchCli(argv: readonly string[] = process.argv.slice(2)) {
    const [account, ...args] = argv;
    const ids = args.filter(a => /^\d+$/.test(a)).map(Number);
    if (!account || !ids.length || ids.length !== args.length) throw Error('Usage: bun scripts/route/spare-alch.ts <account> <item id ...>');
    const holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Spare alchemy owner stop before login');
    const s = await openBot(account);
    let detail: string, ok = false;
    try {
        const r = await runSpareAlch(s, ids, () => isStopFilePresent(account, holds));
        ok = r.ok;
        detail = JSON.stringify(r);
    } catch (e) { detail = String(e); }
    return await finish([s], ok, 'spare-alch ' + detail);
}
