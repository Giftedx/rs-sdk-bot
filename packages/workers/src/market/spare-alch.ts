// High Alchemy at the Magic Guild store (Yanille, Magic 66 at the door), which sells the nature runes for the casts.
// runGuildRunes: one visit for the runes of later rows, paid by casts on noted platebodies and bows.
// Spare gear for coins: one High Alchemy cast on each banked item that no later row needs pays 60% of its cost.
// The coins replace a knight farm (plan-row-live.ts), so the plan runs only for a coin shortfall of a row that names it.
import { shelfClock } from '../../../core/src/shop-memory';
import { withdrawManyFast } from '../../../core/src/bank-fast';
import { ensureBankOpen, findNearestBank, walkFromBank } from '../../../core/src/bank-trip';
import { accountOf, finish, getWorld, openBot, sessionDied } from '../../../core/src/bot';
import { depositPack } from '../../../core/src/deposit';
import type { Session } from '../../../core/src/inprocess';
import { countById, sumCounts } from '../../../core/src/inventory-count';
import { certId, objPack } from '../../../core/src/obj-pack';
import { stopFilePaths } from '../../../core/src/practice-paths';
import { readShopSeenFor, shelfNow, type ShopSeen } from '../../../core/src/shop-seen';
import { questFlags } from '../../../core/src/quest-status';
import { waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';
import { heldAlchRecipe, itemMagicRecipe, runItemMagic } from '../bank-artisan/magic';
import { withdrawFastOrBot } from '../combat/tick-combat';
import { isStopFilePresent } from '../stop';
import { LUNDAIL_SHELF, SELF_FUND_ALCH_ITEMS, SELF_FUND_FIRE_STAVES, parseRunesHeld } from './lundail-shelf';
import { boltsFor, FIRE_BOLT_CHAOS, readTreasure } from '../quest/treasure';
import { clearShelfWaits, shelfWaitText } from '../../../core/src/wait-offline';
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
/** The coins with which the sale can start: the first nature rune, and the fare without the runes of the Watchtower Teleport. */
export const spareAlchStartCoins = (own: (id: number) => number): number => NATURE_MAX_PRICE + (own(563) >= 2 && own(557) >= 2 ? 0 : FARE);
/** A smaller gain does not pay for the trip to the store: about 245 ticks of the knight farm at 20.39 coins a tick. */
export const SPARE_ALCH_MIN_GAIN = 5_000;

/**
 * Gear that is spare when its skills and Magic are at 99 and its quests are complete. At Magic 99 the talisman, Curse kit
 * and Curse rows after slayer-99 are skipped (plan-stages.ts CURSE_SUPPLY_DONE). `cost` is the server's obj cost
 * (special_items.obj, pickaxes.obj, axes.obj). The diamond is not here: the Zanaris market takes one for the dagger trip.
 * Nor is a staff of fire: the cast wields it for its runes.
 * `insteadOf`: the item is spare only beside one of these, an adamant sword, rune sword or rune scimitar for the last quests.
 */
export const SPARE_ALCH_ITEMS: readonly { id: number; name: string; cost: number; skills: readonly string[]; quests: readonly string[]; insteadOf?: readonly number[] }[] = [
    { id: 1409, name: "Iban's staff", cost: 42_500, skills: ['Magic'], quests: ['underground pass', 'regicide'] },
    { id: 1275, name: 'Rune pickaxe', cost: 32_000, skills: ['Mining', 'Runecraft', 'Smithing'], quests: [] },
    { id: 1231, name: 'Dragon dagger(p)', cost: 24_000, skills: ['Slayer', 'Prayer'], quests: [], insteadOf: [1287, 1289, 1333] },
    { id: 1359, name: 'Rune axe', cost: 12_800, skills: ['Woodcutting', 'Firemaking', 'Fletching'], quests: ['legends quest'] },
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

/** The owned gear of SPARE_ALCH_ITEMS that no later row needs, dearest first. */
export function spareGear(view: SpareAlchView) {
    const xp99 = xpForLevel(99);
    return (view.skills.Magic ?? 0) < xp99 ? [] : SPARE_ALCH_ITEMS.filter(i => (view.ownedCounts?.get(i.id) ?? 0) > 0
        && (!i.insteadOf || i.insteadOf.some(id => (view.ownedCounts?.get(id) ?? 0) > 0))
        && i.skills.every(k => (view.skills[k] ?? 0) >= xp99) && i.quests.every(q => view.completeQuests.has(q)));
}

/** The counts that spareGear reads: its items and the weapons that they need beside them. */
export const spareGearCounts = (own: (id: number) => number): Map<number, number> =>
    new Map(SPARE_ALCH_ITEMS.flatMap(i => [i.id, ...(i.insteadOf ?? [])]).map(id => [id, own(id)]));

/** The worn items that spareGear can sell. The guild visit reads the bank and the pack, so it takes these off first. */
export function wornSpareGear(worn: readonly number[], view: Pick<SpareAlchView, 'skills' | 'completeQuests'>): number[] {
    const spare = new Set(spareGear({ ...view, coins: 0, ownedCounts: spareGearCounts(() => 1) }).map(i => i.id));
    return worn.filter(id => spare.has(id));
}

/** The fewest spare items, dearest first, that cover `short` coins, or null when the trip does not pay or cannot start. */
export function spareAlchPlan(view: SpareAlchView, short: number): SpareAlchPlan | null {
    const own = (id: number) => view.ownedCounts?.get(id) ?? 0;
    if (short <= 0) return null;
    const spare = spareGear(view);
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
    if (gain - natureCost < SPARE_ALCH_MIN_GAIN || (atStore && view.coins < spareAlchStartCoins(own))) return null;
    return { items, gain: gain - natureCost, natures: items.length, atStore };
}

const RUNE_PICKAXE = 1275;
/** The inside of the Body altar, where the Runecraft loop ends, and the Ice Mountain trapdoor to Nurmof, 35 tiles from the altar's ruin and 75 from the Edgeville bank. */
const NURMOF_SIDE = [{ x: 2523, z: 4840, reach: 32 }, { x: 3019, z: 3450, reach: 100 }] as const;
/**
 * Whether the rune pickaxe goes to Nurmof and not to High Alchemy. He pays the same 60% (dwarven_mine.npc: shop_buy_multiplier 600)
 * and needs no nature rune, which other players keep off the Magic Guild shelf. Only from a place near his shop.
 */
export function pickaxeSaleNear(view: SpareAlchView, pos: { x: number; z: number } | undefined): boolean {
    return !!pos && !view.ownedCounts?.get(NATURE_RUNE) && spareGear(view).some(i => i.id === RUNE_PICKAXE)
        && NURMOF_SIDE.some(p => Math.max(Math.abs(p.x - pos.x), Math.abs(p.z - pos.z)) <= p.reach);
}

/** The runes that the shelf and the coins allow. The price climbs with each rune, so a batch leaves a fifth for that. */
export const affordableNatures = (want: number, stock: number, price: number, coins: number): number => price <= 0 ? 0
    : Math.max(0, Math.min(want, stock, Math.max(coins >= price ? 1 : 0, Math.floor(coins / (price * 1.2)))));

/** The stop check, pack count and walk that the store visits use. */
export function storeTrip(s: Session, stop: () => boolean) {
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
    return { over, held, walk };
}

/** Buys the units of rune `id` that the open store and the coins above `keep` allow. Returns the units got. */
async function buyGuildRune(s: Session, id: number, want: number, keep = 0): Promise<number> {
    const held = () => countById(s.sdk.getInventory(), id);
    const row = s.sdk.getState()?.shop.shopItems.find(i => i.id === id);
    const n = row ? guildAffordable(id, want, row.count, countById(s.sdk.getInventory(), COINS) - keep) : 0;
    if (!row || n < 1) return 0;
    const before = held();
    await s.bot.buyFromShop(row, n);
    await waitUntil(s, () => held() >= before + n, { timeoutTicks: 8 });
    return held() - before;
}

/** Withdraws the planned items, buys the nature runes short of one a cast at the Magic Guild store, and casts.
 *  At the store the coins then buy the runes short of `order`, so the row needs no visit of its own for them. */
export async function runSpareAlch(s: Session, ids: readonly number[], stop: () => boolean = () => false, order?: GuildRunesOrder) {
    const start = s.tick(), store = PROFILES.magic_guild!;
    const items = ids.map(id => SPARE_ALCH_ITEMS.find(i => i.id === id) ?? (() => { throw Error('Not a spare item: ' + id); })());
    if (!items.length) throw Error('Spare alchemy needs an item');
    const { over, held, walk } = storeTrip(s, stop);
    for (const worn of s.sdk.getEquipment().filter(e => items.some(i => i.id === e.id))) await s.bot.unequipItem(worn);
    const p = s.sdk.getState()!.player!;
    const natures = held(NATURE_RUNE) + countById(s.bankView?.() ?? [], NATURE_RUNE);
    const atStore = natures < items.length;
    const bank = atStore ? store.bankSpot! : findNearestBank({ x: p.worldX, z: p.worldZ, level: p.level }).coord;
    if (!s.sdk.getState()?.bank.isOpen) await walk(bank, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop: over })).ok || over()) throw Error('Spare alchemy bank unavailable');
    const need = [...items.map(i => ({ id: i.id, amount: 1 })), { id: FIRE_RUNE, amount: items.length * FIRE_PER_CAST }, { id: NATURE_RUNE, amount: items.length }];
    const runes = atStore ? TELEPORT_RUNES : [];
    let banked: (id: number) => number;
    try {
        await depositPack(s, i => i.id === COINS || [...need, ...runes].some(n => n.id === i.id));
        const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
        const take = [...need, ...runes, { id: COINS, amount: atStore ? countById(rows, COINS) : 0 }]
            .map(n => ({ id: n.id, amount: Math.min(countById(rows, n.id), n.id === COINS ? n.amount : n.amount - held(n.id)) })).filter(n => n.amount > 0);
        if (take.length && !(await withdrawFastOrBot(s, take)).ok) throw Error('Spare alchemy withdrawal short');
        banked = guildBankAfter(rows, take);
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
    const gain = held(COINS) - coins;
    const lines = order && atStore ? guildRunesShort(id => banked(id) + held(id), order) : [];
    const bought: { id: number; short: number; got: number }[] = [];
    if (lines.length && !over() && (await s.bot.openShop(store.npc)).success) {
        try { for (const l of lines) bought.push({ ...l, got: await buyGuildRune(s, l.id, l.short, order!.keepCoins) }); } finally { await s.bot.closeShop(); }
    }
    // The next step banks its kit, so the walk back to the bank is on its way.
    return { ok: true, casts, left: queue.map(i => i.id), coins: gain, bought, runeCoins: coins + gain - held(COINS), ticks: s.tick() - start };
}

