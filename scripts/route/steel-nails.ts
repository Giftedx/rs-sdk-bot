// Steel nails for Dragon Slayer (planner row dragon-slayer setup). No shop sells them to a strict account and no spawn
// holds them: hosted run 47510446815 stopped "quest-sweep dragon missing 1539:12 (unsold; others in shops)". Lady
// Lumbridge's ship takes 4 nails a plank and 3 planks (lady_lumbridge.rs2:67), and an anvil makes 2 nails from a steel
// bar (smithing.dbrow [nails] product_amount 2, Smithing 34). The account mines iron ore and coal in the dwarven mine
// under Falador, smelts steel bars at the Falador furnace (coal used on a furnace makes a steel bar,
// smelting.rs2:103, Smithing 30) and smiths the nails on Doric's anvil (2950,3451; Doric's Quest is complete). The nails
// stay in the pack for the quest sweep. Run after knights-sword: Smithing 82.
// BARS_ONLY=1: the trip ends at the furnace with one steel bar for each 2 nails of the count, for a quest that takes bars.
// Usage: bun scripts/route/steel-nails.ts <account> [nails=12]
import { OVERWORLD_BANKS, ensureBankOpen, findNearestBank, walkFromBank } from '../../packages/core/src/bank-trip';
import { accountOf, openBot, settle } from '../../packages/core/src/bot';
import { depositAllFast, packKeepNeedsBank, parsePackKeep, type PackKeepItem, withdrawManyFast, withdrawPackKeep } from '../../packages/core/src/bank-fast';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { MINE_SOURCES, dueTarget, respawnSpotter } from '../../packages/core/src/gather';
import { accountServer } from '../../packages/core/src/quest-complete';
import { readWorldRoster } from '../../packages/core/src/site-census';
import { spotLateTicks } from '../../packages/core/src/spot-hold';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { RESPAWN_MARGIN_TICKS, clearWaits, nextWait, offlineRespawnAsk } from '../../packages/core/src/wait-offline';
import { isLiveWorld } from '../../packages/core/src/websocket-proxy';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { equipUsablePickaxeInPack, incidentalMiningGems, mineVisiblePack, ORE_AREAS } from '../../packages/workers/src/gather/mining';
import { respawnTicks } from '../../packages/workers/src/gather/mining-rotation';
import {
    HAMMER,
    SMITHING_INTERFACE,
    SMITH_POST_DELAY_TICKS,
    smithBatchClickOption,
    smithBatchTimeoutTicks,
} from '../../packages/workers/src/bank-artisan/smithing';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { leaveLighthouse, leaveTrollStronghold } from '../../packages/workers/src/quest/sweep-travel';
import {
    BRONZE_BAR, FALADOR_EAST_BANK, FALADOR_FURNACE_STAND, FALADOR_TELEPORT_RUNES, FALADOR_WEST_BANK, FIRES_A_CAST, FIRE_RUNE, IRON_ORE, KNIFE, NATURE_RUNE,
    NORMAL_LOG, PICKAXES, SUPERHEAT_MAGIC, castFalador, mine, smelt, superheater, walk,
} from './smith-unlock';
import { countById } from '../../packages/core/src/inventory-count';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';
import { QUEST_RESUME, type QuestResume } from '../../packages/workers/src/quest/resume';

/** mine.dbrow iron_rock_table rock_exp 350 at the 25x rate. */
const IRON_ORE_XP = 875;
export const COAL = 453, STEEL_BAR = 2353, STEEL_NAILS = 1539;
// MITHRIL_AXE=1: the same mine pass mines one mithril ore (mithril rocks 3035,9771 and 3037,9773, maps/m47_152.jm2,
// Mining 55) and 4 more coal, the Falador furnace smelts a mithril bar (an ore used on a furnace, smelting.rs2
// smelt_ore_single; Smithing 50) and Doric's anvil smiths a mithril axe (smithing.dbrow [mithril_axe], Smithing 51).
// The willow roll of a mithril axe is 40/125 against 32/100 for steel (trees.dbrow willow_tree_table), and the
// woodcutting worker takes the best axe from the pack or the bank.
export const MITHRIL_ORE = 447, MITHRIL_BAR = 2359, MITHRIL_AXE = 1355;
const MITHRIL_OR_BETTER_AXES = [1355, 1357, 1359];
// ADAMANT_AXE=1: the trip makes an adamant axe (48/150 a roll) in place of the mithril one. Hosted run 51300661252 chops
// Draynor willows to 99 in 3,469 to 3,705 ticks with it and in 4,151 to 4,365 with the mithril axe (seeds 7, 8, 9).
// The iron rocks of the same chamber lift Mining to 70 first, and that XP counts toward Mining 99. The adamantite rocks
// stand at 3035,9764, 3042,9772 and 3042,9774. A trip that cannot get the level makes the mithril axe, and so does one
// that finds the rocks bare after ROCK_WAITS logged-out waits (takeAdamantite).
export const ADAMANTITE_ORE = 449, ADAMANT_BAR = 2361, ADAMANT_AXE = 1357;
export type AxeTier = 'mithril' | 'adamant';
export const AXE_TIERS: Record<AxeTier, { metal: 'mithril' | 'adamantite'; axe: number; ore: number; bar: number; coal: number; mining: number; smithing: number }> = {
    mithril: { metal: 'mithril', axe: MITHRIL_AXE, ore: MITHRIL_ORE, bar: MITHRIL_BAR, coal: 4, mining: 55, smithing: 51 },
    adamant: { metal: 'adamantite', axe: ADAMANT_AXE, ore: ADAMANTITE_ORE, bar: ADAMANT_BAR, coal: 6, mining: 70, smithing: 71 },
};
/** Above this Woodcutting level too little chopping is left to repay the longer mine pass. */
const ADAMANT_AXE_MAX_WOODCUTTING = 80;
/** Ticks of iron mining for the level before the trip makes the mithril axe: other miners hold the rocks then. */
const MINING_LEVEL_CAP_TICKS = 900;
/** The part of the mine that the axe ores and the training iron stand in. */
const NORTH_CHAMBER = { x: 3040, z: 9770, tiles: 14 };
const inChamber = (t: { x: number; z: number }) =>
    Math.max(Math.abs(t.x - NORTH_CHAMBER.x), Math.abs(t.z - NORTH_CHAMBER.z)) <= NORTH_CHAMBER.tiles;
const ADAMANTITE = MINE_SOURCES[ADAMANTITE_ORE]!, CHAMBER_ADAMANTITE = ADAMANTITE.tiles.filter(inChamber);
/** mine.dbrow adamantite_rock_table rock_respawnrate, before the player count scales it. */
const ADAMANTITE_RESPAWN_TICKS = 800;
/** The players online that size the respawn when the world feed gives no count. */
const LIVE_PLAYERS_GUESS = 1_000;
/** Logged-out waits for an adamantite rock before the trip makes the mithril axe. One wait costs a relog on each open
 *  board, and the mithril axe costs about 1,130 ticks more at the willows. */
const ROCK_WAITS = 3;
/** The price of a rerun in the mine: the login and a look. A rock due back sooner is waited for on the iron. */
const ROCK_RERUN_TICKS = 15;
/** Looks at the rocks in one run, and the ore mined between two looks while they are bare. */
const ROCK_LOOKS = 40, ORE_BETWEEN_LOOKS = 3;
/** Whether the trip makes a mithril axe: asked for, no mithril or better axe owned, and the levels allow it. */
export const wantsMithrilAxe = (asked: boolean, ownedIds: Iterable<number>, mining: number, smithing: number) =>
    asked && mining >= 55 && smithing >= 51 && ![...ownedIds].some(id => MITHRIL_OR_BETTER_AXES.includes(id));
