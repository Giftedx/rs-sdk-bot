// Strict Regicide preparation: ensures King's summons / message state, 2 iron arrows for the fire arrows,
// limestone, 8 coal (banked), and 2x rope (1 in sweep pack, 1 in bank)
// are ready at East Ardougne South Bank for sweep('regicide'). A started quest needs only what its journal stage and the
// made parts of the bomb leave open (benches extra:regicide-row-bomb, extra:regicide-row-bomb-banked and
// extra:regicide-row-still).
// Usage: bun scripts/route/regicide-prep.ts <account>
import type { Session } from '../../packages/core/src/inprocess';
import { mealIds, mealsToTake } from '../../packages/core/src/meals';
import { canRelog, finish, getWorld, openBot, relogSession } from '../../packages/core/src/bot';
import { castUntilLanded } from '../../packages/core/src/teleport-cast';
import { rearmLoginTrigger } from '../../packages/core/src/login-triggers';
import { DRAGON_BONES } from '../../packages/core/src/prayer-bones';
import { questFlags } from '../../packages/core/src/quest-status';
import { castable, isArdougneTeleportUnlocked } from '../../packages/workers/src/quest/teleport-runes';
import { declarePlannedWait } from '../../packages/core/src/status';
import { waitUntil } from '../../packages/core/src/ticks';
import { withdrawManyFast } from '../../packages/core/src/bank-fast';
import { NATURE_RUNE, SELF_FUND_ALCH_ITEMS, SELF_FUND_FIRE_STAVES } from '../../packages/workers/src/market/lundail-shelf';
import { mineItem } from '../../packages/workers/src/gather/mining';
import { KNIFE, NORMAL_LOGS } from '../../packages/workers/src/gather/knife-reset';
import { runThievingSession } from '../../packages/workers/src/gather/thieving';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { gatherItems } from '../../packages/core/src/gather';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import {
    bankCounts,
    buyFromNpcShop,
    closeBankChecked,
    fromBank,
    depositAllExcept,
    equipFirstOwned,
    prepMeleeTier,
    openBankChecked,
    unequipAll,
    withdrawIdsChecked,
    type QuestPrepHandle,
    prepHandle,
    questPrepStage,
} from '../../packages/workers/src/quest/prep-utils';
import { regicideHeld, regicideMade, regicideSpent } from '../../packages/workers/src/quest/resume';
import { canSlashLundail, acquireCosmicRunes, lundailCoinNeed, lundailTravelLaws } from '../../packages/workers/src/quest/legends-prep';
import { lundailHeldShort, parseRunesHeld } from '../../packages/workers/src/quest/lundail-runes';
import { fillPlannedWait } from '../../packages/workers/src/wait-filler';
import { openQuest } from '../generated/quest-lib';

export const REGICIDE_PREP_ITEMS = {
    coins: 995,
    summons: 3206,
    unlitArrow: 2532,
    ironArrow: 884,
    dampCloth: 1485,
    limestone: 3211,
    coal: 453,
    rope: 954,
    bronzePick: 1265,
    shortbow: 841,
    ballOfWool: 1759,
    law: 563,
    air: 556,
    water: 555,
    fire: 554,
    pestle: 233,
    spade: 952,
} as const;

/** The wait filler keeps every Regicide prep item. */
const REGICIDE_PREP_RESERVE: Readonly<Record<number, number>> = Object.fromEntries(Object.values(REGICIDE_PREP_ITEMS).map(id => [id, Number.MAX_SAFE_INTEGER]));

/** Jatix's herblore shop in Taverley, beside the Taverley dungeon of the druid hunt. */
const JATIX = { x: 2899, z: 3427, tol: 2 } as const;

const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const ARDY_SOUTH_BANK = { x: 2655, z: 3283, level: 0 } as const;
const PICKS = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const DRUID_IGNORE_LOOT_IDS = [
    199, 201, 203, 205, 207, 209, 211, 213, 215, 217, 219, // grimy herbs
    227, 231, // vial of water, snape grass
    1617, 1619, 1621, 1623, // uncut gems
    985, 987, // crystal key halves
] as const;

async function drainDialogs(q: QuestPrepHandle): Promise<void> {
    for (let i = 0; i < 12 && q.dialogOpen(); i++) {
        const d = q.s.sdk.getDialog?.();
        if (d?.isOpen && !d.isWaiting && d.options?.length === 1) {
            await q.s.direct({ type: 'clickDialogOption', optionIndex: d.options[0].index ?? 0, reason: 'regicide-prep drain dialog' });
        } else {
            await q.s.direct({ type: 'closeModal', reason: 'regicide-prep close dialog' });
        }
        await q.waitTicks(1);
    }
}

async function climbLadder(q: QuestPrepHandle, label: string, dir: 'down' | 'up', done: () => boolean): Promise<void> {
    const re = dir === 'down' ? /climb-down|^climb$/i : /climb-up|^climb$/i;
    for (let i = 0; i < 6 && !done(); i++) {
        await q.guard(label);
        await drainDialogs(q);
        const l = q.findLoc((o: any) => /stair|ladder|trapdoor/i.test(o.name ?? '') && (o.optionsWithIndex ?? []).some((op: any) => re.test(op.text ?? '')));
        if (l) await q.opLoc(l, q.opIndex(l, re));
        await q.waitUntil(done, 12);
    }
    if (!done()) await q.fail(`${label} failed`);
}


/** The coins in the bank from which a Lundail trip for `short` laws goes. */
export const lundailLawCoins = (bank: Readonly<Record<number, number>>, short: number): number => (short + lundailTravelLaws(bank)) * 100;

// The law runes short come from Lundail first when the bank holds a slash item for the webs and the coins: one trip
// through the Ardougne lever (about 220 ticks from the Ardougne bank) against about 1,650 ticks of Taverley druid kills
// for 5 laws. A Lundail shelf at 0 sells nothing, and the druids make up the rest. The buy also replaces the laws that
// the Ardougne Teleport to the lever spends (legends-prep.ts lundailTravelLaws), so the coins cover those too.
export function lundailLawTrip(bank: Readonly<Record<number, number>>, want: number): number {
    const short = want - (bank[REGICIDE_PREP_ITEMS.law] ?? 0);
    // Any banked weapon that slashes opens the Lundail trip (bench extra:regicide-prep-lundail-sword: the adamant sword).
    if (short <= 0 || !canSlashLundail(bank)) return 0;
    // A law rune's value is 40; a shop sells at up to about twice its value, and the trip keeps a margin.
    return (bank[REGICIDE_PREP_ITEMS.coins] ?? 0) >= lundailLawCoins(bank, short) ? short : 0;
}

/** The laws Regicide keeps in the bank: 1 Falador and 2 Ardougne Teleports (quest-regicide.ts). */
export const REGICIDE_LAWS = 5;

// The Lundail trip starts at the Ardougne lever, and the Wilderness lever brings the player back to Ardougne
// (wilderness_lever.rs2 wildoutlever: wilderness_to_ardougne_coord). So the prep buys the laws from the Ardougne South
// Bank before its other legs. From the Falador bank of the druid branch, the trip walked Falador -> Ardougne lever and
// Ardougne -> Falador bank: two crossings of about 390 tiles each.
export function lundailLawsFirst(plan: Pick<RegicidePrepPlan, 'needDruidLaws'>, bank: Readonly<Record<number, number>>): number {
    return plan.needDruidLaws ? lundailLawTrip(bank, REGICIDE_LAWS) : 0;
}