/** Sells the rune pickaxe of the pack to Nurmof in the Dwarven Mine. */
export async function runPickaxeSale(s: Session, stop: () => boolean = () => false) {
    const start = s.tick(), store = PROFILES.nurmof!, { over, held, walk } = storeTrip(s, stop);
    const worn = s.sdk.getEquipment().find(e => e.id === RUNE_PICKAXE);
    if (worn) await s.bot.unequipItem(worn);
    if (!held(RUNE_PICKAXE)) throw Error('Pickaxe sale: the pack has no rune pickaxe');
    await walk(store.npcSpot!, 6);
    if (over() || !(await s.bot.openShop(store.npc)).success) throw Error('Pickaxe sale: Nurmof\'s shop did not open');
    const coins = held(COINS);
    try {
        await s.bot.sellToShop(s.sdk.getInventory().find(i => i.id === RUNE_PICKAXE)!, 1);
        await waitUntil(s, () => !held(RUNE_PICKAXE) && held(COINS) > coins, { timeoutTicks: 8 });
    } finally { await s.bot.closeShop(); }
    const gain = held(COINS) - coins;
    if (gain <= 0) throw Error('Pickaxe sale: Nurmof paid nothing');
    return { ok: true, sold: RUNE_PICKAXE, coins: gain, ticks: s.tick() - start };
}