/** The axe that the trip makes, or null. An account that owns a mithril or better axe makes none. */
export function wantedAxe(asked: { mithrilAxe?: boolean; adamantAxe?: boolean }, ownedIds: Iterable<number>,
    levels: { mining: number; smithing: number; woodcutting: number }): AxeTier | null {
    const owned = [...ownedIds];
    if (!wantsMithrilAxe(!!(asked.mithrilAxe || asked.adamantAxe), owned, levels.mining, levels.smithing)) return null;
    return asked.adamantAxe && levels.smithing >= AXE_TIERS.adamant.smithing && levels.woodcutting <= ADAMANT_AXE_MAX_WOODCUTTING
        ? 'adamant' : 'mithril';
}
/**
 * Whether a started quest's journal stage already spent the nails (QUEST_RESUME spent lists, resume.ts): the sweep
 * resume then needs none, and a nail trip would also bank the quest kit it carries.
 */
export const nailsSpent = (spent: readonly number[] | undefined) => !!spent?.includes(STEEL_NAILS);
/** The trip ends with no work only when it needs no steel bar and no mithril axe; nails on hand leave an axe-only trip. */
export const tripDone = (bars: number, axe: unknown) => bars === 0 && !axe;
const COINS = 995, IRON_PLATEBODY = 1115;
export const DORIC_ANVIL = { id: 2782, x: 2950, z: 3451 };
export const DORIC_ANVIL_STAND = { x: 2951, z: 3451, level: 0 };
const FALADOR_GENERAL_STORE = { x: 2956, z: 3387, level: 0 };
const COIN_TOPUP_THRESHOLD = 6_500;
const MIN_BANK_PLATES_KEEP = 10;
// The dwarven mine under Falador: five iron rocks (3036-3045, 9769-9777) beside eleven coal rocks outside the Mining
// Guild (Mining 60; the account has 56). The gather takes the six rocks nearest the place it starts, so it starts on the
// walkable stand tile directly north of the (3044,9769) iron rock (loc 2093, solid). Coal rocks grow back, so a short
// gather tries again from the same place.
export const DWARVEN_MINE_IRON = { x: 3044, z: 9770, level: 0 };
export const MINING_GUILD_DOOR = { level: 0, x: 3046, z: 9756 } as const;
/** The tile before that door in the guild. */
export const GUILD_DOOR_SIDE = { x: 3046, z: 9755, level: 0 };
// The Falador ladder opens into the guild. A coal-only trip can stay there
// instead of crossing the door twice and waiting for northern rock respawns.
export function steelMineTarget(mining: number, coalOnly: boolean) {
    return coalOnly && mining >= 60 ? ORE_AREAS['coal-guild'].mine : DWARVEN_MINE_IRON;
}
/**
 * Ore goals for one steel-nails/axe mine pass. Mine northern-chamber ores (iron, mithril, adamantite) before coal:
 * coal can step south into the Mining Guild (door 3046,9756), from which the furnace leg climbs straight up the
 * guild ladder (3020,9739) without backtracking north through the door.
 */
export function steelMineGoals(need: number, axe: AxeTier | null): [number, number][] {
    const tier = axe && AXE_TIERS[axe];
    return [
        [IRON_ORE, need],
        ...(tier ? [[tier.ore, 1] as [number, number]] : []),
        [COAL, need * 2 + (tier ? tier.coal : 0)],
    ];
}
/** What the pack still lacks before the furnace. An axe bar in the pack needs neither its ore nor its coal. */
export function steelTripGoals(count: (id: number) => number, bars: number, axe: AxeTier | null): [number, number][] {
    return steelMineGoals(Math.max(0, bars - count(STEEL_BAR)), axe && count(AXE_TIERS[axe].bar) === 0 ? axe : null);
}
/**
 * GUILD_COAL=1: with Mining 60 the trip mines its coal among the 37 rocks of the Mining Guild. The guild lies on the walk
 * from the north chamber to the furnace (35 and 77 tiles against 112 straight). The gather ranks the rocks by the straight
 * distance from where it starts, and the 8 rocks outside the guild are nearer to the chamber: the trip walks in first.
 * The area holds each guild rock and none of the rocks outside (the nearest is 3041,9760).
 *
 * The adamant trip mines that coal first: its 22,500 XP then count toward the Mining 70 of the adamantite rock, and it
 * leaves by the stairs beside the north chamber. The setting also starts at the Falador east bank, which stands between
 * the castle and both ways down, and wields the pickaxe, so that the log of the 3-tick swing stays to the last ore.
 * Practice cases: extra:steel-nails-12-guild-coal with its stops, extra:steel-nails-12-mined.
 */
export const GUILD_FIELD = { ...ORE_AREAS['coal-guild'].mine, tiles: 22 };
const inGuildField = (t: { x: number; z: number }) =>
    Math.max(Math.abs(t.x - GUILD_FIELD.x), Math.abs(t.z - GUILD_FIELD.z)) <= GUILD_FIELD.tiles;
const GUILD_ROCKS = MINE_SOURCES[COAL]!.tiles.filter(inGuildField);
/** Asked for each ore, because the iron of the adamant axe lifts Mining from 56 to 70 in the same trip. */
export const minesInGuild = (asked: boolean | undefined, id: number, mining: number) => !!asked && id === COAL && mining >= 60;
type Stock = readonly { id: number; amount: number }[];
/**
 * STEEL_SUPERHEAT=1 beside GUILD_COAL=1: Superheat Item makes the bars in the mine (superheat.rs2: one nature and four
 * fires a bar, two coal and an iron ore make steel), and a Falador Teleport leaves it. The trip needs no furnace then, 112
 * tiles from the north chamber. The casts run on the walk from the guild to the chamber. Two make room for the last coal.
 * Magic under 43 or a short rune leaves the bars to the furnace.
 * Practice cases: extra:steel-nails-12-superheat with its stops and without runes.
 */
export const heatRunes = (casts: number): Stock => casts < 1 ? [] : [{ id: NATURE_RUNE, amount: casts }, { id: FIRE_RUNE, amount: FIRES_A_CAST * casts }];
/** The most casts beside the teleport runes. The last cast holds the bars before it and three ores, and the kit takes 8 slots:
 *  the runes of the casts and of the teleport, the knife, the log and the hammer or its coin. */