type BankTile = { readonly x: number; readonly z: number; readonly level: number };

/** The teleport runes a later row walks without (plan-stages.ts LUNDAIL_FLOAT): laws to hold beyond Regicide's own, the
 *  bank count of each other rune, and the coins the bank keeps after the buy for later rows (the rune pickaxe). */
export type RegicideFloat = { laws: number; held: Readonly<Record<number, number>>; coinReserve: number };

/** FLOAT_LAWS=<laws> RUNES_HELD=<id>:<count>,... FLOAT_COIN_RESERVE=<coins>; no float without FLOAT_LAWS. */
export function regicideFloatFromEnv(env: Readonly<Record<string, string | undefined>>): RegicideFloat | undefined {
    if (!env.FLOAT_LAWS) return undefined;
    const laws = Number(env.FLOAT_LAWS);
    const coinReserve = Number(env.FLOAT_COIN_RESERVE ?? 0);
    if (!Number.isSafeInteger(laws) || laws < 0 || laws > 200 || !Number.isSafeInteger(coinReserve) || coinReserve < 0) {
        throw Error(`FLOAT_LAWS=${env.FLOAT_LAWS} FLOAT_COIN_RESERVE=${env.FLOAT_COIN_RESERVE}: expected whole numbers`);
    }
    return { laws, held: parseRunesHeld(env.RUNES_HELD), coinReserve };
}

/**
 * The float runes that ride on Regicide's own Lundail visit (`regicideShort` laws short), after its laws: the laws to
 * hold beyond REGICIDE_LAWS and the other runes short of `held`. The coins the trip carries (lundailCoinNeed) leave
 * `coinReserve` in the bank, and a bank that holds less than the reserve keeps REGICIDE_FLOAT_POCKET: Regicide pays 15,000
 * coins at its end, and a law saves 72 ticks or more against about 100 coins (extra:sweep-biohazard-laws-4). The float
 * drops laws until the coins fit. No visit, no float: the float adds no trip.
 */
export const REGICIDE_FLOAT_POCKET = 500;
export function regicideFloatBuy(
    bank: Readonly<Record<number, number>>,
    regicideShort: number,
    float: RegicideFloat | undefined,
): { laws: number; runes: { id: number; pattern: RegExp; short: number }[]; coins: number } | undefined {
    if (!float || regicideShort <= 0) return undefined;
    let laws = Math.max(0, REGICIDE_LAWS + float.laws - (bank[REGICIDE_PREP_ITEMS.law] ?? 0) - regicideShort);
    const runes = lundailHeldShort(bank, float.held);
    const bankCoins = bank[REGICIDE_PREP_ITEMS.coins] ?? 0;
    const spend = bankCoins - (bankCoins < float.coinReserve ? Math.min(REGICIDE_FLOAT_POCKET, float.coinReserve) : float.coinReserve);
    // The same lines as the buy in acquireCosmicRunes: every law short plus the travel laws they replace, and the runes.
    const take = () => lundailCoinNeed([{ id: REGICIDE_PREP_ITEMS.law, short: regicideShort + laws + lundailTravelLaws(bank) }, ...runes]);
    while (laws > 0 && take() > spend) laws--;
    const coins = take();
    if (coins > spend || (laws === 0 && runes.length === 0)) return undefined;
    return { laws, runes, coins };
}

async function buyLundailLaws(
    q: QuestPrepHandle,
    bank: Record<number, number>,
    want: number,
    returnBank: BankTile,
    float?: RegicideFloat,
): Promise<Record<number, number>> {
    const lundail = lundailLawTrip(bank, want);
    if (lundail <= 0) return bank;
    const extra = regicideFloatBuy(bank, lundail, float);
    await acquireCosmicRunes(q, bank, 0, lundail + (extra?.laws ?? 0), extra?.runes ?? [], extra ? { maxCoins: extra.coins } : {});
    await openBankChecked(q, 'post lundail law bank', returnBank);
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    const after = bankCounts(q.s);
    console.log(`REGICIDE_PREP_LUNDAIL ${JSON.stringify({
        want, short: lundail, laws: after[REGICIDE_PREP_ITEMS.law] ?? 0,
        float: extra ? { laws: extra.laws, runes: extra.runes.map((r) => ({ id: r.id, short: r.short, banked: after[r.id] ?? 0 })), coinsCarried: extra.coins } : null,
        coinsBefore: bank[REGICIDE_PREP_ITEMS.coins] ?? 0, coinsAfter: after[REGICIDE_PREP_ITEMS.coins] ?? 0,
    })}`);
    return after;
}

async function ensureBankLaws(
    q: QuestPrepHandle,
    initialBank: Record<number, number>,
    want: number,
    returnBank: BankTile,
    lundail = true,
): Promise<Record<number, number>> {
    let bank = initialBank;
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) >= want) return bank;
    if (lundail) {
        bank = await buyLundailLaws(q, bank, want, returnBank);
        if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) >= want) return bank;
    }
    const melee = prepMeleeTier(q, bank);
    const wep = melee.find((id) => (bank[id] ?? 0) > 0);
    for (let round = 0; round < 5 && (bank[REGICIDE_PREP_ITEMS.law] ?? 0) < want; round++) {
        const startLaws = bank[REGICIDE_PREP_ITEMS.law] ?? 0;
        if (wep && (bank[wep] ?? 0) > 0) {
            await withdrawIdsChecked(q, [{ id: wep, amount: 1 }]);
            await closeBankChecked(q);
            await equipFirstOwned(q, melee);
        } else {
            await closeBankChecked(q);
        }
        await runGenericCombatSession(q.s as any, {
            target: 'taverley_druid',
            cap: 2500,
            maximum: 180,
            includeGlobalLoot: false,
            ignoreLootIds: DRUID_IGNORE_LOOT_IDS,
            stop: () => startLaws + q.cnt(REGICIDE_PREP_ITEMS.law) >= want,
            env: { BANK_PACK: '1' },
        });
        bank = await openBankChecked(q, 'post druid law check', returnBank);
        await unequipAll(q);
        await depositAllExcept(q, new Set());
        bank = bankCounts(q.s);
    }
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) < want) {
        await q.fail(`failed gathering ${want} law runes (got ${bank[REGICIDE_PREP_ITEMS.law] ?? 0})`);
    }
    return bank;
}

const LIMESTONE_TICKS = 600;

