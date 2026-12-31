// Strict Family Crest preparation: acquires and banks cooked shrimps (315), cooked bass (365),
// and 2x perfect gold bars (2365) from Witchaven Dungeon for sweep('crest', 'Family Crest').
// Usage: bun scripts/route/crest-prep.ts <account>
import { gameTextWatch } from '../../packages/core/src/game-messages';
import { isMeal, mealIds } from '../../packages/core/src/meals';
import type { Session } from '../../packages/core/src/inprocess';
import { isLocalServer } from '../../packages/core/src/localserver';
import { isShopItemDrained, shelfClock } from '../../packages/core/src/shop-memory';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    coinsMissing,
    fromBank,
    depositAllExcept,
    openBankChecked,
    withdrawIdsChecked,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { openQuest } from '../generated/quest-lib';
import { LEGENDS_GEM_PAIRS } from '../../packages/workers/src/quest/legends-helpers';
import { castable, isArdougneTeleportUnlocked } from '../../packages/workers/src/quest/teleport-runes';
import { staffMetRunes, staffWieldable } from '../../packages/workers/src/quest/cast-staff';
import { questFlags } from '../../packages/core/src/quest-status';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { CREST_JEWELLERY, crestJewelleryMade, crestJournalStage } from '../../packages/workers/src/quest/resume';
import { siteToken } from '../../packages/core/src/site-census';
import { waitOfflineText } from '../../packages/core/src/wait-offline';
import { ARDOUGNE_GEM_MERCHANT, ARDOUGNE_GEM_MERCHANT_NPC, ardougneRubyGone, lastArdougneRubyOpen } from '../../packages/workers/src/bank-artisan/amulet-trip';
import { XP_RATE } from '../../packages/core/src/content-facts';
import { componentId } from '../../packages/core/src/logout';
import { castUntilLanded } from '../../packages/core/src/teleport-cast';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { KNIFE, NORMAL_LOGS, findKnifeResetLog, knifeCut } from '../../packages/workers/src/gather/knife-reset';
import { mineItem, runMiningSession } from '../../packages/workers/src/gather/mining';
import {
    SNIPE_LEAD_TICKS,
    SNIPE_ONLINE_MAX_TICKS,
    nextSnipe,
    sendPrime,
    readRuniteSpot,
    respawnBound,
    rockSpotter,
    SHILO_GEM_SPOT_ROCKS,
    shiloGemUp,
    writeRuniteSpot,
    type RuniteSpot,
} from '../../packages/workers/src/gather/runite-spot';
import { SPOT_SITES, spotSitePath } from '../../packages/core/src/spot-hold';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';

export const CREST_PREP_ITEMS = {
    coins: 995,
    smallNet: 303,
    bigNet: 305,
    rawShrimp: 317,
    shrimp: 315,
    rawBass: 363,
    bass: 365,
    rawTuna: 359,
    tuna: 361,
    rawSwordfish: 371,
    swordfish: 373,
    harpoon: 311,
    perfectOre: 446,
    perfectBar: 2365,
    uncutRuby: 1619,
    ruby: 1603,
    chisel: 1755,
    antipoison3: 175,
    ringMould: 1592,
    neckMould: 1597,
    law: 563,
    air: 556,
    water: 555,
    earth: 557,
    fire: 554,
    death: 560,
} as const;

const CREST_ANTI_IDS = [2446, 175, 177, 179] as const;

const PICKS = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const JUNK_NET_DROPS = new Set([321, 353, 341, 401, 405, 407, 1059, 1061, 685]);
/** What a full pack drops at a shop of the prep. The knife rotation of the ruby rocks still needs its logs. */
export const crestShopJunk = (rubiesAhead: boolean): ReadonlySet<number> =>
    rubiesAhead ? JUNK_NET_DROPS : new Set([...JUNK_NET_DROPS, NORMAL_LOGS]);
const SHILO_GEM_JUNK = new Set([1625, 1627, 1629, 1623, 1621, 1617]);

// The Shilo gems the ruby search drops: every SHILO_GEM_JUNK gem but, while Legends Quest is not complete, one of each
// gem that Legends cuts and that the bank holds neither cut nor uncut, leaving a slot to mine the ruby. The final
// bank pass banks the kept gems, and Legends' Shilo bank pass cuts them before it mines more (legends-prep.ts).
export function shiloGemDrops<T extends { id: number }>(pack: readonly T[], banked: (id: number) => number, legendsDone: boolean): T[] {
    const kept = new Set<number>();
    const drops = pack.filter(it => {
        if (!SHILO_GEM_JUNK.has(it.id)) return false;
        const pair = LEGENDS_GEM_PAIRS.find(([, uncut]) => uncut === it.id);
        if (legendsDone || !pair || kept.has(it.id) || banked(pair[0]) + banked(pair[1]) > 0) return true;
        kept.add(it.id);
        return false;
    });
    if (pack.length >= 28 && !drops.length && !pack.some(it => it.id === CREST_PREP_ITEMS.uncutRuby || it.id === CREST_PREP_ITEMS.ruby)) {
        const spare = pack.find(it => JUNK_NET_DROPS.has(it.id)) ?? pack.find(it => kept.has(it.id));
        if (spare) drops.push(spare);
    }
    return drops;
}

const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 } as const;
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const FALADOR_GENERAL_STORE = { x: 2956, z: 3387, level: 0 } as const;
const ARDY_NORTH_BANK = { x: 2616, z: 3333, level: 0 } as const;
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 } as const;
const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 } as const;
const ARDY_FURNACE = { x: 2601, z: 3310, level: 0 } as const;
const DOMMIK_CRAFTING = { x: 3322, z: 3193, level: 0 } as const;
const BRIMHAVEN_ALFONSE = { x: 2793, z: 3188, level: 0 } as const;
const BRIMHAVEN_HAJEDY = { x: 2779, z: 3211, level: 0 } as const;
const SHILO_VIGROY = { x: 2834, z: 2954, level: 0 } as const;
const SHILO_GEM_ROCKS = { x: 2823, z: 3001, level: 0 } as const;
const SHILO_BANK = { x: 2852, z: 2955, level: 0 } as const;
const YANILLE_MAGIC_DOOR = { x: 2584, z: 3087, level: 0 } as const;

export type CrestPrepHandle = QuestPrepHandle & {
    teleport?: (label: string, comp: string, x: number, z: number) => Promise<void>;
    canCast?: (comp: string) => boolean;
};

export const CREST_COIN_SELLABLES = [
    { id: 1115, reserve: 2 }, // Iron platebody (keep 2 for downstream magic splash)
    { id: 847, reserve: 1 },  // Willow longbow
    { id: 58, reserve: 0 },   // Willow longbow (u)
] as const;

export interface CrestCoinBudgetInput {
    haveShrimp: boolean;
    haveBass: boolean;
    haveTuna: boolean;
    haveSwordfish: boolean;
    haveAnti: number;
    buyFishAtAlfonse: boolean;
    needGuildRunes: boolean;
    needLaw: number;
    needDeath: number;
    needElemental: number;
    needMineRuby?: boolean;
}

// Karamja shop prices on the server (shop.rs2 calc_shop_value: item cost x the keeper's sell multiplier at base stock,
// plus the keeper's delta for each item under base). Jiminua (karamja.npc, 1500, delta 20) sells Antipoison(3) (cost 288)
// at 432, then 437, and the last one at 483. Alfonse (brimhaven.npc, 1300) sells tuna (cost 100) at 130 and swordfish (cost 200) at 260. Route chain
// 50059665101 seeds 8 and 9 budgeted 200 an antipoison and 100 for both fish, and Jiminua refused the antipoison:
// "You don't have enough coins."
export const CREST_KARAMJA_PRICES = { ship: 30, antipoison: 440, antipoisonLast: 483, tuna: 130, swordfish: 260 } as const;

// Minimum law runes kept in bank+pack after prep teleports so lundail-laws.ts (CREST_BIOHAZARD_LAWS=10) does not run unnecessarily.
export const CREST_PREP_KEEP_LAWS = 10;

export interface CrestPrepTelePlan {
    withdraw: Array<{ id: number; amount: number }>;
    planned: { varrock: boolean; lumbridge: boolean; camelot: boolean; ardyToWitchaven: boolean; ardyOutWitchaven: boolean; watchtowerToGuild: boolean };
}

export interface CrestGuildRuneTargets {
    law: number;
    air: number;
    water: number;
    earth: number;
    fire: number;
    death: number;
}

/**
 * Computes Magic Guild rune buy targets that preserve quest_crest / lundail-laws bank minimums (100 Air, 80 Fire,
 * 10 Law, 12 Water, 16 Earth, 24 Death) AFTER spending planned Camelot (5 Air) and Varrock/Lumbridge exit (3 Air,
 * 1 Fire) teleport runes — preventing lundail-laws from making a 351t Wilderness detour for 3 Air runes.
 */
export function crestPrepMagicGuildRuneTargets(opts: {
    needCatherby: boolean;
    wantVarrockExit: boolean;
}): CrestGuildRuneTargets {
    const teleAir = (opts.needCatherby ? 5 : 0) + 3;
    return {
        law: 10,
        air: 100 + teleAir + 2,
        water: 12,
        earth: 16,
        fire: 80 + (opts.wantVarrockExit ? 1 : 0),
        death: 24,
    };
}

/** The fire runes that start a Magic Guild trip when the account holds fewer: 80 for the Varrock Teleports and the fire
 *  blasts, or the 1 of the prep's own Varrock Teleport when an owned staff casts the rest (cast-staff.ts). */
export function crestFireFloor(owned: (id: number) => number, canWield: (id: number) => boolean = () => true): number {
    return staffMetRunes('crest', new Map([[CREST_PREP_ITEMS.fire, 80]]), owned, canWield).has(CREST_PREP_ITEMS.fire) ? 1 : 80;
}