export async function runSpareAlchCli(argv: readonly string[] = process.argv.slice(2)) {
    const [account, ...args] = argv;
    const nurmof = args.length === 2 && args[0] === String(RUNE_PICKAXE) && args[1] === 'nurmof';
    const ids = (nurmof ? args.slice(0, 1) : args).filter(a => /^\d+$/.test(a)).map(Number);
    if (!account || !ids.length || ids.length !== args.length - Number(nurmof)) throw Error('Usage: bun scripts/route/spare-alch.ts <account> <item id ...> [LAWS=<count>] [RUNES_HELD=<id>:<count>,...] or 1275 nurmof');
    const order = guildRunesOrder(process.env);
    const holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Spare alchemy owner stop before login');
    const s = await openBot(account);
    let detail: string, ok = false;
    try {
        const stop = () => isStopFilePresent(account, holds);
        const r = nurmof ? await runPickaxeSale(s, stop) : await runSpareAlch(s, ids, stop, order);
        ok = r.ok;
        detail = JSON.stringify(r);
    } catch (e) { detail = String(e); }
    return await finish([s], ok, 'spare-alch ' + detail);
}

// ---- The rune visit of the skilling rows ----

const LAW_RUNE = 563;
const GUILD_STORE_TITLE = 'Magic Guild Store';
/** A cast takes 5 ticks and the shop rounds add a tenth. The knight farm of a row pays 20.5 coins a tick (live MoreHaggis
 *  slayer-99: 39,900 coins in 1,957 ticks), so a cast pays while its coins less its nature rune are above this. */
const KNIGHT_COINS = 20.5;
export const GUILD_CAST_MIN_GAIN = Math.ceil(5.5 * KNIGHT_COINS);

/** `keepCoins` stay unspent for the row that sends the visit. With `needAll` a visit that lacks the coins fails and names them, but not for its last `spareLaws` laws. */
export interface GuildRunesOrder { alch: boolean; laws: number; held: Readonly<Record<number, number>>; keepCoins?: number; carry?: Readonly<Record<number, number>>; needAll?: boolean; paid?: boolean; spareLaws?: number }