async function mineLimestone(q: QuestPrepHandle): Promise<void> {
    await q.travel('to limestone rocks', { x: 3369, z: 3499, tol: 3 });
    // The coal, the shop items and the kit can fill the pack: the rock then gives only the "too full" box.
    if (q.inv().length >= 28) {
        const food = q.inv().map((i: any) => ({ slot: i.slot, op: i.optionsWithIndex?.find((o: any) => /^eat$/i.test(o.text ?? ''))?.opIndex })).find(i => i.op !== undefined);
        if (!food) await q.fail('no free slot for the limestone');
        for (let k = 0; k < 3 && q.inv().length >= 28; k++) {
            await q.s.direct({ type: 'useInventoryItem', slot: food!.slot, optionIndex: food!.op, reason: 'SDK' });
            await q.waitUntil(() => q.inv().length < 28, 6);
        }
    }
    // One click mines until the rock gives its stone, so the account stays on a rock while it is up.
    const deadline = q.s.tick() + LIMESTONE_TICKS;
    while (q.s.tick() < deadline && !q.has(REGICIDE_PREP_ITEMS.limestone)) {
        await q.guard('mine limestone');
        await drainDialogs(q);
        const rocks = (q.st()?.nearbyLocs ?? [])
            .filter((l: any) => (l.id === 4027 || l.id === 4028 || l.id === 4029) && (l.optionsWithIndex ?? []).some((o: any) => /mine/i.test(o.text ?? '')))
            .sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999));
        const rock = rocks[0];
        if (rock) {
            await q.opLoc(rock, q.opIndex(rock, /mine/i));
            await q.waitUntil(() => q.has(REGICIDE_PREP_ITEMS.limestone) || q.dialogOpen(), 12);
        } else {
            await q.waitTicks(2);
        }
    }
    if (!q.has(REGICIDE_PREP_ITEMS.limestone)) await q.fail('failed to mine limestone');
}

// The pocket by the ladder holds three rocks. For a full distillation load,
// use the larger seam outside the Mining Guild (m47_152) instead of waiting for respawns.
export function regicideCoalApproach(need: number) {
    return need <= 3 ? { x: 3038, z: 9801, tol: 3 } : { x: 3044, z: 9770, tol: 2 };
}

/** Mining Guild (Mining >= 60, mining_guild.rs2:2, world.json:33240-33243) vs Dwarven Mine north ladder coal site. */
export function regicideCoalMineSite(need: number, miningLevel: number) {
    if (miningLevel >= 60) {
        return {
            guild: true,
            surfaceLadder: { x: 3019, z: 3339, tol: 2 },
            approach: { x: 3032, z: 9737, tol: 2 },
            bounds: { x0: 3025, x1: 3055, z0: 9730, z1: 9755 },
            exitLadder: { x: 3019, z: 9739, tol: 2 },
        } as const;
    }
    return {
        guild: false,
        surfaceLadder: { x: 3019, z: 3451, tol: 1 },
        approach: regicideCoalApproach(need),
        bounds: { x0: 3025, x1: 3055, z0: 9760, z1: 9815 },
        exitLadder: { x: 3019, z: 9850, tol: 2 },
    } as const;
}

const REGICIDE_TELE_DEST = {
    varrock: { comp: 'magic:varrock_teleport', x: 3213, z: 3424 },
    ardougne: { comp: 'magic:ardougne_teleport', x: 2661, z: 3301 },
} as const;

export function canRegicideDirectTeleport(
    spell: keyof typeof REGICIDE_TELE_DEST,
    o: { count: (id: number) => number; wornIds: readonly number[]; magicLevel: number; ardougneUnlocked?: boolean },
): boolean {
    if (spell === 'ardougne' && !o.ardougneUnlocked) return false;
    return castable(REGICIDE_TELE_DEST[spell].comp, o.count, o.wornIds, o.magicLevel);
}

async function tryRegicideDirectTeleport(q: QuestPrepHandle, spell: keyof typeof REGICIDE_TELE_DEST): Promise<boolean> {
    const dest = REGICIDE_TELE_DEST[spell];
    const magicLevel = q.s.sdk.getSkill('Magic')?.baseLevel ?? q.s.sdk.getSkill('Magic')?.level ?? 1;
    const wornIds = (q.st()?.equipment ?? []).map((e: any) => e.id).filter((id: any) => typeof id === 'number');
    const ardougneUnlocked = spell !== 'ardougne' || isArdougneTeleportUnlocked(questFlags((q.s as { client?: unknown }).client) ?? undefined);
    if (!canRegicideDirectTeleport(spell, { count: id => q.cnt(id), wornIds, magicLevel, ardougneUnlocked })) return false;
    await drainDialogs(q);
    if (q.st()?.player?.delayed) await q.waitTicks(1);
    const beforeMsgs = (q.st()?.gameMessages ?? []).length;
    const landed = () => {
        const p = q.pos();
        return !!p && p.level === 0 && p.worldZ < 6400 && Math.max(Math.abs(p.worldX - dest.x), Math.abs(p.worldZ - dest.z)) <= 14;
    };
    const unlearnt = () => (q.st()?.gameMessages ?? []).slice(beforeMsgs).some((m: any) => /haven't learnt how to cast/i.test(m.text ?? ''));
    return castUntilLanded(q.s, dest.comp, landed, unlearnt);
}

/** The knife and log that make a slow pickaxe swing every 3 ticks (gather/knife-reset.ts), when the bank holds both. */
export function coalKnifeKit(bank: Readonly<Record<number, number>>, needCoal: number): Array<{ id: number; amount: number }> {
    return needCoal > 0 && (bank[KNIFE] ?? 0) > 0 && (bank[NORMAL_LOGS] ?? 0) > 0 ? [{ id: KNIFE, amount: 1 }, { id: NORMAL_LOGS, amount: 1 }] : [];
}

async function mineCoal(q: QuestPrepHandle, needCoal: number, exitTeleport?: keyof typeof REGICIDE_TELE_DEST): Promise<void> {
    const miningLevel = q.s.sdk.getSkill('Mining')?.baseLevel ?? q.s.sdk.getSkill('Mining')?.level ?? 1;
    const site = regicideCoalMineSite(needCoal, miningLevel);
    await q.travel(site.guild ? 'to mining guild ladder' : 'to dwarven mine ladder', site.surfaceLadder);
    await climbLadder(q, site.guild ? 'mining guild down' : 'dwarven mine down', 'down', () => (q.pos()?.worldZ ?? 0) > 9000);
    await q.walk(site.guild ? 'to mining guild coal' : 'to dwarven coal', [site.approach]);
    const deadline = q.s.tick() + 1500;
    await mineItem(q.s, {
        rocks: [2096, 2097, 4985, 4986], item: REGICIDE_PREP_ITEMS.coal, product: /^coal$/i, want: needCoal, within: site.bounds,
        stop: () => q.s.tick() >= deadline,
        guard: async () => { await q.guard('mine coal'); await drainDialogs(q); },
    });
    if (q.cnt(REGICIDE_PREP_ITEMS.coal) < needCoal) await q.fail(`failed to mine ${needCoal} coal`);
    if (exitTeleport && await tryRegicideDirectTeleport(q, exitTeleport)) return;
    await q.walk(site.guild ? 'to mining guild exit ladder' : 'to dwarven mine exit ladder', [site.exitLadder]);
    await climbLadder(q, site.guild ? 'mining guild up' : 'dwarven mine up', 'up', () => (q.pos()?.worldZ ?? 9999) < 9000);
}

/** The trip carries more fish than it eats: a purchase takes the slot of one. */
const SHOP_ROOM = { junk: new Set<number>(mealIds()) };

function buildTravelRuneRequests(bank: Record<number, number>, maxExtraLaws: number): Array<{ id: number; amount: number }> {
    const spareLaws = Math.max(0, (bank[REGICIDE_PREP_ITEMS.law] ?? 0) - 5);
    const takeLaws = Math.min(spareLaws, maxExtraLaws);
    if (takeLaws <= 0) return [];
    return [
        { id: REGICIDE_PREP_ITEMS.law, amount: takeLaws },
        ...((bank[REGICIDE_PREP_ITEMS.air] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.air, amount: Math.min(bank[REGICIDE_PREP_ITEMS.air] ?? 0, 60) }] : []),
        ...((bank[REGICIDE_PREP_ITEMS.water] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.water, amount: Math.min(bank[REGICIDE_PREP_ITEMS.water] ?? 0, 20) }] : []),
        ...((bank[REGICIDE_PREP_ITEMS.fire] ?? 0) > 0 ? [{ id: REGICIDE_PREP_ITEMS.fire, amount: Math.min(bank[REGICIDE_PREP_ITEMS.fire] ?? 0, 20) }] : []),
    ];
}