export const TELEPORT_CASTS = 28 - 8 - 2;
/** What the trip takes for `casts` bars: the runes of the casts with those of the teleport, the casts alone, or none. */
export function tripRunes(casts: number, magic: number, owned: (id: number) => number): Stock {
    const has = (want: Stock) => want.every(r => owned(r.id) >= r.amount), heat = heatRunes(casts), all = [...heat, ...FALADOR_TELEPORT_RUNES];
    return magic < SUPERHEAT_MAGIC || casts < 1 || !has(heat) ? [] : casts <= TELEPORT_CASTS && has(all) ? all : heat;
}
/** Clears any stale cant_reach temporary block on the Mining Guild door (3046,9756) once the player has Mining 60+. */
export function clearMiningGuildDoorBlock(
    sdk: { blockDoorTemporarily?: (level: number, x: number, z: number, ttlMs?: number) => boolean },
    mining: number,
): void {
    if (mining >= 60) sdk.blockDoorTemporarily?.(MINING_GUILD_DOOR.level, MINING_GUILD_DOOR.x, MINING_GUILD_DOOR.z, 0);
}
// Break the cross-mountain search at the Mining Guild surface entrance. Only a miner
// with guild access and no law rune needs this leg. The router owns the ladder.
export function guildApproach(x: number, z: number, level: number, mining: number, laws: number) {
    return level === 0 && x < 2850 && z < 3520 && mining >= 60 && laws === 0
        ? { x: 3019, z: 3341, level: 0 } : undefined;
}
const MINE_ROUNDS = 4;
/** The iron pass between two looks at bare mithril rocks: its XP counts toward Mining 99. */
const BARE_ROCK_IRON_TICKS = 60;
const NAILS = smithRecipe(STEEL_NAILS);
export const BRONZE_WIRE = 1794;
const WIRE = smithRecipe(BRONZE_WIRE);
/** The nails of a trip that has no runes for its bars (LEAST=): the furnace takes one pack of ores. */
export const nailGoal = (nails: number, least: number | undefined, heated: boolean) => heated || least === undefined ? nails : Math.min(nails, least);
// Steel bars for a nail count: the anvil makes NAILS.amount (2) a bar.
export const steelBarsFor = (nails: number, held = 0) => Math.max(0, Math.ceil((nails - held) / NAILS.amount));

/** Chooses the nearest bank first when starting far from Falador so banked nails avoid a cross-map walk. */
export function pickInitialBank(
    pos: { x: number; z: number; level: number } | undefined,
    banks?: readonly { x: number; z: number; level: number }[],
): { x: number; z: number; level: number } {
    if (!pos) return FALADOR_WEST_BANK;
    if (pos.level === 0 && Math.max(Math.abs(pos.x - FALADOR_WEST_BANK.x), Math.abs(pos.z - FALADOR_WEST_BANK.z)) <= 80) {
        return FALADOR_WEST_BANK;
    }
    const candidates = banks ?? OVERWORLD_BANKS.map(b => b.coord);
    const first = candidates.length > 0 ? candidates[0] : (banks === undefined ? findNearestBank(pos).coord : FALADOR_WEST_BANK);
    if (!first) return FALADOR_WEST_BANK;
    if (first.level === 0 && Math.max(Math.abs(first.x - FALADOR_WEST_BANK.x), Math.abs(first.z - FALADOR_WEST_BANK.z)) <= 20) {
        return FALADOR_WEST_BANK;
    }
    return { x: first.x, z: first.z, level: first.level };
}

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const bankCount = (s: Session, id: number) =>
    countById((s.sdk.getState()?.bank?.items ?? []), id);

async function openFaladorGeneralStore(s: Session) {
    for (let i = 0; i < 6 && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.findNearbyNpc(/^shop (keeper|assistant)$/i);
        if (npc) {
            const op = npc.optionsWithIndex?.find(o => /trade/i.test(o.text))?.opIndex ?? 3;
            await s.sdk.sendInteractNpc(npc.index, op);
            if (await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 8 })) break;
        }
        const sh = await s.bot.openShop(/^shop (keeper|assistant)$/i);
        if (sh.success || s.sdk.getState()?.shop?.isOpen) break;
        await waitTicks(s, 1);
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error('Falador General Store did not open');
}

/** Whether the trip buys its hammer: none in the pack, worn or banked. */
export const needsHammer = (ownedIds: Iterable<number>) => ![...ownedIds].includes(HAMMER);

/** Buys one hammer (1 coin). The store stands on the walk from the Falador furnace to Doric's anvil. */
async function buyHammer(s: Session) {
    await walk(s, FALADOR_GENERAL_STORE, 'Falador general store');
    await openFaladorGeneralStore(s);
    const row = s.sdk.getState()?.shop?.shopItems.find(i => i.id === HAMMER && i.count > 0);
    if (!row) throw Error('no hammer in the Falador General Store');
    const bought = await s.bot.buyFromShop(row, 1);
    await s.bot.closeInterface();
    if (held(s, HAMMER) === 0) throw Error(`hammer not bought: ${bought.message}`);
    console.log(`STEEL_NAILS_HAMMER ${JSON.stringify({ bought: true, tick: s.tick() })}`);
}

async function topUpCoinsFromBankPlates(s: Session) {
    for (let trip = 0; trip < 4; trip++) {
        const totalCoins = held(s, COINS) + bankCount(s, COINS);
        const bankPlates = bankCount(s, IRON_PLATEBODY);
        if (totalCoins >= COIN_TOPUP_THRESHOLD || bankPlates < MIN_BANK_PLATES_KEEP * 2) return;
        const freeSlots = 28 - s.sdk.getInventory().length;
        const sellCount = Math.min(freeSlots, bankPlates - MIN_BANK_PLATES_KEEP);
        if (sellCount <= 0) return;
        const plateRow = s.sdk.getState()?.bank?.items.find(i => i.id === IRON_PLATEBODY && i.count > 0);
        if (!plateRow) return;
        if (!(await s.bot.withdrawItem(plateRow, sellCount)).success) throw Error('iron platebody withdraw refused');
        await waitUntil(s, () => held(s, IRON_PLATEBODY) > 0, { timeoutTicks: 4 });
        await walkFromBank(s, () => walk(s, FALADOR_GENERAL_STORE, 'Falador general store'));
        await openFaladorGeneralStore(s);
        const plate = s.sdk.getInventory().find(i => i.id === IRON_PLATEBODY);
        if (plate) await s.bot.sellToShop(plate, held(s, IRON_PLATEBODY));
        await s.bot.closeInterface();

        await walk(s, FALADOR_WEST_BANK, 'Falador bank');
        if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Falador bank did not reopen after platebody sale');
        }
        await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
    }
}

async function withdraw(s: Session, id: number, what: string, count = 1) {
    if (held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id)) return;
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === id);
    if (!row) throw Error(`no ${what} in the bank`);
    if (!(await s.bot.withdrawItem(row, count)).success) throw Error(`${what} withdraw refused`);
    await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
}

const HAMMER_COINS = 5;