/**
 * The settings of the step: ALCH=1 LAWS=<bank count> RUNES_HELD=<id>:<bank count>,... CARRY=<id>:<count>,...
 * CARRY names the runes that stay in the pack after the visit, for the teleports of the next step. KEEP_COINS=<count> stay unspent.
 * With NEED_ALL=1 the step fails with `missing 995:<coins>` when the coins do not pay for the order, so the row farms them and repeats it.
 * LAW_SPARE=<count> of the order are worth no such trip. NEED_ALL=paid is the visit after that farm: it asks for no more coins.
 */
export function guildRunesOrder(env: Readonly<Record<string, string | undefined>>): GuildRunesOrder {
    const laws = Number(env.LAWS ?? 0);
    if (!Number.isSafeInteger(laws) || laws < 0 || laws > 500) throw Error(`LAWS=${env.LAWS}: expected 0..500`);
    const held = { ...parseRunesHeld(env.RUNES_HELD, [BLOOD_RUNE]), ...(env.WATER_STAFF === '1' ? { 1383: 1 } : {}) } as Record<number, number>;
    // The store sells no cosmic runes. Lundail does.
    if (held[564]) throw Error('RUNES_HELD: the Magic Guild store sells no cosmic runes');
    const keepCoins = Number(env.KEEP_COINS ?? 0);
    if (!Number.isSafeInteger(keepCoins) || keepCoins < 0) throw Error(`KEEP_COINS=${env.KEEP_COINS}: expected a count`);
    const spareLaws = Number(env.LAW_SPARE ?? 0);
    if (!Number.isSafeInteger(spareLaws) || spareLaws < 0) throw Error(`LAW_SPARE=${env.LAW_SPARE}: expected a count`);
    return { alch: env.ALCH === '1', laws, held, ...(keepCoins ? { keepCoins } : {}), ...(env.CARRY ? { carry: parseCarry(env.CARRY) } : {}), ...(env.NEED_ALL === '1' ? { needAll: true } : env.NEED_ALL === 'paid' ? { paid: true } : {}), ...(spareLaws ? { spareLaws } : {}) };
}

function parseCarry(text: string): Record<number, number> {
    if (!/^\d+:[1-9]\d{0,3}(?:,\d+:[1-9]\d{0,3})*$/.test(text)) throw Error(`CARRY=${text}: expected <rune id>:<count>,...`);
    return Object.fromEntries(text.split(',').map(p => p.split(':').map(Number) as [number, number]));
}

/** The casts that pay more than the knight farm, `gear` first and then the dearest stock, with the owned nature runes and then the shelf. */
export function guildAlchPlan(own: (id: number) => number, gear: ReturnType<typeof spareGear> = []): { id: number; name: string; count: number }[] {
    let free = own(NATURE_RUNE), bought = 0;
    return [...gear.map(i => ({ id: i.id, name: i.name, alchGp: alchCoins(i.cost) })), ...SELF_FUND_ALCH_ITEMS].map(i => {
        let count = 0;
        while (count < own(i.id)) {
            if (free > 0) free--;
            else if (bought < NATURE_STOCK && i.alchGp - naturePrice(bought) >= GUILD_CAST_MIN_GAIN) bought++;
            else break;
            count++;
        }
        return { id: i.id, name: i.name, count };
    }).filter(i => i.count > 0);
}

/** Freeze the bank balance after withdrawal. Count the pack separately once the casts have spent their runes. */
export function guildBankAfter(rows: readonly { id: number; count: number }[], take: readonly { id: number; amount: number }[]) {
    const counts = new Map<number, number>();
    for (const { id, count } of rows) counts.set(id, (counts.get(id) ?? 0) + count);
    for (const { id, amount } of take) counts.set(id, (counts.get(id) ?? 0) - amount);
    return (id: number) => counts.get(id) ?? 0;
}

/** The laws of the Watchtower Teleport that brings the bot from a far bank to the store. The walk takes them after the bank count. */
export const GUILD_TRAVEL_LAWS = 2;
/** The order of a visit whose bank count is read at `at`: a bank far from the store adds the laws of the way. */
export function guildOrderFrom<T extends Pick<GuildRunesOrder, 'laws'>>(o: T, at: { x: number; z: number }, store: { x: number; z: number }): T {
    const far = Math.max(Math.abs(at.x - store.x), Math.abs(at.z - store.z)) > 32;
    return far && o.laws > 0 ? { ...o, laws: o.laws + GUILD_TRAVEL_LAWS } : o;
}

/** The runes short of the order, laws first: a missing law costs the most ticks (craft-flax: 20 a law). The Runecraft loop
 *  makes its own laws and cannot start without the staff and the air runes, so its order puts the laws last. The one blood rune of Desert
 *  Treasure comes before the piles: a price that climbs takes the last coins there. */