function appendFoodRequests(requests: Array<{ id: number; amount: number }>, bank: Record<number, number>, want: number): void {
    requests.push(...mealsToTake(bank, Infinity, want));
}

export interface RegicidePrepPlan {
    needSummons: boolean;
    /** Iron arrows to buy: quest-regicide makes its two fire arrows from them with Koftik's cloth at the bridge. */
    needIronArrows: number;
    needLimestone: boolean;
    needCoal: number;
    needRopes: number;
    needShortbow: boolean;
    needWool: number;
    needDruidLaws: boolean;
    /** The quest grinds sulphur and quicklime with it; quest-sweep buys it at Jatix when the bank has none. */
    needPestle: boolean;
    /** The quest digs the Underground Pass mud with it; quest-sweep takes it from the Falador spawn. */
    needSpade: boolean;
}

/** The supplies that the quest still takes from journal stage `stage` on. `count` gives the parts of the bomb that the account owns. */
export function regicidePrepWants(stage: number, count: (id: number) => number): ReadonlyMap<number, number> {
    const item = REGICIDE_PREP_ITEMS;
    const spent = regicideSpent(stage, count);
    const wants: ReadonlyArray<readonly [id: number, want: number]> = [
        [item.ironArrow, 2],
        [item.limestone, 1],
        [item.coal, regicideMade(stage, count).naphtha ? 0 : 8],
        // Each crossing of the pass takes a rope. A start up to stage 10 crosses it twice, a start at 11 or 12 once.
        [item.rope, stage <= 10 ? 2 : 1],
        [item.shortbow, 1],
        [item.ballOfWool, 4],
        [item.law, REGICIDE_LAWS],
        [item.pestle, 1],
        [item.spade, 1],
    ];
    return new Map(wants.map(([id, want]) => [id, spent.includes(id) ? 0 : want]));
}

/** The prep's plan for journal stage `stage` (questPrepStage), from a bank that holds the whole pack. */
export function buildRegicidePrepPlan(bank: Record<number, number>, stage: number): RegicidePrepPlan {
    const count = (id: number) => bank[id] ?? 0;
    const wants = regicidePrepWants(stage, count);
    const short = (id: number, held = count(id)) => Math.max(0, wants.get(id)! - held);
    const item = REGICIDE_PREP_ITEMS;
    return {
        needSummons: stage < 1 && count(item.summons) === 0,
        // The quest makes its fire arrows from Koftik's cloth on its own pass visits (quest-regicide.ts pass), so the prep
        // makes no Koftik trip; it supplies 2 iron arrows, less the banked iron and unlit arrows.
        needIronArrows: short(item.ironArrow, count(item.ironArrow) + count(item.unlitArrow)),
        needLimestone: short(item.limestone) > 0,
        needCoal: short(item.coal),
        needRopes: short(item.rope),
        needShortbow: short(item.shortbow) > 0,
        needWool: short(item.ballOfWool),
        needDruidLaws: short(item.law) > 0,
        needPestle: short(item.pestle) > 0,
        needSpade: short(item.spade) > 0,
    };
}

/**
 * The quest items that the prep leaves in the pack, from an open bank. The sweep reads the made parts from the pack
 * before it opens a bank: with them banked it would fetch the limestone, the pestle, the pot and the wool itself.
 */
export function regicideHandOver(stage: number, bank: Readonly<Record<number, number>>): Array<{ id: number; amount: number }> {
    return regicideHeld(stage).filter((id) => (bank[id] ?? 0) > 0).map((id) => ({ id, amount: bank[id]! }));
}

/** The first bank of the prep. A stop at stage 11 in Falador or Rimmington (furnace, still, bomb) goes on there. */
export function regicidePrepBank(stage: number, p: { worldX: number; worldZ: number; level: number } | undefined): BankTile {
    const byStill = !!p && p.level === 0 && p.worldX >= 2880 && p.worldX <= 3060 && p.worldZ >= 3180 && p.worldZ <= 3420;
    return stage === 11 && byStill ? FALADOR_WEST_BANK : ARDY_SOUTH_BANK;
}

// The messenger must reach the player. Stay in the market on the way back from the grain field.
// Only fund the outstanding Nurmof purchase: the rune pickaxe.
const PICKAXE_COINS = 32_000;
export function summonsPickAllowed(level: number, held: number, banked: number): boolean {
    return level === 99 && held + banked < PICKAXE_COINS;
}

/** The coin job of the messenger wait. STUN_RELOG=0: a login starts the messenger timer again (login.rs2). */
export const summonsFundingJob = (held: number, banked: number, maxTicks: number) => normalizeGatherConfig({
    skill: 'thieving', method: 'knights',
    env: { TARGET_COINS: String(PICKAXE_COINS - held - banked), TICKS: String(maxTicks), STUN_RELOG: '0' },
});

/**
 * Steals coins from the Ardougne knights with the knight farm's own worker (about 20 coins a tick) until `until` fires.
 * `again` is true when the wait's condition ended it, so the caller may fund again. It is false when the coins are there
 * or the farm cannot go on: the caller then takes the wait filler. `coins` is the gain in the pack and the bank.
 */
export async function fundSummonsWait(
    s: Session, o: { held: number; banked: number; maxTicks: number; until: () => boolean }, run: typeof runThievingSession = runThievingSession,
): Promise<{ again: boolean; coins: number }> {
    let fired = false, coins = 0;
    const stop = () => (fired ||= o.until());
    try {
        const r = await run(s, summonsFundingJob(o.held, o.banked, o.maxTicks), stop);
        coins = r.delta?.coins ?? 0;
        console.log('REGICIDE_FUNDING_RUN ' + JSON.stringify({ ok: r.ok, stopped: fired, detail: r.detail?.slice(0, 160), last: r.detail?.match(/ last=(.*)$/)?.[1] }));
    } catch (e) {
        console.log('REGICIDE_FUNDING_RUN ' + JSON.stringify({ ok: false, stopped: fired, detail: String(e).slice(0, 160) }));
    }
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank().catch(() => undefined);
    return { again: fired, coins };
}