// smithing.rs2 [proc,smithing_anvil] takes 5 ticks per item inside Make 5 / Make 10 (p_delay(1) = 2t, inv_del/inv_add,
// p_delay(2) = 3t), and leaves the player delayed for SMITH_POST_DELAY_TICKS (3t) after the last bar leaves the pack.
// A use-on-anvil or walk sent inside that delay is refused: wait out the full 5t/item batch and the 3t trailing delay.
export async function smithNails(s: Session, bars: number): Promise<number> {
    const start = held(s, STEEL_NAILS);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < bars * 3 + 6 && held(s, STEEL_BAR) > 0 && held(s, STEEL_NAILS) - start < bars * NAILS.amount; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === STEEL_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const r = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!r.success) throw Error(`anvil use refused: ${r.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) {
                if (++idle >= 3) throw Error('the smithing window did not open in 3 tries');
                continue;
            }
        }
        const before = held(s, STEEL_BAR);
        const left = bars - Math.floor((held(s, STEEL_NAILS) - start) / NAILS.amount);
        const click = smithBatchClickOption(left, before);
        await s.sdk.sendClickComponentWithOption(NAILS.component, click.option, NAILS.slot);
        const goal = before - click.count;
        const used = await waitUntil(s, () => held(s, STEEL_BAR) < before, { timeoutTicks: 8 });
        if (used) {
            await waitUntil(s, () => held(s, STEEL_BAR) <= goal || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: smithBatchTimeoutTicks(click.count) });
            if (!s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
        }
        idle = used ? 0 : idle + 1;
        console.log(`STEEL_NAILS_SMITH ${JSON.stringify({ tries, option: click.option, used, bars: held(s, STEEL_BAR), nails: held(s, STEEL_NAILS) })}`);
        if (idle >= 3) throw Error('3 nail clicks used no bar');
    }
    return held(s, STEEL_NAILS) - start;
}

/** The items spent at `stage`. The pack tells how far a stage with several parts is: with the lighthouse key and no plank, both halves of the bridge stand. */
export const spentAt = (s: Session, r: Pick<QuestResume, 'spent'>, stage: number): readonly number[] => r.spent?.(stage, id => held(s, id)) ?? [];

/** The items a started quest has spent at its journal stage; undefined when the quest is not started. */
async function questSpent(s: Session, key: string): Promise<readonly number[] | undefined> {
    const r = QUEST_RESUME[key];
    if (!r?.spent) throw Error(`QUEST=${key} has no resume spent list (packages/workers/src/quest/resume.ts)`);
    const state = () => questFlags(s.client)?.find(f => r.title.test(f.name))?.state ?? 'unknown';
    await waitUntil(s, () => state() !== 'unknown', { timeoutTicks: 20 });
    if (state() !== 'started') return undefined;
    const stage = await readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, r.key, r.title, r.stage);
    const spent = spentAt(s, r, stage);
    console.log(`STEEL_NAILS_QUEST ${JSON.stringify({ quest: key, stage, spent })}`);
    return spent;
}

export async function smithBronzeWire(s: Session, want: number): Promise<number> {
    const start = held(s, BRONZE_WIRE);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < want * 3 + 6 && held(s, BRONZE_BAR) > 0 && held(s, BRONZE_WIRE) - start < want; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === BRONZE_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const u = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!u.success) throw Error(`anvil use refused: ${u.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) {
                if (++idle >= 3) throw Error('the smithing window did not open for bronze wire in 3 tries');
                continue;
            }
        }
        const before = held(s, BRONZE_BAR);
        const left = want - (held(s, BRONZE_WIRE) - start);
        const click = smithBatchClickOption(left, before);
        const goal = Math.max(0, before - click.count);
        await s.sdk.sendClickComponentWithOption(WIRE.component, click.option, WIRE.slot);
        const used = await waitUntil(s, () => held(s, BRONZE_BAR) < before, { timeoutTicks: 8 });
        if (used) {
            await waitUntil(
                s,
                () => held(s, BRONZE_BAR) <= goal || held(s, BRONZE_WIRE) - start >= want || !!s.sdk.getDialog()?.isOpen,
                { timeoutTicks: smithBatchTimeoutTicks(click.count) },
            );
            if (!s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
        }
        idle = used ? 0 : idle + 1;
        console.log(`STEEL_NAILS_WIRE ${JSON.stringify({ tries, option: click.option, used, bars: held(s, BRONZE_BAR), wire: held(s, BRONZE_WIRE) })}`);
        if (idle >= 3) throw Error('3 bronze wire clicks used no bar');
    }
    return held(s, BRONZE_WIRE) - start;
}