export function guildRunesShort(own: (id: number) => number, o: Pick<GuildRunesOrder, 'laws' | 'held'>): { id: number; short: number }[] {
    const held = Object.entries(o.held).map(([id, n]) => [Number(id), n] as const).sort((a, b) => Number(b[0] in GUILD_STAFF) - Number(a[0] in GUILD_STAFF) || Number(b[0] === BLOOD_RUNE) - Number(a[0] === BLOOD_RUNE));
    const law = [LAW_RUNE, o.laws] as const;
    return (held[0] && held[0][0] in GUILD_STAFF ? [...held, law] : [law, ...held])
        .map(([id, n]) => ({ id, short: n - own(id) })).filter(l => l.short > 0);
}

/** The default count of a rune in the store (magic_guild.inv magicguildshop): laws, natures, deaths and chaos 1,000, the others 3,000. */
/** The store's staff of water pays the water runes of the Runecraft loop. */
const GUILD_STAFF: Readonly<Record<number, { cost: number; base: number }>> = { 1383: { cost: 1500, base: 2 } };
/** The store sells the blood rune (magic_guild.inv stock15) and Lundail does not. */
const BLOOD_RUNE = 565, BLOOD_COST = 50, DEATH_RUNE = 560;
const guildStock = (id: number) => GUILD_STAFF[id]?.base ?? ([LAW_RUNE, NATURE_RUNE, BLOOD_RUNE, DEATH_RUNE, 562].includes(id) ? 1000 : 3000);
const guildPrice = (id: number, stock: number) => shopUnitPrice((id === BLOOD_RUNE ? BLOOD_COST : (GUILD_STAFF[id] ?? LUNDAIL_SHELF[id]!).cost), 1000, 10, stock, guildStock(id));

/** The low end of the shelves that live visits emptied in part: 774 to 3,000 water runes, 1,305 to 3,000 earth runes. Live
 *  HaggisNew paid 24 coins for each of 27 water runes, found no coins for 3 laws and lost about 450 ticks in the Runecraft loop. */
const LOW_SHELF: Readonly<Record<number, number>> = { 555: 774, 557: 1305 };

/** The counts of fire, water, air and earth runes on the store's shelf now, by the visits on record (magic_guild.inv: one back per
 *  18 ticks). Each rune that others bought makes the next one dearer: 470 air runes cost 8,823 coins at 2,838 and 6,065 at 3,000. */
export function guildElementShelf(seen: readonly ShopSeen[], now = shelfClock()): Readonly<Record<number, number>> {
    return Object.fromEntries([554, 555, 556, 557].flatMap(id => {
        const count = shelfNow(seen, id, { stock: guildStock(id), refillTicks: 18, now });
        return count === null ? [] : [[id, count]];
    }));
}
export const guildElementShelfOf = (account: string) => guildElementShelf(readShopSeenFor(account, GUILD_STORE_TITLE));

/** The coins that `lines` cost from a store shelf with `laws` law runes, the `shelf` counts, else the LOW_SHELF counts, and a full count of the others. */
export function guildRunesCost(lines: readonly { id: number; short: number }[], laws = guildStock(LAW_RUNE), shelf: Readonly<Record<number, number>> = {}): number {
    return lines.reduce((sum, l) => {
        const stock = l.id === LAW_RUNE ? laws : shelf[l.id] ?? LOW_SHELF[l.id] ?? guildStock(l.id);
        // A shelf that was looked at refills before the visit, so its price covers the units that it lacked too.
        const units = l.id in shelf ? l.short : Math.min(l.short, stock);
        for (let k = 0; k < units; k++) sum += guildPrice(l.id, Math.max(1, stock - k));
        return sum;
    }, 0);
}

/** The ticks that `short` laws from a shelf of `laws` save: `perLaw` ticks a law, less the knight farm for its price. */
export function guildLawTicks(short: number, laws: number, perLaw: number): number {
    const n = Math.min(short, laws);
    return n * perLaw - guildRunesCost([{ id: LAW_RUNE, short: n }], laws) / KNIGHT_COINS;
}

/** The units of rune `id` that `coins` buy from a shelf of `stock`, each dearer than the one before. */
export function guildAffordable(id: number, want: number, stock: number, coins: number): number {
    let n = 0;
    while (n < want && n < stock && (coins -= guildPrice(id, stock - n)) >= 0) n++;
    return n;
}

/**
 * The coins that the rest of the order needs, `keep` included, by the shelf after the purchase. Null when the coins pay or the shelf
 * is empty. `tripLaws`: the laws that the farm trip to Ardougne and back casts. The repeated visit buys them again. Null also when
 * the coins lack no more than `spareLaws` laws: the farm and the second visit take about 350 ticks. `waits`: the runes that the row
 * waits for, so one farm pays the units that the shelf lacks too, each at the price of the last one.
 */