/** The Kings messenger's npc id (quest_regicide.npc regicide_kings_messenger; pack/npc.pack 1210). */
export const KINGS_MESSENGER = 1210;
// The messenger timer repeats at one interval of 400-1200 ticks from the login (regicide_kings_messenger.rs2:1-13;
// Player.ts processTimers sets the clock back at each fire). So every window of 1200 ticks holds a fire, wherever the
// prep stood when the earlier one came. A NORMAL timer waits while the player is busy (canAccess: a delay or a modal),
// which the extra ticks cover: a pickpocket stun or a dialog.
export const MESSENGER_INTERVAL_MAX = 1200;
export const MESSENGER_WAIT_TICKS = MESSENGER_INTERVAL_MAX + 100;

// regicide_kings_messenger.rs2 sets the journal even with a full pack. King Lathas checks that state, not the scroll.
export function regicideMessageDelivered(client: unknown): boolean {
    const state = questFlags(client)?.find(f => f.name === 'Regicide')?.state;
    return state === 'started' || state === 'complete';
}

/**
 * Logs each Kings messenger near the player (REGICIDE_MESSENGER seen, then gone with its ticks in view) and the summons,
 * so a failed wait shows whether a messenger came and was missed. Returns a stop function.
 */
export function watchKingsMessenger(s: Pick<Session, 'tick' | 'onTick' | 'sdk'>, log: (line: string) => void = l => console.log(l)): () => void {
    let seen: { index: number; tick: number } | null = null;
    let received = false;
    const pos = () => { const p = s.sdk.getState()?.player; return p ? `${p.worldX},${p.worldZ},${p.level}` : '?'; };
    return s.onTick(() => {
        const st = s.sdk.getState();
        const npc = (st?.nearbyNpcs ?? []).find((n: any) => n.id === KINGS_MESSENGER || /^kings? messenger$/i.test(n.name ?? ''));
        if (npc && seen?.index !== npc.index) {
            seen = { index: npc.index, tick: s.tick() };
            log(`REGICIDE_MESSENGER ${JSON.stringify({ event: 'seen', tick: s.tick(), at: pos(), distance: npc.distance ?? null })}`);
        } else if (!npc && seen) {
            log(`REGICIDE_MESSENGER ${JSON.stringify({ event: 'gone', tick: s.tick(), at: pos(), inView: s.tick() - seen.tick })}`);
            seen = null;
        }
        if (!received && (st?.inventory ?? []).some((i: any) => i.id === REGICIDE_PREP_ITEMS.summons)) {
            received = true;
            log(`REGICIDE_MESSENGER ${JSON.stringify({ event: 'received', tick: s.tick(), at: pos() })}`);
        }
    });
}

// Eadgar's Ruse needs ten grain. Use only unfilled slots while the login timer runs.
export function grainDuringSummons(target: number, owned: number, occupied: number): number {
    return target === 10 ? Math.max(0, Math.min(10 - owned, 27 - occupied)) : 0;
}

// Regular logs (1511) for Eadgar's Ruse (2) and downstream quests/errands (vampire-slayer 1511 errand + late quests),
// chopped from open regular trees right beside East Ardougne South Bank (2655,3283) — zero fence, 5 steps from bank.
export const ARDY_SOUTH_TREES: readonly { x: number; z: number; id: number; stand: { x: number; z: number } }[] = [
    { x: 2663, z: 3287, id: 1276, stand: { x: 2662, z: 3287 } },
    { x: 2640, z: 3286, id: 1276, stand: { x: 2640, z: 3285 } },
    { x: 2644, z: 3309, id: 1278, stand: { x: 2644, z: 3308 } },
    { x: 2648, z: 3317, id: 1276, stand: { x: 2647, z: 3317 } },
];
const LOGS_ID = 1511;
const REGULAR_TREE_IDS = new Set([1276, 1278]);
const SUMMONS_AXES: readonly { id: number; wc: number }[] = [
    { id: 1359, wc: 41 }, { id: 1357, wc: 31 }, { id: 1355, wc: 21 },
    { id: 1361, wc: 11 }, { id: 1353, wc: 6 }, { id: 1349, wc: 1 }, { id: 1351, wc: 1 },
];

export function summonsAxeChoice(bank: Readonly<Record<number, number>>, heldIds: readonly number[], wcLevel: number): number | undefined {
    for (const a of SUMMONS_AXES) {
        if (wcLevel >= a.wc && (heldIds.includes(a.id) || (bank[a.id] ?? 0) > 0)) return a.id;
    }
    return undefined;
}

export function logsDuringSummons(target: number, owned: number, occupied: number, hasAxe: boolean): number {
    if (!Number.isSafeInteger(target) || target <= 0 || !hasAxe) return 0;
    return Math.max(0, Math.min(target - owned, 27 - occupied));
}

/** What the walks of the prep take from `bank` for `casts` High Alchemy casts: the natures, a staff of fire and the notes
 *  of the items that Lundail's trip leaves. `keep` stays in the pack at the banks on the way. */
export function walkAlchKit(bank: Readonly<Record<number, number>>, casts: number) {
    const staff = SELF_FUND_FIRE_STAVES.find(id => (bank[id] ?? 0) > 0);
    let left = Math.min(casts, bank[NATURE_RUNE] ?? 0);
    const notes: { id: number; amount: number }[] = [];
    for (const { id } of SELF_FUND_ALCH_ITEMS) {
        const amount = Math.min(left, bank[id] ?? 0);
        if (amount > 0) notes.push({ id, amount });
        left -= amount;
    }
    const total = notes.reduce((n, i) => n + i.amount, 0);
    if (staff === undefined || total < 1) return undefined;
    return { casts: total, staff, notes, keep: new Set<number>([NATURE_RUNE, staff, ...SELF_FUND_ALCH_ITEMS.map(i => i.note)]) };
}

/** WALK_ALCH=<casts>: the walks of the prep cast High Alchemy (magic.ts startWalkAlch). */
export async function ensureRegicidePrep(q: QuestPrepHandle): Promise<void> {
    const walk: WalkAlch = { casts: Number(process.env.WALK_ALCH ?? 0), keep: new Set() };
    try {
        await regicidePrep(q, walk);
    } finally {
        if (walk.alch) console.log(`REGICIDE_WALK_ALCH ${JSON.stringify({ want: walk.casts, casts: walk.alch.stop() })}`);
    }
}

interface WalkAlch { casts: number; keep: ReadonlySet<number>; alch?: { stop(): number } }