/** Plans teleport rune withdrawals for crest-prep (Camelot to Catherby, Ardougne into/out of Witchaven, Watchtower to Yanille Magic Guild, Varrock to East Bank or Lumbridge fallback). */
export function crestPrepTeleRunes(input: {
    bank: Readonly<Record<number, number>>;
    inv: Readonly<Record<number, number>>;
    magicLevel: number;
    ardougneUnlocked: boolean;
    watchtowerUnlocked?: boolean;
    needCatherby: boolean;
    needBars: boolean;
    needGuildRunes?: boolean;
    farFromCatherby: boolean;
    keepBankLaws?: number;
    willBuyFire?: boolean;
}): CrestPrepTelePlan {
    const keepLaws = input.keepBankLaws ?? CREST_PREP_KEEP_LAWS;
    const have = (id: number) => (input.inv[id] ?? 0) + (input.bank[id] ?? 0);
    const haveLaw = have(CREST_PREP_ITEMS.law);
    const haveAir = have(CREST_PREP_ITEMS.air);
    const haveWater = have(CREST_PREP_ITEMS.water);
    const haveEarth = have(CREST_PREP_ITEMS.earth);
    const haveFire = have(CREST_PREP_ITEMS.fire);
    // Preserve CREST_PREP_KEEP_LAWS when already above threshold so we never trigger an extra Lundail trip.
    const lawBudget = haveLaw >= keepLaws ? Math.max(1, haveLaw - keepLaws) : haveLaw;
    let wantLaw = 0, wantAir = 0, wantWater = 0, wantEarth = 0, wantFire = 0;
    const planned = { varrock: false, lumbridge: false, camelot: false, ardyToWitchaven: false, ardyOutWitchaven: false, watchtowerToGuild: false };

    if (input.magicLevel >= 25 && haveLaw >= 1 && haveAir >= 3 && (haveFire >= 1 || input.willBuyFire)) {
        planned.varrock = true;
        wantLaw += 1; wantAir += 3;
        // An owned rune comes along also when the store sells more: the buy adds to that stack and needs no free slot.
        // With no fire rune the way back is Lumbridge Teleport and the walk to the Al Kharid bank.
        if (haveFire >= 1) wantFire += 1;
    } else if (input.magicLevel >= 31 && haveLaw >= 1 && haveAir >= 3 && haveEarth >= 1) {
        planned.lumbridge = true;
        wantLaw += 1; wantAir += 3; wantEarth += 1;
    }
    if (input.needCatherby && input.farFromCatherby && input.magicLevel >= 45 && wantLaw + 1 <= lawBudget && wantAir + 5 <= haveAir) {
        planned.camelot = true;
        wantLaw += 1; wantAir += 5;
    }
    if (input.needBars && input.ardougneUnlocked && input.magicLevel >= 51 && wantLaw + 2 <= lawBudget && wantWater + 2 <= haveWater) {
        planned.ardyOutWitchaven = true;
        wantLaw += 2; wantWater += 2;
    }
    if (input.needBars && input.needCatherby && input.ardougneUnlocked && input.magicLevel >= 51 && wantLaw + 2 <= lawBudget && wantWater + 2 <= haveWater) {
        planned.ardyToWitchaven = true;
        wantLaw += 2; wantWater += 2;
    }
    if (input.needGuildRunes && input.watchtowerUnlocked && input.magicLevel >= 58 && wantLaw + 2 <= lawBudget && wantEarth + 2 <= haveEarth) {
        planned.watchtowerToGuild = true;
        wantLaw += 2; wantEarth += 2;
    }

    const withdraw: Array<{ id: number; amount: number }> = [];
    for (const [id, want] of [
        [CREST_PREP_ITEMS.law, wantLaw],
        [CREST_PREP_ITEMS.air, wantAir],
        [CREST_PREP_ITEMS.water, wantWater],
        [CREST_PREP_ITEMS.earth, wantEarth],
        [CREST_PREP_ITEMS.fire, wantFire],
    ] as const) {
        if (want <= 0) continue;
        const needInv = Math.max(0, want - (input.inv[id] ?? 0));
        if (needInv > 0 && (input.bank[id] ?? 0) >= needInv) withdraw.push({ id, amount: needInv });
    }
    return { withdraw, planned };
}

/** Whether crest-prep should cast Watchtower Teleport (2 Law + 2 Earth, Magic 58) before walking to Yanille Magic Guild. */
export function shouldCrestPrepWatchtowerTele(o: {
    planned: boolean;
    pos: { worldX: number; worldZ: number; level: number } | undefined | null;
    magicLevel: number;
    invLaws: number;
    invEarths: number;
}): boolean {
    if (!o.planned || !o.pos || o.pos.level !== 0 || o.magicLevel < 58) return false;
    if (o.invLaws < 2 || o.invEarths < 2) return false;
    return Math.max(Math.abs(o.pos.worldX - YANILLE_MAGIC_DOOR.x), Math.abs(o.pos.worldZ - YANILLE_MAGIC_DOOR.z)) > 120;
}

/** Computes coins required across Harry, Brimhaven ship/Alfonse/Jiminua, Magic Guild runes, Shilo carts, and quest-crest tolls. */
export function planCrestCoinBudget(input: CrestCoinBudgetInput): number {
    const harry = (input.haveShrimp ? 0 : 10) + (input.haveBass ? 0 : 25) + (!input.buyFishAtAlfonse && (!input.haveTuna || !input.haveSwordfish) ? 10 : 0);
    const p = CREST_KARAMJA_PRICES;
    const alfonse = input.buyFishAtAlfonse ? (input.haveTuna ? 0 : p.tuna) + (input.haveSwordfish ? 0 : p.swordfish) : 0;
    const karamja = input.haveAnti < 2 ? p.ship + (2 - input.haveAnti) * p.antipoison + alfonse : 0;
    const guild = input.needGuildRunes ? input.needLaw * 300 + input.needDeath * 220 + input.needElemental * 8 : 0;
    const shilo = input.needMineRuby ? 400 : 0;
    return Math.max(500, harry + karamja + guild + shilo + 350);
}

async function closeAnyDialog(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 6 && q.dialogOpen(); i++) {
        await q.s.direct({ type: 'closeModal', reason: 'crest-prep close dialog' });
        await q.waitTicks(1);
    }
}