export function guildMissingCoins(lines: readonly { id: number; short: number; got: number }[], shelf: (id: number) => number, coins: number, keep = 0, tripLaws = 0, spareLaws = 0, waits: (id: number) => boolean = () => false): number | null {
    const price = (id: number, from: number, to: number) => {
        let sum = 0;
        for (let k = from, stock = shelf(id); k < (waits(id) ? to : Math.min(to, stock)); k++) sum += guildPrice(id, Math.max(1, stock - k));
        return sum;
    };
    const cost = (spare: number) => lines.reduce((sum, l) => sum + price(l.id, 0, l.short - l.got - (l.id === LAW_RUNE ? spare : 0)), 0);
    if (cost(spareLaws) <= Math.max(0, coins - keep)) return null;
    const law = lines.find(l => l.id === LAW_RUNE), laws = law ? law.short - law.got : 0;
    return keep + cost(0) + price(LAW_RUNE, laws, laws + tripLaws);
}

/** magic_guild.inv `stock16=lawrune,1000,300`: one law back per 300 ticks. */
export const LAW_REFILL_TICKS = 300;
/** The ticks that bring one death rune back to the shelf of the Magic Guild (magic_guild.inv). */
export const DEATH_REFILL_TICKS = 150;
/** Ticks until the store has one more of a rune (magic_guild.inv). */
const GUILD_REFILL: Readonly<Record<number, number>> = { 554: 18, 555: 18, 556: 18, 557: 18, 562: 100, [BLOOD_RUNE]: LAW_REFILL_TICKS };
/** The runes of the fights in Desert Treasure: an order with chaos runes that a row cannot go on without. */
const fightOrder = (o: GuildRunesOrder): boolean => (o.needAll === true || o.paid === true) && (o.held[562] ?? 0) > 0;
/** The chaos runes of a fight order. A bolt takes the place of each blast that the death runes do not pay, and an order with death runes keeps its count. */
export const fightChaos = (o: Pick<GuildRunesOrder, 'held'>, deaths: number): number => o.held[DEATH_RUNE] ? o.held[562]!
    : Math.min(o.held[562]!, FIRE_BOLT_CHAOS + Object.values(boltsFor(readTreasure(0, 0, 0), deaths)).reduce((a, b) => a + b, 0));
/**
 * The runes of a fight order that an empty shelf kept back: the count and the ticks that bring it back. The law altar gives the laws of the
 * row and chaos runes take the place of death runes, so neither is waited for. The bolts hold a third for bad luck, and four fifths of them do.
 */
export function fightRunesShort(o: GuildRunesOrder, bought: readonly { id: number; short: number; got: number }[], chaos: number): { missing: number; every: number } | null {
    if (!fightOrder(o)) return null;
    const short = bought.flatMap(l => {
        const missing = l.short - l.got - (l.id === 562 ? Math.floor(chaos / 5) : 0), every = GUILD_REFILL[l.id];
        return every && missing > 0 ? [{ missing, every }] : [];
    });
    return short.sort((a, b) => b.missing * b.every - a.missing * a.every)[0] ?? null;
}
/** The looks without laws in a row that show a camped shelf. */
const CAMPED_LOOKS = 5;
/**
 * The laws on the store's shelf when a visit cannot bring a quarter of the order, else null. The next step of the row then
 * buys at Lundail. Live: 786 laws at 18:18 and 0 at 19:56, and NotHaggis paid 294 ticks for 0 laws. An order with the staff
 * of water always goes: no other step of the Runecraft row buys the staff, and the loop makes its own laws. An order with death
 * runes goes too: they are the blasts of Desert Treasure, and no other step buys them.
 */
export function guildLawsTooFew(o: GuildRunesOrder, seen: readonly ShopSeen[], now = shelfClock()): number | null {
    const only = Object.keys(o.held).some(id => id in GUILD_STAFF || Number(id) === DEATH_RUNE);
    if (!(o.laws > 0) || only) return null;
    // A shelf that other players camp does not fill between two looks. The stock visit (`needAll`) takes about 170 ticks, and its quests can play without.
    const looks = o.needAll ? [...seen].sort((a, b) => b.at - a.at).slice(0, CAMPED_LOOKS).map(r => r.items.find(i => i.id === LAW_RUNE)?.count ?? 0) : [];
    const laws = looks.length === CAMPED_LOOKS && Math.max(...looks) < o.laws / 4 ? Math.max(...looks)
        : shelfNow(seen, LAW_RUNE, { stock: guildStock(LAW_RUNE), refillTicks: LAW_REFILL_TICKS, now });
    return laws !== null && laws < o.laws / 4 ? laws : null;
}
/** The laws that the coins buy from a full shelf, when they are less than a quarter of those short and nothing owned pays by a cast, else null. */
export function guildCoinsTooFew(o: GuildRunesOrder, view: SpareAlchView & { ownedCounts: ReadonlyMap<number, number> }): { buys: number; short: number } | null {
    const own = (id: number) => view.ownedCounts.get(id) ?? 0, short = Math.max(0, o.laws - own(LAW_RUNE));
    if (!short || o.needAll || (o.alch && SELF_FUND_FIRE_STAVES.some(id => own(id) > 0) && guildAlchPlan(own, spareGear(view)).length)) return null;
    const buys = guildAffordable(LAW_RUNE, short, guildStock(LAW_RUNE), view.coins - (o.keepCoins ?? 0));
    return buys < short / 4 ? { buys, short } : null;
}
/** The laws on the store's shelf now, by the store visits that the account's fleet recorded. Undefined with no visit. */
export const guildLawShelf = (account: string): number | undefined =>
    shelfNow(readShopSeenFor(account, GUILD_STORE_TITLE), LAW_RUNE, { stock: guildStock(LAW_RUNE), refillTicks: LAW_REFILL_TICKS }) ?? undefined;