async function regicidePrep(q: QuestPrepHandle, walk: WalkAlch): Promise<void> {
    const stage = await questPrepStage(q, 'regicide');
    let bank = await openBankChecked(q, 'regicide-prep initial bank', regicidePrepBank(stage, q.pos()));
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);

    let plan = buildRegicidePrepPlan(bank, stage);
    const count = (id: number) => bank[id] ?? 0;
    const wants = regicidePrepWants(stage, count);
    const handOver = regicideHandOver(stage, bank);
    if (stage > 0) console.log(`REGICIDE_PREP_RESUME ${JSON.stringify({ stage, made: regicideMade(stage, count), plan, handOver })}`);
    // One Lundail visit at most: an empty law shelf leaves the rest to the druids, as before.
    const lundailFirst = lundailLawsFirst(plan, bank) > 0;
    if (lundailFirst) {
        bank = await buyLundailLaws(q, bank, REGICIDE_LAWS, ARDY_SOUTH_BANK, regicideFloatFromEnv(process.env));
        plan = buildRegicidePrepPlan(bank, stage);
    }
    const { needSummons, needIronArrows, needLimestone, needCoal, needRopes, needShortbow, needWool, needDruidLaws, needPestle } = plan;

    if (!needSummons && needIronArrows === 0 && !needLimestone && needCoal === 0 && needRopes === 0 && !needShortbow && needWool === 0 && !needDruidLaws) {
        await withdrawIdsChecked(q, handOver);
        await closeBankChecked(q);
        q.milestone('regicide-prep already satisfied');
        return;
    }

    const kit = walkAlchKit(bank, walk.casts);
    if (kit) {
        await withdrawIdsChecked(q, [{ id: NATURE_RUNE, amount: kit.casts }, { id: kit.staff, amount: 1 }]);
        await withdrawManyFast(q.s, kit.notes, { asNote: true });
        walk.keep = kit.keep;
    }

    const pickId = PICKS.find((id) => (bank[id] ?? 0) > 0);
    const ardyFirst = !needDruidLaws || needRopes > 0 || needWool > 0;

    if (ardyFirst) {
        const requests: Array<{ id: number; amount: number }> = [
            { id: REGICIDE_PREP_ITEMS.coins, amount: Math.min(bank[REGICIDE_PREP_ITEMS.coins] ?? 0, 3000) },
            ...(pickId && !needDruidLaws && (needLimestone || needCoal > 0) ? [{ id: pickId, amount: 1 }] : []),
            ...(!needDruidLaws ? coalKnifeKit(bank, needCoal) : []),
            ...(!needDruidLaws ? buildTravelRuneRequests(bank, 6) : []),
        ];
        appendFoodRequests(requests, bank, 4);
        await withdrawIdsChecked(q, requests);
        if (needRopes > 0) {
            await fromBank(q, () => q.travel('to aemad ropes', { x: 2613, z: 3294, tol: 2 }));
            await buyFromNpcShop(q, /^aemad$/i, [{ id: REGICIDE_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.rope) + needRopes }]);
        }
        if (needWool > 0) {
            await fromBank(q, () => q.travel('to kortan wool', { x: 2615, z: 3292, tol: 2 }));
            await buyFromNpcShop(q, /^kortan$/i, [{ id: REGICIDE_PREP_ITEMS.ballOfWool, pattern: /^ball of wool$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.ballOfWool) + needWool }]);
        }
        await closeBankChecked(q);
    } else {
        await closeBankChecked(q);
    }
    await closeBankChecked(q);
    if (kit) {
        await equipFirstOwned(q, [kit.staff]);
        const { startWalkAlch } = await import('../../packages/workers/src/bank-artisan/magic');
        walk.alch = startWalkAlch(q.s, { items: SELF_FUND_ALCH_ITEMS.map(i => i.name), max: kit.casts });
    }

    if (needDruidLaws) {
        bank = await openBankChecked(q, 'regicide-prep falador bank', FALADOR_WEST_BANK);
        await depositAllExcept(q, walk.keep);
        bank = bankCounts(q.s);
        // Reserve 5 laws in bank for quest-regicide (1 Falador + 2x Ardougne).
        bank = await ensureBankLaws(q, bank, REGICIDE_LAWS, FALADOR_WEST_BANK, !lundailFirst);

        const falPickId = PICKS.find((id) => (bank[id] ?? 0) > 0);
        const remShortbow = (bank[REGICIDE_PREP_ITEMS.shortbow] ?? 0) === 0 && !q.has(REGICIDE_PREP_ITEMS.shortbow);
        const requests: Array<{ id: number; amount: number }> = [
            { id: REGICIDE_PREP_ITEMS.coins, amount: Math.min(bank[REGICIDE_PREP_ITEMS.coins] ?? 0, 3000) },
            ...(falPickId && (needLimestone || needCoal > 0) ? [{ id: falPickId, amount: 1 }] : []),
            ...coalKnifeKit(bank, needCoal),
            ...buildTravelRuneRequests(bank, 4),
        ];
        appendFoodRequests(requests, bank, 4);
        await withdrawIdsChecked(q, requests);
        // Buy the pestle here. The sweep collects the spade in Ardougne on the way to the castle.
        if (needPestle && q.cnt(REGICIDE_PREP_ITEMS.coins) > 0) {
            await fromBank(q, () => q.travel('to jatix pestle', JATIX));
            await buyFromNpcShop(q, /^jatix$/i, [{ id: REGICIDE_PREP_ITEMS.pestle, pattern: /^pestle and mortar$/i, wantTotal: 1 }], SHOP_ROOM);
        }

        if ((needLimestone || needCoal > 0) && !PICKS.some((id) => q.has(id))) {
            await fromBank(q, () => q.travel('to bob pickaxe', { x: 3230, z: 3203, tol: 2 }));
            await buyFromNpcShop(q, /^bob$/i, [{ id: REGICIDE_PREP_ITEMS.bronzePick, pattern: /^bronze pickaxe$/i, wantTotal: 1 }], SHOP_ROOM);
        }
        await closeBankChecked(q);
        // Adjacent Mining Guild / Dwarven Mine coal first, then Varrock Lowe (arrows + shortbow), then Limestone, then Ardougne Teleport home.
        const needLoweArrows = needIronArrows > 0;
        const coalExitTele = (needLoweArrows || remShortbow || needLimestone) ? 'varrock' : 'ardougne';
        if (needCoal > 0) await mineCoal(q, needCoal, coalExitTele);
        if (needLoweArrows || remShortbow) {
            await q.travel('to lowe supplies', { x: 3232, z: 3424, tol: 2 });
            await buyFromNpcShop(q, /^lowe$/i, [
                ...(needLoweArrows ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, pattern: /^iron arrow$/i, wantTotal: needIronArrows }] : []),
                ...(remShortbow ? [{ id: REGICIDE_PREP_ITEMS.shortbow, pattern: /^shortbow$/i, wantTotal: 1 }] : []),
            ], SHOP_ROOM);
        }
        if (needLimestone) await mineLimestone(q);
    } else {
        if ((needLimestone || needCoal > 0) && !PICKS.some((id) => q.has(id))) {
            await q.travel('to bob pickaxe', { x: 3230, z: 3203, tol: 2 });
            await buyFromNpcShop(q, /^bob$/i, [{ id: REGICIDE_PREP_ITEMS.bronzePick, pattern: /^bronze pickaxe$/i, wantTotal: 1 }], SHOP_ROOM);
        }
        const needLoweArrows = needIronArrows > 0;
        const needLoweBow = needShortbow && !q.has(REGICIDE_PREP_ITEMS.shortbow);
        const coalExitTele = (needLoweArrows || needLoweBow || needLimestone) ? 'varrock' : 'ardougne';
        if (needCoal > 0) await mineCoal(q, needCoal, coalExitTele);
        if (needLoweArrows || needLoweBow) {
            await q.travel('to lowe supplies', { x: 3232, z: 3424, tol: 2 });
            await buyFromNpcShop(q, /^lowe$/i, [
                ...(needLoweArrows ? [{ id: REGICIDE_PREP_ITEMS.ironArrow, pattern: /^iron arrow$/i, wantTotal: needIronArrows }] : []),
                ...(needLoweBow ? [{ id: REGICIDE_PREP_ITEMS.shortbow, pattern: /^shortbow$/i, wantTotal: 1 }] : []),
            ], SHOP_ROOM);
        }
        if (needLimestone) await mineLimestone(q);
    }

    // Bank heavy prep items at East Ardougne South Bank before the messenger wait (direct Ardougne Teleport saves ~115t over Camelot walk).
    if (q.cheb(ARDY_SOUTH_BANK.x, ARDY_SOUTH_BANK.z) > 60) {
        await tryRegicideDirectTeleport(q, 'ardougne');
    }
    await openBankChecked(q, 'ardy south mid prep bank', ARDY_SOUTH_BANK);
    await depositAllExcept(q, new Set([
        REGICIDE_PREP_ITEMS.coins,
        REGICIDE_PREP_ITEMS.summons,
        REGICIDE_PREP_ITEMS.ironArrow,
        REGICIDE_PREP_ITEMS.unlitArrow,
        REGICIDE_PREP_ITEMS.law,
        REGICIDE_PREP_ITEMS.air,
        REGICIDE_PREP_ITEMS.water,
        REGICIDE_PREP_ITEMS.fire,
        ...mealIds(),
        ...walk.keep,
    ]));
    bank = bankCounts(q.s);
    const stillNeedRopes = Math.max(0, wants.get(REGICIDE_PREP_ITEMS.rope)! - (bank[REGICIDE_PREP_ITEMS.rope] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.rope));
    if (stillNeedRopes > 0) {
        await fromBank(q, () => q.travel('to aemad ropes', { x: 2613, z: 3294, tol: 2 }));
        await buyFromNpcShop(q, /^aemad$/i, [{ id: REGICIDE_PREP_ITEMS.rope, pattern: /^rope$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.rope) + stillNeedRopes }]);
    }
    const stillNeedWool = Math.max(0, wants.get(REGICIDE_PREP_ITEMS.ballOfWool)! - (bank[REGICIDE_PREP_ITEMS.ballOfWool] ?? 0) - q.cnt(REGICIDE_PREP_ITEMS.ballOfWool));
    if (stillNeedWool > 0) {
        await fromBank(q, () => q.travel('to kortan wool', { x: 2615, z: 3292, tol: 2 }));
        await buyFromNpcShop(q, /^kortan$/i, [{ id: REGICIDE_PREP_ITEMS.ballOfWool, pattern: /^ball of wool$/i, wantTotal: q.cnt(REGICIDE_PREP_ITEMS.ballOfWool) + stillNeedWool }]);
    }

    // Wait outdoors for King's messenger if Regicide is not started yet.
    await openBankChecked(q, 'pre-summons bank check', ARDY_SOUTH_BANK);
    const midBank = bankCounts(q.s);
    const started = () => stage >= 1 || regicideMessageDelivered(q.s.client);
    const received = () => q.has(REGICIDE_PREP_ITEMS.summons) || started();
    const haveSummons = (midBank[REGICIDE_PREP_ITEMS.summons] ?? 0) > 0 || received();
    const grainTarget = Number(process.env.EADGAR_GRAIN);
    const grainPlan = !haveSummons ? grainDuringSummons(grainTarget, (midBank[1947] ?? 0) + q.cnt(1947), q.inv().length) : 0;
    const logsEnv = process.env.EADGAR_LOGS;
    const logsTarget = logsEnv !== undefined ? Number(logsEnv) : (grainTarget === 10 ? 4 : 0);
    const heldAndWornIds = [...q.inv().map((i: any) => i.id), ...q.s.sdk.getEquipment().map((e: any) => e.id)];
    const axeId = summonsAxeChoice(midBank, heldAndWornIds, q.s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1);
    const needAxeWithdraw = axeId !== undefined && !heldAndWornIds.includes(axeId);
    const wantLogs = logsDuringSummons(logsTarget, (midBank[LOGS_ID] ?? 0) + q.cnt(LOGS_ID), q.inv().length + grainPlan + (needAxeWithdraw ? 1 : 0), axeId !== undefined);
    if (wantLogs > 0 && needAxeWithdraw && axeId !== undefined) {
        await withdrawIdsChecked(q, [{ id: axeId, amount: 1 }]);
    }
    await closeBankChecked(q);

    const chopLogsNearArdyBank = async () => {
        if (wantLogs <= 0) return;
        const targetLogsHeld = q.cnt(LOGS_ID) + wantLogs;
        await drainDialogs(q);
        await q.travel('logs for Eadgar', { x: ARDY_SOUTH_TREES[0]!.stand.x, z: ARDY_SOUTH_TREES[0]!.stand.z, tol: 2 });
        let spotIdx = 0;
        for (let tries = 0; tries < 14 && q.cnt(LOGS_ID) < targetLogsHeld; tries++) {
            if (q.dialogOpen()) { await drainDialogs(q); continue; }
            if (q.st()?.player?.delayed) { await q.waitTicks(1); continue; }
            const tree = (q.st()?.nearbyLocs ?? [])
                .filter((l: any) => REGULAR_TREE_IDS.has(l.id) && l.reachable !== false
                    && l.distance <= 14
                    && (l.optionsWithIndex ?? []).some((o: any) => /^chop/i.test(o.text)))
                .sort((a: any, b: any) => a.distance - b.distance)[0];
            if (!tree) {
                spotIdx = (spotIdx + 1) % ARDY_SOUTH_TREES.length;
                const nxt = ARDY_SOUTH_TREES[spotIdx]!.stand;
                await q.travel('next ardy tree', { x: nxt.x, z: nxt.z, tol: 2 });
                continue;
            }
            const before = q.cnt(LOGS_ID), t0 = q.s.tick();
            await q.s.bot.interactLoc(tree, /^chop/i);
            await q.waitUntil(() => q.s.tick() > t0 && (
                q.cnt(LOGS_ID) > before || q.dialogOpen()
                || !(q.st()?.nearbyLocs ?? []).some((l: any) => l.x === tree.x && l.z === tree.z && REGULAR_TREE_IDS.has(l.id))
            ), 18);
        }
        await drainDialogs(q);
        console.log('REGICIDE_LOGS ' + JSON.stringify({ want: wantLogs, held: q.cnt(LOGS_ID) }));
    };

    if (!haveSummons) {
        const count = grainDuringSummons(grainTarget, (midBank[1947] ?? 0) + q.cnt(1947), q.inv().length + wantLogs);
        if (count && !received() && !q.dialogOpen()) {
            const why = await gatherItems(q.s, await getWorld(), [{ id: 1947, count, how: 'pick' }], async at => {
                // Do not chase a distant field. The following sweep gathers any shortfall.
                if (received() || q.dialogOpen() || at.level !== 0 || Math.max(Math.abs(at.x - 2642), Math.abs(at.z - 3341)) > 6) return { ok: false };
                await q.travel('grain for Eadgar', { x: at.x, z: at.z, tol: 1 });
                return { ok: true };
            });
            console.log('REGICIDE_GRAIN ' + JSON.stringify({ count, held: q.cnt(1947), why }));
        }
        // Chop 3 regular logs right outside East Ardougne South Bank (~12t) even if the messenger already arrived:
        // eliminates the 523t Observatory log walk in Eadgar's Ruse + 95t 1511 foraging errand in Vampire Slayer.
        await chopLogsNearArdyBank();
        const before = q.cnt(REGICIDE_PREP_ITEMS.coins), stored = midBank[REGICIDE_PREP_ITEMS.coins] ?? 0;
        let funded = 0;
        const fund = process.env.IRONMAN_LIVE_STAGE === '1' && !received() && !q.dialogOpen() && !q.has(1275) && !midBank[1275] &&
            summonsPickAllowed(q.s.sdk.getSkill('Thieving')?.baseLevel ?? 0, before, stored);
        const waitSpot = { x: 2653, z: 3288, tol: 2 };
        // The knight farm walks to its own spot.
        if (!fund && !received() && !q.dialogOpen()) await q.travel('outside ardy bank for messenger', waitSpot);
        const waiting = q.s.tick();
        // A declared wait (packages/core/src/planned-wait.ts): the live stall guard holds for its bound only.
        const endWait = declarePlannedWait(q.s, 'regicide-messenger', MESSENGER_WAIT_TICKS + 20);
        const messenger = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === KINGS_MESSENGER || /messenger/i.test(n.name ?? ''));
        // Without the knight funding, the wait fills its ticks with bank-standing work for an open board
        // (packages/workers/src/wait-filler.ts). The messenger, a dialog or the summons ends the filler.
        let funding = fund, filling = true;
        let talkedAt = -99;
        while (!received() && q.s.tick() - waiting < MESSENGER_WAIT_TICKS) {
            if (q.dialogOpen()) {
                await drainDialogs(q);
            } else {
                const msg = messenger();
                if (msg && q.s.tick() - talkedAt >= 4) { talkedAt = q.s.tick(); await q.talkTo(msg); }
                else if (!msg && funding) {
                    const farm = await fundSummonsWait(q.s, {
                        held: before + funded, banked: stored,
                        maxTicks: MESSENGER_WAIT_TICKS - (q.s.tick() - waiting), until: () => received() || q.dialogOpen() || !!messenger(),
                    });
                    funding = farm.again;
                    funded += farm.coins;
                }
                else if (!msg && filling) {
                    const r = await fillPlannedWait(q.s, {
                        reason: 'regicide-messenger', until: () => received() || q.dialogOpen() || !!messenger(),
                        maxTicks: MESSENGER_WAIT_TICKS - (q.s.tick() - waiting),
                        // KEEP_BONES: the dragon bones that a later row worships at the Ectofuntus.
                        reserve: { ...REGICIDE_PREP_RESERVE, [DRAGON_BONES]: Number(process.env.KEEP_BONES ?? 0) },
                    });
                    filling = r.more;
                    // The filler stood at the bank; the wait stands at its own spot again, as the tested wait did.
                    if (!filling && r.ran > 0 && !received() && !q.dialogOpen() && !messenger()) await q.travel('outside ardy bank for messenger', waitSpot);
                }
            }
            await q.waitTicks(1);
        }
        endWait(received() ? 'received' : 'timeout');
        if (fund) console.log('REGICIDE_FUNDING ' + JSON.stringify({ ticks: q.s.tick() - waiting, coins: funded }));
        await drainDialogs(q);
    } else if (wantLogs > 0) {
        await chopLogsNearArdyBank();
    }

    // Final stage + verify all required Regicide prep items are in East Ardougne South Bank
    bank = await openBankChecked(q, 'regicide-prep final bank', ARDY_SOUTH_BANK);
    await unequipAll(q);
    await depositAllExcept(q, new Set());
    bank = bankCounts(q.s);
    if ((bank[REGICIDE_PREP_ITEMS.law] ?? 0) < REGICIDE_LAWS) {
        bank = await ensureBankLaws(q, bank, REGICIDE_LAWS, ARDY_SOUTH_BANK, !lundailFirst);
    }
    await withdrawIdsChecked(q, handOver);
    await closeBankChecked(q);

    if (!started() && (bank[REGICIDE_PREP_ITEMS.summons] ?? 0) < 1) {
        await q.fail(`regicide-prep missing summons (journal stage ${stage}, summons=${bank[REGICIDE_PREP_ITEMS.summons] ?? 0})`);
    }
    const arrows = (bank[REGICIDE_PREP_ITEMS.ironArrow] ?? 0) + (bank[REGICIDE_PREP_ITEMS.unlitArrow] ?? 0);
    const wantArrows = wants.get(REGICIDE_PREP_ITEMS.ironArrow)!;
    if (arrows < wantArrows) await q.fail(`regicide-prep short on arrows: iron+unlit=${arrows} < ${wantArrows}`);
    for (const id of [
        REGICIDE_PREP_ITEMS.limestone,
        REGICIDE_PREP_ITEMS.coal,
        REGICIDE_PREP_ITEMS.rope,
        REGICIDE_PREP_ITEMS.shortbow,
        REGICIDE_PREP_ITEMS.ballOfWool,
        REGICIDE_PREP_ITEMS.law,
    ]) {
        const want = wants.get(id)!;
        if ((bank[id] ?? 0) < want) {
            await q.fail(`regicide-prep short on item ${id}: bank=${bank[id] ?? 0} < ${want}`);
        }
    }
    q.milestone('regicide-prep complete');
}