export async function smithAxe(s: Session, tier: AxeTier = 'mithril'): Promise<void> {
    const { axe, bar: barId } = AXE_TIERS[tier];
    const r = smithRecipe(axe);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    for (let tries = 0; tries < 3 && held(s, axe) === 0 && held(s, barId) > 0; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === barId)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const u = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!u.success) throw Error(`anvil use refused: ${u.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) continue;
        }
        await s.sdk.sendClickComponentWithOption(r.component, 1, r.slot);
        const made = await waitUntil(s, () => held(s, axe) > 0, { timeoutTicks: 8 });
        if (made && !s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
    }
    console.log(`STEEL_NAILS_AXE ${JSON.stringify({ tier, axe: held(s, axe), bars: held(s, barId) })}`);
    if (held(s, axe) === 0) throw Error(`the ${tier} axe was not smithed`);
}

/**
 * Mines iron in the north chamber until Mining `to`, and drops the ore above `keep` with the gems. False when the rocks
 * give too little: the caller then makes the mithril axe. `late` keeps only the last ores before the level: a pack with
 * the coal has few free slots. `laterXp`: the Mining XP that the trip gets after this pass.
 */
export async function trainMiningOnIron(s: Session, to: number, keep: number,
    dig: typeof mine = mine, capTicks = MINING_LEVEL_CAP_TICKS, late = false, laterXp = 0): Promise<boolean> {
    const start = s.tick();
    const skill = () => s.sdk.getSkill('Mining');
    const oresLeft = () => Math.max(0, Math.ceil((xpForLevel(to) - laterXp - (skill()?.experience ?? 0)) / IRON_ORE_XP));
    const drop = () => dropSpareOre(s, late ? Math.max(0, keep - oresLeft()) : keep);
    let stale = 0, ores = 0;
    if (late && oresLeft() > 0) await drop();
    const trained = () => (skill()?.baseLevel ?? 0) >= to || (laterXp > 0 && oresLeft() === 0);
    while (!trained() && stale < 2 && s.tick() - start < capTicks) {
        const xp = skill()?.experience ?? 0;
        const left = oresLeft();
        const count = Math.max(1, Math.min(left, 28 - s.sdk.getInventory().length));
        const error = await dig(s, [{ id: IRON_ORE, count, how: 'mine' }], NORTH_CHAMBER).then(() => null, String);
        const gained = Math.round(((skill()?.experience ?? 0) - xp) / IRON_ORE_XP);
        ores += gained;
        stale = gained > 0 ? 0 : stale + 1;
        if (error) console.log(`STEEL_NAILS_TRAIN ${JSON.stringify({ error, stale })}`);
        await drop();
    }
    const done = trained();
    console.log(`STEEL_NAILS_TRAIN ${JSON.stringify({ done, mining: skill()?.baseLevel, ores, ticks: s.tick() - start })}`);
    return done;
}

/** The respawn of an adamantite rock with the players online: 800 ticks in an empty world, 540 with 1,300 players. */
function adamantiteRespawn(s: Session): () => number {
    const live = isLiveWorld(accountServer(s.name));
    let players = live ? LIVE_PLAYERS_GUESS : 1;
    if (live) void readWorldRoster().then(rows => { if (rows.length > 0) players = rows.length; }, () => {});
    return () => respawnTicks(ADAMANTITE_RESPAWN_TICKS, players);
}

/** Whether a rock of the chamber is up; null when its tile is not in view. A mined rock is a bare "Rocks" loc. */
const adamantiteUp = (locs: readonly { id: number; x: number; z: number }[], t: { x: number; z: number }): boolean | null => {
    const here = locs.filter(l => l.x === t.x && l.z === t.z);
    return here.length ? here.some(l => ADAMANTITE.locs.includes(l.id)) : null;
};

/**
 * Lifts Mining to 70 and takes one adamantite ore in the north chamber. False gives the mithril axe. The rocks stand in
 * view of the iron, so the trip times each one from its first tick in the chamber. While all are bare it mines the iron
 * and the coal that it needs, with one slot left for the ore. Then the error asks for a logged-out wait until the first
 * rock is back: the row runner waits and runs the step again (wait-offline.ts), and the trip goes on in the mine.
 * Practice case: extra:steel-nails-12-adamant-axe-bare-rocks.
 */
export async function takeAdamantite(s: Session, want: { need: number; coal: number; late?: boolean }, dig: typeof mine = mine,
    respawn = adamantiteRespawn(s), tiles = CHAMBER_ADAMANTITE): Promise<boolean> {
    const rocks = respawnSpotter<readonly { id: number; x: number; z: number }[]>({
        tiles, isUp: adamantiteUp, tickMs: 1, maxRespawnTicks: ADAMANTITE_RESPAWN_TICKS, continuityTicks: 10, trackUnknown: true,
    });
    const look = () => { rocks.observe(s.sdk.getState()?.nearbyLocs ?? [], s.tick()); return rocks.snapshot(s.tick()); };
    const gather = (id: number, count: number) => dig(s, [{ id, count, how: 'mine' }], NORTH_CHAMBER)
        .catch(err => console.log(`STEEL_NAILS_MINE ${JSON.stringify({ id, held: held(s, id), err: String(err) })}`));
    const key = `${s.name}:adamantite`, empty = new Set<number>();
    look();
    const off = s.onTick(look);
    try {
        if (!await trainMiningOnIron(s, AXE_TIERS.adamant.mining, want.need, dig, MINING_LEVEL_CAP_TICKS, want.late)) return false;
        for (let looks = 0; looks < ROCK_LOOKS; looks++) {
            const spot = look();
            if (spot.rocks.some(r => r.up !== false)) {
                if (s.sdk.getInventory().length >= 28) await dropSpareOre(s, want.need);
                if (want.late) await makeSteelSpace(s, 1, true, DWARVEN_MINE_IRON);
                await gather(ADAMANTITE_ORE, 1);
                if (held(s, ADAMANTITE_ORE) > 0) { clearWaits(key); return true; }
                continue;
            }
            const free = 27 - s.sdk.getInventory().length;
            const work = ([[IRON_ORE, want.need], [COAL, want.coal]] as const).find(([id, goal]) => held(s, id) < goal && !empty.has(id));
            if (work && free > 0) {
                const [id, goal] = work, before = held(s, id);
                await gather(id, Math.min(ORE_BETWEEN_LOOKS, goal - before, free));
                if (held(s, id) <= before) empty.add(id);
                continue;
            }
            const late = spotLateTicks(ADAMANTITE_RESPAWN_TICKS);
            const due = Math.max(0, (dueTarget(spot, s.tick(), respawn(), late) ?? dueTarget(spot, s.tick(), ADAMANTITE_RESPAWN_TICKS, late))?.dueTicks ?? 0);
            const ask = offlineRespawnAsk({ waitTicks: due + RESPAWN_MARGIN_TICKS, rerunCostTicks: ROCK_RERUN_TICKS });
            if (!ask) {
                await trainMiningOnIron(s, 99, want.need, dig, Math.max(1, due));
                continue;
            }
            const n = nextWait(key, ROCK_WAITS);
            if (!n) return false;
            throw Error(`adamantite rocks bare, wait ${n} of ${ROCK_WAITS} ${ask}`);
        }
        return false;
    } finally { off(); }
}

/**
 * Whether a trip goes on where it stands: in the north chamber with a pickaxe, and the hammer or the coin for one. A
 * rerun after a logged-out wait and a restart then save the way to the Falador bank and back. Nails in the bank need it.
 * With GUILD_COAL=1 the guild counts as the mine too.
 */
export const goesOnInMine = (at: { x: number; z: number }, owned: readonly number[], banked: readonly number[], guild = false): boolean =>
    (inChamber(at) || (guild && inGuildField(at))) && PICKAXES.some(id => owned.includes(id)) && hasHammerMoney(owned) && !banked.includes(STEEL_NAILS);
const hasHammerMoney = (owned: readonly number[]) => owned.includes(HAMMER) || owned.includes(COINS);

async function dropSpareOre(s: Session, keep: number) {
    const spare = () => {
        const pack = s.sdk.getInventory();
        return [...pack.filter(i => i.id === IRON_ORE).slice(keep), ...pack.filter(i => incidentalMiningGems.includes(i.id))];
    };
    for (let tries = 0; tries < 10 && spare().length > 0; tries++) {
        await Promise.all(spare().slice(0, 5).map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
        await waitTicks(s, 1);
    }
}

const ARROW_SHAFTS = 52;

// A gem can fill the last slot instead of the ore. Keep the reset log through the bulk
// of the trip. Only release it for the last ore and only with a confirmed bank spare.
export function steelPackSpace(pack: readonly { id: number; slot: number }[], missing: number, spareLog: boolean) {
    if (missing <= 0 || pack.length < 28) return { kind: 'ready' } as const;
    const log = pack.find(i => i.id === NORMAL_LOG);
    if (missing === 1 && spareLog && log) return { kind: 'log', slot: log.slot } as const;
    // A knife cut that ran to its end leaves arrow shafts.
    const shafts = pack.find(i => i.id === ARROW_SHAFTS);
    if (shafts) return { kind: 'spent', slot: shafts.slot } as const;
    if (pack.some(i => incidentalMiningGems.includes(i.id))) return { kind: 'bank' } as const;
    // The knife resets the swing only with a log.
    const knife = log ? undefined : pack.find(i => i.id === KNIFE);
    if (knife) return { kind: 'spent', slot: knife.slot } as const;
    return { kind: 'blocked' } as const;
}

async function bankSteelGems(s: Session) {
    const bank = OVERWORLD_BANKS.find(b => b.name === 'Falador East')!.coord;
    await walk(s, bank, 'steel gem deposit');
    if (!(await ensureBankOpen(s, { targetBank: bank, boundsRadius: 4 })).ok) throw Error('steel gem bank did not open');
    await depositPack(s, i => !incidentalMiningGems.includes(i.id));
    await s.bot.closeBank();
}

export async function makeSteelSpace(s: Session, missing: number, spareLog: boolean, target: typeof DWARVEN_MINE_IRON,
    deposit = bankSteelGems, travel = walk) {
    const action = steelPackSpace(s.sdk.getInventory(), missing, spareLog);
    if (action.kind === 'ready') return;
    if (action.kind === 'log') {
        await s.direct({ type: 'dropItem', slot: action.slot, reason: 'SDK' });
        if (await waitUntil(s, () => s.sdk.getInventory().length < 28 && !held(s, NORMAL_LOG), { timeoutTicks: 3 })) {
            console.log('STEEL_NAILS_SPACE spare-log');
            return;
        }
    }
    if (action.kind === 'spent') {
        await s.direct({ type: 'dropItem', slot: action.slot, reason: 'SDK' });
        if (await waitUntil(s, () => s.sdk.getInventory().length < 28, { timeoutTicks: 3 })) {
            console.log('STEEL_NAILS_SPACE spent-item');
            return;
        }
    }
    if (s.sdk.getInventory().length < 28) return;
    if (!s.sdk.getInventory().some(i => incidentalMiningGems.includes(i.id))) throw Error('no spare space for steel ores');
    await deposit(s);
    if (s.sdk.getInventory().length >= 28) throw Error('no free slot after steel gem deposit');
    console.log('STEEL_NAILS_SPACE banked-gems');
    // Gather ranks by coordinates. From the surface the underground rocks fall outside its candidate list.
    await travel(s, target, 'return to mine after steel gem deposit');
}

/**
 * PACK_KEEP=<item id>:<count>,...: what the next rows carry. The trip takes it at the Falador west bank between the furnace
 * and the anvil, 14 tiles off that walk, because the ores fill the pack before it.
 */
async function takeNextKit(s: Session, keep: readonly PackKeepItem[]) {
    if (!packKeepNeedsBank(keep, s.sdk.getInventory(), s.bankView?.())) return;
    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) throw Error('Falador bank did not open');
    const keepIds = new Set(keep.flatMap(k => [k.id, ...(k.alts ?? [])]));
    const dropIds = [KNIFE, NORMAL_LOG].filter(id => !keepIds.has(id) && held(s, id) > 0);
    if (dropIds.length) await depositAllFast(s as any, dropIds);
    await withdrawPackKeep(s as any, keep);
    await s.bot.closeBank();
}

export async function steelNails(s: Session, nails = 12, opts: { mithrilAxe?: boolean; adamantAxe?: boolean; guildCoal?: boolean; superheat?: boolean; barsOnly?: boolean; keep?: readonly PackKeepItem[]; least?: number; bronzeWire?: number } = {}) {
    const start = s.tick();
    const barsWanted = () => steelBarsFor(nails, opts.barsOnly ? 0 : held(s, STEEL_NAILS));
    let bars = barsWanted();
    if (opts.barsOnly && held(s, STEEL_BAR) >= bars) return { nails: held(s, STEEL_NAILS), bars, ticks: 0 };
    const axeWanted = (ids: Iterable<number>) =>
        wantedAxe(opts, ids, {
            mining: s.sdk.getSkill('Mining')?.baseLevel ?? 0,
            smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0,
            woodcutting: s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1,
        });
    const ownedIds = (withBank: boolean) =>
        [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(withBank ? s.sdk.getState()?.bank?.items ?? [] : [])].map(i => i.id);
    // The bank can hold the axe, so the pack alone ends the trip only when no axe is asked for.
    if (tripDone(bars, axeWanted(ownedIds(false)))) return { nails: held(s, STEEL_NAILS), bars: 0, ticks: 0 };
    const exit = await leaveTrollStronghold(s);
    if (!exit.ok) throw Error(exit.detail ?? 'Troll Stronghold exit failed');
    const lh = await leaveLighthouse(s);
    if (!lh.ok) throw Error(lh.detail ?? 'Lighthouse exit failed');
    const at = s.sdk.getState()?.player, banked = (s.bankView?.() ?? []).map(i => i.id);
    const { guildCoal, superheat, keep = [], bronzeWire } = opts;
    const inMine = !!at && goesOnInMine({ x: at.worldX, z: at.worldZ }, ownedIds(false), banked, guildCoal);
    // A trip that stopped after the mine holds its ores or bars: the furnace is next, and the bank would take them.
    const loaded = !!guildCoal && hasHammerMoney(ownedIds(false)) && !banked.includes(STEEL_NAILS)
        && steelTripGoals(id => held(s, id), bars, axeWanted([...ownedIds(false), ...banked])).every(([id, goal]) => held(s, id) >= goal);
    if (at && (inMine || loaded)) {
        const axe = axeWanted([...ownedIds(false), ...banked]);
        console.log(`STEEL_NAILS_IN_MINE ${JSON.stringify({ at: [at.worldX, at.worldZ], bars, axe, loaded })}`);
        if (!tripDone(bars, axe)) return finishSteelTrip(s, { bars, nails, axe, spareLog: banked.includes(NORMAL_LOG), start, barsOnly: opts.barsOnly, guildCoal, superheat, keep, bronzeWire });
    }
    const prepBank = async () => {
        await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
        if (held(s, NORMAL_LOG) > 1) {
            const extra = s.sdk.getInventory().find(i => i.id === NORMAL_LOG);
            if (extra) await s.bot.depositItem(extra, held(s, NORMAL_LOG) - 1);
        }
    };
    const withdrawBankedNails = async () => {
        if (opts.barsOnly) return;
        const bankNailsRow = s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_NAILS && i.count > 0);
        if (bankNailsRow && held(s, STEEL_NAILS) < nails) {
            const want = Math.min(nails - held(s, STEEL_NAILS), bankNailsRow.count);
            const goalNails = held(s, STEEL_NAILS) + want;
            if (want > 0) {
                await s.bot.withdrawItem(bankNailsRow, want);
                await waitUntil(s, () => held(s, STEEL_NAILS) >= goalNails, { timeoutTicks: 4 });
            }
        }
    };
    const p = s.sdk.getState()?.player;
    const startBank = pickInitialBank(
        p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined,
        p ? nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, accountOf(s)) : [],
    );
    const firstBank = guildCoal && startBank === FALADOR_WEST_BANK ? FALADOR_EAST_BANK : startBank;
    const isFalador = firstBank.level === FALADOR_WEST_BANK.level
        && firstBank.x === FALADOR_WEST_BANK.x
        && firstBank.z === FALADOR_WEST_BANK.z;
    let prepared = false;
    if (!isFalador) {
        await walk(s, firstBank, 'nearest bank');
        if ((await ensureBankOpen(s as any, { targetBank: firstBank, boundsRadius: 6 })).ok) {
            await prepBank();
            await withdrawBankedNails();
            bars = barsWanted();
            const axeHere = axeWanted(ownedIds(true));
            if (tripDone(bars, axeHere)) {
                await s.bot.closeBank();
                return { nails: held(s, STEEL_NAILS), bars: 0, smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, ticks: s.tick() - start };
            }
            // Only the plate sale needs Falador. The local bank can issue all mining supplies.
            prepared = held(s, COINS) + bankCount(s, COINS) >= COIN_TOPUP_THRESHOLD || bankCount(s, IRON_PLATEBODY) < MIN_BANK_PLATES_KEEP * 2;
        }
    }
    if (!prepared) {
        await walkFromBank(s, () => walk(s, FALADOR_WEST_BANK, 'Falador bank'));
        if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) throw Error('Falador bank did not open');
        await prepBank();
        await topUpCoinsFromBankPlates(s);
        await withdrawBankedNails();
    }
    bars = barsWanted();
    const axe = axeWanted(ownedIds(true));
    if (tripDone(bars, axe)) {
        await s.bot.closeBank();
        return { nails: held(s, STEEL_NAILS), bars: 0, smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, ticks: s.tick() - start };
    }
    if (needsHammer(ownedIds(true))) await withdraw(s, COINS, 'hammer and no coin', HAMMER_COINS);
    else await withdraw(s, HAMMER, 'hammer');
    if (!s.sdk.getEquipment().some(e => PICKAXES.includes(e.id)) && !PICKAXES.some(id => held(s, id) > 0)) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        if (!row) throw Error('no pickaxe in the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
    }
    if (held(s, KNIFE) === 0) {
        const knifeRow = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE);
        if (knifeRow) await s.bot.withdrawItem(knifeRow, 1);
    }
    if (held(s, KNIFE) > 0 && held(s, NORMAL_LOG) === 0) {
        const logRow = s.sdk.getState()?.bank?.items.find(i => i.id === NORMAL_LOG);
        if (logRow) await s.bot.withdrawItem(logRow, 1);
    }
    const barNeed = Math.max(0, bars - held(s, STEEL_BAR));
    const barRow = barNeed > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_BAR) : undefined;
    if (barRow && barRow.count > 0) {
        const take = Math.min(barNeed, barRow.count, 28 - s.sdk.getInventory().length);
        if (take > 0) {
            await s.bot.withdrawItem(barRow, take);
            await waitUntil(s, () => held(s, STEEL_BAR) > 0, { timeoutTicks: 4 });
        }
    }
    // The runes before the ores, which can fill the pack. Without the runes of all casts the trip makes the fewer nails.
    if (superheat) {
        const casts = Math.max(0, bars - held(s, STEEL_BAR)) + (axe ? 1 : 0);
        const runes = tripRunes(casts, s.sdk.getSkill('Magic')?.level ?? 1, id => held(s, id) + bankCount(s, id));
        const lacks = runes.map(r => ({ id: r.id, amount: r.amount - held(s, r.id) })).filter(r => r.amount > 0);
        if (lacks.length) await withdrawManyFast(s as any, lacks);
        console.log(`STEEL_NAILS_RUNES ${JSON.stringify({ casts, runes: runes.map(r => ({ ...r, held: held(s, r.id) })) })}`);
        nails = nailGoal(nails, opts.least, casts < 1 || heatRunes(casts).every(r => held(s, r.id) >= r.amount));
        bars = barsWanted();
    }
    const need = Math.max(0, bars - held(s, STEEL_BAR));
    if (need > 0) {
        const ironWant = Math.max(0, need - held(s, IRON_ORE));
        const ironRow = ironWant > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === IRON_ORE) : undefined;
        if (ironRow && ironRow.count > 0) {
            const take = Math.min(ironWant, ironRow.count, 28 - s.sdk.getInventory().length);
            if (take > 0) {
                await s.bot.withdrawItem(ironRow, take);
                await waitUntil(s, () => held(s, IRON_ORE) >= take, { timeoutTicks: 4 });
            }
        }
        const coalWant = Math.max(0, need * 2 - held(s, COAL));
        const coalRow = coalWant > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === COAL) : undefined;
        if (coalRow && coalRow.count > 0) {
            const take = Math.min(coalWant, coalRow.count, 28 - s.sdk.getInventory().length);
            if (take > 0) {
                await s.bot.withdrawItem(coalRow, take);
                await waitUntil(s, () => held(s, COAL) >= take, { timeoutTicks: 4 });
            }
        }
    }
    const spareLog = bankCount(s, NORMAL_LOG) > 0;
    await s.bot.closeBank();
    return finishSteelTrip(s, { bars, nails, axe, spareLog, start, barsOnly: opts.barsOnly, guildCoal, superheat, keep, bronzeWire });
}

export async function finishSteelTrip(s: Session, plan: { bars: number; nails: number; axe: AxeTier | null; spareLog: boolean; start: number; barsOnly?: boolean; guildCoal?: boolean; superheat?: boolean; keep?: readonly PackKeepItem[]; bronzeWire?: number }) {
    const { bars, nails, start } = plan;
    let axe = plan.axe;
    // The adamant pack needs 29 slots with the tools and the coins. The next chop takes a new log from the trees.
    const spareLog = plan.spareLog || axe === 'adamant';
    const need = () => Math.max(0, bars - held(s, STEEL_BAR));
    const axeBar = () => !!axe && held(s, AXE_TIERS[axe].bar) > 0;
    const goals = () => steelTripGoals(id => held(s, id), bars, axe);
    const goalOf = (id: number) => goals().find(([ore]) => ore === id)?.[1] ?? 0;
    const castsLeft = () => need() + (axe && !axeBar() ? 1 : 0);
    const inMine = () => (s.sdk.getState()?.player?.worldZ ?? 0) > 6400;
    const heater = plan.superheat ? await superheater(s) : null;
    const hot = () => !!heater && castsLeft() > 0 && (s.sdk.getSkill('Magic')?.level ?? 1) >= SUPERHEAT_MAGIC
        && heatRunes(castsLeft()).every(r => held(s, r.id) >= r.amount);
    const steelReady = () => Math.min(need(), held(s, IRON_ORE), Math.floor(held(s, COAL) / 2));
    // A failed cast leaves its bar to the furnace.
    const castBars = async (most = bars) => {
        try {
            if (axe && !axeBar() && held(s, AXE_TIERS[axe].ore) > 0 && held(s, COAL) >= AXE_TIERS[axe].coal) await heater!.cast(AXE_TIERS[axe].metal, 1);
            await heater!.cast('steel', Math.min(most, steelReady()));
            await heater!.castOver();
        } catch (err) { console.log(`STEEL_NAILS_HEAT ${JSON.stringify({ left: castsLeft(), err: String(err) })}`); }
    };
    if (castsLeft() > 0) {
        if (goals().some(([id, goal]) => held(s, id) < goal)) {
            const p = s.sdk.getState()?.player;
            const miningLvl = s.sdk.getSkill('Mining')?.baseLevel ?? 0;
            const approach = p && guildApproach(p.worldX, p.worldZ, p.level, s.sdk.getSkill('Mining')?.level ?? 0, held(s, 563));
            if (approach) await walk(s, approach, 'Mining Guild entrance');
            const target = steelMineTarget(miningLvl,
                goals().every(([id, goal]) => id === COAL || held(s, id) >= goal));
            if (plan.guildCoal) await equipUsablePickaxeInPack(s as any);
            const level = () => s.sdk.getSkill('Mining')?.baseLevel ?? 0;
            const full = () => s.sdk.getInventory().length >= 28;
            const toMine = async () => {
                const at = s.sdk.getState()?.player;
                if (hot() && at && at.worldZ < MINING_GUILD_DOOR.z && inGuildField({ x: at.worldX, z: at.worldZ })) {
                    await heater!.castOnWalk(GUILD_DOOR_SIDE, { metal: 'steel', count: steelReady() });
                    await heater!.castOver();
                }
                clearMiningGuildDoorBlock(s.sdk, level());
                await walk(s, target, 'dwarven mine');
                clearMiningGuildDoorBlock(s.sdk, level());
            };
            const mineGoal = async (id: number) => {
                if (held(s, id) >= goalOf(id)) return;
                let last = '';
                const mining = level();
                let guild = minesInGuild(plan.guildCoal, id, mining);
                const intoGuild = async (fromChamber = false) => {
                    clearMiningGuildDoorBlock(s.sdk, mining);
                    await walk(s, fromChamber ? GUILD_DOOR_SIDE : ORE_AREAS['coal-guild'].mine, 'Mining Guild coal');
                };
                // A guild that cannot be reached leaves the rocks outside it.
                const north = (s.sdk.getState()?.player?.worldZ ?? 0) > MINING_GUILD_DOOR.z;
                if (guild) await intoGuild(north).catch(err => { guild = false; console.log(`STEEL_NAILS_GUILD ${JSON.stringify({ err: String(err) })}`); });
                const mined = () => held(s, id) + held(s, STEEL_BAR) * (id === COAL ? 2 : 1);
                let before = mined();
                for (let round = 0; round < MINE_ROUNDS && held(s, id) < goalOf(id); round++) {
                    // Many bars take many packs of coal between the casts: only the rounds without a new ore count.
                    if (mined() > before) round = 0;
                    before = mined();
                    // A cast of steel frees two slots.
                    if (full() && hot()) await castBars(Math.ceil((goalOf(id) - held(s, id)) / 2));
                    if (full()) {
                        const missing = goals().reduce((sum, [item, want]) => sum + Math.max(0, want - held(s, item)), 0);
                        await makeSteelSpace(s, missing, spareLog, guild ? ORE_AREAS['coal-guild'].mine : target);
                    }
                    const count = Math.min(goalOf(id) - held(s, id), hot() ? Math.max(1, 28 - s.sdk.getInventory().length) : 28);
                    if (count < 1) break;
                    if (guild && round === 0 && await mineVisiblePack(s, id, GUILD_ROCKS, count, MINING_LEVEL_CAP_TICKS)) continue;
                    try {
                        await mine(s, [{ id, count, how: 'mine' }], guild ? GUILD_FIELD : axe && id === AXE_TIERS[axe].ore ? NORTH_CHAMBER : undefined);
                    } catch (err) {
                        last = String(err);
                        console.log(`STEEL_NAILS_MINE ${JSON.stringify({ id, round, held: held(s, id), goal: goalOf(id), err: last })}`);
                        if (axe && id === AXE_TIERS[axe].ore && round + 1 < MINE_ROUNDS) {
                            await trainMiningOnIron(s, 99, need(), mine, BARE_ROCK_IRON_TICKS);
                        } else if (guild && !full()) {
                            // The guild gave no more: the last rounds take any coal rock.
                            if (round + 2 >= MINE_ROUNDS) guild = false;
                            else await intoGuild().catch(() => { guild = false; });
                        } else if (round + 1 < MINE_ROUNDS && held(s, id) < goalOf(id) && !full()) {
                            clearMiningGuildDoorBlock(s.sdk, miningLvl);
                            await walk(s, target, 'dwarven mine');
                        }
                    }
                }
                if (held(s, id) < goalOf(id)) throw Error(`mined ${held(s, id)} of ${goalOf(id)} item ${id}: ${last}`);
            };
            const coalFirst = !!plan.guildCoal && axe === 'adamant' && held(s, ADAMANTITE_ORE) === 0 && !axeBar();
            if (coalFirst) {
                if (level() < 60) {
                    await toMine();
                    // The casts take their iron from this pass.
                    await trainMiningOnIron(s, 60, hot() ? need() : 0, mine, MINING_LEVEL_CAP_TICKS, true);
                }
                if (minesInGuild(true, COAL, level()) && held(s, COAL) < goalOf(COAL)) {
                    // A stop at the end of the training leaves a pack full of iron.
                    await dropSpareOre(s, hot() ? need() : 0);
                    await mineGoal(COAL);
                }
            }
            await toMine();
            // A trip that came with Mining 60 has no iron yet. The casts free the pack for the training.
            if (coalFirst && hot()) {
                await mineGoal(IRON_ORE);
                await castBars();
            }
            if (axe === 'adamant' && held(s, ADAMANTITE_ORE) === 0 && !axeBar()
                && !await takeAdamantite(s, { need: need(), coal: goalOf(COAL), late: coalFirst })) {
                axe = 'mithril';
                console.log('STEEL_NAILS_AXE_FALLBACK mithril');
            }
            if (hot()) await castBars();
            for (const [id] of goals()) await mineGoal(id);
        }
        if (hot()) await castBars();
    }
    if (castsLeft() > 0) {
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        // The axe bar first: coal used on the furnace always makes a steel bar (smelting.rs2 smelt_ore_single).
        if (axe && !axeBar()) await smelt(s, axe, AXE_TIERS[axe].ore, 1, AXE_TIERS[axe].bar);
        if (need() > 0) await smelt(s, 'steel', COAL, need(), STEEL_BAR);
    } else if (heater && inMine()) await castFalador(s);
    heater?.off();
    if (held(s, STEEL_BAR) < bars) throw Error(`${held(s, STEEL_BAR)} steel bars of ${bars}`);
    if (plan.barsOnly) return { nails: held(s, STEEL_NAILS), bars, ticks: s.tick() - start };
    const wireNeed = Math.max(0, (plan.bronzeWire ?? 0) - held(s, BRONZE_WIRE) - countById(s.bankView?.() ?? [], BRONZE_WIRE));
    const keepWithWire = wireNeed > 0 ? [{ id: BRONZE_BAR, amount: wireNeed }, ...(plan.keep ?? [])] : (plan.keep ?? []);
    if (keepWithWire.length) await takeNextKit(s, keepWithWire).catch(err => console.log(`STEEL_NAILS_KEEP ${JSON.stringify({ err: String(err) })}`));
    if (needsHammer([...s.sdk.getInventory(), ...s.sdk.getEquipment()].map(i => i.id))) await buyHammer(s);
    await walk(s, DORIC_ANVIL_STAND, "Doric's anvil");
    const made = bars > 0 ? await smithNails(s, bars) : 0;
    if (held(s, STEEL_NAILS) < nails) throw Error(`${held(s, STEEL_NAILS)} steel nails of ${nails} (made ${made})`);
    if (axe) await smithAxe(s, axe);
    if (wireNeed > 0 && held(s, BRONZE_BAR) > 0) await smithBronzeWire(s, Math.min(wireNeed, held(s, BRONZE_BAR)));
    // A quest sweep looks for a pickaxe in the pack and the bank.
    const worn = plan.guildCoal ? s.sdk.getEquipment().find(e => PICKAXES.includes(e.id)) : undefined;
    if (worn && s.sdk.getInventory().length < 28) await s.bot.unequipItem(worn);
    return {
        nails: held(s, STEEL_NAILS),
        bars,
        smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0,
        mithrilAxe: held(s, MITHRIL_AXE) > 0,
        adamantAxe: held(s, ADAMANT_AXE) > 0,
        ...(plan.bronzeWire ? { bronzeWire: held(s, BRONZE_WIRE) } : {}),
        ticks: s.tick() - start,
    };
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const [name, count = '12'] = args.filter(a => !a.includes('='));
    const kv = new Map(args.filter(a => a.includes('=')).map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
    if (!name) {
        console.error('RESULT fail steel-nails usage: steel-nails <account> [nails] [QUEST=<sweep key>] [MITHRIL_AXE=1] [ADAMANT_AXE=1] [GUILD_COAL=1] [STEEL_SUPERHEAT=1] [BARS_ONLY=1] [LEAST=<nails without the runes>] [PACK_KEEP=<item id>:<count>,...]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const questKey = kv.get('QUEST');
        const mithrilAxe = kv.get('MITHRIL_AXE') === '1', adamantAxe = kv.get('ADAMANT_AXE') === '1', guildCoal = kv.get('GUILD_COAL') === '1', superheat = kv.get('STEEL_SUPERHEAT') === '1', barsOnly = kv.get('BARS_ONLY') === '1';
        const keep = parsePackKeep(kv.get('PACK_KEEP'));
        const least = kv.has('LEAST') ? Number(kv.get('LEAST')) : undefined;
        const bronzeWire = kv.has('BRONZE_WIRE') ? Number(kv.get('BRONZE_WIRE')) : 0;
        const spent = !!questKey && nailsSpent(await questSpent(s, questKey));
        // Spent nails leave an axe-only trip (0 nails) when the axe is asked for.
        const receipt = spent && !mithrilAxe && !adamantAxe
            ? { nails: held(s, STEEL_NAILS), bars: 0, ticks: 0, skipped: `${questKey} journal stage spent the nails` }
            : await steelNails(s, spent ? 0 : Number(count), { mithrilAxe, adamantAxe, guildCoal, superheat, barsOnly, keep, least, bronzeWire });
        const ok = await settle([s], true, `steel-nails ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} steel-nails ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail steel-nails ${String(err)}`);
        process.exitCode = 1;
    }
}