/** guildLawsTooFew on the store visits that the account's fleet recorded. */
export const guildShelfTooFew = (account: string, o: GuildRunesOrder): number | null => guildLawsTooFew(o, readShopSeenFor(account, GUILD_STORE_TITLE));

/** The session's view for spareGear. A quest journal that cannot be read counts as open, so its gear stays. */
const gearView = (s: Session, ownedCounts: ReadonlyMap<number, number>): SpareAlchView => ({
    coins: 0, ownedCounts,
    skills: Object.fromEntries((s.sdk.getState()?.skills ?? []).map(k => [k.name, xpForLevel(k.baseLevel)])),
    completeQuests: new Set((questFlags(s.client) ?? []).filter(q => q.state === 'complete').map(q => q.name.toLowerCase())),
});

/** One visit to the Magic Guild store: casts on spare gear, noted platebodies and bows (with an owned staff of fire), then the runes
 *  short. The gear pays here and not at slayer-99, so rune-pickaxe farms no knights while Runecraft is open. */
export async function runGuildRunes(s: Session, o: GuildRunesOrder, stop: () => boolean = () => false) {
    const start = s.tick(), store = PROFILES.magic_guild!;
    const shelf = guildShelfTooFew(s.name, o);
    if (shelf !== null) {
        console.log(`GUILD_RUNES_SKIP ${JSON.stringify({ laws: o.laws, shelf })}`);
        return { ok: true, casts: 0, natures: 0, bought: [], coins: 0, runeCoins: 0, ticks: 0 };
    }
    const { over, held, walk } = storeTrip(s, stop);
    const worn = (id: number) => s.sdk.getEquipment().some(e => e.id === id);
    if (!s.sdk.getState()?.bank.isOpen) await walk(store.bankSpot!, 4);
    // Live HaggisNew came here with the dragon dagger in its hand: no cast, and 14,400 coins missing for the laws.
    if (o.alch && !s.sdk.getState()?.bank.isOpen) {
        for (const id of wornSpareGear(s.sdk.getEquipment().map(e => e.id), gearView(s, new Map()))) {
            const item = s.sdk.getEquipment().find(e => e.id === id);
            if (item && s.sdk.getInventory().length < 28) await s.bot.unequipItem(item);
        }
    }
    if (!(await ensureBankOpen(s, { requireObservation: true, stop: over })).ok || over()) throw Error('Guild runes bank unavailable');
    await depositPack(s, i => i.id === COINS);
    const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
    const own = (id: number) => countById(rows, id) + held(id);
    const staffId = SELF_FUND_FIRE_STAVES.find(id => worn(id) || own(id) > 0);
    const plan = o.alch && staffId !== undefined ? guildAlchPlan(own, spareGear(gearView(s, spareGearCounts(own)))) : [];
    const take = [{ id: COINS, amount: countById(rows, COINS) },
        ...(plan.length ? [{ id: NATURE_RUNE, amount: Math.min(countById(rows, NATURE_RUNE), sumCounts(plan)) }] : []),
        ...(plan.length && staffId !== undefined && !worn(staffId) ? [{ id: staffId, amount: 1 }] : [])].filter(n => n.amount > 0);
    const banked = guildBankAfter(rows, take), at = s.sdk.getState()!.player!;
    const order = guildOrderFrom(o, { x: at.worldX, z: at.worldZ }, store.bankSpot!);
    if (take.length && !(await withdrawFastOrBot(s, take)).ok) throw Error('Guild runes withdrawal short');
    const notes = plan.map(i => ({ id: i.id, amount: i.count }));
    if (notes.length && !(await withdrawManyFast(s, notes, { asNote: true })).ok) throw Error('Guild runes note withdrawal short');
    await walkFromBank(s, () => walk(store.npcSpot!, 3));
    const buy = (id: number, want: number) => buyGuildRune(s, id, want, o.keepCoins);
    const open = async () => (await s.bot.openShop(store.npc)).success;
    let casts = 0, natures = 0;
    const left = plan.map(i => ({ ...i }));
    if (left.length && staffId !== undefined) {
        if (!worn(staffId)) await s.bot.equipItem(s.sdk.getInventory().find(i => i.id === staffId)!);
        await waitUntil(s, () => worn(staffId!), { timeoutTicks: 5 });
    }
    while (left.length && staffId !== undefined && worn(staffId) && !over()) {
        const want = sumCounts(left) - held(NATURE_RUNE);
        if (!held(NATURE_RUNE)) {
            if (!await open()) break;
            let got = 0;
            // A cast pays back more than its rune, so the kept coins can pay for it.
            try { got = await buyGuildRune(s, NATURE_RUNE, want); } finally { await s.bot.closeShop(); }
            if (got < 1) break;
            natures += got;
        }
        const item = left[0]!;
        const recipe = heldAlchRecipe(itemMagicRecipe('high-alch', objPack().get(item.id)!), s.sdk.getInventory());
        const count = Math.min(held(NATURE_RUNE), item.count, held(item.id) + held(certId(item.id)));
        const r = count > 0 ? await runItemMagic(s, recipe, { count, cap: 1_500, stop: over }) : { casts: 0 };
        casts += r.casts;
        item.count -= r.casts;
        if (item.count <= 0) left.shift();
        else if (r.casts < 1) break;
    }
    const chaos = fightOrder(o) ? fightChaos(o, own(DEATH_RUNE)) : 0;
    const lines = guildRunesShort(id => banked(id) + held(id), chaos ? { ...order, held: { ...order.held, 562: chaos } } : order);
    const bought: Record<number, number> = {}, spentFrom = held(COINS);
    let missing: number | null = null;
    if (lines.length && !over() && await open()) {
        try {
            for (const l of lines) bought[l.id] = await buy(l.id, l.short);
            const rows = s.sdk.getState()?.shop.shopItems ?? [];
            missing = guildMissingCoins(lines.map(l => ({ ...l, got: bought[l.id] ?? 0 })), id => rows.find(i => i.id === id)?.count ?? 0, held(COINS), o.keepCoins, 2 * GUILD_TRAVEL_LAWS, o.spareLaws, id => chaos > 0 && o.needAll === true && id in GUILD_REFILL);
        } finally { await s.bot.closeShop(); }
    }
    const endCoins = held(COINS);
    // Bank it all at the Yanille bank, on the way out: the next steps decide on the bank counts. The carried runes come out again.
    if (!over()) {
        for (const w of s.sdk.getEquipment().filter(e => e.id === staffId)) await s.bot.unequipItem(w);
        await walk(store.bankSpot!, 4);
        if (!(await ensureBankOpen(s, { requireObservation: true, stop: over })).ok) throw Error('Guild runes bank unavailable after the visit');
        try {
            await depositPack(s, () => false);
            const rows = s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [];
            const carry = Object.entries(o.carry ?? {}).map(([id, n]) => ({ id: Number(id), amount: Math.min(n, countById(rows, Number(id))) })).filter(c => c.amount > 0);
            if (carry.length && !(await withdrawManyFast(s, carry)).ok) console.log(`GUILD_RUNES_CARRY_SHORT ${JSON.stringify(carry)}`);
        } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    }
    const r = { ok: !over(), casts, natures, bought: lines.map(l => ({ id: l.id, short: l.short, got: bought[l.id] ?? 0 })), coins: endCoins, runeCoins: spentFrom - endCoins, ticks: s.tick() - start, ...(missing === null ? {} : { missing }), ...(chaos ? { chaos } : {}) };
    console.log('GUILD_RUNES ' + JSON.stringify(r));
    return r;
}