export async function runRegicidePrep(account?: string, existingSession?: Session): Promise<void> {
    // Only a login starts the messenger timer, and only after Underground Pass (login-triggers.ts regicide-messenger).
    // A session that logged in before Underground Pass was complete, or a takeover, has no timer: the messenger never
    // comes. Then the prep logs in again here, before its shop trips, so the 400-1200 tick timer runs during them. The
    // relog costs 6 ticks for each open board (Playtime.ts RELOG_PENALTY_TICKS) and the login; the wait it replaces
    // has no end.
    const opened = existingSession ?? await openBot(account ?? process.argv[2]!);
    let session: Session;
    try {
        session = await rearmLoginTrigger(opened, 'regicide-messenger', {
            canRelog, relog: relogSession, log: l => console.log(l),
            settle: async s => { await waitUntil(s, () => questFlags((s as any).client)?.some(f => f.name === 'Regicide' && f.state !== 'unknown') ?? false, { timeoutTicks: 10 }); },
        });
    } catch (e) {
        if (existingSession) throw e;
        await finish([opened], false, `regicide-prep relog for the messenger timer: ${String(e)}`);
        return;
    }
    const q = await openQuest({
        cap: Number(process.env.CAP ?? 20000),
        eatAt: 50,
        food: [...mealIds()],
        ...(account ? { name: account } : {}),
        session,
        ownsSession: !existingSession,
    });
    const stopWatch = watchKingsMessenger(q.s);
    try {
        await ensureRegicidePrep(prepHandle(q));
        stopWatch();
        if (existingSession) return;
        await q.end(true, 'regicide-prep');
    } catch (e) {
        stopWatch();
        if (existingSession) throw e;
        await q.fail(String(e));
    }
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    // KEY=VAL arguments (EADGAR_GRAIN, FLOAT_LAWS, RUNES_HELD, FLOAT_COIN_RESERVE) set the env when a runner passes them
    // as arguments; a value the env already holds wins.
    for (const a of rest) {
        const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(a);
        if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
    }
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/regicide-prep.ts <account>');
        process.exit(2);
    }
    await runRegicidePrep(account);
}