async function topUpCoinsAtFaladorStore(
    q: CrestPrepHandle,
    targetCoins: number,
    entryBank: { x: number; z: number; level: number } | undefined,
    bank: Record<number, number>,
): Promise<Record<number, number>> {
    const sellBank = entryBank ?? FALADOR_WEST_BANK;
    let curBank = bank;
    for (let trip = 0; trip < 4 && q.cnt(CREST_PREP_ITEMS.coins) + (curBank[CREST_PREP_ITEMS.coins] ?? 0) < targetCoins; trip++) {
        const freeSlots = Math.max(0, 27 - q.inv().filter((i: any) => i.id !== CREST_PREP_ITEMS.coins).length);
        const toSell: Array<{ id: number; amount: number }> = [];
        let slots = freeSlots;
        for (const spec of CREST_COIN_SELLABLES) {
            if (slots <= 0) break;
            const avail = Math.max(0, (curBank[spec.id] ?? 0) - spec.reserve);
            const take = Math.min(slots, avail);
            if (take > 0) {
                toSell.push({ id: spec.id, amount: take });
                slots -= take;
            }
        }
        if (!toSell.length) break;
        await withdrawIdsChecked(q, toSell);
        await fromBank(q, () => q.travel('to falador general store', { x: FALADOR_GENERAL_STORE.x, z: FALADOR_GENERAL_STORE.z, tol: 2 }));
        for (let attempt = 0; attempt < 4 && !q.st()?.shop?.isOpen; attempt++) {
            await q.guard('open falador general store');
            await q.s.bot.openShop(/^shop\s*(?:keeper|assistant)$/i).catch(() => undefined);
            await q.waitUntil(() => Boolean(q.st()?.shop?.isOpen), 8);
        }
        if (!q.st()?.shop?.isOpen) await q.fail('crest-prep failed opening Falador General Store');
        for (const { id } of toSell) {
            const count = q.cnt(id);
            const item = q.inv().find((i: any) => i.id === id);
            if (item && count > 0) {
                const pat = new RegExp(`^${String(item.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
                await q.s.bot.sellToShop(pat, count).catch(() => undefined);
                await q.waitTicks(1);
            }
        }
        if (q.st()?.shop?.isOpen) {
            await q.s.bot.closeShop();
            await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
        }

        curBank = await openBankChecked(q, 'crest-prep bank after coin sale', sellBank);
        await depositAllExcept(q, new Set([CREST_PREP_ITEMS.coins]));
        curBank = bankCounts(q.s);
        console.log(`CREST_PREP_COINS_TOPUP ${JSON.stringify({ trip: trip + 1, held: q.cnt(CREST_PREP_ITEMS.coins), bank: curBank[CREST_PREP_ITEMS.coins] ?? 0, target: targetCoins })}`);
    }
    return curBank;
}

async function enterYanilleMagicGuild(q: QuestPrepHandle): Promise<void> {
    const inGuild = () => (q.pos()?.worldX ?? 0) >= 2585 && (q.pos()?.worldX ?? 0) <= 2596 && (q.pos()?.worldZ ?? 0) >= 3082 && (q.pos()?.worldZ ?? 0) <= 3093;
    // An upper floor elsewhere (the Gnome Stronghold bank is on level 1) is not the guild's store floor.
    if (q.lvl() !== 0 && !(q.lvl() === 1 && inGuild())) {
        await q.travel('to magic guild door', { x: YANILLE_MAGIC_DOOR.x, z: YANILLE_MAGIC_DOOR.z, level: 0, tol: 0 });
    }
    if (q.lvl() === 0) {
        const inside0 = inGuild();
        if (!inside0) {
            await q.travel('to magic guild door', { x: YANILLE_MAGIC_DOOR.x, z: YANILLE_MAGIC_DOOR.z, tol: 0 });
            for (let i = 0; i < 6 && (q.pos()?.worldX ?? 0) < 2585; i++) {
                await q.guard('magic guild door');
                const door = q.findLoc((l: any) => (l.id === 1600 || l.id === 1601 || /magic/i.test(l.name ?? '') || /door/i.test(l.name ?? '')) && l.x === 2584 && Math.abs(l.z - 3087) <= 1);
                if (door) await q.opLoc(door, q.opIndex(door, /open/i) || 1);
                await q.waitUntil(() => (q.pos()?.worldX ?? 0) >= 2585, 8);
            }
            if ((q.pos()?.worldX ?? 0) < 2585) await q.fail('crest-prep magic guild entry failed');
        }
        await q.walk('to magic guild stairs', [{ x: 2590, z: 3089, tol: 1 }]);
        for (let i = 0; i < 6 && q.lvl() === 0; i++) {
            await q.guard('magic guild stairs up');
            const stair = q.findLoc((l: any) => (l.id === 1722 || /stair/i.test(l.name ?? '')) && l.distance <= 6) ?? { id: 1722, x: 2590, z: 3089 };
            await q.opLoc(stair, q.opIndex(stair, /climb-up/i) || 1);
            await q.waitUntil(() => q.lvl() === 1, 8);
        }
        if (q.lvl() !== 1) await q.fail('crest-prep magic guild stairs up failed');
    }
    await q.walk('to magic store owner', [{ x: 2595, z: 3087, tol: 2 }]);
}

async function dropJunk(q: QuestPrepHandle): Promise<void> {
    if (q.inv().length < 23) return;
    for (const it of q.inv()) {
        if (!JUNK_NET_DROPS.has(it.id)) continue;
        await q.s.bot.dropItem(it as any).catch(() => undefined);
        await q.waitTicks(1);
    }
}

async function fishAtSpot(
    q: QuestPrepHandle,
    rawId: number,
    wantCount: number,
    spotOp: RegExp,
    pairOp: RegExp,
    spotCoord: { x: number; z: number },
): Promise<void> {
    if (q.cnt(rawId) >= wantCount) return;
    if (q.cheb(spotCoord.x, spotCoord.z) > 12) {
        await q.travel(`to spot ${rawId}`, { x: spotCoord.x, z: spotCoord.z, tol: 4 });
    }
    const beachSpots = [spotCoord, { x: 2847, z: 3429 }, { x: 2855, z: 3424 }, { x: 2837, z: 3431 }];
    let searchIdx = 0;
    const deadline = q.s.tick() + 600;
    let lastCastTick = -999;
    let lastXp = q.xp('Fishing');
    while (q.cnt(rawId) < wantCount && q.s.tick() < deadline) {
        await q.guard(`fish ${rawId}`);
        await closeAnyDialog(q);
        await dropJunk(q);
        const curXp = q.xp('Fishing');
        if (curXp > lastXp) {
            lastXp = curXp;
            lastCastTick = q.s.tick();
        }
        const spot = (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) =>
                /fishing spot/i.test(n.name ?? '') &&
                (n.optionsWithIndex ?? []).some((o: any) => spotOp.test(o.text)) &&
                (n.optionsWithIndex ?? []).some((o: any) => pairOp.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!spot) {
            const nextSpot = beachSpots[++searchIdx % beachSpots.length]!;
            await q.walk(`find spot ${rawId}`, [{ x: nextSpot.x, z: nextSpot.z, tol: 2 }]);
            await q.waitTicks(1);
            continue;
        }
        const anim = q.st()?.player?.anim ?? -1;
        if (anim > 0 && spot.distance <= 2 && q.s.tick() - lastCastTick < 24) {
            await q.waitTicks(2);
            continue;
        }
        const op = (spot.optionsWithIndex ?? []).find((o: any) => spotOp.test(o.text))?.opIndex ?? 1;
        lastCastTick = q.s.tick();
        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: `crest-prep fish ${rawId}` });
        await q.waitUntil(() => q.cnt(rawId) >= wantCount || q.xp('Fishing') > curXp || q.dialogOpen(), 16);
    }
    if (q.cnt(rawId) < wantCount) await q.fail(`crest-prep failed to catch raw ${rawId}`);
}

async function fishHarpoonCatherby(q: QuestPrepHandle, needTuna: boolean, needSwordfish: boolean): Promise<void> {
    const done = () =>
        (!needTuna || q.cnt(CREST_PREP_ITEMS.rawTuna) + q.cnt(CREST_PREP_ITEMS.tuna) >= 1) &&
        (!needSwordfish || q.cnt(CREST_PREP_ITEMS.rawSwordfish) + q.cnt(CREST_PREP_ITEMS.swordfish) >= 1);
    if (done()) return;
    await q.travel('to harpoon spot', { x: 2845, z: 3431, tol: 4 });
    const deadline = q.s.tick() + 600;
    let lastCastTick = -999;
    let lastXp = q.xp('Fishing');
    while (!done() && q.s.tick() < deadline) {
        await q.guard('fish harpoon');
        await closeAnyDialog(q);
        await dropJunk(q);
        const curXp = q.xp('Fishing');
        if (curXp > lastXp) {
            lastXp = curXp;
            lastCastTick = q.s.tick();
        }
        const anim = q.st()?.player?.anim ?? -1;
        if (anim > 0 && q.s.tick() - lastCastTick < 24) {
            await q.waitTicks(2);
            continue;
        }
        const spot = (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) =>
                /fishing spot/i.test(n.name ?? '') &&
                (n.optionsWithIndex ?? []).some((o: any) => /^harpoon$/i.test(o.text)) &&
                (n.optionsWithIndex ?? []).some((o: any) => /^cage$/i.test(o.text)),
            )
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        if (!spot) {
            await q.waitTicks(2);
            continue;
        }
        const op = (spot.optionsWithIndex ?? []).find((o: any) => /^harpoon$/i.test(o.text))?.opIndex ?? 2;
        lastCastTick = q.s.tick();
        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: op, reason: 'crest-prep harpoon' });
        await q.waitUntil(() => done() || q.xp('Fishing') > curXp || q.dialogOpen(), 16);
    }
    if (!done()) await q.fail('crest-prep failed to harpoon tuna/swordfish');
}

async function cookAtCatherby(q: QuestPrepHandle, pairs: ReadonlyArray<{ rawId: number; cookedId: number }>): Promise<void> {
    const todo = pairs.filter((p) => q.cnt(p.rawId) > 0 && q.cnt(p.cookedId) < 1);
    if (!todo.length) return;
    if (q.cheb(2818, 3443) > 8) {
        await q.travel('to catherby range door', { x: 2816, z: 3437, tol: 1 });
        const door = q.findLoc((l: any) => /door/i.test(l.name ?? '') && l.x === 2816 && l.z === 3438);
        if (door && (door.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text))) {
            await q.opLoc(door, q.opIndex(door, /^open$/i));
            await q.waitTicks(2);
        }
        await q.walk('to catherby range', [{ x: 2818, z: 3443, tol: 1 }]);
    }
    const range = () => q.findLoc((l: any) => /^range$/i.test(l.name ?? '') && l.distance <= 6);
    for (const { rawId, cookedId } of todo) {
        while (q.cnt(rawId) > 0 && q.cnt(cookedId) < 1) {
            await q.guard(`cook ${rawId}`);
            await closeAnyDialog(q);
            const before = q.cnt(rawId);
            const r = range();
            if (!r) {
                await q.waitTicks(2);
                continue;
            }
            await q.useOnLoc(rawId, r);
            await q.waitUntil(() => q.cnt(rawId) < before, 10);
        }
    }
}

async function pullLeverMsg(q: QuestPrepHandle, label: string, lx: number, lz: number, expectMsg: RegExp): Promise<void> {
    await q.walk(`to ${label}`, [{ x: lx, z: lz, tol: 1 }]);
    const matched = gameTextWatch(() => q.st()?.gameMessages, expectMsg);
    for (let i = 0; i < 6 && !matched(); i++) {
        await q.guard(label);
        const l = q.findLoc((k: any) => k.x === lx && k.z === lz && /lever/i.test(k.name ?? '')) ?? { id: 2421, x: lx, z: lz };
        await q.opLoc(l, 1);
        await q.waitUntil(matched, 10);
    }
    if (!matched()) await q.fail(`crest-prep ${label} lever failed`);
}

/** False: the levers lock the door. */
async function tryWitchavenDoor(q: QuestPrepHandle, label: string, dx: number, dz: number, sx: number, sz: number, passed: () => boolean): Promise<boolean> {
    if (passed()) return true;
    await q.walk(`to ${label}`, [{ x: sx, z: sz, tol: 0 }]);
    const locked = gameTextWatch(() => q.st()?.gameMessages, /door is locked/i);
    for (let i = 0; i < 6 && !passed() && !locked(); i++) {
        await q.guard(label);
        const d = q.findLoc((k: any) => k.x === dx && k.z === dz && /door/i.test(k.name ?? '')) ?? { id: 2429, x: dx, z: dz };
        await q.opLoc(d, 1);
        await q.waitUntil(() => passed() || locked(), 10);
    }
    if (!passed() && !locked()) await q.fail(`crest-prep ${label} door failed`);
    return passed();
}

async function passWitchavenDoor(...args: Parameters<typeof tryWitchavenDoor>): Promise<void> {
    if (!await tryWitchavenDoor(...args)) await args[0].fail(`crest-prep ${args[1]} door failed: locked`);
}

const cave = (q: QuestPrepHandle) => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0 });
/** The room of the perfect gold rocks, east of the door at 2727,9690. */
const inGoldRoom = (q: QuestPrepHandle): boolean => { const p = cave(q); return p.x >= 2728 && p.x <= 2752 && p.z >= 9676 && p.z <= 9704; };

/** Sets the three levers and goes into the gold room. The server keeps the levers over a logout, so each state can be the first. */
export async function openGoldRoom(q: QuestPrepHandle): Promise<void> {
    await pullLeverMsg(q, 'leverg UP', 2722, 9710, /now up/i);
    // With the north lever up this door is locked only when the south lever is up from an earlier run.
    if (await tryWitchavenDoor(q, 'door g2h1 in', 2722, 9671, 2722, 9672, () => cave(q).z <= 9671)) {
        await pullLeverMsg(q, 'leverh UP', 2724, 9669, /now up/i);
        await passWitchavenDoor(q, 'door h2 out', 2719, 9671, 2719, 9671, () => cave(q).z >= 9672);
    }
    await pullLeverMsg(q, 'leverg DOWN', 2722, 9710, /now down/i);
    await passWitchavenDoor(q, 'door h2g1 in', 2723, 9711, 2723, 9710, () => cave(q).z >= 9711);
    await pullLeverMsg(q, 'leveri UP', 2722, 9718, /now up/i);
    await passWitchavenDoor(q, 'door h2g1 out', 2723, 9711, 2723, 9711, () => cave(q).z <= 9710);
    await pullLeverMsg(q, 'leverg UP 2', 2722, 9710, /now up/i);
    await passWitchavenDoor(q, 'door h2 in', 2719, 9671, 2719, 9672, () => cave(q).z <= 9671);
    await pullLeverMsg(q, 'leverh DOWN', 2724, 9669, /now down/i);
    await passWitchavenDoor(q, 'door g2h1 out', 2722, 9671, 2722, 9671, () => cave(q).z >= 9672);
    await passWitchavenDoor(q, 'door i2h1 in', 2727, 9690, 2727, 9690, () => cave(q).x >= 2728);
}

/** Leaves the rooms that the levers lock. The route service knows no way out of them, and a login can be in one. */
export async function leaveGoldRooms(q: QuestPrepHandle): Promise<void> {
    const { x, z } = cave(q);
    if (inGoldRoom(q)) await passWitchavenDoor(q, 'door i2h1 out', 2727, 9690, 2728, 9690, () => cave(q).x <= 2727);
    else if (x >= 2712 && x <= 2732 && z >= 9711 && z <= 9724) await passWitchavenDoor(q, 'door h2g1 out', 2723, 9711, 2723, 9711, () => cave(q).z <= 9710);
    else if (x >= 2712 && x <= 2732 && z >= 9664 && z <= 9671) {
        const out = () => cave(q).z >= 9672;
        if (!await tryWitchavenDoor(q, 'door g2h1 out', 2722, 9671, 2722, 9671, out)) await passWitchavenDoor(q, 'door h2 out', 2719, 9671, 2719, 9671, out);
    }
}

/**
 * The slots to drop so that `want` ores have room: a click on a rock with a full pack opens a window and mines nothing. A raw fish goes
 * when the pack holds its cooked fish, then the junk fish of the big net, then a meal of which the pack holds another, then the fishing gear.
 */
export function goldRoomDrops(pack: readonly { id: number; slot: number }[], want: number): number[] {
    const I = CREST_PREP_ITEMS, has = (id: number) => pack.some(i => i.id === id);
    // The harpoon gives either fish, so only these two leave spare raw ones.
    const raw = new Map<number, number>([[I.rawTuna, I.tuna], [I.rawSwordfish, I.swordfish]]);
    const gear = new Set<number>([I.smallNet, I.bigNet, I.harpoon]);
    const rank = (i: { id: number; slot: number }): number => {
        const cooked = raw.get(i.id);
        if (cooked !== undefined) return has(cooked) ? 0 : -1;
        if (JUNK_NET_DROPS.has(i.id)) return 1;
        if (isMeal(i.id)) return pack.find(x => x.id === i.id) !== i ? 2 : -1;
        return gear.has(i.id) ? 3 : -1;
    };
    return pack.map(i => ({ slot: i.slot, rank: rank(i) })).filter(i => i.rank >= 0).sort((x, y) => x.rank - y.rank)
        .slice(0, Math.max(0, want - (28 - pack.length))).map(i => i.slot);
}

async function minePerfectOre(q: QuestPrepHandle, want: number): Promise<void> {
    const drops = goldRoomDrops(q.inv() as { id: number; slot: number }[], want - q.cnt(CREST_PREP_ITEMS.perfectOre)), held = q.inv().length;
    if (drops.length) {
        await dropSlotsBurst((a) => q.s.direct(a), drops, { step: () => q.waitTicks(1), reason: 'room for the ore' });
        await q.waitUntil(() => q.inv().length <= held - drops.length, 4);
    }
    await q.walk('to perfect gold rocks', [{ x: 2737, z: 9687, tol: 2 }]);
    const deadline = q.s.tick() + 240;
    await mineItem(q.s, {
        rocks: [2099], item: CREST_PREP_ITEMS.perfectOre, product: /gold ore/i, want,
        stop: () => q.s.tick() >= deadline, guard: () => q.guard('mine perfect gold'),
    });
    if (q.cnt(CREST_PREP_ITEMS.perfectOre) < want) await q.fail(`crest-prep failed to mine ${want} perfect gold ore`);
}

async function acquirePerfectBars(
    q: CrestPrepHandle,
    needBars: number,
    teleOpts: { magicLevel: number; ardougneUnlocked: boolean },
): Promise<void> {
    if (needBars <= 0) return;
    const wantOre = needBars - q.cnt(CREST_PREP_ITEMS.perfectBar), needOre = Math.max(0, wantOre - q.cnt(CREST_PREP_ITEMS.perfectOre));
    if (needOre > 0) {
        if (
            q.teleport
            && teleOpts.ardougneUnlocked
            && q.cheb(2696, 3283) > 100
            && castable('magic:ardougne_teleport', id => q.cnt(id), [], teleOpts.magicLevel)
            && q.canCast?.('magic:ardougne_teleport')
        ) {
            await q.teleport('crest-prep ardougne teleport (witchaven)', 'magic:ardougne_teleport', 2662, 3305);
        }
        await q.travel('to witchaven ladder', { x: 2696, z: 3283, tol: 1 });
        for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
            await q.guard('witchaven ladder down');
            const l = q.findLoc((k: any) => k.id === 1754 && k.distance <= 6) ?? { id: 1754, x: 2696, z: 3282 };
            await q.opLoc(l, q.opIndex(l, /climb-down/i));
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 12);
        }
        if ((q.pos()?.worldZ ?? 0) < 9000) await q.fail('crest-prep witchaven ladder down failed');

        await openGoldRoom(q);
        await minePerfectOre(q, wantOre);

        let teleportedOut = false;
        if (
            q.teleport
            && teleOpts.ardougneUnlocked
            && castable('magic:ardougne_teleport', id => q.cnt(id), [], teleOpts.magicLevel)
            && q.canCast?.('magic:ardougne_teleport')
        ) {
            await q.teleport('crest-prep ardougne teleport (exit witchaven)', 'magic:ardougne_teleport', 2662, 3305);
            teleportedOut = (q.pos()?.worldZ ?? 9999) < 9000;
        }
        if (!teleportedOut) {
            await passWitchavenDoor(q, 'door i2h1 out', 2727, 9690, 2728, 9690, () => (q.pos()?.worldX ?? 9999) <= 2727);
            await q.walk('to witchaven exit ladder', [{ x: 2696, z: 9683, tol: 1 }]);
            for (let i = 0; i < 6 && (q.pos()?.worldZ ?? 9999) > 9000; i++) {
                await q.guard('witchaven ladder up');
                const l = q.findLoc((k: any) => k.id === 1755 && k.distance <= 6) ?? { id: 1755, x: 2696, z: 9682 };
                await q.opLoc(l, q.opIndex(l, /climb-up/i));
                await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 9000, 12);
            }
            if ((q.pos()?.worldZ ?? 9999) > 9000) await q.fail('crest-prep witchaven ladder up failed');
        }
    }

    await q.travel('to ardougne furnace', { x: ARDY_FURNACE.x, z: ARDY_FURNACE.z, tol: 2 });
    const furnace = () => q.findLoc((l: any) => /^furnace$/i.test(l.name ?? '') && l.distance <= 6);
    for (let i = 0; i < 10 && q.cnt(CREST_PREP_ITEMS.perfectOre) > 0 && q.cnt(CREST_PREP_ITEMS.perfectBar) < needBars; i++) {
        await q.guard('smelt perfect gold');
        const f = furnace();
        if (!f) {
            await q.waitTicks(2);
            continue;
        }
        const before = q.cnt(CREST_PREP_ITEMS.perfectBar);
        await q.useOnLoc(CREST_PREP_ITEMS.perfectOre, f);
        await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.perfectBar) > before, 12);
    }
    if (q.cnt(CREST_PREP_ITEMS.perfectBar) < needBars) await q.fail('crest-prep failed to smelt 2 perfect gold bars');
}

async function talkChoiceUntil(
    q: QuestPrepHandle,
    label: string,
    npcId: number,
    pats: readonly RegExp[],
    done: () => boolean,
    maxTicks = 80,
): Promise<void> {
    const deadline = q.s.tick() + maxTicks;
    let lastTalk = -99;
    while (!done() && q.s.tick() < deadline) {
        await q.guard(label);
        if (q.dialogOpen()) {
            const dlg = q.st()?.dialog;
            if (dlg && !dlg.isWaiting) {
                const opts = (dlg.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text ?? ''));
                if (opts.length) {
                    const match = pats.map((re) => opts.find((o: any) => re.test(o.text ?? ''))).find(Boolean);
                    await q.s.sdk.sendClickDialog(match ? match.index : 0);
                } else {
                    await q.s.sdk.sendClickDialog(0);
                }
            }
        } else if (q.s.tick() - lastTalk >= 6) {
            const target = (q.st()?.nearbyNpcs ?? [])
                .filter((n: any) => n.id === npcId)
                .sort((a: any, b: any) => a.distance - b.distance)[0];
            if (target) {
                lastTalk = q.s.tick();
                await q.talkTo(target);
            }
        }
        await q.waitTicks(1);
    }
    if (!done()) await q.fail(`crest-prep ${label} failed`);
}

// A mined gem rock comes back after at most 200 ticks (mine.dbrow gem_rock rock_respawnrate, which
// scale_by_playercount shortens: about 147 with 1060 players). Shilo has 7 (m44_46.jm2 loc 2111). Each gem empties its
// rock, and a gem is a ruby 5 times in 128 (gem_rock_table), so a ruby takes about 26 gems. Other players mine these
// rocks too. A watcher records when each rock goes down, in a record that outlasts the logout (rockSpotter in
// gather/runite-spot.ts). The miner waits online only for a rock due back soon. Else it logs out until just before the
// first rock is due, and logs in beside the rocks with the knife kit set to roll at once.
export const SHILO_GEM_RESPAWN_TICKS: number = SPOT_SITES['shilo-gems'].respawnTicks;
/** XP for one gem: mine.dbrow gem_rock rock_exp 650 tenths, times the server XP rate (Player.ts addXp). */
export const SHILO_GEM_XP = 65 * XP_RATE;
/** The record path, shared with the Shilo spotter (runite-spotter.ts SITE=shilo-gems); a test points it at a temporary folder. */
export const shiloGemSpot = { path: spotSitePath('shilo-gems') };
// A measured respawn stays useful while the player count holds; the spotter drops depletion times a respawn old.
const SHILO_SPOT_FRESH_MS = 3_600_000;
/** The longest online stretch without a gem in one login. A relog costs 6 ticks on each open board. */
export const SHILO_IDLE_TICKS = SNIPE_ONLINE_MAX_TICKS;

// A gem rock roll gives an uncut ruby 5 times in 128 (gem_rock_table.dbrow). Rubies have no other source an Iron Man
// keeps: the Ardougne gem merchant holds 1 (ARDOUGNE_RUBY_RESTOCK_TICKS), and the Al Kharid and Falador gem shops
// stock none (a buy of what a player sold them costs the status, shop_unstocked).
export const SHILO_RUBY_CHANCE = 5 / 128;
/** The most a mining call may miss `need` rubies by luck. */
export const SHILO_RUBY_MISS = 0.01;
/** The online ticks a gem may take before the call stops: the trace rate was 3609 ticks for 93 gems. */
export const SHILO_TICKS_PER_GEM_CAP = 60;

/** The gems to mine before a call stops short of `need` rubies: the least n where n rolls give fewer than `need`
 *  rubies with chance `miss` or less. A tick bound of 3600 stopped master route chain 50251109692 seed 9 after 93
 *  gems with no ruby (chance 2.5% for 1 ruby, 11.8% for 2). */
export function shiloRubyGemBound(need: number, p = SHILO_RUBY_CHANCE, miss = SHILO_RUBY_MISS): number {
    if (need <= 0) return 0;
    for (let n = need; ; n++) {
        // P(X < need) for X ~ Binomial(n, p).
        let term = (1 - p) ** n, below = 0;
        for (let k = 0; k < need; k++) {
            below += term;
            term *= ((n - k) / (k + 1)) * (p / (1 - p));
        }
        if (below <= miss) return n;
    }
}

export { shiloGemUp };

export type ShiloGemStep =
    | { action: 'mine' }
    | { action: 'wait' }
    | { action: 'leave'; waitTicks: number; next: { x: number; z: number; dueTicks: number; known: boolean } | null };

/**
 * What the ruby search does with the watcher's record after `idle` online ticks without a gem: mine a rock that is up,
 * whatever `idle` is; wait online for a rock due back within SNIPE_ONLINE_MAX_TICKS, or while rocks with unknown depletion times may come
 * back; else log out until SNIPE_LEAD_TICKS before the first rock due (a seen depletion, else the latest return of a
 * rock first seen down).
 */
// A relog adds 6 ticks to each open board (RELOG_PENALTY_TICKS, vendor/rs-sdk/server/engine/src/util/Playtime.ts): a
// shorter logged-out wait costs more than it saves.
export const SHILO_RELOG_TICKS = 6;
export function shiloGemStep(spot: RuniteSpot, nowMs: number, idle: number): ShiloGemStep {
    // A rock up is a roll now: each roll is a fresh chance, so ticks without a gem are no reason to leave it. Live
    // IronKilt left 4 rocks up after 40 ticks without a gem (a gem took 34 ticks a login on average) for a 118-tick wait.
    if (spot.rocks.some(r => r.up === true)) return { action: 'mine' };
    if (idle < SHILO_IDLE_TICKS) {
        const known = nextSnipe(spot, nowMs, SHILO_GEM_RESPAWN_TICKS);
        if (known && known.dueTicks <= SNIPE_ONLINE_MAX_TICKS) return { action: 'wait' };
        // A rock not yet in view, or first seen down, may be back any tick.
        if (spot.rocks.some(r => r.up !== false || r.depletedAtMs === undefined)) return { action: 'wait' };
    }
    const known = nextSnipe(spot, nowMs, SHILO_GEM_RESPAWN_TICKS);
    const bound = respawnBound(spot, nowMs, SHILO_GEM_RESPAWN_TICKS);
    const next = known && (!bound || known.dueTicks <= bound.dueTicks) ? { ...known, known: true }
        : bound ? { ...bound, known: false } : null;
    const respawn = spot.respawnTicks ?? SHILO_GEM_RESPAWN_TICKS;
    // A known rock past its due tick that is still down was mined the tick it came back: live IronKilt left at
    // "dueTicks":0 with a 1-tick wait while the rival took each rock. It is back one respawn later.
    const nextDue = next && next.known && next.dueTicks <= 0 ? respawn : next?.dueTicks;
    const due = nextDue !== undefined ? Math.min(nextDue, respawn) : respawn;
    const waitTicks = Math.max(1, due - SNIPE_LEAD_TICKS);
    // A rock due within a relog stays an online wait.
    if (nextDue !== undefined && nextDue > 0 && waitTicks <= SHILO_RELOG_TICKS) return { action: 'wait' };
    return { action: 'leave', waitTicks, next };
}

/**
 * The player count that scales the gem rock respawn to `respawnTicks` (scale_by_playercount: base * (4000 - players)
 * / 4000, truncated): live IronKilt measured 143 ticks, so 1140 players.
 */
export const shiloPlayersFor = (respawnTicks: number): number =>
    Math.max(1, Math.min(2000, 4000 - Math.ceil((respawnTicks * 4000) / SHILO_GEM_RESPAWN_TICKS)));

// The site token keeps the rerun logged out while another player stands at the rocks (core/src/site-census.ts).
export const shiloGemsEmptyText = (gems: number, wait: number) =>
    `crest-prep shilo gem rocks contested, all mined after ${gems} gems this login ${waitOfflineText(wait)} ${siteToken('shilo-gems')}`;

/**
 * Mines the Shilo gem rocks with the shared rock rotation (gather/mining-rotation.ts): knife-reset rolls every 3 ticks
 * when the pack holds a knife and logs, junk gems dropped in the same ticks. It ends when `stop` is true, or after
 * `idleTicks` without a gem. A test replaces `mine`.
 */
export const shiloGemMiner = {
    async mine(q: QuestPrepHandle, o: { keep: readonly number[]; knife: boolean; stop: () => boolean; idleTicks: number; respawnTicks?: number }): Promise<{ gems: number; end: string }> {
        const xp0 = q.xp('Mining');
        let end = 'done';
        try {
            const r = await runMiningSession(q.s as Session, normalizeGatherConfig({
                skill: 'mining',
                method: 'at-site',
                args: ['gem_rock', '64', '3600'],
                env: {
                    MINING_ROTATE: '1',
                    MINING_DROP: '1',
                    MINING_KNIFE: o.knife ? '1' : '0',
                    MINING_KEEP: o.keep.join(','),
                    IDLE_TICKS: String(o.idleTicks),
                    // Race the rival for the rocks it stands by, and time the knife prime and the walk to the next rock
                    // by the measured respawn, not the 1-player 200 ticks.
                    MINING_CONTEST: '1',
                    ...(o.respawnTicks ? { MINING_PLAYERS: String(shiloPlayersFor(o.respawnTicks)) } : {}),
                },
            }), o.stop);
            if (!r.ok) end = r.detail;
        } catch (e) {
            end = (e as Error).message;
        }
        return { gems: Math.round((q.xp('Mining') - xp0) / SHILO_GEM_XP), end };
    },
};
/** A mining end that the ruby search handles; any other end fails the step. */
const SHILO_MINE_ENDS = /^(done|mining stopped|mining no useful ore progress|mining tick cap)$/;

const inShilo = (q: QuestPrepHandle) => {
    const p = q.pos();
    return Boolean(p && p.worldX >= 2815 && p.worldX <= 2875 && p.worldZ <= 3015);
};

// The Ardougne gem merchant (npc 570 at 2669,3303, maps/m41_51.jm2) keeps 1 cut ruby and restocks it each 60000
// ticks (ardougne_east.inv ardougnegemstall). A buy of stocked goods keeps Iron Man status (Player.ironmanShopBuy
// disqualifies only unstocked goods). Live IronKilt plan-50 found all 7 Shilo rocks mined (loc 452, rocks2) at 5
// logins in a row, though a mined rock comes back within 200 ticks: another player mines them. When they are all
// mined, the merchant's ruby comes first: the planner route is Vigroy's cart, the Brimhaven ship and a walk.
// Family Crest needs a perfect ruby ring and a perfect ruby necklace (quest_crest crest_man.rs2): 2 rubies.
export const CREST_RUBIES = 2;
/** The repository root the merchant record is read under: mutable so a test reads a temp folder. */
export const ardougneRubySeen: { base?: string } = {};

/** Buys the merchant's ruby toward `want` rubies held; true when the pack then holds them (cut or uncut). */
async function buyArdougneRuby(q: QuestPrepHandle, want: number): Promise<boolean> {
    const last = q.s.name ? lastArdougneRubyOpen(q.s.name, ardougneRubySeen.base) : undefined;
    if (ardougneRubyGone(last, shelfClock())) {
        console.log(`CREST_ARDOUGNE_RUBY ${JSON.stringify({ skipped: 'seen empty', at: last!.at })}`);
        return false;
    }
    await q.travel('to ardougne gem merchant', { x: ARDOUGNE_GEM_MERCHANT.x, z: ARDOUGNE_GEM_MERCHANT.z, tol: 2 });
    await buyFromNpcShop(q, ARDOUGNE_GEM_MERCHANT_NPC, [{ id: CREST_PREP_ITEMS.ruby, pattern: /^ruby$/i, wantTotal: want }], { junk: JUNK_NET_DROPS });
    const got = q.cnt(CREST_PREP_ITEMS.ruby) + q.cnt(CREST_PREP_ITEMS.uncutRuby) >= want;
    console.log(`CREST_ARDOUGNE_RUBY ${JSON.stringify({ got, held: q.cnt(CREST_PREP_ITEMS.ruby), want })}`);
    return got;
}

/** Mines at Shilo until the pack holds `want` rubies, cut or uncut, then cuts them. */
export async function acquireShiloRuby(q: QuestPrepHandle, bank: Readonly<Record<number, number>>, want: number, checkedStall = false): Promise<void> {
    const held = () => q.cnt(CREST_PREP_ITEMS.ruby) + q.cnt(CREST_PREP_ITEMS.uncutRuby);
    if (q.cnt(CREST_PREP_ITEMS.ruby) >= want) return;
    if (!inShilo(q)) {
        await q.travel('to brimhaven hajedy', { x: BRIMHAVEN_HAJEDY.x, z: BRIMHAVEN_HAJEDY.z, tol: 3 });
        await talkChoiceUntil(q, 'hajedy to shilo', 510, [/^Yes please, I'd like to go to Shilo Village\.$/i], () => q.near(2834, 2951, 6), 80);
        await closeAnyDialog(q);
    }
    await q.walk('to shilo gem rocks', [{ x: SHILO_GEM_ROCKS.x, z: SHILO_GEM_ROCKS.z, tol: 2 }]);
    await dropJunk(q);
    const gemBound = shiloRubyGemBound(want - held());
    const deadline = q.s.tick() + gemBound * SHILO_TICKS_PER_GEM_CAP;
    const legendsDone = questFlags(q.s.client)?.find(f => f.name === 'Legends Quest')?.state === 'complete';
    const spotter = rockSpotter({
        rocks: SHILO_GEM_SPOT_ROCKS,
        isUp: shiloGemUp,
        tickMs: LIVE_TICK_MS,
        maxRespawnTicks: SHILO_GEM_RESPAWN_TICKS,
        continuityTicks: 3,
        trackUnknown: true,
        seed: readRuniteSpot(Date.now(), shiloGemSpot.path, SHILO_SPOT_FRESH_MS),
    });
    const look = () => {
        if (spotter.observe(q.st()?.nearbyLocs ?? [], Date.now()).length) writeRuniteSpot(spotter.snapshot(Date.now()), shiloGemSpot.path);
    };
    const offTick = q.s.onTick(look);
    const fletchLv = () => q.s.sdk.getSkill?.('Fletching')?.baseLevel ?? 1;
    let gems = 0;
    let idleFrom = q.s.tick();
    let primeBase = -1;
    try {
        while (held() < want && gems < gemBound && q.s.tick() < deadline) {
            await q.guard('mine shilo gem rock');
            await closeAnyDialog(q);
            for (const it of shiloGemDrops(q.inv(), id => bank[id] ?? 0, legendsDone)) {
                await q.s.bot.dropItem(it as any).catch(() => undefined);
                await q.waitTicks(1);
            }
            if (q.inv().length >= 28 && inShilo(q)) {
                await openBankChecked(q, 'crest-prep shilo room', SHILO_BANK);
                await depositAllExcept(q, new Set([
                    CREST_PREP_ITEMS.coins,
                    CREST_PREP_ITEMS.chisel,
                    CREST_PREP_ITEMS.uncutRuby,
                    CREST_PREP_ITEMS.ruby,
                    KNIFE,
                    NORMAL_LOGS,
                    CREST_PREP_ITEMS.law,
                    CREST_PREP_ITEMS.air,
                    CREST_PREP_ITEMS.water,
                    CREST_PREP_ITEMS.earth,
                    CREST_PREP_ITEMS.fire,
                    ...PICKS,
                ]));
                await fromBank(q, () => q.walk('to shilo gem rocks', [{ x: SHILO_GEM_ROCKS.x, z: SHILO_GEM_ROCKS.z, tol: 2 }]));
            }
            if (q.inv().length >= 28) await q.fail('crest-prep no space to mine a ruby at Shilo');
            look();
            const spot = spotter.snapshot(Date.now());
            const step = shiloGemStep(spot, Date.now(), q.s.tick() - idleFrom);
            const kit = findKnifeResetLog(q.inv(), fletchLv());
            if (step.action === 'mine') {
                primeBase = -1;
                // Keep one of each gem Legends still needs while 2 slots stay free: one for the roll, one for the ruby.
                const keep = [CREST_PREP_ITEMS.uncutRuby, ...[...SHILO_GEM_JUNK].filter(id => !legendsDone && 28 - q.inv().length > 2
                    && LEGENDS_GEM_PAIRS.some(([cut, uncut]) => uncut === id && (bank[cut] ?? 0) + (bank[uncut] ?? 0) + q.cnt(cut) + q.cnt(uncut) === 0))];
                const packKept = () => keep.some(id => id !== CREST_PREP_ITEMS.uncutRuby && q.cnt(id) > 0);
                const r = await shiloGemMiner.mine(q, { keep, knife: Boolean(kit), stop: () => held() >= want || packKept(), idleTicks: SHILO_IDLE_TICKS, respawnTicks: spot.respawnTicks });
                gems += r.gems;
                if (r.gems > 0) idleFrom = q.s.tick();
                if (!SHILO_MINE_ENDS.test(r.end)) await q.fail(`crest-prep shilo gem mining: ${r.end}`);
                continue;
            }
            if (step.action === 'wait') {
                // The knife prime keeps %action_delay at the clock, so the click on a rock that comes back rolls at once.
                if (kit && typeof q.s.direct === 'function') {
                    if (primeBase < 0) primeBase = q.s.tick();
                    await sendPrime(a => q.s.direct!(a as any), q.s.tick(), primeBase, knifeCut(q.inv(), componentId(kit.menu), kit.id));
                }
                await q.waitTicks(1);
                continue;
            }
            const me = q.pos();
            const players = ((q.st()?.nearbyPlayers ?? []) as any[])
                .map(p => ({ name: p.name, x: p.worldX ?? p.x, z: p.worldZ ?? p.z }))
                .filter(p => me && p.x !== undefined && Math.max(Math.abs(p.x - me.worldX), Math.abs(p.z - me.worldZ)) <= 12);
            console.log(`SHILO_GEM_EMPTY ${JSON.stringify({ gems, idle: q.s.tick() - idleFrom, respawn: spot.respawnTicks ?? null, next: step.next, waitTicks: step.waitTicks, rocks: spot.rocks.map(r => [r.x, r.z, r.up, r.depletedAtMs ?? null, r.downSinceMs ?? null]), players })}`);
            // The opening shelf still shows the one ruby we bought. Only a fresh Shilo start needs that lookup.
            if (!checkedStall && want - held() <= 1 && await buyArdougneRuby(q, want)) break;
            await q.fail(shiloGemsEmptyText(gems, step.waitTicks));
        }
    } finally {
        offTick();
    }
    if (held() < want) {
        await q.fail('crest-prep failed to mine uncut ruby at Shilo gem rocks');
    }
    for (let i = 0; i < 6 * want && q.has(CREST_PREP_ITEMS.uncutRuby) && q.cnt(CREST_PREP_ITEMS.ruby) < want; i++) {
        await q.guard('cut shilo ruby');
        const before = q.cnt(CREST_PREP_ITEMS.ruby);
        await q.useOnItem(CREST_PREP_ITEMS.chisel, CREST_PREP_ITEMS.uncutRuby);
        await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.ruby) > before, 6);
    }
    if (q.cnt(CREST_PREP_ITEMS.ruby) < want) await q.fail('crest-prep failed to cut Shilo uncut ruby');
    if (!inShilo(q)) return;
    await q.walk('to shilo vigroy', [{ x: SHILO_VIGROY.x, z: SHILO_VIGROY.z, tol: 3 }]);
    await talkChoiceUntil(q, 'vigroy to brimhaven', 511, [/^Yes please, I'd like to go to Brimhaven\.$/i], () => q.near(2776, 3214, 8), 80);
    await closeAnyDialog(q);
}

/** Stage-aware prep needs for Family Crest so resumed runs do not re-gather already-spent items. */
export interface CrestPrepStageNeeds {
    complete: boolean;
    needFish: boolean;
    needBars: boolean;
    needRubies: boolean;
    needMoulds: boolean;
    needAntiCount: number;
}

export function crestPrepStageNeeds(stage: number, jewelleryMade = false): CrestPrepStageNeeds {
    if (stage >= 11) {
        return { complete: true, needFish: false, needBars: false, needRubies: false, needMoulds: false, needAntiCount: 0 };
    }
    // Avan takes the ring and the necklace at 7 -> 8 (resume.ts crestSpent). A death before that takes them from the pack.
    const jewellery = stage < 8 && !jewelleryMade;
    return {
        complete: false,
        needFish: stage < 3,
        needBars: jewellery,
        needRubies: jewellery,
        needMoulds: jewellery,
        needAntiCount: stage >= 10 ? 1 : 2,
    };
}

/** The gathered items that the last bank pass must show, with their counts: only what the stage still needs. */
export function crestPrepBankNeeds(needs: CrestPrepStageNeeds): ReadonlyArray<readonly [id: number, count: number]> {
    const { shrimp, bass, tuna, swordfish, perfectBar } = CREST_PREP_ITEMS;
    return [
        ...(needs.needFish ? [shrimp, bass, tuna, swordfish].map((id) => [id, 1] as const) : []),
        ...(needs.needBars ? [[perfectBar, 2] as const] : []),
    ];
}

/** Picks Catherby Bank directly from Camelot/Catherby (cheb <= 60) or Shilo Village Bank when inside Shilo. */
export function crestPrepEntryBank(pos: { worldX: number; worldZ: number; level?: number } | undefined) {
    if (!pos || (pos.level ?? 0) !== 0) return undefined;
    if (pos.worldX >= 2815 && pos.worldX <= 2875 && pos.worldZ <= 3015) return SHILO_BANK;
    return Math.max(Math.abs(pos.worldX - CATHERBY_BANK.x), Math.abs(pos.worldZ - CATHERBY_BANK.z)) <= 60 ? CATHERBY_BANK : undefined;
}

/** Jiminua is the only seller. The runner waits logged out for a shelf with too few and buys the rest at her counter (plan-row-live.ts shelfWait). */
export async function buyAntipoison(q: CrestPrepHandle, wantTotal: number, junk?: ReadonlySet<number>): Promise<void> {
    const id = CREST_PREP_ITEMS.antipoison3;
    await buyFromNpcShop(q, /^jiminua$/i, [{ id, pattern: /^antipoison\(3\)$/i, wantTotal }], junk ? { junk } : undefined);
    const short = wantTotal - q.cnt(id);
    if (short <= 0) return;
    const coins = q.cnt(CREST_PREP_ITEMS.coins), price = CREST_KARAMJA_PRICES.antipoisonLast;
    await q.fail(coins < price ? coinsMissing('The antipoison of Jiminua', coins, price * short)
        : `crest-prep Jiminua sold ${short} antipoison too few`);
}

export async function ensureCrestPrep(q: CrestPrepHandle): Promise<void> {
    const flags = questFlags((q.s as { client?: unknown }).client) ?? undefined;
    const crestFlag = flags?.find(f => /^family crest$/i.test(f.name))?.state;
    let crestStage = crestFlag === 'complete' ? 11 : 0;
    if (crestFlag === 'started' && (q.s as { client?: unknown }).client) {
        try {
            crestStage = await readQuestJournalStage(q as never, 'crest', /Family Crest/i, crestJournalStage);
        } catch {
            crestStage = 0;
        }
    }
    let stageNeeds = crestPrepStageNeeds(crestStage, crestJewelleryMade((id) => q.cnt(id)));
    if (stageNeeds.complete) return;
    // A rerun after the logged-out wait at the Shilo gem rocks (shiloGemsEmptyText) logs in at the rocks. No known bank
    // is near (the nearest, Yanille, is 210 tiles off Karamja), so the ruby search goes on before the entry bank. An
    // empty bank view keeps one of each gem Legends Quest needs.
    if (stageNeeds.needRubies && inShilo(q) && q.has(CREST_PREP_ITEMS.chisel) && q.cnt(CREST_PREP_ITEMS.ruby) < CREST_RUBIES) await acquireShiloRuby(q, {}, CREST_RUBIES);
    // A login in the gold room mines the ore that is missing before it leaves: the way back in takes six doors.
    const oreShort = 2 - q.cnt(CREST_PREP_ITEMS.perfectOre) - q.cnt(CREST_PREP_ITEMS.perfectBar);
    if (inGoldRoom(q) && stageNeeds.needBars && oreShort > 0 && PICKS.some((id) => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e?.id === id))) await minePerfectOre(q, 2 - q.cnt(CREST_PREP_ITEMS.perfectBar));
    await leaveGoldRooms(q);
    const firstBank = crestPrepEntryBank(q.pos());
    let bank = await openBankChecked(q, 'crest-prep entry bank', firstBank);
    // The made ring and necklace stay in the pack until Avan takes them (stage 8): the sweep reads the pack before it
    // opens a bank, and with both pieces there it stages no bars and no rubies (resume.ts crestSpent).
    const jewelleryMade = crestJewelleryMade((id) => q.cnt(id) + (bank[id] ?? 0));
    stageNeeds = crestPrepStageNeeds(crestStage, jewelleryMade);
    const carried: ReadonlySet<number> = new Set(jewelleryMade && crestStage < 8 ? CREST_JEWELLERY : []);
    const bankPack = async (): Promise<void> => {
        await depositAllExcept(q, carried);
        await withdrawIdsChecked(q, [...carried].filter((id) => !q.has(id)).map((id) => ({ id, amount: 1 })));
    };
    const haveShrimp = stageNeeds.needFish ? q.cnt(CREST_PREP_ITEMS.shrimp) + (bank[CREST_PREP_ITEMS.shrimp] ?? 0) : 1;
    const haveBass = stageNeeds.needFish ? q.cnt(CREST_PREP_ITEMS.bass) + (bank[CREST_PREP_ITEMS.bass] ?? 0) : 1;
    const haveTuna = stageNeeds.needFish ? q.cnt(CREST_PREP_ITEMS.tuna) + (bank[CREST_PREP_ITEMS.tuna] ?? 0) : 1;
    const haveSwordfish = stageNeeds.needFish ? q.cnt(CREST_PREP_ITEMS.swordfish) + (bank[CREST_PREP_ITEMS.swordfish] ?? 0) : 1;
    const haveBars = stageNeeds.needBars ? q.cnt(CREST_PREP_ITEMS.perfectBar) + (bank[CREST_PREP_ITEMS.perfectBar] ?? 0) : 2;
    const haveRubies = stageNeeds.needRubies ? q.cnt(CREST_PREP_ITEMS.ruby) + (bank[CREST_PREP_ITEMS.ruby] ?? 0) : CREST_RUBIES;
    const needAntiTarget = stageNeeds.needAntiCount;
    const haveAnti = CREST_ANTI_IDS.reduce((n, id) => n + q.cnt(id) + (bank[id] ?? 0), 0);
    const needCutRubies = stageNeeds.needRubies ? Math.min(Math.max(0, CREST_RUBIES - haveRubies), q.cnt(CREST_PREP_ITEMS.uncutRuby) + (bank[CREST_PREP_ITEMS.uncutRuby] ?? 0)) : 0;
    const needMineRuby = stageNeeds.needRubies && haveRubies + needCutRubies < CREST_RUBIES;
    const haveRingMould = stageNeeds.needMoulds ? q.cnt(CREST_PREP_ITEMS.ringMould) + (bank[CREST_PREP_ITEMS.ringMould] ?? 0) : 1;
    const haveNeckMould = stageNeeds.needMoulds ? q.cnt(CREST_PREP_ITEMS.neckMould) + (bank[CREST_PREP_ITEMS.neckMould] ?? 0) : 1;
    const magicLevel = q.s.sdk.getSkill?.('Magic')?.baseLevel ?? q.s.sdk.getState?.()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    const haveLaw = q.cnt(CREST_PREP_ITEMS.law) + (bank[CREST_PREP_ITEMS.law] ?? 0);
    const haveAir = q.cnt(CREST_PREP_ITEMS.air) + (bank[CREST_PREP_ITEMS.air] ?? 0);
    const haveWater = q.cnt(CREST_PREP_ITEMS.water) + (bank[CREST_PREP_ITEMS.water] ?? 0);
    const haveEarth = q.cnt(CREST_PREP_ITEMS.earth) + (bank[CREST_PREP_ITEMS.earth] ?? 0);
    const haveFire = q.cnt(CREST_PREP_ITEMS.fire) + (bank[CREST_PREP_ITEMS.fire] ?? 0);
    const haveDeath = q.cnt(CREST_PREP_ITEMS.death) + (bank[CREST_PREP_ITEMS.death] ?? 0);
    const buyFishAtAlfonse = haveAnti < needAntiTarget && (haveTuna < 1 || haveSwordfish < 1);
    const needCatherbyLeg = haveShrimp < 1 || haveBass < 1 || (!buyFishAtAlfonse && (haveTuna < 1 || haveSwordfish < 1));
    const wantVarrockExit = magicLevel >= 25;
    // Target quest_crest / lundail-laws preset minimums PLUS planned Camelot + exit teleport runes so lundail-laws skips.
    const guildTargets = crestPrepMagicGuildRuneTargets({ needCatherby: needCatherbyLeg, wantVarrockExit });
    const teleAir = (needCatherbyLeg ? 5 : 0) + 3;
    const needLawRunes = Math.max(0, guildTargets.law - haveLaw);
    // Only trigger a Magic Guild trip when actual post-teleport Air drops below 100 or legacy rune floors (80 Fire,
    // 12 Water, 16 Earth, 24 Death) are short; once visiting Magic Guild, top up Air/Fire to full guildTargets.
    const shortAirFloor = haveAir < 100 + teleAir;
    const baseLevel = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
    const shortFireFloor = haveFire < crestFireFloor((id) => q.cnt(id) + (bank[id] ?? 0), (id) => staffWieldable(id, baseLevel));
    const needWaterRunes = Math.max(0, guildTargets.water - haveWater);
    const needEarthRunes = Math.max(0, guildTargets.earth - haveEarth);
    const needDeathRunes = Math.max(0, guildTargets.death - haveDeath);
    const needRequiredGuildRunes =
        needDeathRunes > 0 || shortAirFloor || needWaterRunes > 0 || needEarthRunes > 0 || shortFireFloor;
    const liveServer = Boolean(q.s.lifecycle?.server && !isLocalServer(q.s.lifecycle.server));
    const buyOptionalLaw = needLawRunes > 0 && (
        needRequiredGuildRunes || (!liveServer && !isShopItemDrained('magic store owner', CREST_PREP_ITEMS.law))
    );
    const needGuildRunes = magicLevel >= 66 && (needRequiredGuildRunes || buyOptionalLaw);
    const needAirRunes = needGuildRunes ? Math.max(0, guildTargets.air - haveAir) : 0;
    const needFireRunes = needGuildRunes ? Math.max(0, guildTargets.fire - haveFire) : 0;
    if (haveShrimp >= 1 && haveBass >= 1 && haveTuna >= 1 && haveSwordfish >= 1 && haveBars >= 2 && haveAnti >= needAntiTarget && needCutRubies <= 0 && !needMineRuby && !needGuildRunes) {
        await bankPack();
        await closeBankChecked(q);
        return;
    }

    await depositAllExcept(q, new Set([
        CREST_PREP_ITEMS.coins,
        CREST_PREP_ITEMS.smallNet,
        CREST_PREP_ITEMS.bigNet,
        CREST_PREP_ITEMS.harpoon,
        CREST_PREP_ITEMS.shrimp,
        CREST_PREP_ITEMS.bass,
        CREST_PREP_ITEMS.rawTuna,
        CREST_PREP_ITEMS.tuna,
        CREST_PREP_ITEMS.rawSwordfish,
        CREST_PREP_ITEMS.swordfish,
        CREST_PREP_ITEMS.perfectOre,
        CREST_PREP_ITEMS.perfectBar,
        CREST_PREP_ITEMS.uncutRuby,
        CREST_PREP_ITEMS.ruby,
        CREST_PREP_ITEMS.chisel,
        CREST_PREP_ITEMS.ringMould,
        CREST_PREP_ITEMS.neckMould,
        CREST_PREP_ITEMS.law,
        CREST_PREP_ITEMS.air,
        CREST_PREP_ITEMS.water,
        CREST_PREP_ITEMS.earth,
        CREST_PREP_ITEMS.fire,
        CREST_PREP_ITEMS.death,
        ...CREST_ANTI_IDS,
        ...PICKS,
        ...carried,
    ]));
    bank = bankCounts(q.s);

    const ardougneUnlocked = isArdougneTeleportUnlocked(flags);
    const watchtowerUnlocked = Boolean(flags?.some(f => /^watch\s*tower$/i.test(f.name) && f.state === 'complete'));
    const telePlan = crestPrepTeleRunes({
        bank,
        inv: {
            [CREST_PREP_ITEMS.law]: q.cnt(CREST_PREP_ITEMS.law),
            [CREST_PREP_ITEMS.air]: q.cnt(CREST_PREP_ITEMS.air),
            [CREST_PREP_ITEMS.water]: q.cnt(CREST_PREP_ITEMS.water),
            [CREST_PREP_ITEMS.earth]: q.cnt(CREST_PREP_ITEMS.earth),
            [CREST_PREP_ITEMS.fire]: q.cnt(CREST_PREP_ITEMS.fire),
        },
        magicLevel,
        ardougneUnlocked,
        watchtowerUnlocked,
        needCatherby: needCatherbyLeg,
        needBars: haveBars < 2,
        needGuildRunes,
        farFromCatherby: q.cheb(2834, 3443) > 100,
        willBuyFire: needFireRunes > 0,
    });
    // Replenish the 2 Laws (and Earth floor) spent on Watchtower Teleport right inside the Yanille Magic Guild shop (+0 net Law cost).
    const refillWatchtowerLaw = telePlan.planned.watchtowerToGuild
        && (!liveServer || !isShopItemDrained('magic store owner', CREST_PREP_ITEMS.law));
    const guildNeedLawRunes = needLawRunes + (refillWatchtowerLaw ? 2 : 0);
    const guildNeedEarthRunes = needGuildRunes && telePlan.planned.watchtowerToGuild
        ? Math.max(needEarthRunes, Math.max(0, guildTargets.earth + 2 - haveEarth))
        : needEarthRunes;

    const wantCoins = planCrestCoinBudget({
        haveShrimp: haveShrimp >= 1,
        haveBass: haveBass >= 1,
        haveTuna: haveTuna >= 1,
        haveSwordfish: haveSwordfish >= 1,
        haveAnti: haveAnti + (2 - needAntiTarget),
        buyFishAtAlfonse,
        needGuildRunes,
        needLaw: guildNeedLawRunes,
        needDeath: needDeathRunes,
        needElemental: needAirRunes + needWaterRunes + guildNeedEarthRunes + needFireRunes,
        needMineRuby,
    });
    if (q.cnt(CREST_PREP_ITEMS.coins) + (bank[CREST_PREP_ITEMS.coins] ?? 0) < wantCoins) {
        bank = await topUpCoinsAtFaladorStore(q, wantCoins, firstBank, bank);
    }

    const reqs: Array<{ id: number; amount: number }> = [];
    const needCoins = Math.max(0, wantCoins - q.cnt(CREST_PREP_ITEMS.coins));
    if (needCoins > 0 && (bank[CREST_PREP_ITEMS.coins] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.coins, amount: Math.min(needCoins, bank[CREST_PREP_ITEMS.coins]!) });
    }
    if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet) && (bank[CREST_PREP_ITEMS.smallNet] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.smallNet, amount: 1 });
    }
    if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet) && (bank[CREST_PREP_ITEMS.bigNet] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.bigNet, amount: 1 });
    }
    if (!buyFishAtAlfonse && (haveTuna < 1 || haveSwordfish < 1) && !q.has(CREST_PREP_ITEMS.harpoon) && (bank[CREST_PREP_ITEMS.harpoon] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.harpoon, amount: 1 });
    }
    const needUncut = Math.max(0, needCutRubies - q.cnt(CREST_PREP_ITEMS.uncutRuby));
    if (needUncut > 0) reqs.push({ id: CREST_PREP_ITEMS.uncutRuby, amount: needUncut });
    if ((needCutRubies > 0 || needMineRuby) && !q.has(CREST_PREP_ITEMS.chisel) && (bank[CREST_PREP_ITEMS.chisel] ?? 0) > 0) {
        reqs.push({ id: CREST_PREP_ITEMS.chisel, amount: 1 });
    }
    // The knife kit (gather/knife-reset.ts) rolls a gem or gold rock every 3 ticks, not every 7 with a bronze pickaxe.
    if ((needMineRuby || haveBars < 2) && (q.has(KNIFE) || (bank[KNIFE] ?? 0) > 0) && (q.has(NORMAL_LOGS) || (bank[NORMAL_LOGS] ?? 0) > 0)) {
        if (!q.has(KNIFE)) reqs.push({ id: KNIFE, amount: 1 });
        if (!q.has(NORMAL_LOGS)) reqs.push({ id: NORMAL_LOGS, amount: 1 });
    }
    if (haveBars < 2 || needMineRuby) {
        const wornIds = new Set<number>((q.st()?.equipment ?? []).map((e: any) => e?.id).filter((id: unknown) => typeof id === 'number'));
        const holdingPick = PICKS.some((id) => q.has(id) || wornIds.has(id));
        if (!holdingPick) {
            const pick = PICKS.find((id) => (bank[id] ?? 0) > 0);
            if (!pick) await q.fail('crest-prep missing pickaxe in bank');
            reqs.push({ id: pick!, amount: 1 });
        }
        if (haveBars < 2) {
            const food = mealIds().find((id) => (bank[id] ?? 0) >= 6) ?? mealIds().find((id) => (bank[id] ?? 0) > 0);
            if (food) reqs.push({ id: food, amount: Math.min(6, bank[food]!) });
        }
    }
    reqs.push(...telePlan.withdraw);
    await withdrawIdsChecked(q, reqs);
    // Buy missing jewellery moulds from Dommik in Al Kharid while passing through for the glider.
    if ((haveRingMould < 1 || haveNeckMould < 1) && (q.pos()?.worldX ?? 0) >= 2950) {
        await fromBank(q, () => q.travel('to al kharid dommik', { x: DOMMIK_CRAFTING.x, z: DOMMIK_CRAFTING.z, tol: 2 }));
        await buyFromNpcShop(q, /^dommik$/i, [
            ...(haveRingMould < 1 ? [{ id: CREST_PREP_ITEMS.ringMould, pattern: /^ring mould$/i, wantTotal: 1 }] : []),
            ...(haveNeckMould < 1 ? [{ id: CREST_PREP_ITEMS.neckMould, pattern: /^necklace mould$/i, wantTotal: 1 }] : []),
        ]);
    }

    if ((needMineRuby || (needCutRubies > 0 && q.has(CREST_PREP_ITEMS.uncutRuby))) && !q.has(CREST_PREP_ITEMS.chisel)) {
        await fromBank(q, () => q.travel('to catherby arhein chisel', { x: 2803, z: 3430, tol: 2 }));
        await buyFromNpcShop(q, /^arhein$/i, [{ id: CREST_PREP_ITEMS.chisel, pattern: /^chisel$/i, wantTotal: 1 }]);
    }
    await closeBankChecked(q);
    const shopJunk = crestShopJunk(needMineRuby);
    if (needCutRubies > 0 && q.has(CREST_PREP_ITEMS.uncutRuby)) {
        for (let i = 0; i < 6 && q.has(CREST_PREP_ITEMS.uncutRuby) && q.cnt(CREST_PREP_ITEMS.ruby) < needCutRubies; i++) {
            await q.guard('cut ruby');
            const before = q.cnt(CREST_PREP_ITEMS.ruby);
            await q.useOnItem(CREST_PREP_ITEMS.chisel, CREST_PREP_ITEMS.uncutRuby);
            await q.waitUntil(() => q.cnt(CREST_PREP_ITEMS.ruby) > before, 6);
        }
    }

    const needCatherbyTuna = !buyFishAtAlfonse && haveTuna < 1;
    const needCatherbySwordfish = !buyFishAtAlfonse && haveSwordfish < 1;
    if (haveShrimp < 1 || haveBass < 1 || needCatherbyTuna || needCatherbySwordfish) {
        if (
            q.teleport
            && q.cheb(2834, 3443) > 100
            && castable('magic:camelot_teleport', id => q.cnt(id), [], magicLevel)
            && q.canCast?.('magic:camelot_teleport')
        ) {
            await q.teleport('crest-prep camelot teleport', 'magic:camelot_teleport', 2757, 3477);
        }
        await q.travel('to catherby harry', { x: 2834, z: 3443, tol: 2 });
        const buySpecs = [];
        if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.smallNet, pattern: /^small fishing net$/i, wantTotal: 1 });
        }
        if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.bigNet, pattern: /^big fishing net$/i, wantTotal: 1 });
        }
        if ((needCatherbyTuna || needCatherbySwordfish) && !q.has(CREST_PREP_ITEMS.harpoon)) {
            buySpecs.push({ id: CREST_PREP_ITEMS.harpoon, pattern: /^harpoon$/i, wantTotal: 1 });
        }
        if (buySpecs.length) await buyFromNpcShop(q, /^harry$/i, buySpecs);
        if (haveShrimp < 1 && !q.has(CREST_PREP_ITEMS.smallNet)) await q.fail('crest-prep failed to buy small fishing net from Harry');
        if (haveBass < 1 && !q.has(CREST_PREP_ITEMS.bigNet)) await q.fail('crest-prep failed to buy big fishing net from Harry');
        if ((needCatherbyTuna || needCatherbySwordfish) && !q.has(CREST_PREP_ITEMS.harpoon)) await q.fail('crest-prep failed to buy harpoon from Harry');

        for (
            let round = 0;
            round < 3 && (
                (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) ||
                (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) ||
                (needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) ||
                (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)
            );
            round++
        ) {
            if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawShrimp, 1, /^net$/i, /^bait$/i, { x: 2837, z: 3431 });
            }
            if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) {
                await fishAtSpot(q, CREST_PREP_ITEMS.rawBass, 1, /^net$/i, /^harpoon$/i, { x: 2845, z: 3431 });
            }
            if ((needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) || (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1)) {
                await fishHarpoonCatherby(q, needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1, needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1);
            }
            await cookAtCatherby(q, [
                ...(haveShrimp < 1 ? [{ rawId: CREST_PREP_ITEMS.rawShrimp, cookedId: CREST_PREP_ITEMS.shrimp }] : []),
                ...(haveBass < 1 ? [{ rawId: CREST_PREP_ITEMS.rawBass, cookedId: CREST_PREP_ITEMS.bass }] : []),
                ...(needCatherbyTuna ? [{ rawId: CREST_PREP_ITEMS.rawTuna, cookedId: CREST_PREP_ITEMS.tuna }] : []),
                ...(needCatherbySwordfish ? [{ rawId: CREST_PREP_ITEMS.rawSwordfish, cookedId: CREST_PREP_ITEMS.swordfish }] : []),
            ]);
        }
        if (haveShrimp < 1 && q.cnt(CREST_PREP_ITEMS.shrimp) < 1) await q.fail('crest-prep missing cooked shrimp');
        if (haveBass < 1 && q.cnt(CREST_PREP_ITEMS.bass) < 1) await q.fail('crest-prep missing cooked bass');
        if (needCatherbyTuna && q.cnt(CREST_PREP_ITEMS.tuna) < 1) await q.fail('crest-prep missing cooked tuna');
        if (needCatherbySwordfish && q.cnt(CREST_PREP_ITEMS.swordfish) < 1) await q.fail('crest-prep missing cooked swordfish');
    }

    if (haveBars < 2) {
        await acquirePerfectBars(q, 2 - (bank[CREST_PREP_ITEMS.perfectBar] ?? 0), { magicLevel, ardougneUnlocked });
    }

    if (haveAnti < needAntiTarget) {
        if (buyFishAtAlfonse) {
            await q.travel('to brimhaven alfonse', { x: BRIMHAVEN_ALFONSE.x, z: BRIMHAVEN_ALFONSE.z, tol: 2 });
            await buyFromNpcShop(q, /^alfonse the waiter$/i, [
                ...(haveTuna < 1 ? [{ id: CREST_PREP_ITEMS.tuna, pattern: /^tuna$/i, wantTotal: 1 }] : []),
                ...(haveSwordfish < 1 ? [{ id: CREST_PREP_ITEMS.swordfish, pattern: /^swordfish$/i, wantTotal: 1 }] : []),
            ], { junk: shopJunk });
        }
        const needBuy = needAntiTarget - haveAnti;
        await q.travel('to jiminua antipoison', { x: 2767, z: 3122, tol: 3 });
        await buyAntipoison(q, q.cnt(CREST_PREP_ITEMS.antipoison3) + needBuy, shopJunk);
    }

    // Rubies still in the bank count toward the 2; the pack gathers the rest, the merchant's 1 first.
    const wantPackRubies = CREST_RUBIES - (bank[CREST_PREP_ITEMS.ruby] ?? 0);
    if (needMineRuby && q.cnt(CREST_PREP_ITEMS.ruby) < wantPackRubies) {
        await buyArdougneRuby(q, wantPackRubies);
        await acquireShiloRuby(q, bank, wantPackRubies, true);
    }

    if (needGuildRunes) {
        if (shouldCrestPrepWatchtowerTele({
            planned: telePlan.planned.watchtowerToGuild,
            pos: q.pos(),
            magicLevel,
            invLaws: q.cnt(CREST_PREP_ITEMS.law),
            invEarths: q.cnt(CREST_PREP_ITEMS.earth),
        })) {
            if (q.st()?.shop?.isOpen) {
                await q.s.direct({ type: 'closeModal', reason: 'crest-prep close shop before watchtower tele' });
                await q.waitUntil(() => !q.st()?.shop?.isOpen, 4);
            }
            const ok = await castUntilLanded(q.s, 'magic:watchtower_teleport',
                () => q.lvl() === 2 && Math.floor((q.pos()?.worldX ?? 0) / 64) === 45 && Math.floor((q.pos()?.worldZ ?? 0) / 64) === 73);
            console.log('CREST_PREP_WATCHTOWER_TELE', JSON.stringify({ ok, at: { x: q.pos()?.worldX, z: q.pos()?.worldZ, level: q.lvl() } }));
        }
        await enterYanilleMagicGuild(q);
        await buyFromNpcShop(q, /^magic store owner$/i, [
            ...(guildNeedLawRunes > 0 ? [{ id: CREST_PREP_ITEMS.law, pattern: /^law rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.law) + guildNeedLawRunes }] : []),
            ...(needAirRunes > 0 ? [{ id: CREST_PREP_ITEMS.air, pattern: /^air rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.air) + needAirRunes }] : []),
            ...(needWaterRunes > 0 ? [{ id: CREST_PREP_ITEMS.water, pattern: /^water rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.water) + needWaterRunes }] : []),
            ...(guildNeedEarthRunes > 0 ? [{ id: CREST_PREP_ITEMS.earth, pattern: /^earth rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.earth) + guildNeedEarthRunes }] : []),
            ...(needFireRunes > 0 ? [{ id: CREST_PREP_ITEMS.fire, pattern: /^fire rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.fire) + needFireRunes }] : []),
            ...(needDeathRunes > 0 ? [{ id: CREST_PREP_ITEMS.death, pattern: /^death rune$/i, wantTotal: q.cnt(CREST_PREP_ITEMS.death) + needDeathRunes }] : []),
        ], { junk: crestShopJunk(false) });
    }

    // Bank beside Dimintheis (Varrock East Bank via Varrock Teleport; fallback Al Kharid Bank via Lumbridge Teleport).
    let finalBank: { x: number; z: number; level: number } = ARDY_NORTH_BANK;
    if (q.teleport && q.canCast?.('magic:varrock_teleport')) {
        await q.teleport('crest-prep varrock teleport', 'magic:varrock_teleport', 3212, 3428);
        finalBank = VARROCK_EAST_BANK;
    } else if (q.teleport && q.canCast?.('magic:lumbridge_teleport')) {
        await q.teleport('crest-prep lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
        finalBank = AL_KHARID_BANK;
    }
    bank = await openBankChecked(q, 'crest-prep final bank', finalBank);
    await bankPack();
    bank = bankCounts(q.s);
    await closeBankChecked(q);

    for (const [id, want] of crestPrepBankNeeds(stageNeeds)) {
        if ((bank[id] ?? 0) < want) await q.fail(`crest-prep short on item ${id}: bank=${bank[id] ?? 0} < ${want}`);
    }
    q.milestone('crest-prep complete');
}

export async function runCrestPrep(account?: string, existingSession?: Session): Promise<void> {
    const q = await openQuest({
        cap: 7000,
        eatAt: 50,
        food: [...mealIds()],
        lumbridgeOk: true,
        ...(account ? { name: account } : {}),
        ...(existingSession ? { session: existingSession } : {}),
    });
    try {
        const handle: CrestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        await ensureCrestPrep(handle);
        if (existingSession) return;
        await q.end(true, 'crest-prep');
    } catch (e) {
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/crest-prep.ts <account>');
        process.exit(2);
    }
    await runCrestPrep(account);
}