export async function runGuildRunesCli(account: string | undefined, env: Readonly<Record<string, string | undefined>>) {
    if (!account) throw Error('Usage: bun scripts/route/guild-runes.ts <account> [ALCH=1] [LAWS=<count>] [WATER_STAFF=1] [RUNES_HELD=<id>:<count>,...] [CARRY=<id>:<count>,...] [KEEP_COINS=<count>] [NEED_ALL=1 [LAW_SPARE=<count>]]');
    const order = guildRunesOrder(env), holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Guild runes owner stop before login');
    const s = await openBot(account);
    let detail: string, ok = false;
    try {
        const r = await runGuildRunes(s, order, () => isStopFilePresent(account, holds));
        const missing = order.needAll && 'missing' in r ? r.missing : undefined;
        // The shelf refills while the account is logged out. After the last look the row goes on with what it has.
        const key = `${account.toLowerCase()}:fight-runes`, short = 'missing' in r && r.missing ? null : fightRunesShort(order, r.bought, 'chaos' in r ? r.chaos ?? 0 : 0);
        const wait = short && shelfWaitText(key, short);
        if (!short && !missing) clearShelfWaits(key);
        ok = r.ok && !missing && !wait;
        // plan-row-live.ts coinRepairStep reads the coins from this text.
        detail = JSON.stringify(r) + (missing ? ` missing 995:${missing}` : '') + (wait ? ` ${wait}` : '');
    } catch (e) { detail = String(e); }
    return await finish([s], ok, 'guild-runes ' + detail);
}
