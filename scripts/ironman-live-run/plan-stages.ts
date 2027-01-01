// The stage plan of the next strict Ironman run (#1704): one stage for each row of the planner's optimized order
// (`bun packages/planner/src/ironman-cli.ts --mode=realistic --order`, the stored best order in
// packages/planner/src/ironman-seeds.json), after a start stage that skips the tutorial. live-runner.ts --plan optimized
// runs these stages; run-module.ts runs plan-row-live.ts for each one, and the stage receipt (stage-receipt.ts) checks
// the row's outputs against the planner's schedule.
//
// Each row names the workers that play it, as chain steps (packages/core/src/chain-step.ts): the strict route
// segments and the bench cases its planner evidence cites. A row with no worker that runs it strictly is a gap: the
// runner stops before it and prints the reason. A step that trains a skill names the level it trains to, and the row
// runner skips the step when the account is already there, so no stage trains a skill past the planner's target or
// past 99.
import { parseStep } from '../../packages/core/src/chain-step';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { heroQuestCap, heroTeleportBill } from '../../packages/workers/src/quest/hero-resume';
import { DIG_OPAL_KIT, DRAGON_CAKES, DRAGON_STALL_SKIP_FISH, DRAGON_STALL_SKIP_MIN } from '../../packages/workers/src/quest/sweep-plan';
import type { Skill } from '../../packages/planner/src/haggis/model';
import { ALL_BOW_STRINGS, ironmanCutsName, lateQuestRow, loadIronmanAccountCuts, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextCuts, loadIronmanNextOrder, loadIronmanSeeds, questMoves, questsLate, shelfCostSpan, simulateIronmanSchedule, withPublicIronmanActivities, withQuestMoves, type IronmanScheduleResult, type PublicIronmanMeasurements } from '../../packages/planner/src/ironman-schedule';
import { isProtectedIronmanName } from '../../packages/core/src/ironman-accounts';
import { readyOrderKey } from '../../packages/core/src/ironman-ready-rows';
import { FAVOUR_COINS, FAVOUR_QUESTS, LAMPS_XP } from '../../packages/workers/src/quest/favour';
import { PLAIN_FOOD } from '../../packages/core/src/eat-guard';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import type { StageDef } from './stage-receipt';
import { countById, countWhere } from '../../packages/core/src/inventory-count';
import { CAMP_START_ARROWS } from '../../packages/workers/src/market/iron-arrow-supply';
import { LUNDAIL_SHELF, LUNDAIL_TOPUP_MIN, NATURE_RUNE, lundailPresetRunes } from '../../packages/workers/src/market/lundail-shelf';
import QUEST_PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { LEGENDS_LAWS, LEGENDS_YANILLE_EXIT_LAWS } from '../../packages/workers/src/quest/legends-helpers';
import { DRAGON_SCIMITAR, DRAGON_SCIMITAR_COINS, MM_VARROCK_CASTS } from '../../packages/workers/src/quest/mm-helpers';
import { QUEST_NAMES } from '../../packages/workers/src/quest/chain';
import { spellRunes } from '../../packages/workers/src/quest/teleport-runes';
import { questResumable } from '../../packages/workers/src/quest/resume';

/** The stage table live-runner.ts --plan selects: the planner's optimized order. */
export const STAGE_PLANS = ['optimized'] as const;
export type StagePlan = (typeof STAGE_PLANS)[number];
export const stageTable = (_plan?: StagePlan): readonly StageDef[] => planStages();
/** Every stage table, for run-module.ts to find the stage of the script it runs. */
export const allStageTables = (): readonly (readonly StageDef[])[] => [planStages()];
export function parseStagePlan(args: readonly string[]): StagePlan {
    const i = args.indexOf('--plan');
    if (i < 0) return 'optimized';
    const v = args[i + 1];
    if (v !== 'optimized') throw new Error(`--plan needs optimized, not ${v ?? 'nothing'}`);
    return v;
}

export interface RowStep {
    /** Chain step text: `scripts/<file>.ts [arg ...] [KEY=value ...]`; the account goes in as the first argument. */
    text: string;
    /** Quest journal name: the step is skipped when the quest is complete. */
    quest?: string;
    /** Quest journal name: the step is skipped when the quest is complete. Unlike `quest`, the stage does not need
     *  the quest complete: the step is an errand that a later quest makes unnecessary. */
    skipIfQuest?: string;
    /** Skips the step once this quest is started: a rerun of the row resumes inside the quest. */
    skipIfStarted?: string;
    /** Quest journal names: the step serves only these quests, such as an item that only they use (itemConsumerQuests),
     *  so it is skipped when every one is complete. */
    skipIfQuestsDone?: readonly string[];
    /** Quest journal names: the step is optional and is skipped until every one is complete. */
    needsQuests?: readonly string[];
    /** The step trains this skill (game name) to this level: it is skipped when the account is there. */
    trains?: { skill: string; level: number };
    /** With trains: the step also makes these items, so at the level it is skipped only when the account owns each
     *  count (the ids of one entry add up; bank, pack and gear of a status with a bank read). */
    trainsOutputs?: ReadonlyArray<{ ids: readonly number[]; min: number }>;
    /** With trains: the step ends gnome laps that a stop cut off. It runs only while the account stands on that course, below
     *  the level or on a platform, which has no way to a bank. */
    onGnomeCourse?: true;
    /** The step makes one of these item ids: it is skipped when the account holds any of them (pack, bank or worn). */
    skipIfOwnedIds?: number[];
    /** With skipIfOwnedIds: the step is skipped only when the account owns at least this many of them together
     *  (bank, pack and gear counts of the last status; default 1). */
    skipIfOwnedMin?: number;
    /** With skipIfOwnedMin: the quest fails with fewer, so a run that ends short is played again while it adds some, and then ends the
     *  row before its next steps. Not for a step that a low shelf can end short, as a rune visit. */
    needsAll?: true;
    /** With skipIfOwnedMin: each output is spent with one of this item, so the step is also skipped when the account owns
     *  outputs for all but `spare` of the partner it holds. */
    skipIfOwnedCovers?: { id: number; spare: number };
    /** The teleports that follow a rune visit, in their order (component names of teleports.json). Enough laws skip the visit
     *  only when the other runes pay these casts too (plan-row-live.ts castsLost). */
    casts?: readonly string[];
    /** The elemental runes that the rows up to the next rune shop cast. The runner gives the step those that the account lacks
     *  (plan-row-live.ts kitRunesStep). */
    runesNeeded?: Readonly<Record<number, number>>;
    /** A Magic Guild visit for this many law runes: it runs only while the laws short save more ticks than it takes at the
     *  price of the shelf's last look (GLASS_GUILD_VISIT). */
    guildLaws?: number;
    /** The step makes unstrung bows: it is skipped when the owned ones, strung with the owned strings less `reserve`,
     *  reach the trained level. */
    skipIfStringsCover?: { reserve: number };
    /** The step runs only while the account owns fewer dragon bones than burying to Prayer 99 needs (core/src/prayer-bones.ts). */
    prayerBones?: true;
    /** With prayerBones: the step runs only when at least this many dragon bones are short (default 1). */
    prayerBonesMin?: number;
    /** The row's supply step: a quest that goes on where the account stands runs before it, and the step then serves the rest. */
    afterInPlace?: true;
    /** The step buys the arrows of the blue dragon camp: it runs when enough are short and the coins buy a start (campArrowsPay). */
    campArrows?: true;
    /** The step consumes this item id: it is skipped when the account's observed bank, pack and gear hold none. */
    needsOwnedId?: number;
    /** With needsOwnedId: the least count the step needs to run (default 1). A bury step that keeps a reserve of N needs N + 1. */
    needsOwnedMin?: number;
    /** With needsOwnedId: an item that the step made of it, which a stopped step can finish with. */
    orOwnedId?: number;
    /** The fourth Legends Quest reward pick of this step: the row runner runs only the step whose pick
     *  plan-row-live.ts legendsFourthPick chooses. */
    legendsPick?: 'Prayer' | 'Herblore';
    /** The step runs only when the account has this level: runes for spells the account cannot cast are no use. */
    needsLevel?: { skill: string; level: number };
    /** The later quests of the row need no coins before this step: it is a coin farm that pays for them, or they pay no fare. So the
     *  farm at the start of the row leaves those quests out. */
    fundsRest?: true;
    /** The row is complete without this step: its needsLevel is no gate of the planner row. */
    extra?: true;
    /** A later step of the row does the same work slower: after this many failures the row goes on. */
    tries?: number;
    /** With tries: no later step does the work, so the row stops after the last failure. */
    mustPass?: true;
    /** The step supplies only rows that train this skill to this level: it is skipped when the account is there. */
    skipAtLevel?: { skill: string; level: number };
    /** The step spends coins the row can do without: it is skipped when the account owns fewer. */
    needsCoins?: number;
    /** A visit to the Magic Guild that no farm pays for: it stays out when the coins and the casts bring too few laws (guildCoinsTooFew). */
    skipIfGuildTooDear?: true;
    /** The step farms coins for the rows' shop trips: it is skipped when the account owns this many. */
    skipIfCoins?: number;
    /** The coins that a step beside the quest sweeps pays. The farm of the row adds them to the floor of its sweeps, or to its cost. */
    coins?: number;
    /** The coins that the step needs beside it. Short of them the row farms right before the step, so that no board of an earlier step waits.
     *  A quest step asks for them only while its quest has not started. */
    ownCoins?: number;
    /** The step stands beside the knights and pays ahead for later rows: `coins`, and the price at Tutab of `laws`, of which the rows between
     *  cast `cast` that the account owns now. Short of them the row farms right before the step. An account that owns `until` made the step and left
     *  the knights, so it farms nothing. */
    coinsAhead?: { coins: number; laws: number; cast: number; until: { id: number; count: number } };
    /** The step makes pack room: it is skipped when the last observed pack has at least this many free slots. */
    needsFreeSlots?: number;
    /** With needsFreeSlots: the step also runs while the pack holds any of these items. */
    needsPackClearOf?: readonly number[];
    /** The step banks the pack: it is skipped while the pack holds any of these items for a later step. */
    skipIfPackHas?: readonly number[];
    /** Explicit skip reason set by dynamic step planners when the step has nothing left to buy or do. */
    skipReason?: string;
}

export type RowSpec =
    | {
        steps: RowStep[];
        evidence: string;
        needsAlt?: boolean;
        /** The Shield of Arrav helper must not have done the quest, so the run can name a fresh one (--arrav-alt). */
        altRole?: 'arrav';
        /**
         * With needsAlt: a script and flags that stage the partner alone (its kit, its spot, logged out). The live runner
         * runs it with the partner's name while the main account plays the stages before (live-runner.ts PARTNER_PRESTAGE).
         */
        altPrep?: string;
        /** With altPrep: the env the stage gets when its pre-stage passed (owner-hold.ts prestageStageEnv). */
        altPrepEnv?: Readonly<Record<string, string>>;
        /** Bank on the way to a purchase when the account has no observed balance yet. */
        fundingBank?: readonly [number, number] | 'nearest';
        /** Inspect the supplies of an earlier stage when the status has no bank. */
        stockBank?: readonly [number, number];
        /** Observe bone stock before choosing Legends rewards or training Prayer without a status file. */
        prayerBank?: readonly [number, number];
        /** Alch banked gear that no later row needs before the knight farm (workers/src/market/spare-alch.ts), then buy the
         *  runes of these settings with the coins: the cast is at the store that sells them. */
        spareAlch?: string;
        items?: string[];
        checkSaves?: (before: PracticeSave, after: PracticeSave, stdout: string) => void;
    }
    | { gap: string };

const MAGIC_SHORTBOW = 861, UNSTRUNG_MAGIC_SHORTBOW = 72, MAGIC_LOGS = 1513;
const DRAGON_BONES = 536, GOLD_RING = 1635;
const MORYTANIA_PREP = 'scripts/route/morytania-prep.ts';
/** The teleport out of Morytania at the end of its quests. */
export const MORYTANIA_EXIT_STEP = 'scripts/route/morytania-prep.ts exit';
/** Skulgrimen's steel warhammer beside the Rellekka dock: three bars less for the steel of the Morytania prep. */
const WARHAMMER_STEP: RowStep = { text: `${MORYTANIA_PREP} warhammer`, skipIfQuest: 'In Search of the Myreque', skipIfOwnedIds: [1339] };
/** Dommik's sickle mould beside the end of Prince Ali Rescue: the Morytania prep then needs no trip to Al Kharid. */
const SICKLE_MOULD_STEP: RowStep = { text: `${MORYTANIA_PREP} mould`, skipIfQuest: 'Nature Spirit', skipIfOwnedIds: [2961, 2976] };
/** Toban's dragon bone, or the relic part that he gives for it. */
const TOBAN_BONE = [DRAGON_BONES, 2375];
// The ranged-dragons route needs 100 usable arrows (MIN_ARROWS) and spends about 25 iron arrows a kill: Hickton's
// Catherby shop (archeryshop2, 800 iron arrows) fills the account to 200, banked, before the dragon bone trip.
export const WATCHTOWER_ARROW_STEP = 'scripts/aio-market.ts shop-buy catherby_arrows 1500 ITEMS=^Iron.arrow$ STOCK_TARGET=200 STOP_AT_TARGET=1 BANK_PACK=1 BANK_AT=0 NO_BUY_TICKS=25 FLOAT=2000 COIN_RESERVE=0 MAX_SPEND=2000';
/**
 * The vials of water for the Digsite Quest, Heroes' Quest and Watchtower. Shilo Village ends at the Shilo bank, 28 tiles from
 * Obli, who had them on 35 of 36 live opens. The Jungle Potion sweep buys them only when it has another buy at a Karamja
 * shop and room beside its food. Aemad beside Watchtower's prep was empty on 84 of 95, and that prep then sails to
 * Karamja for one: 746 ticks live (WeeHaggis), against 224 to 322 with the vial (run 51855714391).
 */
export const SHILO_VIALS = 3;
/** The empty vial of the Digsite Quest from Entrana, for an account that owns no vial, full or empty, and stands near Port
 *  Sarim. It runs without a skip here, because a stopped trip can end on the island, which the walker cannot leave. */
export const ENTRANA_VIAL_STEP: RowStep = { text: 'scripts/route/entrana-vial.ts', quest: 'Digsite Quest', skipIfStarted: 'Digsite Quest' };

export const SHILO_VIAL_STEP: RowStep = {
    text: `scripts/aio-market.ts ITEMS=^Vial.of.water$ STOCK_TARGET=${SHILO_VIALS} STOP_AT_TARGET=1 MAX_ITEMS=${SHILO_VIALS} MAX_SPEND=60 FLOAT=60 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy obli 600`,
    skipIfQuest: 'Watch Tower', skipIfOwnedIds: [227], skipIfOwnedMin: SHILO_VIALS, needsCoins: 60,
};
export const WATCHTOWER_DRAGON_BONE_STEP = 'scripts/route/ranged-dragons.ts 99 DRAGON_BONES_MIN=1 KILLS_PER_TRIP=2 CAP=6000 TRIP_CAP=6000 HOME_BANK=falador RETURN_BY=walk ARROW=iron_arrow';
/** The big bones and bones that respawn in the Wilderness bone yard, to Prayer 99. */
export const BONE_YARD_STEP = 'scripts/route/bone-yard.ts 99 CAP=12000';
/** The cakes of a 30 Hitpoints account for one stay in the bone yard to Prayer 99 (the order cut prayer-board), those that stay in the
 *  bank for the way back after a death, and the fewest that it goes back with. */
const YARD_CAKES = 15, YARD_SPARE = 10, YARD_CAKES_LEAST = 9;
/** The bones of Traiborn's key in Demon Slayer (qp-free-late). */
export const DEMON_BONES = 25;
/** The dragon camp of ranged-dragons and pray-finish: Ranged 99, then the bones that Prayer 99 needs beside the quest XP
 *  still to come. */
export const PRAYER_DRAGON_STEP = 'scripts/route/ranged-dragons.ts 99 CAP=80000 TRIP_CAP=10000 HOME_BANK=falador RETURN_BY=teleport ARROW=iron_arrow PRAYER_99_BONES=1 PRAYER_PENDING_XP=quests';
/** The same camp to Ranged 99 alone. It buries what falls and keeps Toban's bone. */
export const CAMP_99_STEP = 'scripts/route/ranged-dragons.ts 99 CAP=80000 TRIP_CAP=10000 HOME_BANK=falador RETURN_BY=teleport ARROW=iron_arrow';
const CAMP_ARROW_STEP = 'scripts/route/arrows-own.ts camp CAP=1500';
/** The dragon bones of the camp that the Ectofuntus takes: 6 to 8 worships close Prayer 99 after three Legends picks, and two bones
 *  more cover a camp that keeps one or two less. */
export const ECTO_BONES_KEPT = 10;
export const ECTO_STEP: RowStep = { text: 'scripts/route/ectofuntus.ts 99 PENDING_XP=quests', trains: { skill: 'Prayer', level: 99 }, needsOwnedId: 536, orOwnedId: 4261 };
// Priest in Peril gives Drezel 50 Rune essence (quest-priestperil.ts, varp 10-60). A trip count can bank fewer (a carried
// tool takes slots), so the miner stops on the bank count, and a rerun mines only what is missing.
export const PRIEST_ESSENCE_STEP = 'scripts/aio-skiller.ts ALLOW_SHOP_UPGRADE=0 ESSENCE_BANK_TARGET=50 -- mining essence 3000 28';
const WOODCUTTING_SKILL = 8, FIREMAKING_SKILL = 11, SMITHING_SKILL = 13, MINING_SKILL = 14, THIEVING_SKILL = 17;
const IRON_ORE = 440;
// The iron arrows of ranged-dragons, their one large consumer. qp-frem-ikov-misc gives 379,050 Ranged XP before it, so
// the camp trains about 540,000 XP (Ranged 87 to 99; HaggisIron: 998,458 less 78,750 and 379,050 = 540,658). With camp
// arrow pickup (ranged-dragons.ts selectCampArrowPiles) and Dargaud's Mithril+Steel upgrade (PR #3227), 3-seed probes
// spent 352..493 total arrows (0.65..0.92/kXP) and only 172..305 Iron arrows (pr3227v2-50781411818). IRON_ARROW_NEED
// sizes 1.1/kXP + MIN_ARROWS 100 (695) and IRON_ARROW_GOAL 750 (exact 50 tip bars), covering >150% of worst-case total
// usage even with 0 Dargaud stock while leaving >200 arrows for Underground Pass & Regicide (50 staged, ~7 fire arrows).
export const RANGED_DRAGONS_XP = 540_658;
export const IRON_ARROWS_PER_KXP = 1.1;
export const IRON_ARROW_NEED = Math.ceil(RANGED_DRAGONS_XP * IRON_ARROWS_PER_KXP / 1000) + 100;
export const IRON_ARROW_GOAL = 750;
/** Steel nails and warhammers that rows after smith-superheat-shop-99 use: 8 nails for Horror from the Deep (steel-nails.ts 8),
 *  30 nails and a warhammer for In Search of the Myreque (morytania-prep.ts). Both steps skip their trip for banked goods. */
export const LATER_STEEL_KIT = '38,1';
export const STEEL_NAILS = 1539;
const HORROR_NAILS = 8;
// The bow hunt for the 20 limpwurt roots of qp-frem-ikov-misc fires about 7 arrows a kill and gives 3,290 Ranged XP
// (live NotHaggis: 420 arrows, 190,700 XP, 58 kills), at the kill speed of the sword. Below 50 arrows it goes back to
// melee, and each 1,000 Ranged XP it leaves costs the dragon camp 13 ticks. 1,000 arrows pay for 132 kills (22 of 128
// drop a root: 116 on the mean). The margin above the need is bought with the coins held, so it adds no farm.
export const ARROWS_OWN_GOAL = 1_000;
// The same for a hunt that picks its arrows up (cut hunt-arrows): 3.6 to 3.8 a kill alone and 4.0 to 4.7 beside other players
// (eight hosted hunts). Over 79 hunts of 81 to 197 kills 750 arrows leave under 50 in 1% and 5%. Fewer cost second trips of
// 200 ticks at nine open boards, and more cost coins at three.
export const HUNT_PICKUP_ARROWS = 750;
const IRON_TIPS = 40;
/** What the Superheat row banks for later rows. */
const SUPERHEAT_RESERVE_BARS = 119;
/** The iron bars that a quest takes from the bank, by the worker of its step: the spikes of Death Plateau, the sled of Troll
 *  Romance, the weather vane of One Small Favour and the pen nib of Throne of Miscellania. No shop sells a bar. Desert
 *  Treasure and The Knight's Sword smelt their own (smith-unlock.ts). */
export const IRON_BAR_QUESTS: readonly { step: RegExp; quest: string; bars: number }[] = [
    { step: / sweep death\b/, quest: 'Death Plateau', bars: 1 },
    { step: / sweep trolllove\b/, quest: 'Troll Romance', bars: 1 },
    { step: /\/quest-favour\.ts\b/, quest: 'One Small Favour', bars: 1 },
    { step: / sweep misc\b/, quest: 'Throne of Miscellania', bars: 1 },
];
/** Mines iron ore and smelts two bars, for an account whose bank holds none. */
export const IRON_BAR_STEP = 'scripts/route/smith-unlock.ts';
/** The bars that the Smithing row banks in an order that ends Magic with its quests and so smiths no splash kit. */
const QUEST_IRON_BARS = IRON_BAR_QUESTS.reduce((n, q) => n + q.bars, 0);
/** The iron bars that `row` and the rows after it in the order still take for quests. `done` holds quest names in lower case. */
export function laterIronBars(row: string, order: readonly string[], cuts: readonly string[] = [], done?: ReadonlySet<string>): number {
    const at = order.indexOf(row);
    if (at < 0) return QUEST_IRON_BARS;
    const texts = order.slice(at).flatMap(id => {
        const spec = planRowSpec(id, order, cuts);
        return spec && 'steps' in spec ? spec.steps.map(s => s.text) : [];
    });
    return IRON_BAR_QUESTS.filter(q => !done?.has(q.quest.toLowerCase()) && texts.some(t => q.step.test(t))).reduce((n, q) => n + q.bars, 0);
}
/** The herbs that a quest takes from the bank, by the worker of its step and by clean id. An account without them hunts druids
 *  for them: 300 to 1,400 ticks for the tea of One Small Favour. */
const HERB_QUESTS: readonly { step: RegExp; herbs: Readonly<Record<number, number>> }[] = [
    { step: / itwatchtower\b/, herbs: { 249: 1 } },
    { step: / sweep eadgar\b/, herbs: { 257: 1 } },
    { step: / legends solo\b/, herbs: { 257: 1 } },
    { step: /\/quest-favour\.ts\b/, herbs: { 249: 2, 251: 1, 255: 1 } },
];
/** The herbs that `row` and the rows after it in the order take, as HERB_RESERVE (herblore-recipes.ts). Empty without such a quest. */
export function laterQuestHerbs(row: string, order: readonly string[], cuts: readonly string[] = []): string {
    const at = order.indexOf(row), others = cuts.filter(cut => cut !== 'quest-herbs');
    const texts = at < 0 ? [] : order.slice(at).flatMap(id => {
        const spec = planRowSpec(id, order, others);
        return spec && 'steps' in spec ? spec.steps.map(s => s.text) : [];
    });
    const need: Record<number, number> = {};
    for (const q of HERB_QUESTS) if (texts.some(t => q.step.test(t))) for (const [id, n] of Object.entries(q.herbs)) need[Number(id)] = (need[Number(id)] ?? 0) + n;
    return Object.entries(need).map(([id, n]) => `${id}:${n}`).join(',');
}
/** The hunts for another drop whose kills also drop herbs: the hobgoblins of Temple of Ikov and the blue dragons. The druids of Heroes' Quest showed no gain
 *  in 72 pairs (31 ticks more, standard error 50). */
const HERB_HUNTS = /^scripts\/(route\/frem-ikov-misc-prep\.ts ikov|route\/ranged-dragons\.ts)(?= |$)/;
// Alchemy can use the last platebody. Keep all four pieces of the curse kit in addition to the quest reserve.
const IRON_KIT_BARS = QUEST_IRON_BARS + 2 + 3 + 3 + 5;
/** The tips that arrows-own puts on its own headless arrows: seven live runs used 40 to 87. Lowe sells the other arrows. */
const OWN_ARROW_TIPS = 100;
/** The save check of a smithing row: Smithing 99, `bars` iron bars banked, and `tips` iron arrowtips or arrows. */
const smithCheck = (row: string, bars: number, tips: number) => (_before: PracticeSave, after: PracticeSave) => {
    const level = after.skills[SMITHING_SKILL]?.level ?? 0;
    const barsHeld = bankedCount(after, IRON_BAR), tipsHeld = savedCount(after, IRON_TIPS) + savedCount(after, IRON_ARROW);
    if (level < 99 || barsHeld < bars || tipsHeld < tips) throw Error(`${row} ended at Smithing ${level} with ${barsHeld} iron bars banked and ${tipsHeld} tips or arrows`);
};
/** The bow strings that flax-bowstrings spins. */
const ROW_STRINGS = 348;
const stringCheck = (min: number) => (_before: PracticeSave, after: PracticeSave) => {
    const strings = savedCount(after, BOW_STRING);
    if (strings < min) throw Error(`flax-bowstrings ended with ${strings} bow strings, expected >= ${min}`);
};
const PACK_INV = 93, BANK_INV = 95, COINS = 995, IRON_ARROW = 884, RUNE_AXE = 1359, WILLOW_LOGS = 1519, BOW_STRING = 1777, IRON_BAR = 2351, KNIGHT_MIN_COINS = 1500;
/**
 * Rows a stage plays that ironman-boards.json does not hold yet. A planner order must name every board row
 * (ironman-schedule.ts), so a row joins the boards only with a new stored order (ironman-seeds.json).
 */
export const PLAN_CANDIDATE_ROWS: ReadonlySet<string> = new Set(['magic-curse-shop-99', 'magic-firebolt-shop-99']);
/**
 * Fire Bolts from Magic 66 to 99 on the Ardougne cows: 897,683 XP at the measured 767.8 XP a cast (ironman-candidates.json
 * magic-firebolt-shop-99, hosted run 47428632535) is 1,170 casts. With a worn staff of fire a cast costs 1 chaos and 3 air.
 */
export const FIREBOLT_COW_XP = 767.8;
export const FIREBOLT_SHOP_CASTS = Math.ceil((xpForLevel(99) - xpForLevel(66)) / FIREBOLT_COW_XP);
/** Coins for `units` bought from a full Magic Guild shelf (shop.rs2 calc_shop_value, delta 10), rounded up to 1,000. */
export const magicGuildSpend = (unitCost: number, units: number) => Math.ceil(shelfCostSpan(unitCost, 0, units) / 1000) * 1000;
// The teleport runes of the quest sweeps after shilo-village. The route planner casts a teleport only with laws in the
// pack or the bank (core/src/walk/goto.ts withoutSpells). An offline replay of 208 logged walks of rows 24-70 with and
// without the runes (.practice/walk-ticks/teleport) saved 7,530 walked tiles on the median runs; on HaggisIron's order
// that is about 3,565 running ticks in rows 33-58, for 24 casts (Varrock, Camelot, Falador and Lumbridge Teleport):
// 24 law, 107 air, 9 fire, 7 water and 3 earth runes. Lundail stocks 250 laws on every logged visit; the Magic Guild
// store showed 0 on 33 of 36 (.practice/live/shop-seen). The trip (lundail-laws.ts, through the Ardougne lever) runs
// after cook-catherby, near the lever: it adds 196-241 ticks to the next row (hosted runs 50006358123, 50006362729).
// The spells need Magic 45 (Camelot Teleport); an account below it gets no use from the runes and skips the trip.
// The trip also buys the Telekinetic Grab runes of craft-flax: the Entrana glass worker grabs the 2 water seaweed spawns
// a cycle (bank-artisan/crafting.ts entranaTelegrabRunes: 2 casts a cycle plus a spare cycle; hosted run 50018078942 made
// 530 glass in 13,925 ticks against 15,274). Each cast takes 1 law and 1 air. The account reaches the row with the
// Elemental Workshop XP and needs 299 glass: 30 cycles, 60 casts (live DeadHaggis and MoreHaggis GLASS_ENTRANA_RESULT).
// MoreHaggis had runes for 30 casts and took 7,079 ticks against 6,662.
export const TELEGRAB_GLASS = { law: 62, air: 62 } as const;
export const LUNDAIL_FLOAT = { law: 24, held: { 556: 107, 554: 9, 555: 7, 557: 3 } } as const;
/** Ring of Forging (4x Lvl-3 Enchant: 4 cosmic + 20 fire) plus Lumbridge & Varrock teleports for smith-superheat-shop-99,
 *  bundled into lundail-runes so smith-superheat-shop-99 skips its empty 321t Wilderness Lundail trip when natures are reserved. */
export const FORGING_LUNDAIL_RUNES = { 564: 4, 554: 22, 557: 2 } as const;
/** The teleports before the forging row take more than the float's 9 fires and 3 earths: live FastHaggis, HaggisAgain and
 *  HaggisBTW bought 31 fires, came to smith-superheat-shop-99 with 13 to 16 of its 20, and each made a trip of about 300
 *  ticks for the rest, with the nature shelf reserved. The waters and airs run out sooner: live HaggisAgain and HaggisBTW
 *  came to Holy Grail with 2 and 1 waters for its 3 Falador Teleports and walked those legs in 160 to 240 ticks more each,
 *  and every run ended qp-mid-skilling with 0 airs. The airs take the whole shelf of 200. The 3 extra earths fund
 *  Monkey Madness's Lumbridge Teleport + Kar-Hewo glider returns so smith-superheat-shop-99 keeps its 2 earths. */
export const LUNDAIL_TELEPORT_SPARE = { 554: 12, 555: 13, 556: 31, 557: 8 } as const;
/** The lundail-runes buy: the teleport float with its spare, the Telekinetic Grab runes, and smith-superheat-shop-99's forging/teleport runes. Regicide's float stays LUNDAIL_FLOAT. */
export const LUNDAIL_ROW_BUY = {
    law: LUNDAIL_FLOAT.law + TELEGRAB_GLASS.law,
    held: {
        ...LUNDAIL_FLOAT.held,
        555: LUNDAIL_FLOAT.held[555] + LUNDAIL_TELEPORT_SPARE[555],
        556: LUNDAIL_FLOAT.held[556] + LUNDAIL_TELEPORT_SPARE[556] + TELEGRAB_GLASS.air,
        554: LUNDAIL_FLOAT.held[554] + LUNDAIL_TELEPORT_SPARE[554] + FORGING_LUNDAIL_RUNES[554],
        557: LUNDAIL_FLOAT.held[557] + LUNDAIL_TELEPORT_SPARE[557] + FORGING_LUNDAIL_RUNES[557],
        564: FORGING_LUNDAIL_RUNES[564],
    },
} as const;
/** The runes of the Smithing rows after an early trip (smith-unlock.ts, quest-squire.ts, steel-nails.ts): 7 teleports with a
 *  spare law, and 21 Superheat casts. The shelf holds 200 airs, and the tutorial leaves the other 19. */
export const EARLY_SMITHING_RUNES: Readonly<Record<number, number>> = { 554: 86, 555: 10, 556: 19, 561: 21, 563: 8 };
/** The buy of the row in an order with the cut `early-lundail`: LUNDAIL_ROW_BUY and those runes. */
const EARLY_LUNDAIL_BUY: { law: number; held: Readonly<Record<number, number>> } = {
    law: LUNDAIL_ROW_BUY.law + EARLY_SMITHING_RUNES[563]!,
    held: Object.fromEntries([554, 555, 556, 557, 561, 564].map(id => [id, ((LUNDAIL_ROW_BUY.held as Record<number, number>)[id] ?? 0) + (EARLY_SMITHING_RUNES[id] ?? 0)])),
};
/** The laws of an order with the cut `tutab-laws`. Lundail asks 3% more for each law and Tutab 1%: 94 laws cost 8,968 coins
 *  at Lundail, and 38 there with 95 at Tutab cost 7,973. Lundail sells those that the rows up to Monkey Madness cast. The
 *  rows from there to magic-alch-lundail take 62, with 8 to spare. */
export const TUTAB_CUT_LUNDAIL_LAWS = 38, TUTAB_QUEST_LAWS = 70;
/** The laws that such an order must bring to Monkey Madness: two runs cast 14 and 12 on the way, and 3 in it. A shelf with
 *  fewer gets one logged-out wait (LAWS_MIN): the relog costs each open board 6 ticks, and a teleport of Heroes' Quest saves about 140. */
export const TUTAB_CUT_LAWS_MIN = 15;
/** Half of the live looks show no bread, so three waits in a row fail at about one bakery in eight. */
export const KNIGHT_SHOP_WAITS = 3;
/** The 12 looks that a row may ask for (wait-offline.ts RESTOCK_MAX_RERUNS) give 360 natures at Lundail. With 6 looks a row that found
 *  6 natures ended 69 short, and Magic 99 came 44,000 ticks later (hosted run 52685315548, seed 14). */
export const NATURE_WAIT_TICKS = 108_000;
/** The 21 natures of EARLY_SMITHING_RUNES come back to an empty shelf in 6,300 ticks, 42 minutes live. Twice that outlasts one other buyer. */
export const HELD_NATURE_WAIT_TICKS = 12_600;
/** The laws that the rows up to Monkey Madness must have: 50 whole routes cast 11 to 16 before it, 3 lie in the pack in it, and each entry after a
 *  death there takes 2 from the bank, for two deaths. Tutab sells the others from a shelf of 1,000 for 80 coins at most. Lundail asks up to 240 when
 *  others bought its shelf down. planHolds keeps none of them for the rows after it. */
export const TUTAB_CUT_LAW_FLOOR = 23;
/** One logged-out wait gives 120 laws in 4 hours: 22 laws then cost 1,400 to 3,100 coins less. */
export const THIN_LAW_WAIT_TICKS = 36_000;
/** What the row lundail-runes buys in an order with `cuts`. */
export const lundailRowBuy = (cuts: readonly string[] = planCuts()): { law: number; held: Readonly<Record<number, number>> } => {
    const buy = cuts.includes('early-lundail') ? EARLY_LUNDAIL_BUY : LUNDAIL_ROW_BUY;
    return cuts.includes('tutab-laws') ? { ...buy, law: TUTAB_CUT_LUNDAIL_LAWS } : buy;
};
const lundailBuyText = (buy: ReturnType<typeof lundailRowBuy>): string =>
    `scripts/route/lundail-laws.ts ${buy.law} RUNES_HELD=${Object.entries(buy.held).map(([id, n]) => `${id}:${n}`).join(',')}`;
const LAW_RUNE = 563;
// Row rune-pickaxe's Nurmof price cap (ironman-boards.json coinCost). The regicide float keeps it in the bank.
export const RUNE_PICKAXE_SPEND = 32000;
// Regicide's own Lundail visit (regicide-prep.ts lundailLawsFirst) also buys LUNDAIL_FLOAT for an account whose order
// has no lundail-runes row (live IronKilt: 1 law, so rows 59-71 walk every leg a teleport would cut). It adds no trip.
// The same visit buys what legends-quest would fetch from Lundail on a trip of its own: its laws and its 3 cosmic runes
// (legends-helpers.ts needCosmic), plus up to 10 cosmics for the Rings of Dueling of rc-fire-yanille (strict-fire.ts
// planInitialDuelingRings maxRingsCap = 10, well within Lundail's 20-cosmic shelf, unlocking full CW <-> Duel Arena RC)
// and 1 cosmic for enchanting the Amulet of power in qp-frem-ikov-misc (frem-ikov-misc-prep.ts
// prepMisc). The laws are the quest budget (LEGENDS_LAWS: the 2 cave wall laws, which the router
// keeps, and the teleports to the gate, the altar and Camelot) and the Yanille dungeon exit teleport of the lockpick
// trip. With fewer, an empty Magic Guild law shelf sends legends-prep to Lundail: 300 ticks on live HaggisIron
// plan-61 (bank ticks 990 to 1290), which bought 1 law.
export const LEGENDS_BANK_LAWS = LEGENDS_LAWS + LEGENDS_YANILLE_EXIT_LAWS;
export const RC_DUELING_COSMICS = 10;
export const AMULET_OF_POWER_COSMICS = 1;
export const REGICIDE_FLOAT_COSMICS = 3 + RC_DUELING_COSMICS + AMULET_OF_POWER_COSMICS;
export const REGICIDE_FLOAT_ARGS = `FLOAT_LAWS=${LUNDAIL_FLOAT.law + LEGENDS_BANK_LAWS} RUNES_HELD=${Object.entries({ ...LUNDAIL_FLOAT.held, 564: REGICIDE_FLOAT_COSMICS }).map(([id, n]) => `${id}:${n}`).join(',')} FLOAT_COIN_RESERVE=${RUNE_PICKAXE_SPEND}`;
// Level 25 casts Varrock Teleport, the spell of The Grand Tree (sweep-plan.ts GRAND_TREE_CASTS) and Monkey Madness
// (mm-helpers.ts mmTeleportRunes). The Grand Tree's Magic XP brings the 45 of the other teleports.
export const LUNDAIL_FLOAT_STEP: RowStep = {
    text: lundailBuyText(LUNDAIL_ROW_BUY),
    skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: LUNDAIL_ROW_BUY.law, needsLevel: { skill: 'Magic', level: 25 },
};
/** The runes of the three teleports of Monkey Madness, for an account that comes to it with fewer. Without them the way out of
 *  Ape Atoll is the tunnel of the skeletons, which kills an account at 37 hitpoints. An empty shelf gives the laws after 900
 *  logged-out ticks. Behind the crossing no way leads to Lundail, so a started quest skips the trip. */
const MM_LAW_STEP: RowStep = {
    text: `scripts/route/lundail-laws.ts ${MM_VARROCK_CASTS} LAWS_MIN=${MM_VARROCK_CASTS} RUNES_HELD=554:${MM_VARROCK_CASTS},556:${3 * MM_VARROCK_CASTS}`,
    quest: 'Monkey Madness', skipIfStarted: 'Monkey Madness', skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: MM_VARROCK_CASTS,
};
/**
 * A Lundail visit for the teleport laws of the quest rows from the Morytania chain to fishing-contest, for a run that
 * comes to them with few laws. Live runs with laws spend 18 to 27 there. Live HaggisBTW had 5 laws and 16,038 coins:
 * without them its Family Crest prep took 1,279 ticks against 679 and 690. A visit takes 350 to 450 ticks. A run that has
 * begun the chain is past the place where the visit fits, and a run with few coins keeps them for the quests.
 */
export const MORYTANIA_LAW_STEP: RowStep = {
    text: `scripts/route/lundail-laws.ts ${LUNDAIL_FLOAT.law + LEGENDS_BANK_LAWS} RUNES_HELD=${Object.entries(LUNDAIL_FLOAT.held).map(([id, n]) => `${id}:${n}`).join(',')}`,
    skipIfQuest: 'Priest in Peril', skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: 12, needsCoins: 6_000,
    needsLevel: { skill: 'Magic', level: 45 }, extra: true, afterInPlace: true,
};
/**
 * One visit to the Magic Guild store (workers/src/market/spare-alch.ts runGuildRunes). Its law shelf read 978 to 1,000 on
 * the last 16 live visits and its price climbs 1% a rune, against 3% at Lundail, which five runs share: live HaggisBTW
 * asked Lundail for 86 laws, found 95 and came away with 53, and FastHaggis had none left for craft-flax. The door needs
 * Magic 66.
 */
const runeOrder = (laws: number, held: Readonly<Record<number, number>>): string =>
    `LAWS=${laws} RUNES_HELD=${Object.entries(held).filter(([id]) => id !== '564').map(([id, n]) => `${id}:${n}`).join(',')}`;
const guildRunes = (args: string, laws: number, held: Readonly<Record<number, number>>): string => `scripts/route/guild-runes.ts ${args}${runeOrder(laws, held)}`;
const GUILD_DOOR = { skill: 'Magic', level: 66 };
/** The laws of the Slayer row: live NotHaggis spent 38 on 18 tasks and then 312 ticks on a visit for 18 more. */
export const SLAYER_ROW_LAWS = 56;
/** Its air runes: a Camelot Teleport takes 5, and the loot brings more. The last quests cast from what stays (hosted run
 *  51701547192, seed 9: Tai Bwo Wannai Trio stopped for 4 air runes on Karamja, where no shop sells them). */
export const SLAYER_ROW_AIRS = 300;
export const SLAYER_SALE_RUNES = `LAWS=${SLAYER_ROW_LAWS} RUNES_HELD=556:${SLAYER_ROW_AIRS}`;
/** The bill of the Runecraft loop: three laws a trip to level 54, three air runes a trip to 99, a staff of water for the trips,
 *  and for each Falador Teleport of the law batch one water rune (extra:rc-body-loop-99: 41,456 ticks with none, 876 more).
 *  The row spends 645 air runes and makes 49 on its first trips. */
export const RUNECRAFT_LAWS = 36, RUNECRAFT_AIRS = 620, RUNECRAFT_WATERS = 40, WATER_STAFF_COINS = 1_500;
/** The laws that the loop's batch leaves for the Slayer row and the last quests, 100 laws for about 200 ticks. */
export const RUNECRAFT_KEEP_LAWS = 100;
/** The nature rune that sells the rune pickaxe before the Slayer row (19,180 coins): others empty the shelf, so two visits look for it. */
export const PICKAXE_SALE_NATURES = 1;
export const RUNECRAFT_GUILD_STEP = `scripts/route/guild-runes.ts LAWS=${RUNECRAFT_LAWS} WATER_STAFF=1 RUNES_HELD=555:${RUNECRAFT_WATERS},556:${RUNECRAFT_AIRS},561:${PICKAXE_SALE_NATURES}`;
/** The same visit when both lamps of One Small Favour go on Runecraft (cut favour-runecraft): half the trips, and the earth
 *  runes of the two Lumbridge and three Watchtower Teleports of the quest. The laws of the quest come from the loop's batch. */
export const LAMP_ROW_AIRS = 380, LAMP_ROW_EARTHS = 12, LAMP_ROW_COINS = 300;
/** Two guam, one marentill and one harralander for the tea of One Small Favour. */
export const TEA_HERB_RESERVE = '249:2,251:1,255:1';
/** The laws that its batch leaves: FAVOUR_LAWS for the teleports of the quest, 137 for the Slayer row (one for 7,300 XP) and 26 for the last
 *  quests. With 20 fewer the Slayer row makes a batch of its own. A batch trip of 25 essence gives 24 more for about 110 ticks. */
export const LAMP_KEEP_LAWS = 192;
/** The laws that the quest itself casts of LAMP_KEEP_LAWS. */
export const FAVOUR_LAWS = 29;
export const LAMP_GUILD_STEP = `scripts/route/guild-runes.ts LAWS=${RUNECRAFT_LAWS} WATER_STAFF=1 RUNES_HELD=555:${RUNECRAFT_WATERS},556:${LAMP_ROW_AIRS},557:${LAMP_ROW_EARTHS},561:${PICKAXE_SALE_NATURES}`;
export const HERB_PURSE_STEP = 'scripts/route/herb-purse.ts 99 CAP=20000';
export const FIREBOLT_CAST_STEP = `scripts/aio-skiller.ts magic npc fire_bolt 81 3000 20000 NPC_SITE=ardougne-cows UNTIL_LEVEL=99 TARGET_WAIT=120 MEMBERS=1`;
export const FIRE_STAVES = [1387, 1393, 1401];
/** The laws after the scimitar trip: the Slayer row spends 84 to 133 (23 rows), with a median of 104, and the last quests 62. Tutab
 *  stands beside Daga, so his laws cost coins and no trip: 20 more are 965 coins. A Slayer row with 40 short tasks left 48 of 179 laws,
 *  and the last row then took 9,110 ticks against 7,081 to 7,309 (hosted run 52685315548, seed 16 against 12, 14 and 18). A batch at the Law altar takes 670 to 810. */
export const SCIMITAR_TRIP_LAWS = 200;
/** The scimitar of the cut slayer-scimitar. From Slayer 85 the XP left does not pay for its coins and the trip. */
export const SLAYER_SCIMITAR_STEP: RowStep = {
    text: `scripts/route/tutab-runes.ts LAWS=${SCIMITAR_TRIP_LAWS} SCIMITAR=1`, extra: true, skipIfOwnedIds: [DRAGON_SCIMITAR, 1215, 1231, 5698], needsCoins: DRAGON_SCIMITAR_COINS,
    needsQuests: ['Monkey Madness'], needsLevel: { skill: 'Attack', level: 60 }, skipAtLevel: { skill: 'Slayer', level: 85 },
};
/** One weapon poison for the dragon dagger of the Slayer row: extra, so the row passes without it. */
export const WEAPON_POISON_STEP: RowStep = {
    text: 'scripts/route/weapon-poison.ts', extra: true, skipIfOwnedIds: [187, 1231, 5698],
    needsLevel: { skill: 'Herblore', level: 60 }, skipAtLevel: { skill: 'Slayer', level: 99 },
};
/** Slayer refuses a start with no meal. The one river load feeds each quest before it, and an unlucky run ends them with none:
 *  the step then fishes and cooks a few sharks. With 2 meals or more it costs no tick. */
export const SLAYER_MEALS_STEP: RowStep = {
    text: 'scripts/route/morytania-prep.ts meals', skipIfOwnedIds: [...PLAIN_FOOD], skipIfOwnedMin: 2, skipAtLevel: { skill: 'Slayer', level: 99 },
};
const IRON_PLATEBODY = 1115, WILLOW_LONGBOW = 847;
/** Curses from Magic 66 to 99 (combat/magic.ts splashPlan with the staff of earth): one body and two water runes each. */
export const CURSE_SHOP_BODY = 1239;
/** Thread the curse-kit row banks for the vambraces leg (magic-own-curse.ts VAMBRACES_THREAD_NEED, held equal by its test). */
export const CURSE_KIT_THREAD = 2;
/** The thread of Creature of Fenkenstrain. */
const FENK_THREAD = 5;
/** All thread of the route: the bellows of Elemental Workshop take one. */
export const ALL_THREAD = 1 + CURSE_KIT_THREAD + FENK_THREAD;
/** The Curse kit rows (curse-kit, water-talisman) supply only the own-curse rows to Magic 99. */
const CURSE_SUPPLY_DONE = { skill: 'Magic', level: 99 };
/** The body talisman takes the Runecraft loop to 99 (rc-fire-yanille). */
const RUNECRAFT_SUPPLY_DONE = { skill: 'Runecraft', level: 99 };
/** guard.rs2 drops the talisman on 3 of 128 kills: 300 kills miss it in 1 of 1,200 runs, 500 kills in 1 of 140,000. */
export const BODY_TALISMAN_STEP: RowStep = { text: 'scripts/aio-fighter.ts ardougne_guard BANK_PACK=1 MAX_KILLS=500 "UNTIL_ITEM=body talisman"', skipAtLevel: RUNECRAFT_SUPPLY_DONE };
export const WATER_TALISMAN_STEP: RowStep = { text: 'scripts/aio-fighter.ts wizard BANK_PACK=1 "UNTIL_ITEM=water talisman"', skipAtLevel: CURSE_SUPPLY_DONE };
/** The talismans of the own-rune Curse rows by item id. They play at Runecraft 99, where the Runecraft row needs no talisman. */
export const CURSE_TALISMAN_STEPS: Readonly<Record<string, RowStep>> = { 1444: WATER_TALISMAN_STEP, 1446: { text: BODY_TALISMAN_STEP.text, skipAtLevel: CURSE_SUPPLY_DONE } };
/** The Superheat row's natures and staff speed up only Smithing XP: at Smithing 99 (IronKilt's order) they buy nothing. */
const SUPERHEAT_SUPPLY_DONE = { skill: 'Smithing', level: 99 };
export const threadOrder = (count: number): RowStep => ({
    text: `scripts/aio-market.ts ITEMS=^Thread$ STOCK_TARGET=${count} STOP_AT_TARGET=1 MAX_ITEMS=${count} MAX_SPEND=100 FLOAT=100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy varrock_fancy_dress 600`,
    skipIfOwnedIds: [1734], skipIfOwnedMin: count,
});
// Leather gloves and boots from the same Varrock shop as the thread (varrock.inv fancyclothesstore: 10 each, 100-tick
// restock): the dig-site row wears them to dig its opal (quest-dig.ts digForOpal, sweep-plan.ts digOpalKitNeeds).
export const DIG_OPAL_KIT_ORDER: RowStep = {
    text: 'scripts/aio-market.ts ITEMS=^Leather.(gloves|boots)$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=2 MAX_SPEND=100 FLOAT=100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy varrock_fancy_dress 600',
    skipIfOwnedIds: [...DIG_OPAL_KIT], skipIfOwnedMin: DIG_OPAL_KIT.length,
};
// qp-free-early's thread with the dig kit in the same shop visit. The shop worker buys at most three of the gloves and boots
// (shop-buy.ts shopItemLimit). A second visit for the kit alone costs a bank-shop-bank walk (100 ticks from the Varrock
// west bank, extra:qp-free-early-dig-kit-buy). DIG_OPAL_KIT_ORDER after it buys the kit only when this step was skipped.
export const threadAndDigKitOrder = (count: number): RowStep => ({
    ...threadOrder(count),
    text: threadOrder(count).text.replace('ITEMS=^Thread$', 'ITEMS=^(Thread|Leather.(gloves|boots))$').replace(`MAX_ITEMS=${count} `, `MAX_ITEMS=${3 * count} `),
});
/**
 * Bronze arrows for ranged-30-unlock from Lowe in Varrock, bought while qp-free-early walks from the palace to the thread
 * shop. The row loses 23 to 52 arrows on its 24 chickens and the account starts with 25, so without this step the trainer
 * leaves Falador for Lowe once or twice (420 to 1,080 ticks; RANGED_TRAIN_BUY lines of the live runs).
 * Benches: extra:ranged-30-row-arrows-25 against extra:ranged-30-row-arrows-65 for the row, and
 * extra:qp-free-early-thread-from-palace against extra:qp-free-early-arrows-thread-from-palace for the detour.
 */
export const RANGED_30_ARROWS = 65;
export const RANGED_30_ARROW_STEP: RowStep = {
    text: `scripts/aio-market.ts ITEMS=^Bronze.arrow$ STOCK_TARGET=${RANGED_30_ARROWS} STOP_AT_TARGET=1 MAX_ITEMS=${RANGED_30_ARROWS} MAX_SPEND=150 FLOAT=150 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy data:archeryshop 600`,
    skipIfOwnedIds: [882], skipIfOwnedMin: RANGED_30_ARROWS, skipAtLevel: { skill: 'Ranged', level: 30 },
};
/** The cakes and the arrows of a new account at the rock crabs (cut `ranged-board`). Hickton in Catherby sells both kinds of arrow. */
const CRAB_CAKES = 3, COW_ARROWS = 150, CRAB_IRON_ARROWS = 120, CRAB_BRONZE_ARROWS = 400;
const crabArrows = (id: number, count: number, shop = 'hicktons-archery-emporium'): RowStep => ({
    text: `scripts/route/shelf-buy.ts SHELF_SHOP=${shop} SHELF_ITEM=${id} SHELF_COUNT=${count}`,
    trains: { skill: 'Ranged', level: 99 }, skipIfOwnedIds: [id], skipIfOwnedMin: count,
});
/**
 * Superheat bars from Smithing 87 (434,374 XP; HaggisIron's live status reads 447,422 before its Superheat row) to 99
 * with the 119 bars kept and the arrows-own tips made: planSmithFurnaceLoop gives 684 bars, one nature rune each.
 * plan-row-live.ts superheatNatureStep sizes the live buys from the account's bank.
 */
export const SUPERHEAT_SHOP_NATURES = 684;
export const SUPERHEAT_SHOP_FROM_XP = 434_374;
const savedCoins = (save: PracticeSave) =>
    countById([PACK_INV, BANK_INV].flatMap(inv => save.inventories[inv] ?? []), COINS);
const bankedCount = (save: PracticeSave, id: number) =>
    countById((save.inventories[BANK_INV] ?? []), id);
const savedCount = (save: PracticeSave, id: number) =>
    countById(Object.values(save.inventories).flat(), id);

const sweep = (key: string, quest: string, env: readonly string[] = []): RowStep => ({ text: ['scripts/aio-quester.ts sweep', key, ...env].join(' '), quest });
const quester = (mode: string, quest: string): RowStep => ({ text: `scripts/aio-quester.ts ${mode}`, quest });
// Strict sweep environment: shelves the plan prices as empty (mind 558 and the runes 560-566, bait 313, feathers 314,
// vials 229 and 227, eyes of newt 221, bronze arrows 882), banks this side of the Al Kharid toll, and gather plans that
// buy only items with no strict source. The fire, water, air, earth and body runes (554-557, 559) are not in the list:
// every IronHaggis open of Betty (10) and Aubury (15) listed them in stock (Betty 1,000 earth; Aubury 72 to 2,000
// each; .practice/live/shop-seen/), while mind, chaos and death read 0. For those runes the shop-open record of the live
// world (core/src/shop-seen.ts shopStockChance, 6-hour window, 3 opens) decides whether a seller beats the spawn.
export const STRICT_SWEEP_EMPTY_IDS: readonly number[] = [558, ...Array.from({ length: 7 }, (_, i) => 560 + i), 313, 314, 229, 227, 221, 882];
export const STRICT_SWEEP_ENV = [
    `QUEST_SWEEP_EMPTY_SHOPS=${STRICT_SWEEP_EMPTY_IDS.join(',')}`,
    'QUEST_SWEEP_NO_TOLL_BANK=1', 'QUEST_SWEEP_STRICT_SOURCES=1',
];
// The quest scripts of these sweeps take later quests' items where they pass the source (quest/passing-stops.ts): Holy
// Grail the Observatory's glass on Entrana and Dragon Slayer's planks by the Barbarian Outpost, Dragon Slayer the
// Observatory's planks on Crandor. Digsite Quest (redberries), Holy Grail (woad leaves, the bartender) and Dragon Slayer
// (onions, Aggie) prepare Goblin Diplomacy.
const PASSING_STOPS = ['QUEST_PASSING_STOPS=1'];
const strictSweep = (key: string, quest: string, env: readonly string[] = []): RowStep =>
    ({ text: `scripts/aio-quester.ts sweep ${key} ${[...STRICT_SWEEP_ENV, ...env].join(' ')}`, quest });
// A sweep that keeps its shop and gather plan but banks this side of the Al Kharid toll: the live Doric stage walked
// through the toll gate to the Al Kharid bank for 5 coins.
const noTollSweep = (key: string, quest: string, env: readonly string[] = []): RowStep => ({ text: `scripts/aio-quester.ts sweep ${key} ${['QUEST_SWEEP_NO_TOLL_BANK=1', ...env].join(' ')}`, quest });

export const BALL_OF_WOOL = 1759;
/** One ball of wool for Monkey Madness, skipped once the account owns one, wears the amulet that uses it, or finishes
 *  Monkey Madness. No quest key: a step's quest is an output of its stage (planStages), and this step also runs in a row
 *  before the quest. */
const MONKEY_SPEAK_AMULET = 4021;
export const MM_WOOL_STEP: RowStep = {
    text: 'scripts/route/strict-wool.ts 1',
    skipIfOwnedIds: [BALL_OF_WOOL, MONKEY_SPEAK_AMULET],
    skipIfQuest: 'Monkey Madness',
};

// Witch's House takes a cheese and leather gloves, both ground spawns. Its own sweep walked Falador -> the Draynor cheese
// -> the Lumbridge swamp gloves -> Taverley (plan-cost 831 tiles against 101 direct; 548 live gather ticks). The
// Waterfall row passes both spawns first: the cheese step goes to the bank 18 tiles from its spawn, where the Waterfall
// sweep then banks for Ned's rope (plan-cost: Doric -> cheese -> Draynor bank -> Ned 296 tiles, Doric -> Falador bank ->
// Ned 319); the sweep carries the Edgeville gloves on its walk from the earth runes to Port Sarim (396 tiles, 393 direct).
// The cheese is banked because quest sustain eats any food in the pack; the gloves stay in the pack.
export const CHEESE = 1985, LEATHER_GLOVES = 1059;
/** The quests that use an item: those whose own quest preset (presets-data.json quest_<script name>, chain.ts
 *  QUEST_NAMES) holds it in the pack, the bank or the gear. Partner and helper presets are not quests. */
export function itemConsumerQuests(id: number): string[] {
    const presets = QUEST_PRESETS as Record<string, { inventory?: { id: number }[]; bank?: { id: number }[]; equipment?: { id: number }[] }>;
    return Object.entries(QUEST_NAMES)
        .filter(([key]) => [...(presets[`quest_${key}`]?.inventory ?? []), ...(presets[`quest_${key}`]?.bank ?? []), ...(presets[`quest_${key}`]?.equipment ?? [])].some(i => i.id === id))
        .map(([, name]) => name)
        .sort();
}
export const WITCH_CHEESE_STEP: RowStep = { text: `scripts/aio-skiller.ts foraging spawn ${CHEESE} 1 TICKS=800`, skipIfOwnedIds: [CHEESE], skipIfQuestsDone: itemConsumerQuests(CHEESE) };
export const WITCH_GLOVES_CARRY = `QUEST_SWEEP_CARRY=${LEATHER_GLOVES}:1`;

// Snape grass grows only at 2906,3297, 2907,3295 and 2917,3274 (knowledge/item-sources.json), about 80 tiles from the
// Falador West bank where family-crest starts. Plague City takes 1 (the hangover cure, quest-elena.ts) and Legends prep
// up to 2 (one a prayer potion, legends-prep.ts ensurePrayerPots wantPots 2); from Ardougne each was a 588-650 tick trip.
export const SNAPE_GRASS = 231, SNAPE_GRASS_FOR_LATER_ROWS = 3;
// The laws the family-crest and biohazard sweeps take from the bank (presets-data.json quest_crest 6, quest_biohazard 4):
// quest-crest.ts casts Camelot, Lumbridge, Falador, Lumbridge, Varrock and Varrock Teleport on its path (1 law each);
// quest-biohazard.ts casts Ardougne Teleport twice (2 laws each; Plague City, the row between, teaches it). With none
// banked, Family Crest walked its 6 teleports (IronHaggis plan-47 log:170-210, about 1,300 ticks).
export const CREST_TELEPORT_LAWS = 6, BIOHAZARD_TELEPORT_LAWS = 4;
export const CREST_BIOHAZARD_LAWS = CREST_TELEPORT_LAWS + BIOHAZARD_TELEPORT_LAWS;
// The laws Regicide keeps in the bank (regicide-prep.ts REGICIDE_LAWS: 1 Falador and 2 Ardougne Teleports).
export const REGICIDE_BANK_LAWS = 5;
// Additional Lundail law holds funded on the self-funded magic-alch-lundail cellar trip (PR #3022 + Rev 289 calibration
// from 50761061312 s7/s8, where plan-47..64 spent 71/77 of 79 laws leaving 1/0 laws for dwarf-cannon and 0/0 for
// qp-mid-late..fishing-contest): all well within Lundail's 250-law shelf (~3 extra buy-10 clicks, zero extra trips).
export const TROLL_CHAIN_LAWS = 14;
export const RUNE_MYSTERIES_LAWS = 2;
export const MORYTANIA_TELEPORT_LAWS = 8;
export const LATE_QP_FREE_LAWS = 14;
export const DWARF_CANNON_LAWS = 2;
export const LATE_QP_TAIL_LAWS = 16;

/** The laws of the Heroes' Quest teleports. Each saves about 140 ticks there, against about 14 for a Telekinetic Grab of
 *  the glass row: live HaggisBTW grabbed with its last 30, came to the quest with 0 and took 2,878 ticks against 1,673. */
export const HERO_TELEPORT_LAWS = heroTeleportBill()[LAW_RUNE]!;
/**
 * Runes that a later row needs, bought earlier on a Lundail trip. The walker casts teleports with laws from the bank
 * (core/src/walk/goto.ts withoutSpells) and the sweeps stage teleport laws from it (sweep.ts spendableLaws), so the
 * rows between would spend them. A hold keeps `count` of `name` (the routing Account's item name) out of every walk
 * and sweep from the first of its `from` rows in the order up to, not in, its `until` row. A hold whose `until` row
 * is absent from the order or comes before every `from` row keeps nothing. An `optional` hold keeps nothing in an order
 * with late quests (questsLate): those teleports come when at most 4 boards are open, and the held laws would make each
 * earlier row walk while more are.
 * Air runes have no hold: a teleport saves more ticks for its 3 to 5 air runes than the glass row's grabs do, and
 * TELEGRAB_AIR_STEP buys the airs the glass row lacks.
 */
/** `optional`: teleports that a later row can also walk, so a short bank gives them to the row that runs (shortBankHolds).
 *  `lateFrom`: more rows that start the hold in an order with late quests. */
export interface RuneHold { name: string; count: number; from: readonly string[]; until: string; why: string; optional?: true; lateFrom?: readonly string[] }
export const RUNE_HOLDS: readonly RuneHold[] = [
    { name: 'lawrune', count: TELEGRAB_GLASS.law, from: ['lundail-runes'], until: 'craft-flax', why: 'Telekinetic Grab of the Entrana seaweed' },
    { name: 'lawrune', count: HERO_TELEPORT_LAWS, from: ['lundail-runes'], until: 'heroes-quest', why: "Heroes' Quest teleports (the glass row grabs with the rest)" },
    { name: 'lawrune', count: BIOHAZARD_TELEPORT_LAWS, from: ['magic-alch-lundail'], until: 'biohazard', why: 'laws for the Biohazard Ardougne Teleports' },
    { name: 'lawrune', count: REGICIDE_BANK_LAWS, from: ['magic-alch-lundail'], until: 'regicide', why: 'Regicide bank laws (no Lundail trip of its own)' },
    { name: 'lawrune', count: TROLL_CHAIN_LAWS, from: ['magic-alch-lundail'], until: 'qp-troll-chain', why: 'Troll chain quest sweep teleports (Eadgar + Troll Romance)' },
    // Family Crest's own Lundail step holds 10 (CREST_BIOHAZARD_LAWS) in the bank: with 10 held it makes no trip.
    { name: 'lawrune', count: CREST_BIOHAZARD_LAWS, from: ['magic-alch-lundail'], until: 'family-crest', why: 'Family Crest Lundail step' },
    { name: 'lawrune', count: RUNE_MYSTERIES_LAWS, from: ['magic-alch-lundail'], until: 'rune-mysteries', why: 'Rune Mysteries Varrock + Lumbridge teleports (Aubury round-trip)' },
    { name: 'lawrune', count: MORYTANIA_TELEPORT_LAWS, from: ['magic-alch-lundail'], until: 'qp-morytania-chain', why: 'Morytania chain teleports (morytania-prep, Priest in Peril, Haunted Mine exit)' },
    { name: 'lawrune', count: LATE_QP_FREE_LAWS, from: ['magic-alch-lundail'], until: 'qp-free-late', why: 'qp-free-late quest sweep teleports (Varrock/Lumbridge across rj, demon, haunted, prince, cog)', optional: true },
    { name: 'lawrune', count: LEGENDS_BANK_LAWS, from: ['magic-alch-lundail', 'regicide'], until: 'legends-quest', why: 'Legends bank laws (no Lundail trip of its own)' },
    { name: 'lawrune', count: DWARF_CANNON_LAWS, from: ['magic-alch-lundail'], until: 'dwarf-cannon', why: 'Dwarf Cannon Falador + Camelot teleports (Nulodion round-trip)', optional: true },
    { name: 'lawrune', count: LATE_QP_TAIL_LAWS, from: ['magic-alch-lundail'], until: 'qp-mid-late', why: 'late-tail quest sweep teleports (qp-mid-late, qp-early-late, fishing-contest)', optional: true },
    { name: 'lawrune', count: 1, from: ['slayer-99'], lateFrom: ['qp-free-late'], until: 'qp-fenkenstrain', why: 'Varrock Teleport out of the Haunted Mine (the walk out took 406 ticks)' },
];

/** The holds that a cut of an order adds (ironman-schedule.ts ORDER_CUTS). */
const CUT_HOLDS: Readonly<Record<string, readonly RuneHold[]>> = {
    'forging-laws': [{ name: 'lawrune', count: 2, from: ['lundail-runes'], until: 'smith-superheat-shop-99', why: 'Lumbridge Teleport to the ring trip and Varrock Teleport to the anvil' }],
    'tutab-laws': [{ name: 'lawrune', count: MM_VARROCK_CASTS, from: ['lundail-runes'], until: 'monkey-madness', why: 'the three teleports out of Monkey Madness: Tutab sells laws only after the first two' },
        { name: 'lawrune', count: RUNECRAFT_LAWS, from: ['magic-alch-lundail'], until: 'rc-fire-yanille', why: 'the first trips of the Runecraft loop: the law shelf of the Magic Guild is often empty' }],
    'cook-late': [{ name: 'lawrune', count: 1, from: ['magic-alch-lundail'], until: 'cooks-assistant', why: "Lumbridge Teleport for late Cook's Assistant" }],
};
/**
 * RUNE_HOLDS and the holds of `cuts`. With `tutab-laws` the account buys at Tutab in Monkey Madness, so a hold from the first Lundail trip for a row
 * after it starts there: the trip can come back with TUTAB_CUT_LAW_FLOOR laws, and the rows before then keep their teleports.
 */
export const planHolds = (cuts: readonly string[] = planCuts()): readonly RuneHold[] =>
    [...RUNE_HOLDS.filter(h => h.until !== 'craft-flax' || !cuts.includes('glass-relog')), ...cuts.flatMap(cut => CUT_HOLDS[cut] ?? [])]
        .map(h => (cuts.includes('tutab-laws') && h.from[0] === 'lundail-runes' && h.until !== 'monkey-madness' ? { ...h, from: ['monkey-madness'] } : h));

/** The runes every walk and sweep keeps banked while `row` runs, summed by item name (RUNE_HOLDS). */
export function runeHolds(row: string, order: readonly string[], holds: readonly RuneHold[] = RUNE_HOLDS): Record<string, number> {
    const at = order.indexOf(row), late = questsLate(order);
    const out: Record<string, number> = {};
    if (at < 0) return out;
    for (const h of holds) {
        const until = order.indexOf(h.until);
        if (until < 0 || (h.optional && late)) continue;
        const starts = [...h.from, ...(late ? h.lateFrom ?? [] : [])].map(r => order.indexOf(r)).filter(i => i >= 0 && i < until);
        if (!starts.length || at <= Math.min(...starts) || at >= until) continue;
        out[h.name] = (out[h.name] ?? 0) + h.count;
    }
    return out;
}

/**
 * The hold of a short bank. The Lundail trip can come back with fewer laws than LUNDAIL_ROW_BUY (a shelf that another
 * buyer emptied), and the full hold then takes every teleport of the rows up to craft-flax. The Telekinetic Grab laws
 * are the only hold that a row can do without: with fewer, the glass worker takes the rest of the seaweed by hand, at
 * about 14 ticks a law (TELEGRAB_GLASS). So the walks keep LUNDAIL_FLOAT.law laws, and the Grab hold gets what is left
 * (bench: extra:qp-early-xp-law-hold, extra:scorpion-law-hold). A hold for a quest's own laws does not shrink, and with
 * no bank read (`ownedLaws` undefined) nothing does. The optional holds of the late rows leave SHORT_BANK_FREE_LAWS to each
 * row: a teleport now saves as much as one later. FastHaggis held 28 laws against 40 before In Search of the Myreque, whose
 * plank trip takes 565 ticks with two teleports and about 1,200 without. `holds` are the holds that `reserve` came from:
 * an order whose cut drops the Grab hold (planHolds) has none to shrink.
 */
export const SHORT_BANK_FREE_LAWS = 6;
export function shortBankHolds(reserve: Readonly<Record<string, number>>, row: string, order: readonly string[], ownedLaws: number | undefined, holds: readonly RuneHold[] = RUNE_HOLDS): Record<string, number> {
    const out = { ...reserve };
    const grab = runeHolds(row, order, holds.filter(h => h.until === 'craft-flax')).lawrune ?? 0;
    if (ownedLaws === undefined || out.lawrune === undefined) return out;
    const optional = Math.min(out.lawrune, runeHolds(row, order, holds.filter(h => h.optional)).lawrune ?? 0);
    if (optional) {
        const needed = out.lawrune - optional;
        out.lawrune = needed + Math.max(0, Math.min(optional, ownedLaws - SHORT_BANK_FREE_LAWS - needed));
    }
    if (!grab) return out;
    const others = out.lawrune - grab;
    out.lawrune = others + Math.max(0, Math.min(grab, ownedLaws - LUNDAIL_FLOAT.law - others));
    if (!out.lawrune) delete out.lawrune;
    return out;
}
const runeArg = (runes: Readonly<Record<number, number>>) => Object.entries(runes).map(([id, n]) => `${id}:${n}`).join(',');
const TELEPORT_WATERS = 100, LAST_QUEST_LAWS = 26;
/** The laws the alch row's Lundail step holds after its buy: the teleport float and every hold that starts there. */
export const ALCH_TRIP_LAWS = LUNDAIL_FLOAT.law + countWhere(RUNE_HOLDS, h => h.name === 'lawrune' && h.from[0] === 'magic-alch-lundail');
/** The alch row's other Lundail runes: the Family Crest and Biohazard preset runes and the Legends cosmics (with the
 *  ring of dueling cosmic of rc-fire-yanille). RUNES_HELD names the whole list, so the presets are listed. */
export const ALCH_TRIP_RUNES: Readonly<Record<number, number>> = { ...Object.fromEntries(lundailPresetRunes(QUEST_PRESETS as never)), 564: REGICIDE_FLOAT_COSMICS };
/** The runes of Horror from the Deep's casts (sweep.ts resolveHorrorCastRunes: 50 chaos, 100 water, 100 earth, 200 air)
 *  on top of ALCH_TRIP_RUNES, with those of the teleports before it: the next row's sweep walked to Betty for them and
 *  back (staged in 607 and 664 ticks live). RUNES_IF_FUNDED: the alch coins pay, no farm does. Air stops at the shelf's
 *  200; HORROR_CHAOS_FLOOR covers the airs the teleports spend. */
export const HORROR_TRIP_RUNES: Readonly<Record<number, number>> = {
    555: 102 + ALCH_TRIP_RUNES[555]!, 556: LUNDAIL_SHELF[556]!.base, 557: 111 + ALCH_TRIP_RUNES[557]!, 562: 50,
};
const HORROR_TRIP_SETTING = `RUNES_IF_FUNDED=${runeArg(HORROR_TRIP_RUNES)}`;
/** The alch row's Guild visit after its Lundail trip, for an account that Lundail sold too few laws. A full Lundail shelf
 *  serves the whole row in one trip: 1,973 to 2,021 ticks, against 2,570 to 2,689 with the Guild visit first (bench
 *  extra:alch-row-farm, runs 51361072866 and its base). The shelf gains one rune in 300 ticks, and five runs take 107 each. */
export const ALCH_GUILD_STEP: RowStep = {
    text: guildRunes('ALCH=1 ', ALCH_TRIP_LAWS, { ...ALCH_TRIP_RUNES, ...HORROR_TRIP_RUNES }),
    needsLevel: GUILD_DOOR, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: ALCH_TRIP_LAWS - 24, skipIfGuildTooDear: true,
};
/** The alch row's visit to Tutab on Ape Atoll, between Lundail and the Guild: other buyers empty those two shelves (live
 *  Haggisnt found 1 and then 0 laws at the Guild, and 19 at Lundail). It needs the greegree that Monkey Madness leaves:
 *  tutab-runes.ts ends at once before that quest is complete.
 *  The one trip also buys the laws of the Slayer row and of the last quests: 189 laws cost about 15,000 coins here, and
 *  the Guild asks 240 for each. */
const TUTAB_TRIP_LAWS = ALCH_TRIP_LAWS + SLAYER_ROW_LAWS + LAST_QUEST_LAWS;
export const TUTAB_LAW_STEP: RowStep = {
    text: `scripts/route/tutab-runes.ts ${runeOrder(TUTAB_TRIP_LAWS, { 554: ALCH_TRIP_RUNES[554]!, 555: TELEPORT_WATERS, 556: LUNDAIL_SHELF[556]!.base, 557: ALCH_TRIP_RUNES[557]! })}`,
    extra: true, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: ALCH_TRIP_LAWS - 24,
};
/** The waters and airs of the teleports from the alch row to Legends' Quest, for an order that plays Horror from the Deep
 *  later. With the presets' 16 and 100 the run has none left in the troll chain, and Family Crest visits Lundail again. */
export const TELEPORT_TRIP_RUNES: Readonly<Record<number, number>> = { 555: TELEPORT_WATERS, 556: LUNDAIL_SHELF[556]!.base };
/** That visit in such an order. */
const ALCH_GUILD_NO_HORROR: RowStep = { ...ALCH_GUILD_STEP, text: guildRunes('ALCH=1 ', ALCH_TRIP_LAWS, { ...ALCH_TRIP_RUNES, ...TELEPORT_TRIP_RUNES }) };
// The magic log of the ranged-dragons Magic shortbow, chopped on the Seers visit of the Ikov prep (frem-ikov-misc-prep.ts
// prepIkov opens the Seers bank first). Ikov ends north of Varrock (quest-ikov.ts:337), and a chop in ranged-dragons
// walked from there to Seers first (plan-46 log:6, walk cost 351; the Seers bank at tick 242). The ranged-dragons
// copy skips on the owned log. WOOD_GROVE=seers-magic: rival accounts camp the three trees, so the step waits logged
// out while all three are stumps (gather/woodcutting.ts magicGroveWait). Bench: extra:wc-magic-log-1-grove.
export const MAGIC_LOG_STEP: RowStep = { text: 'scripts/aio-skiller.ts woodcutting yews 3000 1 TREE=magic WOOD_GROVE=seers-magic WC_BURY=0 MAX_TRIPS=1', trains: { skill: 'Ranged', level: 99 }, skipIfOwnedIds: [MAGIC_SHORTBOW, UNSTRUNG_MAGIC_SHORTBOW, MAGIC_LOGS] };
/** One bow string from the flax of Seers, for a dragon camp that lost its bow and has no string left (lostBowSteps). */
export const BOW_STRING_STEP: RowStep = { text: 'scripts/aio-skiller.ts crafting bowstrings 2000 PICK_FLAX=1 PRODUCT_TARGET=1 RAW_RESERVE=0 DEPOSIT_CLUTTER=1', skipIfOwnedIds: [MAGIC_SHORTBOW, 1777] };
export const CUT_MAGIC_BOW_STEP: RowStep = { text: 'scripts/aio-skiller.ts crafting inventory cut-bow:unstrung_magic_shortbow MAX_MAKE=1 CAP=600 MEMBERS=1', trains: { skill: 'Ranged', level: 99 }, skipIfOwnedIds: [MAGIC_SHORTBOW, UNSTRUNG_MAGIC_SHORTBOW] };
export const SNAPE_GRASS_STEP: RowStep = {
    text: `scripts/aio-skiller.ts foraging spawn ${SNAPE_GRASS} ${SNAPE_GRASS_FOR_LATER_ROWS} TICKS=800`,
    skipIfOwnedIds: [SNAPE_GRASS],
    skipIfQuestsDone: ['Plague City', 'Legends Quest'],
};
/** Sheep Shearer's finite wool order: 20 balls and the shears (foraging.ts runWool "finite wool target will not fit"). */
export const SHEEP_WOOL_SLOTS = 21;
/** Wool and ball of wool: runWool refuses a pack that holds either (foraging.ts "finite wool order needs an empty wool inventory"). */
export const SHEEP_WOOL_IDS: readonly number[] = [1737, 1759];
// Fishing Contest takes one garlic. The only free source is the cupboard upstairs in Morgan's house, Draynor (LOC_SOURCES
// 1550, no limit a search); the greengrocers are on Miscellania and Etceteria. From Catherby a trip to that cupboard and
// back costs about 590 ticks. qp-free-early ends Ernest the Chicken in Draynor Manor and then walks south past Morgan's
// house to the Lumbridge sheep, so it takes the garlic and banks it at Draynor; the fishing-contest bank pass withdraws it.
export const GARLIC = 1550;
export const GARLIC_STEP: RowStep = { text: `scripts/aio-skiller.ts foraging spawn ${GARLIC} 1 TICKS=400`, skipIfOwnedIds: [GARLIC], skipIfQuestsDone: itemConsumerQuests(GARLIC) };
// The knife resets the swing of the 3-tick fishing, mining and woodcutting. An account that lost it takes a new one from
// the nearest spawn; an account that owns one skips the step.
export const KNIFE = 946;
export const KNIFE_STEP: RowStep = { text: `scripts/aio-skiller.ts foraging spawn ${KNIFE} 1 TICKS=800`, skipIfOwnedIds: [KNIFE], skipAtLevel: { skill: 'Mining', level: 99 } };
// Digsite takes 2 ropes (presets-data.json quest_dig). Its row comes after Tourist Trap, and with no rope banked the
// sweep walked to Ned in Draynor for them: staged at 372-375 ticks from the Al Kharid bank against 136-139 with 2 ropes
// banked (extra:dig-sweep-kharid-no-rope and -ropes-banked, seeds 7, 8, 9). Aemad's shop in East Ardougne
// (adventurershop, 20 ropes) is about 45 tiles from the knights, so the thieve-knights row, which ends there with the
// coins, banks both ropes and one for the Shilo Village fissure.
// The same purchase takes 3 for the Slayer row: one stays with the fire giants of the Waterfall dungeon, and each entry of
// the kalphite burrow takes one. Without them that row goes to Arhein in Catherby.
export const ROPE = 954, DIG_ROPES = 2, QUEST_ROPES = DIG_ROPES + 1, SLAYER_ROPES = 3;
export const DIG_ROPE_STEP: RowStep = {
    text: `scripts/aio-market.ts ITEMS=^Rope$ STOCK_TARGET=${QUEST_ROPES + SLAYER_ROPES} STOP_AT_TARGET=1 MAX_ITEMS=${QUEST_ROPES + SLAYER_ROPES} MAX_SPEND=200 FLOAT=200 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy data:adventurershop 600`,
    skipIfOwnedIds: [ROPE], skipIfOwnedMin: QUEST_ROPES,
};
// Betty (Port Sarim, 1,000 air runes) is on the glass row's way from Draynor to the monks. An account that comes with fewer
// airs than laws grabs too few seaweeds: a Lundail trip short of coins banked 47 of 209 airs (live NotHaggis plan-33).
// The buy also takes 6 airs for the Lumbridge and Varrock Teleports of the forging ring trip of smith-superheat-shop-99
// (smithing.ts): live NotHaggis came there with 2 airs and walked to Draynor and on to Zanaris.
// They do not raise skipIfOwnedMin. The stop is a round trip from the Draynor bank (BANK_PACK=1) of 169 ticks on live
// NotHaggis plan-43. The two teleports save 365, but the Lundail trip of that row sells their runes on its way
// (plan-row-live.ts forgingSupplyForRow). So an account that comes with 62 to 67 airs makes no stop for them alone.
export const FORGING_TELEPORT_AIRS = 6;
// An air short costs one Grab, about 14 ticks (shortBankHolds), so the 169-tick stop pays from 13 airs short. FastHaggis
// came with 54 airs and 307 coins, farmed 100 coins in Ardougne and bought 14 airs: 515 ticks for 8 Grabs.
const TELEGRAB_AIR_SPARE = Math.floor(169 / 14);
export const TELEGRAB_AIR_MIN = TELEGRAB_GLASS.air - TELEGRAB_AIR_SPARE;
/** The owned airs from which the stop does not pay: a Grab takes one law too, so an account short of laws needs fewer
 *  (live FastHaggis bought airs with 0 laws and made 0 Grabs). */
export function telegrabAirMin(laws: number): number {
    return Math.min(TELEGRAB_AIR_MIN, laws - TELEGRAB_AIR_SPARE);
}
export const TELEGRAB_AIR_STEP: RowStep = {
    text: `scripts/aio-market.ts ITEMS=^Air.rune$ STOCK_TARGET=${TELEGRAB_GLASS.air + FORGING_TELEPORT_AIRS} STOP_AT_TARGET=1 MAX_ITEMS=${TELEGRAB_GLASS.air + FORGING_TELEPORT_AIRS} MAX_SPEND=400 FLOAT=400 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy betty 600`,
    skipIfOwnedIds: [556], skipIfOwnedMin: TELEGRAB_AIR_MIN, skipIfOwnedCovers: { id: LAW_RUNE, spare: TELEGRAB_AIR_SPARE }, needsLevel: { skill: 'Magic', level: 33 },
};
/** A Grab saves about 20 ticks: live FastHaggis with 0 laws took 7,876 ticks for the glass, and DeadHaggis with 60 took 6,662.
 *  The Guild visit takes 288 ticks from the Seers bank (extra:guild-runes-glass), and its coins and the longer way to
 *  Entrana about 150 more, so it pays from 25 laws short on a full shelf. guildLawTicks takes the farm for the real price
 *  off: 134 laws on the live shelf cost 240 coins each. A skipped visit leaves the airs to the stop at Betty. */
export const GLASS_GUILD_VISIT = { perLaw: 20, ticks: 438, airStopTicks: 169 } as const;
export const GLASS_LAW_MIN = TELEGRAB_GLASS.law - 24;
export const GLASS_RUNES_STEP: RowStep = {
    text: guildRunes('', TELEGRAB_GLASS.law, { 556: TELEGRAB_GLASS.air + FORGING_TELEPORT_AIRS }),
    needsLevel: GUILD_DOOR, extra: true, skipAtLevel: { skill: 'Crafting', level: 99 }, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: GLASS_LAW_MIN, guildLaws: TELEGRAB_GLASS.law,
};
/** The laws that Lost City to the rune axe cast (13) with the holds on the way, up to the Lundail visit of magic-alch-lundail. */
export const TOPUP_LAWS = 22;
/** A Guild visit for a run that found Lundail's shelf empty: live Haggisnt got 19 of 94 laws. With none left the rows from
 *  qp-mid-skilling to heroes-quest took 1,690 ticks more (route probe 52373190571, seeds 7 and 8). */
export const LAW_TOPUP_STEP: RowStep = {
    // The kept coins pay the runes that Elemental Workshop and Lost City lack. A visit that left 12 coins cost Lost City 354 ticks:
    // a trip to Betty for one earth rune at 24 coins, one to the knights and one back (run 52720899607, seed 48).
    text: guildRunes('KEEP_COINS=100 ', TOPUP_LAWS, { 556: 60 }), needsLevel: GUILD_DOOR, extra: true, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: 12, skipIfQuest: 'Lost City',
};
/** The second visit, on the way from the knight farm to Heroes' Quest. The store gets one law back each 300 ticks, and live
 *  Haggisnt found 1 law of 1,000 at qp-mid-skilling. The quest casts HERO_TELEPORT_LAWS, and the rows after it the others. */
export const HERO_LAW_STEP: RowStep = {
    text: guildRunes('', 12, {}), needsLevel: GUILD_DOOR, extra: true, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: 6,
    skipIfQuest: "Hero's Quest", skipIfStarted: "Hero's Quest",
};
// The melee fire quests' demons (quest-sweep fireMeleeWeapon wears the best owned weapon) fell to the starter bronze
// sword. Zeke's mithril scimitar (Al Kharid, 1,040 coins) took the Grand Tree black demon in 326, 269 and 230 ticks
// against 506, 357 and 346 (extra:ironman-grandtree-melee-mithril-scimitar against extra:ironman-grandtree-melee, seeds
// 7, 8, 9), and the Monkey Madness jungle demon in 323, 355 and 407 against 383, 375 and 515 (extra:ironman-mm-demon-
// mithril-scimitar). Tourist Trap, which both quests need, ends below the Shantay Pass: the buy and the Digsite sweep
// from there staged at 208, 205 and 213 ticks against 152, 152 and 149 for the sweep alone (extra:dig-from-trap-end-zeke
// and -none). The Varrock sword shop's adamant sword was faster at the MM demon (271, 247, 290, extra:ironman-mm-demon-
// adamant-sword), but a shop-buy data:swordshop step bought none (hosted run 49095658316: boughtTotal=0, stop=stock-wait).
export const MITHRIL_SCIMITAR = 1329;
/** Melee weapons that fireMeleeWeapon ranks at or above the mithril scimitar (held equal by a test). */
export const FIRE_MELEE_WEAPON_IDS: readonly number[] = [
    MITHRIL_SCIMITAR, 1213, 1215, 1229, 1231, 1247, 1249, 1261, 1263, 1287, 1289, 1303, 1305, 1319, 1331, 1333, 1347, 1373, 1377, 1432, 1434,
    3100, 3101, 3175, 3176, 3202, 3204, 3757, 4151, 4153, 4158, 4587, 4718, 4726, 4747, 4755, 4886, 4887, 4888, 4889, 4910, 4911, 4912, 4913,
    4958, 4959, 4960, 4961, 4982, 4983, 4984, 4985,
];
// The 12 steel nails of Dragon Slayer's ship and the mithril axe, on one Dwarven Mine pass. No nail trip when the bank or the
// pack holds both.
const DRAGON_NAIL_STEP: RowStep = { text: 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1' };
export const FIRE_MELEE_WEAPON_STEP: RowStep = {
    text: 'scripts/aio-market.ts ITEMS=^Mithril.scimitar$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zeke 1500',
    skipIfOwnedIds: [...FIRE_MELEE_WEAPON_IDS],
};
/**
 * The same visit with a second choice (cut steel-scimitar). Zeke has one mithril scimitar and gets one in 4,000 ticks, but two
 * steel ones (alkharid.inv), so a wait of 1,000 ticks mostly ends at an empty shelf: hosted run 52685315548 seed 18 then fought
 * Elvarg with an adamant axe, one swing in 5 ticks, for 390 ticks and lost.
 */
export const STEEL_SCIMITAR = 1325;
export const SECOND_MELEE_WEAPON_STEP: RowStep = {
    text: FIRE_MELEE_WEAPON_STEP.text.replace(' -- ', ' SECOND=^Steel.scimitar$ -- '),
    skipIfOwnedIds: [...FIRE_MELEE_WEAPON_IDS, STEEL_SCIMITAR],
};

/** Mining 1 to 99 alone, from the tutorial or from where the account stands. */
const MINING_BOARD_STEP: RowStep = { text: 'scripts/iron-mining-solo.ts -- CAP=4095', trains: { skill: 'Mining', level: 99 }, tries: 4, mustPass: true };

/** Crafting 1 to 99 with the gems of one helper (packages/workers/src/gather/gem-shelf.ts). The owner allows a helper for this board alone. */
const CRAFT_BOARD_STEP: RowStep = { text: 'scripts/iron-crafting-gems.ts -- CAP=1600 TRACE=1600', trains: { skill: 'Crafting', level: 99 }, tries: 4, mustPass: true };
/** Fletching 1 to 99 alone, from the tutorial or from where the account stands. */
const FLETCH_BOARD_STEP: RowStep = { text: 'scripts/iron-woodcutting-solo.ts -- BOARD=fletching CAP=12000', trains: { skill: 'Fletching', level: 99 }, tries: 4, mustPass: true };

const FIRE_BOARD_STEP: RowStep = { text: 'scripts/iron-firemaking-solo.ts -- CAP=6200', trains: { skill: 'Firemaking', level: 99 }, tries: 8, mustPass: true };

/** Agility 1 to 99 alone, from the tutorial or from where the account stands. */
const AGILITY_BOARD_STEP: RowStep = { text: 'scripts/agility-specialist.ts -- AGI_ROUTE=solo AGI_PIPE_ALIGN=1 CAP=7400', trains: { skill: 'Agility', level: 99 }, tries: 8, mustPass: true };

/** The start stage: a new account skips the tutorial (scripts/route/strict-start.ts). */
export const START_ROW = 'start';

const FLETCH_40_STEP: RowStep = {
    text: 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=1 WC_SITE=seers WC_TREE=oak WC_BURY=0 WC_FLETCH=longbow FLETCH_TARGET=40 CAP=4000',
    trains: { skill: 'Fletching', level: 40 },
};

/** One batch at the Law altar for the teleports of the tasks left (plan-row-live.ts slayerLawStep fills in the count).
 *  The script reads its settings as arguments, so they stand behind `--`. */
export const SLAYER_LAW_STEP = 'scripts/route/rc-body-loop.ts -- LAW_STOCK=0 CAP=6000';
/** The laws to own after the batch in front of the last quests. The batch makes whole loads of 25. */
export const LATE_OWNED_LAWS = 25;
/** The batch in front of the last quests: a start inside the row makes only the laws that are short, and none after the first quest. */
const LATE_LAW_STEP: RowStep = {
    text: `scripts/route/rc-body-loop.ts -- LAW_STOCK=${LATE_OWNED_LAWS} CAP=6000`, quest: 'Hazeel Cult', skipIfStarted: 'Hazeel Cult', extra: true,
    skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: LATE_OWNED_LAWS, needsLevel: { skill: 'Runecraft', level: 54 },
};
/** One Small Favour with both reward lamps on Slayer (scripts/generated/quest-favour.ts). LAMP_SKILL names the skill, and its level must be 30 or more. */
export const FAVOUR_STEP_TEXT = 'scripts/generated/quest-favour.ts LAMP_SKILL=slayer';
export const FAVOUR_RUNECRAFT_STEP = 'scripts/generated/quest-favour.ts LAMP_SKILL=runecraft';
export const FAVOUR_SMITHING_STEP = 'scripts/generated/quest-favour.ts LAMP_SKILL=smithing';

/** The workers for each planner row id. */
export const PLAN_ROWS: Readonly<Record<string, RowSpec>> = {
    [START_ROW]: { steps: [{ text: 'scripts/route/strict-start.ts' }], evidence: 'route ironman-strict 00-start' },
    'sheep-shearer': {
        // runWool needs a free slot for each of the 20 balls and the shears (SHEEP_WOOL_SLOTS). A full pack (the tutorial
        // kit, or a late-route kit) goes to the Draynor bank first; a pack with the room skips the bank walk.
        steps: [
            { text: 'scripts/aio-logistics.ts bank-all 3092 3243 0', quest: 'Sheep Shearer', needsFreeSlots: SHEEP_WOOL_SLOTS, needsPackClearOf: SHEEP_WOOL_IDS },
            { text: 'scripts/route/strict-wool.ts 20', quest: 'Sheep Shearer' },
            sweep('sheep', 'Sheep Shearer'),
        ],
        evidence: 'logistics bank-all at Draynor, scripts/route/strict-wool.ts (ground shears, shorn and spun solo), then extra:ironman-sheep-sweep-bank-stage',
    },
    'restless-ghost': {
        steps: [{ text: 'scripts/generated/quest-priest.ts GHOST_ROUTE_KNIFE=1', quest: 'The Restless Ghost' }],
        evidence: 'route ironman-ghost-fresh 01-ghost, extra:ghost-fresh-plain and extra:ghost-fresh-knife (42 ticks for the knife of the 3-tick pickaxe), extra:sweep-doric-fresh-plain and extra:sweep-doric-fresh-knife (its use saves about 200); extra:cook-job-coffin-plain and extra:cook-job-coffin-knife (80 ticks when the ghost quest left without it)',
    },
    waterfall: {
        steps: [WITCH_CHEESE_STEP, strictSweep('waterfall', 'Waterfall Quest', [WITCH_GLOVES_CARRY])],
        evidence: 'route ironman-board-order 03-waterfall; skiller:foraging:spawn for the Witch\'s House cheese',
    },
    'fight-arena': { steps: [strictSweep('arena', 'Fight Arena')], evidence: 'route ironman-board-order 04-fight-arena' },
    'knight-coins': {
        // Keep the village quest separate. On the way to the knights finish Attack at the east Ardougne imp cluster,
        // then bank the four beads during the same coin trip.
        steps: [
            { text: 'scripts/route/strict-imp-beads.ts STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217 STRICT_IMP_ATTACK=99 STRICT_IMP_EXIT=bank' },
            { text: 'scripts/route/retry-safe-stop.ts "scripts/aio-skiller.ts thieving knights -- TARGET_COINS=1500 TICKS=2000"' },
        ],
        items: ['Red bead', 'Yellow bead', 'Black bead', 'White bead'],
        evidence: 'extra:imp-catcher-ardougne-east and route ironman-plan-stages knight-coins (TARGET_COINS with safe HP-floor retry)',
        checkSaves: (before, after) => {
            const prev = savedCoins(before), coins = savedCoins(after);
            if (coins < KNIGHT_MIN_COINS || coins <= prev) {
                throw Error(`knight-coins ended with ${coins} coins (before ${prev}), expected >= ${KNIGHT_MIN_COINS} and > before`);
            }
        },
    },
    'thieve-knights': {
        steps: [
            { text: 'scripts/route/retry-safe-stop.ts "scripts/aio-skiller.ts thieving knights -- TARGET_LEVEL=99 TICKS=20000"', trains: { skill: 'Thieving', level: 99 } },
            DIG_ROPE_STEP,
        ],
        evidence: 'skiller:thieving:knights with TARGET_LEVEL=99 and safe HP-floor retry: the worker stops at Thieving 99; extra:dig-ropes-from-knights',
        checkSaves: (_before, after) => {
            const level = after.skills[THIEVING_SKILL]?.level ?? 0;
            if (level < 99) throw Error(`thieve-knights ended at Thieving ${level}, not 99`);
        },
    },
    'tree-gnome-village': { steps: [strictSweep('tree', 'Tree Gnome Village')], evidence: 'route ironman-board-order 05-tree-gnome-village' },
    'imp-catcher': {
        // The rope trip banks the beads. The sweep takes all four colours on the way out of Ardougne.
        // smith-15-unlock and wc-3t-draynor take a knife. The boat route to the Wizards' Tower passes the Musa Point one:
        // the Lumbridge knife is a walk of about 100 ticks from the tower and back.
        steps: [noTollSweep('imp', 'Imp Catcher', ['QUEST_SWEEP_CARRY=946:1@2903/3148'])],
        evidence: 'extra:imp-catcher-ardougne-east; extra:imp-smith-knife-carry against extra:imp-smith-knife-plain',
    },
    'vampire-slayer': { steps: [strictSweep('vampire', 'Vampire Slayer')], evidence: 'route ironman-board-order 07-vampire-slayer' },
    'fletch-10-unlock': {
        // Spin the Monkey Madness ball of wool first: from Knights' Sword (Falador 2978,3342), the ground shears
        // (3152,3306) -> Lumbridge sheep pen -> Castle wheel (3205,3209) sits directly on the way to the Lumbridge
        // Swamp knife spawn (3224,3202, 19 tiles away) and normal trees, avoiding a ~240-tick northwest backtrack.
        // Both steps stay safe at combat 3 (Draynor needs combat 15 for its jail guard, route run 47664972343).
        steps: [MM_WOOL_STEP, {
            text: 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=1 WC_SITE=lumbridge WC_TREE=tree WC_FLETCH=shafts FLETCH_TARGET=10 CAP=4000',
            trains: { skill: 'Fletching', level: 10 },
        }],
        evidence: 'scripts/route/strict-wool.ts 1 for Monkey Madness, then extra:fletch-10-lumbridge-fresh',
    },
    // Fletching 40 for fletch-willow's gate, before arrows-own or the Heroes-gated quest bundle reach it. Seers Bank
    // sits 5 tiles from oak trees (625 XP/oak longbow at Fletching 25+, 8 logs/tree) and directly off Camelot Teleport
    // from Entrana (plan-38-craft-flax), withdrawing the owned axe/knife/log instead of thieving & shopping in Lumbridge.
    'fletch-40-unlock': {
        steps: [FLETCH_40_STEP],
        evidence: 'extra:fletch-40-unlock (Seers bank oak longbows to Fletching 40)',
    },
    'dorics-quest': { steps: [noTollSweep('doric', "Doric's Quest")], evidence: 'route ironman-strict 04-doric' },
    // Not skipped at Smithing 15: the step also smelts the two iron bars that knights-sword takes from the bank.
    'smith-15-unlock': {
        steps: [{ text: 'scripts/route/smith-unlock.ts' }],
        evidence: 'route ironman-plan-stages smith-15-unlock',
        checkSaves: (_before, after) => {
            const level = after.skills[SMITHING_SKILL]?.level ?? 0;
            const bars = bankedCount(after, IRON_BAR);
            if (level < 15 || bars < 2) throw Error(`smith-15-unlock ended at Smithing ${level} with ${bars} iron bars banked`);
        },
    },
    // The quest ends in Falador at Smithing 82 and Mining 56, so the nail trip of Dragon Slayer runs here: the same mine
    // pass makes the mithril axe that wc-3t-draynor chops with (willow roll 40/125 against 32/100 for steel).
    // dragon-slayer then takes the 12 nails from the bank. The step names no quest: a named quest is an output of its row.
    'knights-sword': {
        steps: [strictSweep('squire', "The Knight's Sword"), DRAGON_NAIL_STEP],
        evidence: 'route ironman-board-order 12-knights-sword; extra:steel-nails-12-adamant-axe-no-hammer',
    },
    'witchs-house': { steps: [strictSweep('ball', "Witch's House")], evidence: 'route ironman-board-order 14-witchs-house' },
    // The planner row takes one Agility and one Smithing pick (ironman-boards.json tourist-trap).
    'tourist-trap': {
        steps: [strictSweep('desertrescue', 'The Tourist Trap', ['TOURIST_TRAP_PICKS=agility,smithing']), FIRE_MELEE_WEAPON_STEP],
        evidence: 'route ironman-board-order 16-tourist-trap; extra:dig-from-trap-end-zeke',
    },
    // The Ardougne bank pass has room for the wool and gold bar. The next quest starts at this same tree.
    'grand-tree': { steps: [strictSweep('grandtree', 'The Grand Tree', ['QUEST_CHAIN_NEXT=mm'])], evidence: 'route ironman-board-order 17-grand-tree' },
    // Monkey Madness takes one ball of wool. fletch-10-unlock spins it beside the Lumbridge pen and wheel, and the MM
    // stage withdraws it from the bank (quest-mm.ts stageKit). The step here runs only when no row before made one.
    'monkey-madness': {
        steps: [
            // The amulet of monkey speak has used the wool: a rerun of a stopped quest needs no second one.
            { ...MM_WOOL_STEP, quest: 'Monkey Madness' },
            { text: `scripts/aio-quester.ts mm ${STRICT_SWEEP_ENV.join(' ')} MM_TRAVEL_RUNES=1`, quest: 'Monkey Madness' },
        ],
        evidence: 'route ironman-board-order 09-monkey-madness-wool + 18-monkey-madness',
    },
    'merlins-crystal': { steps: [strictSweep('merlin', "Merlin's Crystal")], evidence: 'route ironman-board-order 19-merlins-crystal' },
    'holy-grail': { steps: [strictSweep('grail', 'Holy Grail', PASSING_STOPS)], evidence: 'route ironman-board-order 20-holy-grail; passing stops extra:sweep-grail-passing-stops against extra:sweep-grail-passing-plain, woad and bartender extra:sweep-grail-dyes-stops against extra:sweep-grail-dyes-plain' },
    // The account smiths the ship's 12 steel nails and buys full cakes from the NPC baker.
    'dragon-slayer': {
        steps: [
            { ...DRAGON_NAIL_STEP, quest: 'Dragon Slayer' },
            // The Baker's cakes only when the fish rows have not banked enough cooked fish: the Draynor repack
            // (sweep-plan.ts dragonSailingMeals) takes fish then. The stall is contested: live HaggisIron waited 2400
            // ticks logged out and lost the attempt, IronKilt waited 4 times and relogged 4 times.
            {
                text: `scripts/route/stall-cakes.ts ${DRAGON_CAKES}`, quest: 'Dragon Slayer',
                skipIfOwnedIds: DRAGON_STALL_SKIP_FISH, skipIfOwnedMin: DRAGON_STALL_SKIP_MIN,
            },
            strictSweep('dragon', 'Dragon Slayer', PASSING_STOPS),
        ],
        evidence: 'route ironman-plan-stages dragon-slayer (steel-nails, stall-cakes, dragon sweep); planks in the bank and the Crandor stop extra:sweep-dragon-passing-planks against extra:sweep-dragon-passing-plain, dyes extra:sweep-dragon-dyes-stops against extra:sweep-dragon-dyes-plain',
        checkSaves: (_before, after) => {
            const p = after.position;
            if (p.z >= 6400) throw Error(`dragon-slayer ended underground at ${p.x},${p.z},${p.level}`);
        },
    },
    'wc-3t-draynor': {
        // WC_BURN_TARGET burns each full pack of willows on the line beside the trees until Firemaking 99 (441 willows at
        // 2,250 XP from Firemaking 30); then WC_BANK_LOGS banks the 145 spare willows fletch-banked-willows cuts.
        steps: [{ text: 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=99 WC_SITE=draynor WC_BURN_TARGET=99 WC_BANK_LOGS=145 CAP=14000', trains: { skill: 'Woodcutting', level: 99 } }],
        evidence: 'extra:woodcut-steel-strict; extra:wc-burn-loop (hosted run 47658548042) for the burn beside the trees; extra:wc-bank-logs-resume for a resume with banked willows',
        checkSaves: (_before, after) => {
            const level = after.skills[WOODCUTTING_SKILL]?.level ?? 0;
            const willows = bankedCount(after, WILLOW_LOGS);
            const spec = PLAN_ROWS['wc-3t-draynor'];
            const burnMode = 'steps' in spec && spec.steps.some(s => /\bWC_BURN_TARGET=\d+\b/.test(s.text));
            const minWillows = burnMode ? 145 : 440;
            if (level < 99 || willows < minWillows) throw Error(`wc-3t-draynor ended at Woodcutting ${level} with ${willows} willows banked`);
        },
    },
    // The willows wc-3t-draynor leaves: none when its burn reached Firemaking 99, so the step ends at once.
    'fm-willows': {
        steps: [{ text: 'scripts/aio-skiller.ts artisan firemaking order LOG=willow TARGET_LEVEL=99 TOOL_BUDGET=0 CAP=6000', trains: { skill: 'Firemaking', level: 99 } }],
        evidence: 'extra:firemaking-willows-banked from Firemaking 43',
        checkSaves: (_before, after) => {
            const level = after.skills[FIREMAKING_SKILL]?.level ?? 0;
            if (level < 99) throw Error(`fm-willows ended at Firemaking ${level}, not 99`);
        },
    },
    'druidic-ritual': { steps: [sweep('druid', 'Druidic Ritual')], evidence: 'extra:sweep-druid-resume-s2; Digsite shop kit extra:druid-direct-dig-kit against extra:druid-direct-dig-kit-no-coins' },
    'herb-34-unlock': {
        steps: [{ text: 'scripts/route/herb-34-unlock.ts 34 CAP=30000', trains: { skill: 'Herblore', level: 34 } }],
        evidence: 'extra:herb-34-unlock via herblore-druids (Edgeville/Ardougne chaos druids + spiders eggs)',
    },
    'ranged-30-unlock': {
        steps: [{
            text: 'scripts/aio-fighter.ts ranged 30 3000 RANGED_SITE=chickens RANGED_LOOT=0 RANGED_KEEP_BONES=25 MIN_ARROWS=15 BUY_ARROWS=60 MAX_SPEND=200 AMMO=100 FOOD=2 FOOD_ID=333 KILLS_PER_TRIP=100 MAX_TRIPS=5',
            trains: { skill: 'Ranged', level: 30 },
        }],
        evidence: 'extra:ranged-30-strict',
    },
    // Shield of Arrav is the only free quest Hero's Quest needs; the others give no XP, so they wait in qp-free-late.
    // Elemental Workshop's bellows take one thread and the curse kit the rest; the fancy dress shop is in Varrock.
    // The pair quester walks only Varrock legs: from the Seers' bank (flax-bowstrings) its first walk stalled the tick
    // stream at seeds 7, 8, 9 (hosted run 50005168908), so the bank walk takes the account to Varrock first.
    'qp-free-early': {
        steps: [
            { text: 'scripts/aio-logistics.ts bank-all 3185 3436 0', quest: 'Shield of Arrav' },
            { text: 'scripts/aio-quester.ts arrav', quest: 'Shield of Arrav' },
            RANGED_30_ARROW_STEP,
            threadAndDigKitOrder(CURSE_KIT_THREAD + 1),
            DIG_OPAL_KIT_ORDER,
        ],
        needsAlt: true,
        altRole: 'arrav',
        // The partner does its Phoenix part while the main plays the stages before, so the main stays logged in (no
        // relog) and the partner is at the weapon store first (practice: the quest_arrav_staged preset).
        altPrep: 'scripts/generated/quest-arrav.ts --prepare-helper',
        altPrepEnv: { ARRAV_HELPER_READY: '1' },
        evidence: 'route ironman-qp-free-early 04-arrav; Shield of Arrav takes its Phoenix half from the partner account',
    },
    'qp-free-late': {
        steps: [
            sweep('rj', 'Romeo & Juliet'),
            sweep('demon', 'Demon Slayer'),
            sweep('haunted', 'Ernest the Chicken'),
            GARLIC_STEP,
            { text: 'scripts/aio-logistics.ts bank-all 3092 3243 0', quest: 'Prince Ali Rescue', needsFreeSlots: 4, needsPackClearOf: SHEEP_WOOL_IDS },
            { text: 'scripts/route/strict-wool.ts 3', quest: 'Prince Ali Rescue' },
            sweep('prince', 'Prince Ali Rescue'),
            sweep('cog', 'Clock Tower'),
        ],
        evidence: 'route ironman-qp-free-early 03-rj, 05-demon..08-cog',
    },
    'wc-36-unlock': {
        steps: [{ text: 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=36 WC_SITE=draynor CAP=4000', trains: { skill: 'Woodcutting', level: 36 } }],
        evidence: 'planner: 0 ticks, since wc-3t-draynor is done first; the step runs only when Woodcutting is below 36',
    },
    // No row banks normal logs: the step chops its own beside the Draynor bank and burns them.
    'fm-30-unlock': {
        steps: [{ text: 'scripts/route/fm-unlock.ts 30', trains: { skill: 'Firemaking', level: 30 } }],
        evidence: 'route ironman-plan-stages fm-30-unlock',
        checkSaves: (_before, after) => {
            const level = after.skills[FIREMAKING_SKILL]?.level ?? 0;
            if (level < 30) throw Error(`fm-30-unlock ended at Firemaking ${level}, not 30`);
        },
    },
    // The three quests that give Crafting XP; the other six give XP in skills at 99 by then, or none: qp-early-late.
    'qp-early-xp': {
        steps: [sweep('murder', 'Murder Mystery'), sweep('itgronigen', 'Observatory Quest'), sweep('gobdip', 'Goblin Diplomacy')],
        evidence: 'quest benches of hosted run 47447197255 (Murder Mystery, Observatory Quest, Goblin Diplomacy); the Observatory kit in the bank extra:qp-early-xp-row-observatory-banked against extra:qp-early-xp-row-observatory-gather, the Goblin Diplomacy dyes extra:sweep-gobdip-dyes-banked and extra:sweep-gobdip-dyes-new against extra:sweep-gobdip-dyes-gather',
    },
    'qp-early-late': {
        steps: [
            sweep('hazeelcult', 'Hazeel Cult'), sweep('drunkmonk', "Monk's Friend"),
            sweep('sheepherder', 'Sheep Herder'), sweep('fluffs', "Gertrude's Cat"), sweep('hunt', "Pirate's Treasure"),
            sweep('blackknight', "Black Knight's Fortress"),
        ],
        evidence: 'quest benches of hosted run 47447197255 (the other 6 quests of the old qp-early-xp row)',
    },
    'sea-slug': { steps: [sweep('seaslug', 'Sea Slug Quest')], evidence: 'haggis-boards.json rival-seaslug' },
    // Hero's Quest needs Lost City, and Horror from the Deep the Barcrawl that Scorpion Catcher does. Elemental Workshop
    // gives Crafting and Smithing XP, Big Chompy Bird Hunting the Fletching for arrows-own. Entrana banks worn gear: keep
    // the current kit for the wolves in Feldip first. Lost City is last, and the quest worker leaves through Lumbridge.
    'qp-mid-skilling': {
        steps: [
            LAW_TOPUP_STEP,
            // Scorpion Catcher first: its Barcrawl passes the coal of Elemental Workshop (passing-stops.ts coalStop) and
            // Hudo, who sells the onion, the equa leaves and the tomato of Big Chompy Bird Hunting (hudoStop).
            sweep('scorpion', 'Scorpion Catcher', PASSING_STOPS), sweep('elemental', 'Elemental Workshop'),
            sweep('chompybird', 'Big Chompy Bird Hunting'), sweep('zanaris', 'Lost City'),
        ],
        evidence: 'research/quest-points-board.md (Elemental Workshop, Big Chompy Bird Hunting, Scorpion Catcher, Lost City)',
    },
    // Tribal Totem gives Thieving XP, at 99 by then; Tai Bwo Wannai Trio needs Jungle Potion (shilo-village).
    'qp-mid-late': {
        steps: [
            // The stage starts beside the Gnome Stronghold: the potion's toad's legs come first, so it needs no trip off Karamja.
            { text: 'scripts/route/tbwt-agility-potion.ts legs', quest: 'Tribal Totem' },
            sweep('totem', 'Tribal Totem'),
            { text: 'scripts/route/tbwt-agility-potion.ts', quest: 'Tai Bwo Wannai Trio' },
            sweep('tbwt', 'Tai Bwo Wannai Trio'),
        ],
        evidence: 'research/quest-points-board.md (Jungle Potion runs with Shilo Village); extra:tbwt-two-empty-vessels (Tai Bwo Wannai Trio with both vessels empty)',
    },
    // A row of its own (ironman-boards.json lundail-runes), so the trip has its own price and strict proof. An account
    // that completed Regicide bought the float on the regicide Lundail visit (REGICIDE_FLOAT_ARGS) and can have spent
    // laws below LUNDAIL_FLOAT.law since: the row makes no trip for it (IronKilt runs this row after Regicide).
    'lundail-runes': {
        // lundail-laws.ts buys no law unless the bank holds 100 coins a law (regicide-prep.ts lundailLawTrip): 12,800 for
        // 126. A fresh session has seen only the pack, so read the nearest bank first and the knight farm pays the
        // shortfall (route chain 50023135676 seed 7: 5,993 coins, 0 of 126 laws bought, no farm).
        fundingBank: 'nearest',
        steps: [{ ...LUNDAIL_FLOAT_STEP, skipIfQuest: 'Regicide' }],
        evidence: 'lundail-laws.ts RUNES_HELD on the Lundail trip of legends-prep.ts acquireCosmicRunes (live IronHaggis plan-51 log:541-547)',
    },
    'shilo-village': {
        steps: [
            // A stop during Jungle Potion starts the row again on Karamja: with the wire owned, no step leaves for a bank.
            { text: 'scripts/route/bronze-wire.ts', quest: 'Shilo Village', skipIfOwnedIds: [1794], skipIfOwnedMin: 1 },
            sweep('junglepotion', 'Jungle Potion', ['QUEST_LATER_VIALS=1']),
            sweep('zombiequeen', 'Shilo Village'),
            SHILO_VIAL_STEP,
        ],
        evidence: 'haggis-boards.json quests-long Shilo Village; extra:jungle-shilo-vials-obli',
    },
    'fish-3t-shilo': {
        // A resumed trip at Fishing 99 must still check the Cooking supply at the bank.
        steps: [{ text: 'scripts/aio-skiller.ts fishing staged fly 4000 30000 FISH_KNIFE=1 FISH_BANK=shilo FISH_UNTIL_LEVEL=99 FISH_COOK_99=1 FISH_COOK_FIRE=1' }],
        evidence: 'fishing:staged Shilo 3t fly fishing (FISH_KNIFE=1 FISH_BANK=shilo FISH_UNTIL_LEVEL=99); river fires extra:fish-cook-shilo-fire against extra:fish-cook-shilo-bank',
    },
    'cook-catherby': {
        steps: [
            // The river fires of fish-3t-shilo reach Cooking 99. This step cooks the fish of a run that had no log or tinderbox.
            { text: 'scripts/aio-skiller.ts cooking food 15000 shilo TARGET_LEVEL=99', trains: { skill: 'Cooking', level: 99 } },
            // Arhein is beside the range. The glass worker can go straight from Draynor bank to the monks.
            { text: 'scripts/aio-market.ts ITEMS=^Bucket$ STOCK_TARGET=10 STOP_AT_TARGET=1 MAX_ITEMS=10 MAX_SPEND=100 FLOAT=100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy data:arheinstore 600', skipIfOwnedIds: [1925, 1783], skipIfOwnedMin: 10 },
        ],
        evidence: 'cooking:food Catherby range on banked Shilo fish (TARGET_LEVEL=99)',
    },
    'dig-site': {
        steps: [
            // Digsite drops other items when the pack fills. Al Kharid is on the walk north from the desert.
            { text: 'scripts/aio-logistics.ts bank-all 3269 3167 0', quest: 'Digsite Quest', needsFreeSlots: 0, needsPackClearOf: [2347, BALL_OF_WOOL] },
            ENTRANA_VIAL_STEP,
            sweep('dig', 'Digsite Quest', PASSING_STOPS),
        ],
        evidence: 'research/quest-points-board.md Digsite; redberry stop extra:dig-to-varrock-redberries against extra:dig-to-varrock-plain',
    },
    'heroes-quest': {
        steps: [
            HERO_LAW_STEP,
            { text: 'scripts/route/hero-prep.ts', quest: "Hero's Quest" },
            quester('hero', "Hero's Quest"),
        ], needsAlt: true, altPrep: 'scripts/generated/quest-hero.ts --prepare-helper',
        altPrepEnv: { HERO_HELPER_ASSIST: '1' },
        evidence: 'extra:hero-strict-melee with the co-op Phoenix partner',
    },
    'smith-iron-furnace': {
        stockBank: [2655, 3283],
        // At 99 the worker still makes the tips and the bar reserve that checkSaves needs. With both owned the step skips,
        // so the row farms no coins (plan-row-live.ts rowIdle).
        steps: [{
            text: `scripts/route/smith-iron-furnace.ts 99 ${IRON_KIT_BARS} iron CAP=40000 IRON_ARROW_TARGET=${IRON_ARROW_GOAL}`,
            trains: { skill: 'Smithing', level: 99 },
            trainsOutputs: [{ ids: [IRON_BAR], min: IRON_KIT_BARS }, { ids: [IRON_TIPS, IRON_ARROW], min: IRON_ARROW_GOAL }],
        }],
        evidence: 'extra:smith-iron-furnace-99 and arrows-own (Varrock arrowtips before platebodies)',
        checkSaves: smithCheck('smith-iron-furnace', IRON_KIT_BARS, IRON_ARROW_GOAL),
    },
    // The same loop with Superheat Item on the walk to the bank in place of the furnace (research/smith-magic-strict.md:
    // 93.7-94.2 Smithing XP a tick against 36.96-37.38, and 1,325 Magic XP a bar). The row does not use the Magic Guild:
    // its nature shelf read 0 on 34 of 37 live visits and never more than 27 (.practice/live/shop-seen/magic-guild-store.jsonl),
    // and its door needs Magic 66. The natures come from Lundail first. The buy reads the shelf it finds and leaves on it
    // what the alch row needs beyond its restock (plan-row-live.ts superheatNatureStep sets NATURES_TOTAL and
    // NATURES_LEAVE from the bank and the plan; without a bank read it leaves the whole shelf). The staff of fire comes
    // from Zaff (varrock.inv staffshop: 2, read 2 on every visit; the step waits logged out for a restock,
    // wait_offline=1000) only with LUNDAIL_TOPUP_MIN natures held: fewer save less than its trip, and without a staff
    // the smith step smelts every bar at the furnace.
    // smith-iron-furnace SUPERHEAT=1 Superheats one bar a nature and smelts the rest at the furnace. The buys read the
    // bank first (fundingBank), so the knight farm pays them (plan-row-live.ts purchaseCost). The smith step also makes
    // the arrows-own tips, so smith-iron-furnace after it finds Smithing 99 and the tips made.
    'smith-superheat-shop-99': {
        fundingBank: 'nearest',
        steps: [
            { text: `scripts/route/lundail-laws.ts 0 NATURES_TOTAL=${SUPERHEAT_SHOP_NATURES} NATURES_LEAVE=250`, skipAtLevel: SUPERHEAT_SUPPLY_DONE },
            { text: 'scripts/aio-market.ts ITEMS=^Staff.of.fire$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zaff 1500', skipIfOwnedIds: FIRE_STAVES, needsOwnedId: NATURE_RUNE, needsOwnedMin: LUNDAIL_TOPUP_MIN, skipAtLevel: SUPERHEAT_SUPPLY_DONE },
            { text: `scripts/route/smith-iron-furnace.ts 99 ${SUPERHEAT_RESERVE_BARS} iron CAP=40000 SUPERHEAT=1 IRON_ARROW_TARGET=${IRON_ARROW_GOAL} STEEL_KIT=${LATER_STEEL_KIT}`, trains: { skill: 'Smithing', level: 99 } },
        ],
        evidence: 'Lundail nature runes and, with natures held, Zaff staff of fire, then smith-iron-furnace SUPERHEAT=1 (Ardougne zoo iron superheated on the walk to the bank, the rest smelted at the furnace, keeping 119 iron bars)',
        checkSaves: smithCheck('smith-superheat-shop-99', SUPERHEAT_RESERVE_BARS, IRON_ARROW_GOAL),
    },
    'qp-frem-ikov-misc': {
        fundingBank: [3092, 3243],
        steps: [
            { text: 'scripts/route/steel-nails.ts 8 -- QUEST=horror', quest: 'Horror from the Deep' },
            // The gold ring before the walk north: from Falador it costs a Lumbridge Teleport, Dommik and the Al Kharid
            // furnace, and the Camelot Teleport to the lighthouse follows in any case. After the Fremennik Trials the
            // same trip left Rellekka and came back to it (740 ticks from the quest's end to the throne room live).
            { text: 'scripts/route/frem-ikov-misc-prep.ts misc', quest: 'Horror from the Deep', skipIfOwnedIds: [GOLD_RING] },
            sweep('horror', 'Horror from the Deep'),
            { text: 'scripts/route/frem-ikov-misc-prep.ts sharks', quest: 'The Fremennik Trials' },
            sweep('viking', 'The Fremennik Trials'),
            { text: 'scripts/route/frem-ikov-misc-prep.ts misc', quest: 'Throne of Miscellania', skipIfOwnedIds: [GOLD_RING] },
            sweep('misc', 'Throne of Miscellania'),
            MAGIC_LOG_STEP,
            { text: 'scripts/route/frem-ikov-misc-prep.ts ikov', quest: 'Temple of Ikov' },
            sweep('ikov', 'Temple of Ikov'),
        ],
        evidence: 'research/quest-points-board.md (the 4 quests of the row), extra:row-frem-ikov-misc and extra:row-frem-ikov-misc-lundail; extra:sweep-ikov-closet (a resume beside the boots of lightness) and extra:ikov-limps-resume-ice-dungeon (a restart in the middle of the root hunt); extra:ikov-seers-falador-runes (the teleport runes at Seers)',
    },
    'flax-bowstrings': {
        steps: [{ text: `scripts/aio-skiller.ts crafting bowstrings 15000 PICK_FLAX=1 PRODUCT_TARGET=${ROW_STRINGS} RAW_RESERVE=0 DEPOSIT_CLUTTER=1` }],
        evidence: 'extra:flax-bowstrings-348 (Seers flax picked and spun to 348 bow strings)',
        checkSaves: stringCheck(ROW_STRINGS),
    },
    'rune-axe': {
        steps: [{ text: 'scripts/route/rune-axe.ts CAP=5000' }],
        evidence: 'extra:rune-axe-strict (Heroes basement coal+runite, Falador furnace, Doric anvil)',
        checkSaves: (_before, after) => {
            if (savedCount(after, RUNE_AXE) < 1) throw Error('rune-axe ended without a rune axe');
        },
    },
    'fletch-banked-willows': {
        steps: [
            { text: 'scripts/route/ensure-knife.ts' },
            // Arrows can leave Fletching just short of 40. Try banked logs first, then oaks if needed.
            { text: 'scripts/aio-skiller.ts crafting inventory cut-bow:unstrung_willow_shortbow MAX_MAKE=10 CAP=600 MEMBERS=1 ORDER_MODE=best-effort ALLOW_EMPTY=1 TARGET_LEVEL=40',
                needsLevel: { skill: 'Fletching', level: 35 }, extra: true, skipAtLevel: { skill: 'Fletching', level: 40 } },
            FLETCH_40_STEP,
            { text: 'scripts/aio-skiller.ts crafting inventory cut-bow:unstrung_willow_longbow MAX_MAKE=10000 CAP=6000 MEMBERS=1 ORDER_MODE=best-effort ALLOW_EMPTY=1', trains: { skill: 'Fletching', level: 99 } },
        ],
        evidence: 'extra:fletch-banked-willows (cuts banked Draynor willow logs into unstrung willow longbows)',
    },
    'fletch-willow': {
        // The first step decides on the banked bows and strings, so a status with no bank reads the nearest one.
        fundingBank: 'nearest',
        steps: [
            { text: 'scripts/aio-skiller.ts woodcutting fresh45 TARGET=1 WC_SITE=draynor WC_TREE=willow WC_BURY=0 WC_FLETCH=longbow WC_FLETCH_BANK=1 FLETCH_USE_BANK_STRINGS=1 FLETCH_STRING_RESERVE=2 FLETCH_TARGET=99 CAP=80000', trains: { skill: 'Fletching', level: 99 }, skipIfStringsCover: { reserve: 2 } },
            { text: 'scripts/aio-skiller.ts crafting inventory bow-string:willow_longbow MAX_MAKE=10000 CAP=3000 MEMBERS=1 ORDER_MODE=best-effort ALLOW_EMPTY=1 TARGET_LEVEL=99 INPUT_RESERVES={"1777":2}', trains: { skill: 'Fletching', level: 99 } },
        ],
        evidence: 'extra:fletch-willow-99 (cuts and strings Draynor willow longbows using banked bow strings to Fletching 99); extra:row-fletch-willow-resumed',
    },
    'arrows-own': {
        steps: [{ text: `scripts/route/arrows-own.ts ${ARROWS_OWN_GOAL} CAP=20000 ARROWS_NEED=${IRON_ARROW_NEED}` }],
        evidence: 'extra:arrows-own (the owned parts made into arrows, Lowe iron arrows bought for the rest; Draynor shafts, Gerrant or Lumbridge feathers and own iron bars for what the shelf or the coins leave short)',
        checkSaves: (_before, after) => {
            const arrows = savedCount(after, IRON_ARROW);
            // With no bar to spare for arrowtips the row ends below the need, and the dragon camp buys the rest.
            if (arrows < IRON_ARROW_NEED && (arrows < CAMP_START_ARROWS || bankedCount(after, IRON_BAR) > QUEST_IRON_BARS)) throw Error(`arrows-own ended with ${arrows} iron arrows, expected >= ${IRON_ARROW_NEED}`);
        },
    },
    'ranged-dragons': {
        // Ikov ends north of Varrock. Check the stored log on the southbound leg.
        stockBank: [3185, 3436],
        steps: [
            MAGIC_LOG_STEP,
            CUT_MAGIC_BOW_STEP,
            // The hobgoblin hunt of qp-frem-ikov-misc shoots up to 778 arrows (live HaggisBTW) before this row starts beside Lowe.
            { text: CAMP_ARROW_STEP, trains: { skill: 'Ranged', level: 99 }, campArrows: true },
            // The camp goes on past Ranged 99 until the bones cover Prayer 99 with the quest XP still to come: 1,800 Prayer
            // XP a kill, buried on the spot (live DeadHaggis: 49 bones and 534,700 Ranged XP in 5,092 ticks).
            { text: PRAYER_DRAGON_STEP, trains: { skill: 'Ranged', level: 99 } },
            // ranged-dragons finishes at Falador West Bank (2945,3368), 80 tiles from Hobgoblin Peninsula's Snape grass
            // spawns (2906,3297); banking 3 here feeds Plague City (1) and Legends prep (2) so Plague City skips its
            // Falador->Sindarpos detour and family-crest skips SNAPE_GRASS_STEP after Troll Romance.
            SNAPE_GRASS_STEP,
        ],
        evidence: 'extra:wc-magic-log-1, extra:fletch-magic-shortbow-cut, extra:ranged-dragons-97, extra:ranged-dragons-prayer-99, and extra:snape-grass-from-falador',
    },
    'witchs-potion': {
        steps: [{ text: 'scripts/aio-quester.ts cook-job hetty CAP=6000', quest: "Witch's Potion" }],
        evidence: 'route ironman-strict 02-hetty',
    },
    'family-crest': {
        steps: [
            SNAPE_GRASS_STEP,
            { text: 'scripts/route/crest-prep.ts', quest: 'Family Crest' },
            // crest-prep ends at the Ardougne North bank, beside the Ardougne lever to Lundail.
            { text: `scripts/route/lundail-laws.ts ${CREST_BIOHAZARD_LAWS}`, quest: 'Family Crest' },
            sweep('crest', 'Family Crest'),
        ],
        evidence: 'haggis-boards.json crest via crest-prep.ts and quest-crest.ts',
    },
    'plague-city': { steps: [sweep('elena', 'Plague City')], evidence: 'research/quest-points-board.md Plague City' },
    biohazard: { steps: [sweep('biohazard', 'Biohazard')], evidence: 'research/quest-points-board.md Biohazard' },
    'underground-pass': { steps: [sweep('upass', 'Underground Pass')], evidence: 'haggis-boards.json quests-long Underground Pass' },
    // Three Prayer picks, and a fourth pick that the row runner chooses from the account (plan-row-live.ts
    // legendsFourthPick). Draynor is on the way west from the sheep.
    'legends-quest': {
        prayerBank: [3092, 3243],
        steps: (['Herblore', 'Prayer'] as const).map(pick => ({
            text: `scripts/aio-quester.ts legends solo LEG_SOLO=1 LEG_TRAIN=Prayer,Prayer,Prayer,${pick}`, quest: 'Legends Quest', legendsPick: pick,
        })),
        evidence: 'extra:legends-strict (self-gathered Legends prep and solo run with Prayer/Herblore rewards), extra:legends-bowl-resume-ruby (a restart without the ruby), extra:legends-started-notes (a started quest skips the guild)',
    },
    'pray-finish': {
        prayerBank: [2615, 3332],
        steps: [
            // The owned dragon and big bones first, then Edgeville dungeon hill giants with melee, each big bone buried where
            // it drops, to Prayer 99. Hosted run 48753437453 (extra:giant-bury-big-bones-99): 9.2-10.3 Prayer XP a tick, live
            // 7.6 (MoreHaggis) and 4.3 (IronHaggis). The blue dragon camp buries on the spot and gives 12.9 (NotHaggis) and
            // 17.3 (DeadHaggis) live with its walk, so it goes first when 5 or more dragon bones are short: below that the
            // walk to the camp costs more than the giants. Each giant step is 900 kills (about 33k ticks at 37 a kill)
            // inside its 40k cap; PRAYER_TARGET ends it at 99 and the next steps skip.
            // BONE_RESERVE=1 keeps the dragon bone that Watch Tower gives Toban.
            { text: 'scripts/aio-skiller.ts prayer bury BONE_ID=536 BURY_HELD=1 BONE_RESERVE=1 MAX_BURY=500 CAP=5000 TARGET_LEVEL=99', trains: { skill: 'Prayer', level: 99 }, needsOwnedId: 536, needsOwnedMin: 2 },
            { text: 'scripts/aio-skiller.ts prayer bury BONE_ID=532 BURY_HELD=1 MAX_BURY=500 CAP=5000 TARGET_LEVEL=99', trains: { skill: 'Prayer', level: 99 }, needsOwnedId: 532 },
            // The Wilderness bone yard: 28 Prayer XP a tick with its walk (extra:bone-yard-prayer), against 13-17 for the dragons
            // and 4-8 for the giants live. It ends ok when players or an empty yard make it slow, and the next steps go on.
            { text: BONE_YARD_STEP, trains: { skill: 'Prayer', level: 99 } },
            { text: PRAYER_DRAGON_STEP, trains: { skill: 'Prayer', level: 99 }, needsOwnedId: 861, prayerBones: true, prayerBonesMin: 5 },
            { text: 'scripts/aio-fighter.ts giant BANK_PACK=1 BURY_BONES=1 RECONCILE_LOADOUT=1 PRAYER_TARGET=99 MAX_KILLS=900 CAP=40000', trains: { skill: 'Prayer', level: 99 } },
            { text: 'scripts/aio-fighter.ts giant BANK_PACK=1 BURY_BONES=1 RECONCILE_LOADOUT=1 PRAYER_TARGET=99 MAX_KILLS=900 CAP=40000', trains: { skill: 'Prayer', level: 99 } },
            { text: 'scripts/aio-fighter.ts giant BANK_PACK=1 BURY_BONES=1 RECONCILE_LOADOUT=1 PRAYER_TARGET=99 MAX_KILLS=900 CAP=40000', trains: { skill: 'Prayer', level: 99 } },
            { text: 'scripts/aio-skiller.ts prayer bury BONE_ID=532 BURY_HELD=1 MAX_BURY=500 CAP=5000 TARGET_LEVEL=99', trains: { skill: 'Prayer', level: 99 }, needsOwnedId: 532 },
        ],
        evidence: 'extra:bone-yard-prayer (the yard, 2,221 ticks for 62,475 XP), extra:giant-bury-big-bones-99 (hosted run 48753437453) and skiller:prayer:bury with BONE_ID=536+532 BURY_HELD=1 TARGET_LEVEL=99',
    },
    regicide: {
        steps: [
            { text: `scripts/route/regicide-prep.ts EADGAR_GRAIN=10 ${REGICIDE_FLOAT_ARGS}`, quest: 'Regicide' },
            sweep('regicide', 'Regicide'),
        ],
        evidence: 'haggis-boards.json quests-long Regicide via regicide-prep.ts and quest-regicide.ts; extra:regicide-prep-messenger-coins (coins in the messenger wait); extra:regicide-prep-limestone (a full pack at the limestone rocks)',
    },
    'qp-troll-chain': {
        steps: [
            // Death Plateau takes 10 trout and no shop sells them. A run that ate its fish catches them (live WeeHaggis had 0).
            { text: 'scripts/route/river-trout.ts 10', quest: 'Death Plateau', skipIfOwnedIds: [333], skipIfOwnedMin: 10 },
            { text: 'scripts/route/eadgar-prep.ts', quest: 'Death Plateau', skipIfOwnedIds: [2015] },
            sweep('death', 'Death Plateau'), sweep('troll', 'Troll Stronghold'), sweep('eadgar', "Eadgar's Ruse"),
            sweep('trolllove', 'Troll Romance'),
        ],
        evidence: 'extra:troll-chain-row, extra:river-trout and research/quest-points-board.md (the 4 quests of the row)',
    },
    'dwarf-cannon': { steps: [quester('dwarfcannon', 'Dwarf Cannon')], evidence: 'haggis-boards.json cannon' },
    watchtower: {
        steps: [
            // Toban takes 1 dragon bone. A blue dragon gives one when the bank holds none.
            { text: WATCHTOWER_ARROW_STEP, quest: 'Watch Tower', skipIfOwnedIds: TOBAN_BONE },
            // Ikov can finish Ranged before the camp. Reuse the arrow stock
            // check's bank view and prepare only the missing bow inputs for Toban.
            ...[MAGIC_LOG_STEP, CUT_MAGIC_BOW_STEP].map(({ text, skipIfOwnedIds }) => ({
                text, quest: 'Watch Tower', skipIfOwnedIds: [...TOBAN_BONE, ...(skipIfOwnedIds ?? [])],
            })),
            { text: WATCHTOWER_DRAGON_BONE_STEP, quest: 'Watch Tower', skipIfOwnedIds: TOBAN_BONE },
            { text: 'scripts/aio-quester.ts watchtower-prep CAP=4000', quest: 'Watch Tower' },
            { text: 'scripts/aio-quester.ts itwatchtower', quest: 'Watch Tower' },
        ],
        evidence: 'extra:watchtower-strict-after-dragon via watchtower-prep and quest-itwatchtower',
    },
    'rune-mysteries': { steps: [quester('runemysteries', 'Rune Mysteries Quest')], evidence: 'quest-runemysteries.ts 432-449t' },
    'slayer-99': {
        // extra:slayer-row-spare-alch plays the row from the end of the Runecraft row with its bank, and
        // extra:slayer-row-sale-laws with the 27 laws of live FastHaggis. extra:slayer-row-sale-low-coins has the 203 coins
        // of live HaggisNew, and extra:slayer-row-sale-no-coins has too few for the first nature rune. extra:slayer-row-sale-nurmof starts
        // at the Body altar, where Nurmof takes the pickaxe (extra:pickaxe-sale-nurmof).
        spareAlch: SLAYER_SALE_RUNES,
        // One Small Favour gives two lamps of 100,000 Slayer XP each at the Slayer rate of the server: about 3,450 ticks for
        // the XP of about 11,700 ticks of tasks. A lamp wants level 30. The step names no `quest`, because a stop between the
        // end of the quest and the second lamp must run the script again; with both lamps used it ends at once.
        steps: [WEAPON_POISON_STEP, { text: 'scripts/route/slayer-training.ts 30', trains: { skill: 'Slayer', level: 30 } },
            { text: FAVOUR_STEP_TEXT, trains: { skill: 'Slayer', level: 99 }, needsQuests: FAVOUR_QUESTS },
            { text: SLAYER_LAW_STEP, trains: { skill: 'Slayer', level: 99 }, extra: true },
            { text: 'scripts/route/slayer-training.ts 99', trains: { skill: 'Slayer', level: 99 } }],
        evidence: 'extra:slayer-row-law-batch plays the row from a live state with too few laws, and extra:law-stock-resume-mine, extra:law-stock-resume-entrana and extra:law-stock-level-54 go on with a stopped law batch. extra:slayer-row-favour plays the row from the state of a run at Slayer 75, extra:favour-full the quest alone with both lamps, and extra:favour-resume-60, extra:favour-resume-120, extra:favour-resume-150, extra:favour-resume-180, extra:favour-resume-215, extra:favour-resume-245 and extra:favour-lamp-lost go on from a stop inside it. extra:favour-lamps-runecraft uses both lamps on Runecraft (LAMP_SKILL=runecraft). extra:slayer-training-first checks a fresh task and gem. extra:slayer-bones-blue-dragons and extra:slayer-bones-trolls bury the bones for Prayer. extra:slayer-training-goblins checks resume credit. extra:slayer-crossing-bats and extra:slayer-crossing-kalphite check XP and desert travel. extra:slayer-salve-hands, extra:slayer-salve-banshees and extra:slayer-salve-werewolves check the Priest in Peril unlock. extra:slayer-crossing-skeletons and extra:slayer-crossing-cave-crawlers check dungeon access and credit. Full progression needs the fish from cook-catherby.',
    },
    'qp-fenkenstrain': {
        steps: [
            { text: 'scripts/route/bronze-wire.ts 3', quest: 'Creature of Fenkenstrain', skipIfOwnedIds: [1794], skipIfOwnedMin: 3 },
            { text: 'scripts/route/morytania-prep.ts fenk-bar', quest: 'Creature of Fenkenstrain', skipIfOwnedIds: [2355] },
            { ...threadOrder(FENK_THREAD), quest: 'Creature of Fenkenstrain' },
            sweep('fenk', 'Creature of Fenkenstrain'),
        ],
        evidence: 'extra:sweep-fenk and extra:sweep-fenk-tele compare walks with both conductor teleports from Varrock East bank. extra:sweep-fenk-castle checks the journal and Ring of Charos from the castle. extra:fenk-graves, extra:fenk-garden and extra:fenk-roof isolate resumptions. Route supplies must also pass from the preceding save.',
    },
    'qp-morytania-chain': {
        steps: [
            MORYTANIA_LAW_STEP,
            { text: 'scripts/route/morytania-prep.ts', afterInPlace: true },
            { text: PRIEST_ESSENCE_STEP, quest: 'Priest in Peril' },
            sweep('priestperil', 'Priest in Peril'), sweep('druidspirit', 'Nature Spirit'), sweep('mortton', 'Shades of Mortton'),
            sweep('routequest', 'In Search of the Myreque'), sweep('hauntedmine', 'Haunted Mine'),
            { text: MORYTANIA_EXIT_STEP },
        ],
        evidence: 'research/quest-points-board.md (the 5 quests of the row; morytania-prep + 50 banked essence supply them); extra:ironman-mortton-exit (one store trip and the teleport out), extra:sweep-mortton-coins-again (the repair after an empty purse), extra:ironman-hauntedmine-exit-last-law (the last law pays the way out), extra:sweep-mortton-nature-later and extra:sweep-hauntedmine-nature-later (both before Nature Spirit)',
    },
    'cooks-assistant': {
        steps: [
            // The job ends at the kitchen: the next Lumbridge rows start there, and a pack-only job needs no final bank.
            { text: 'scripts/aio-quester.ts cook-job CAP=3000 COOK_ROUTE_END_KITCHEN=1 COOK_ROUTE_KNIFE=1', quest: "Cook's Assistant" },
        ],
        evidence: 'route ironman-strict 01-cook; route ironman-board-order 08-cooks-assistant',
    },
    'fishing-contest': { steps: [sweep('fishingcompo', 'Fishing Contest')], evidence: 'quest-fishingcompo.ts 415t' },
    'craft-flax': {
        steps: [
            GLASS_RUNES_STEP,
            { ...TELEGRAB_AIR_STEP, skipAtLevel: { skill: 'Crafting', level: 99 } },
            { text: 'scripts/aio-skiller.ts crafting glass ENTRANA=1 MEMBERS=1 TARGET_LEVEL=99 CAP=40000 TELEGRAB=1', trains: { skill: 'Crafting', level: 99 } },
        ],
        evidence: 'extra:guild-runes-glass (the law runes); extra:craft-entrana-glass-99 (bankless Entrana glassblowing to Crafting 99); extra:craft-entrana-glass-telegrab-99 (Telekinetic Grab of the two water seaweed spawns)',
    },
    'water-talisman': {
        steps: [WATER_TALISMAN_STEP], items: ['Water talisman'],
        evidence: 'fighter:wizard hosted run 47455728979 (UNTIL_ITEM=water talisman)',
    },
    // The own-rune Curse rows splash at 107.5 Magic XP a tick in blue d'hide vambraces and a mean 71.1 without them
    // (magic-own-curse.ts). The vambraces leg buys missing thread at Dommik, whose thread shelf can read 0, and it plans
    // from banked thread (crafting-production.ts planFor). So this row banks the thread the leg needs
    // (VAMBRACES_THREAD_NEED) from the Varrock fancy dress shop, a short walk from Zaff.
    'curse-kit': {
        fundingBank: [3185, 3436],
        steps: [
            { text: 'scripts/aio-market.ts ITEMS=^Staff.of.earth$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zaff 1500', skipAtLevel: CURSE_SUPPLY_DONE },
            { ...threadOrder(CURSE_KIT_THREAD), skipAtLevel: CURSE_SUPPLY_DONE },
        ],
        items: ['Staff of earth', 'Thread'], evidence: 'extra:zaff-staff-earth',
    },
    'body-talisman': {
        steps: [BODY_TALISMAN_STEP], items: ['Body talisman'],
        evidence: 'fighter:ardougne_guard hosted run 47449909718',
    },
    'magic-66-curse': {
        steps: [{ text: 'scripts/aio-skiller.ts magic own-curse 66 20000', trains: { skill: 'Magic', level: 66 } }],
        evidence: 'magic:own-curse to Magic 66 (self-mined essence, Water/Body runecrafting, Ardougne fence Curse)',
    },
    // High Alchemy on Lundail nature runes with a staff of fire: 317.93 Magic XP a tick against 38.74 for own-curse
    // (ironman-boards.json magic-alch-lundail). The staff comes from the Magic Guild, as for Fire Bolt. The Lundail trip
    // (lundail-laws.ts, the Family Crest law route) buys the natures for the casts to 99, at most the shelf's 250, with
    // the coins the bank holds. The casts take the iron platebodies of the smithing loop first (336 coins back each),
    // then willow longbows of the Fletching rows (192 coins back each). Each cast step needs its item owned, and ends
    // when the natures or the items run out (ALCH_ALLOW_EMPTY=1: a step with no nature left is a no-op, because the
    // status view can miss the natures the trip bought). Own-curse trains any Magic XP the natures leave, as in
    // magic-firebolt-shop-99, so the row ends at Magic 99.
    'magic-alch-lundail': {
        // A status with no bank read prices the staff and natures at 0 (plan-row-live.ts purchaseCost): read the nearest
        // bank first, so the knight farm covers them.
        fundingBank: 'nearest',
        steps: [
            { text: 'scripts/aio-market.ts ITEMS=^Staff.of.fire$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild 3000', skipIfOwnedIds: FIRE_STAVES },
            { text: `scripts/route/lundail-laws.ts ${ALCH_TRIP_LAWS} NATURES_TO_LEVEL=99 MAGIC_PENDING_XP=quests RUNES_HELD=${runeArg(ALCH_TRIP_RUNES)} ${HORROR_TRIP_SETTING}` },
            TUTAB_LAW_STEP,
            ALCH_GUILD_STEP,
            { text: 'scripts/aio-skiller.ts magic alch-train 99 6000 ALCH_ITEM=iron_platebody ALCH_ALLOW_EMPTY=1', trains: { skill: 'Magic', level: 99 }, needsOwnedId: IRON_PLATEBODY },
            { text: 'scripts/aio-skiller.ts magic alch-train 99 6000 ALCH_ITEM=willow_longbow ALCH_ALLOW_EMPTY=1', trains: { skill: 'Magic', level: 99 }, needsOwnedId: WILLOW_LONGBOW },
        ],
        // The nature stock caps the row at 250 casts. magic-curse-99, a later row in every order, trains the rest.
        evidence: 'extra:alch-row-farm (the whole row); extra:magic-alch-platebody-banked (hosted run 48885279805) for the casts; lundail-laws.ts for the trip (live IronKilt Family Crest visit)',
    },
    'magic-curse-99': {
        steps: [{ text: 'scripts/aio-skiller.ts magic own-curse 99 60000', trains: { skill: 'Magic', level: 99 } }],
        evidence: 'magic:own-curse to Magic 99 (Distentor essence, Water/Body runecrafting, -65 splash gear, Ardougne fence Curse)',
    },
    // The same splash Curse on Magic Guild body and water runes (magic_guild.inv magicguildshop), so no essence is mined
    // and no rune crafted. Magic 66 to 99 is 1,239 Curses (combat/magic.ts splashPlan): 1,239 body and 2,478 water
    // runes. The stock targets count the pack and bank, so a rerun buys only the rest. Runes stack, so BANK_AT=0 buys
    // each kind in one visit (the default banks each 100: 14 + 26 bank trips, 847 + 1,630 ticks in run 48839268125). An empty shelf ends the buy with
    // wait_offline=1000 (core/src/wait-offline.ts); own-curse then splashes to 99 with the -65 iron set and vambraces,
    // and crafts any runes still short.
    'magic-curse-shop-99': {
        steps: [
            { text: `scripts/aio-market.ts ITEMS=^Body.rune$ STOCK_TARGET=${CURSE_SHOP_BODY} STOP_AT_TARGET=1 MAX_ITEMS=${CURSE_SHOP_BODY} MAX_SPEND=19000 FLOAT=19000 COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild_elemental 3000` },
            { text: `scripts/aio-market.ts ITEMS=^Water.rune$ STOCK_TARGET=${CURSE_SHOP_BODY * 2} STOP_AT_TARGET=1 MAX_ITEMS=${CURSE_SHOP_BODY * 2} MAX_SPEND=56000 FLOAT=56000 COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild_elemental 3000` },
            { text: 'scripts/aio-skiller.ts magic own-curse 99 60000', trains: { skill: 'Magic', level: 99 } },
        ],
        evidence: 'magic_guild_elemental body and water runes, then magic:own-curse to Magic 99 (no runecrafting with the runes held)',
    },
    // Fire Bolt on the Ardougne cows with a staff of fire on Magic Guild runes: 114.9 XP a tick against 41 for own-rune
    // Curse (ironman-candidates.json magic-firebolt-shop-99). The Magic Guild store (magic_guild.inv) holds 1,000 chaos and
    // 3,000 air at base stock (live shelf reads .practice/live/shop-seen/magic-guild-store.jsonl), against 1,170 chaos and
    // 3,510 air for the casts. Stock targets count the pack and bank, so a rerun buys only the rest; an empty shelf ends the
    // buy with wait_offline=1000 (core/src/wait-offline.ts: chaos restocks 1 each 100 world ticks, air 1 each 18), and the
    // runner waits logged out and reruns it. MAX_SPEND is the full-shelf price span (magicGuildSpend). The cast step
    // (combat/magic.ts runNpcMagicBanked) banks at the nearest bank, wields the staff, takes the runes, walks into the
    // cow field and casts to Magic 99 or to the last rune; own-curse trains any rest.
    'magic-firebolt-shop-99': {
        steps: [
            { text: 'scripts/aio-market.ts ITEMS=^Staff.of.fire$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild 3000', skipIfOwnedIds: FIRE_STAVES },
            { text: `scripts/aio-market.ts ITEMS=^Chaos.rune$ STOCK_TARGET=${FIREBOLT_SHOP_CASTS} STOP_AT_TARGET=1 MAX_ITEMS=${FIREBOLT_SHOP_CASTS} MAX_SPEND=${magicGuildSpend(15, FIREBOLT_SHOP_CASTS)} FLOAT=${magicGuildSpend(15, FIREBOLT_SHOP_CASTS)} COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild_elemental 3000` },
            { text: `scripts/aio-market.ts ITEMS=^Air.rune$ STOCK_TARGET=${FIREBOLT_SHOP_CASTS * 3} STOP_AT_TARGET=1 MAX_ITEMS=${FIREBOLT_SHOP_CASTS * 3} MAX_SPEND=${magicGuildSpend(4, FIREBOLT_SHOP_CASTS * 3)} FLOAT=${magicGuildSpend(4, FIREBOLT_SHOP_CASTS * 3)} COIN_RESERVE=0 BANK_AT=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy magic_guild 3000` },
            { text: FIREBOLT_CAST_STEP, trains: { skill: 'Magic', level: 99 } },
            { text: 'scripts/aio-skiller.ts magic own-curse 99 60000', trains: { skill: 'Magic', level: 99 } },
        ],
        evidence: 'magic_guild staff of fire, chaos and air runes, then magic npc fire_bolt banked into the Ardougne cow field (extra:magic-firebolt-shop-99-cast), then magic:own-curse for any rest',
    },
    // The Rogue's Purse wall of the Pothole cave (packages/workers/src/bank-artisan/purse.ts) stays full after a search, also
    // after Jungle Potion: quest_junglepotion.rs2 passes no empty wall. Each purse is 62.5 Herblore XP, with no shop, law or vial.
    'herb-druids': {
        steps: [{ text: HERB_PURSE_STEP, trains: { skill: 'Herblore', level: 99 } }],
        evidence: 'extra:herb-purse',
    },
    // The row's coin cost (32,000, ironman-boards.json) farms only the shortfall before the steps (plan-row-live.ts
    // coinFarmStep). A fixed 35,000-coin knight farm here picked coins the plan already holds.
    'rune-pickaxe': {
        fundingBank: 'nearest',
        // In an order with Slayer 99 before this row the dragon dagger pays 14,400 coins, about 700 ticks of the knight farm.
        spareAlch: '',
        steps: [{ text: `scripts/aio-market.ts ITEMS=^Rune.pickaxe$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=${RUNE_PICKAXE_SPEND} FLOAT=${RUNE_PICKAXE_SPEND} COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=700 -- shop-buy nurmof 3000` }, WEAPON_POISON_STEP],
        items: ['Rune pickaxe'],
        evidence: 'route ironman-plan-stages rune-pickaxe (Nurmof, stock one)',
    },
    // 271 is the iron of the Smithing row in the next order (smith-superheat-shop-99: 271 bars on seeds 7, 8 and 10 of hosted
    // run 51855714391, where it mined 247 of them again in 1,557 to 1,562 ticks).
    'mine-zoo-iron': {
        steps: [
            KNIFE_STEP,
            { text: 'scripts/route/zoo-iron.ts 99 BANK_IRON=271', trains: { skill: 'Mining', level: 99 } },
        ],
        evidence: 'extra:zoo-iron-route-bank and extra:mining-zoo-knife-bronze; extra:knife-from-ardougne for an account that lost its knife',
        checkSaves: (before, after) => {
            const gained = (after.skills[MINING_SKILL]?.xp ?? 0) - (before.skills[MINING_SKILL]?.xp ?? 0);
            const banked = bankedCount(after, IRON_ORE) - bankedCount(before, IRON_ORE);
            if (gained > 0 && banked <= 0) throw Error('mine-zoo-iron gained Mining XP without banking iron for Smithing');
        },
    },
    'rc-fire-yanille': {
        // The laws of the trips below Runecraft 54, the air runes of all trips and the staff of water. Later laws come from the Law altar.
        steps: [{ text: RUNECRAFT_GUILD_STEP, trains: { skill: 'Runecraft', level: 54 } },
            { text: `scripts/route/rc-body-loop.ts 99 -- CAP=80000 KEEP_LAWS=${RUNECRAFT_KEEP_LAWS}`, trains: { skill: 'Runecraft', level: 99 } }],
        evidence: 'extra:rc-body-loop-99 (Runecraft 1 to 99 with 36 laws), extra:rc-body-loop-99-no-laws, extra:rc-body-loop-99-law-batch, extra:rc-body-loop-99-top-up',
    },
};

/** Planner Skill id (lower case) to the game's skill name. */
const gameSkill = (skill: Skill | string): string => skill.charAt(0).toUpperCase() + skill.slice(1);

/** The live account whose own order the plan uses. live-runner.ts sets it from --account before it reads a stage, and
 *  each stage process inherits it. Unset (route chains, benches, tools), the plan uses the shared order. */
export const PLAN_ACCOUNT_ENV = 'IRONMAN_PLAN_ACCOUNT';

// The first rehearsal has no timing observations. Keep its two new rows unpriced.
// Subsequent rehearsals take the publicPlan field from the planner's --json output.
function practicePlan() {
    const value = process.env.IRONMAN_PUBLIC_PLAN;
    if (!value || value === 'trial') return undefined;
    const input = JSON.parse(value) as { order: string[]; measurements: PublicIronmanMeasurements; cuts?: string[] };
    const activities = withPublicIronmanActivities(loadIronmanActivities(), input.measurements);
    const ids = new Set(input.order);
    if (!Array.isArray(input.order) || ids.size !== input.order.length || activities.length !== ids.size || activities.some(a => !ids.has(a.id)))
        throw Error('Public practice needs every activity exactly once');
    if (input.cuts !== undefined && (!Array.isArray(input.cuts) || input.cuts.some(c => typeof c !== 'string') || new Set(input.cuts).size !== input.cuts.length))
        throw Error('Public practice needs a list of distinct order cuts');
    return { order: input.order, activities, cuts: input.cuts };
}

function rehearsalOrder(order: string[]) {
    if (process.env.IRONMAN_PUBLIC_PLAN !== 'trial') return order;
    const base = order.filter(id => id !== 'slayer-99' && id !== 'qp-fenkenstrain');
    const after = Math.max(base.indexOf('monkey-madness'), base.indexOf('cook-catherby'));
    return base.flatMap((id, i) => i === after ? [id, 'slayer-99']
        : id === 'qp-morytania-chain' ? [id, 'qp-fenkenstrain'] : [id]);
}

/** The planner's optimized realistic order: the account's own order (ironman-seeds.json accounts) when
 *  IRONMAN_PLAN_ACCOUNT names one, else the stored best order, which the optimizer also searches. */
export function planOrder(): string[] {
    return planOrderFor(process.env[PLAN_ACCOUNT_ENV]);
}

/** planOrder of `account` (its own order when ironman-seeds.json accounts has one), without IRONMAN_PLAN_ACCOUNT. */
export function planOrderFor(account: string | undefined): string[] {
    const measured = practicePlan();
    if (measured) return measured.order;
    const own = account ? loadIronmanAccountOrder(account) : undefined;
    if (own) return rehearsalOrder(own);
    if (process.env.IRONMAN_PUBLIC_PLAN === 'trial') {
        // The fresh order banks salmon before Dragon Slayer. The held accounts keep their played prefixes.
        const fresh = loadIronmanNextOrder();
        if (!fresh) throw Error('Public rehearsal needs the fresh Ironman order');
        return rehearsalOrder(fresh);
    }
    const order = loadIronmanSeeds('realistic')[0];
    if (!order) throw new Error('packages/planner/src/ironman-seeds.json has no realistic order');
    return rehearsalOrder(order);
}

// A trial places Slayer and Fenkenstrain by hand. A measured plan can supply its cuts
// explicitly or replay that same fresh order with the two measured jobs in place.
function scheduleCuts(account: string | undefined, measured: ReturnType<typeof practicePlan>): string[] {
    if (!process.env.IRONMAN_PUBLIC_PLAN) return loadIronmanAccountCuts(account);
    if (!measured) return account && loadIronmanAccountOrder(account) ? loadIronmanAccountCuts(account) : loadIronmanNextCuts();
    if (measured.cuts) return measured.cuts;
    const base = (order: string[]) => order.filter(id => id !== 'slayer-99' && id !== 'qp-fenkenstrain');
    const fresh = base(loadIronmanNextOrder() ?? []), given = base(measured.order);
    return fresh.length === given.length && fresh.every((id, i) => id === given[i]) ? loadIronmanNextCuts() : [];
}

/** The cuts used for both the price and the steps of this order. */
export function planCuts(): string[] {
    return scheduleCuts(process.env[PLAN_ACCOUNT_ENV], practicePlan());
}

/**
 * Why a strict run of `account` must not start: the seeds file has no order for it, so it would play the shared order
 * without cuts, whose rows are all in the ready list. The names are exact: another spelling has no order. A run is
 * strict with --ready-only, and always for a protected Iron Man account. Null when the run may start.
 */
export function orderRefusal(account: string, readyOnly: boolean): string | null {
    if (!readyOnly && !isProtectedIronmanName(account)) return null;
    if (loadIronmanAccountOrder(account)) return null;
    return `${account} has no order of its own: add ${account} to IRONMAN_ORDER_OF (packages/planner/src/ironman-schedule.ts) `
        + 'or to "accounts" of packages/planner/src/ironman-seeds.json. Without the entry it would play the shared order without cuts';
}

/**
 * The own order of IRONMAN_PLAN_ACCOUNT for the ready gate (ready-gate.ts), when it has cuts: its key in the ready list and
 * the rows whose steps are not those of the stored realistic order, by a cut or by the place of the row.
 */
export function cutOrder(): { key: string; rows: ReadonlySet<string> } | undefined {
    const refusal = process.env[PLAN_ACCOUNT_ENV] && orderRefusal(process.env[PLAN_ACCOUNT_ENV]!, true);
    if (refusal) throw Error(refusal);
    const account = process.env[PLAN_ACCOUNT_ENV], cuts = planCuts(), order = planOrder(), base = loadIronmanSeeds('realistic')[0];
    if (!account || !cuts.length || !base) return undefined;
    const steps = (row: string, of: readonly string[], by: readonly string[]) => JSON.stringify(planRowSpec(row, of, by));
    return { key: readyOrderKey(ironmanCutsName(account), cuts), rows: new Set(order.filter(row => steps(row, order, cuts) !== steps(row, base, []))) };
}

/** Make this process and the stage processes it starts play `account`'s own order. Call it before the first stage read. */
export function usePlanAccount(account: string): void {
    process.env[PLAN_ACCOUNT_ENV] = account;
}

// The caches below hold the plan of one account (planCacheKey); a change of IRONMAN_PLAN_ACCOUNT rebuilds them.
let cachedFor: string | undefined;
const planCacheKey = () => JSON.stringify([process.env[PLAN_ACCOUNT_ENV], process.env.IRONMAN_PUBLIC_PLAN]);
function checkPlanCache(): void {
    if (cachedFor === planCacheKey()) return;
    cachedFor = planCacheKey();
    cachedSchedule = undefined;
    accountSchedules.clear();
    cachedStages = undefined;
    cachedInfo = undefined;
}

/** True when each row of `order` has what it requires (rows, levels, quest points) at its place, for a run from the
 *  start. A stage that is no planner row (the `start` stage) does not count. `speedOnly` names the required rows that a row
 *  can play without (contested-defer.ts). */
export function orderPlays(order: readonly string[], speedOnly: Readonly<Record<string, readonly string[]>> = {}, cuts: readonly string[] = planCuts()): boolean {
    const activities = loadIronmanActivities().map(a => speedOnly[a.id]
        ? { ...a, requires: a.requires?.filter(r => !speedOnly[a.id]!.includes(r)) } : a);
    const ids = new Set(activities.map(a => a.id));
    const rows = order.filter(id => ids.has(id));
    try {
        simulateIronmanSchedule(rows, activities, { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
        return true;
    } catch {
        return false;
    }
}

let cachedSchedule: IronmanScheduleResult | undefined;
function scheduleFor(account: string | undefined) {
    const measured = practicePlan();
    const isTrial = process.env.IRONMAN_PUBLIC_PLAN === 'trial';
    const rawActivities = measured?.activities ?? loadIronmanActivities();
    const activities = isTrial ? rawActivities.filter(a => a.id !== 'slayer-99' && a.id !== 'qp-fenkenstrain') : rawActivities;
    const order = measured?.order ?? (isTrial
        ? planOrderFor(account).filter(id => id !== 'slayer-99' && id !== 'qp-fenkenstrain')
        : planOrderFor(account));
    const cuts = scheduleCuts(account, measured);
    const result = simulateIronmanSchedule(order, activities, { takenAt: 'none', boards: new Map() }, 'realistic', undefined, cuts);
    if (measured && (result.unfinishedBoards || result.boards.length !== 22)) throw Error('Incomplete public schedule');
    return result;
}
/** The planner's schedule of planOrder(); outputs do not depend on the hiscore snapshot, so none is read. */
export function planSchedule(): IronmanScheduleResult {
    checkPlanCache();
    cachedSchedule ??= scheduleFor(process.env[PLAN_ACCOUNT_ENV]);
    return cachedSchedule;
}

const accountSchedules = new Map<string, IronmanScheduleResult>();
/** The schedule of `account`'s own order (planOrderFor): one process can read several live accounts' plans, as
 *  tools/now.ts does, where planSchedule reads only the IRONMAN_PLAN_ACCOUNT one. */
export function accountPlanSchedule(account: string): IronmanScheduleResult {
    checkPlanCache();
    let schedule = accountSchedules.get(account);
    if (!schedule) {
        schedule = scheduleFor(account);
        accountSchedules.set(account, schedule);
    }
    return schedule;
}

/** The planner's realistic logged-in ticks for a row (work plus travel), or undefined for a row the schedule does not
 *  place; in `account`'s own order when given, else in planOrder. */
export function planRowTicks(row: string, account?: string): number | undefined {
    const step = (account === undefined ? planSchedule() : accountPlanSchedule(account)).order.find(s => s.id === row);
    return step ? step.workTicks + step.travelTicks : undefined;
}

/** XP of one Legends Quest reward pick (scripts/generated/quest-legends.ts: 4 x 191,250 XP of the LEG_TRAIN skills). */
export const LEGENDS_PICK_XP = 191_250;
/**
 * Prayer XP a logged-in tick of the pray-finish giant steps (Edgeville hill giants, each big bone buried where it drops),
 * from the IronHaggis live stage plan-52-pray-finish: Legends left Prayer 83,446 XP short of 99 (PRAYER_ENTRY xp 915012),
 * 16 dragon and 37 big bones gave 42,675 of it, and the giants gave the other 40,771 in about 9,390 of the stage's 9,499
 * logged-in ticks. The hosted bench makes 9.2-10.3 (extra:giant-bury-big-bones-99, run 48753437453); the live stage
 * paid restarts that walk out of the dungeon to a bank.
 */
export const GIANT_PRAYER_XP_PER_TICK = 4.3;

/** Prayer XP a logged-in tick of the Wilderness bone yard with its walk (extra:bone-yard-prayer: 62,475 XP in 2,221 ticks). */
export const BONE_YARD_PRAYER_XP_PER_TICK = 28.1;

/** Herblore XP a logged-in tick at the Rogue's Purse wall (extra:herb-purse). */
export const HERB_PURSE_XP_PER_TICK = 60;
/** The fourth pick is Prayer when the Prayer XP that the owned bones leave costs more board ticks at the giants than the
 *  Herblore pick saves at the wall. Two ticks a bone and a bank visit pay the burial. An order with the cut `bone-yard`
 *  trains it at the yard. */
export function legendsPrayerPickMinShortXp(herbXp = LEGENDS_PICK_XP, bones = 0): number {
    const order = planSchedule().order;
    const open = (id: string) => order.find(s => s.id === id)?.downstreamBoards ?? 0;
    const prayerBoards = open('pray-finish'), herbBoards = open('herb-druids');
    if (!prayerBoards || !herbBoards) throw new Error('the plan has no pray-finish or herb-druids row');
    const buryTicks = bones > 0 ? 10 + 2 * bones : 0;
    const perTick = planCuts().includes('bone-yard') ? BONE_YARD_PRAYER_XP_PER_TICK : GIANT_PRAYER_XP_PER_TICK;
    return Math.max(0, herbXp * herbBoards / (HERB_PURSE_XP_PER_TICK * prayerBoards) - buryTicks) * perTick;
}

/**
 * The runes of the last quests when Slayer comes before them. Slayer leaves 1 to 56 laws. From the dwarf cannon
 * to the last quest the rows cast 21 to 25 teleports, each about 90 ticks shorter than the walk (hosted runs 51776516224 with 56
 * laws and 51782529436 with 19). In run 51784858866 a start with 22 laws reached the end, and 16 and 14 left the last ones out. Runs
 * 51800035016 and 51801285954 ended with 9 to 13 laws to spare after a visit for 45. The store is 160 tiles from the Clock Tower. There ALCH=1 pays with the gear that no later row needs: the
 * dragon dagger of the Slayer row.
 */
export const LATE_QUEST_LAWS = LAST_QUEST_LAWS;
/** Demon Slayer and Prince Ali Rescue take about 110 coins and Tribal Totem 690 before a quest pays again. Slayer can leave 1,456. */
export const LATE_QUEST_COINS = 900;
const LATE_QUEST_RUNES_STEP: RowStep = {
    // The pack keeps the runes of Dwarf Cannon and of two teleports, with one law rune that the walker holds back: from the Yanille bank to the commander, and from
    // the toad's legs in the Gnome Stronghold to the Ardougne bank. Four of five practice runs took 220 ticks to the first talk on foot.
    text: `${guildRunes(`ALCH=1 KEEP_COINS=${LATE_QUEST_COINS} `, LATE_QUEST_LAWS, { 556: 120, 555: 30, 554: 20, 557: 20 })} CARRY=563:7,555:5,556:13`,
    needsLevel: GUILD_DOOR, extra: true, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: 23,
};
/**
 * Coins for the flowers of Throne of Miscellania and the steel warhammer beside its dock. A run that enters Tribal Totem with 929
 * coins came to the shop with 417 of 832, and smithed the hammer from 9 more ores: the prep took 1,635 ticks for 1,227 to 1,329 (run
 * 51800035016). The knights stand 45 tiles from the bank where the toad's legs end, and give about 10 coins a tick.
 */
const LATE_COINS_STEP: RowStep = { text: 'scripts/aio-skiller.ts thieving knights TARGET_COINS=700 TICKS=1150', skipIfCoins: 1_350, skipIfQuest: 'Throne of Miscellania', extra: true };
/**
 * The same visit before the free quests when Slayer leaves fewer laws than they cast. Practice runs of qp-free-late took 2,683 to 2,862
 * ticks with 13 or more laws at its start and 3,192 to 3,690 with 10 or fewer. It buys their laws and those of the later visit, which then skips.
 * The dragon dagger pays for them, also at the 240 coins a law of a shelf that other players emptied. From the goods of live HaggisNew
 * (4 laws, 1,024 coins) rows 70 to 78 took 17,366 to 17,699 ticks with this visit and 18,035 to 18,241 without it (runs 51832342854
 * and 51832342148). The visit banks the pack, so a run that starts again with the sheep's wool makes it after Fred.
 */
const FREE_QUEST_RUNES_STEP: RowStep = {
    ...LATE_QUEST_RUNES_STEP, text: guildRunes(`ALCH=1 KEEP_COINS=${LATE_QUEST_COINS} `, LATE_QUEST_LAWS + LATE_QP_FREE_LAWS, { 556: 160, 555: 30, 554: 30, 557: 30 }), skipIfOwnedMin: LATE_QP_FREE_LAWS - 1, skipIfPackHas: SHEEP_WOOL_IDS,
};

/**
 * The Guild visit of an order that plays the late quests before Runecraft (questsBeforeRunecraft). Behind Runecraft and Slayer
 * these quests cast with the laws of the Runecraft loop and the airs of the Slayer row, and they buy the rest on two shop trips
 * (hosted run 51764915080: Yanille 402 and 411 ticks, Port Sarim 525 and 526). The nine rows cast 40 or 41 laws (lateLaws), and
 * the loop behind them starts with RUNECRAFT_LAWS. The other runes are the kit of Horror from the Deep (HORROR_TRIP_RUNES) and
 * the teleports before it.
 * ALCH=1 pays with the gear that no later row needs (spare-alch.ts spareGear): the staff of iban, the rune axe, the ring of
 * forging, the magic shortbow and the pearls give 36,195 coins for five nature runes. A shelf without nature runes ends the
 * casts and not the row, and a shelf without laws leaves them to the visit of dwarf-cannon.
 */
const QUESTS_FIRST_QUEST_LAWS = 44;
export const QUESTS_FIRST_LAWS = QUESTS_FIRST_QUEST_LAWS + RUNECRAFT_LAWS;
/** The nature and fire runes that Superheat the 19 steel bars of the 38 nails (Horror from the Deep 8, In Search of the Myreque 30). */
export const LATE_NAIL_RUNES = { 561: 19, 554: 76 } as const;
/** The same runes in the visit before Slayer, when the late quests come after it. The teleports on the way to the nail trip take
 *  about 50 fire runes, and the sales of the visits between take up to 5 nature runes. Without them the trip makes 8 nails in
 *  341 to 375 ticks, and the Morytania prep mines and smelts the other 15 bars in 864. With them the 38 nails take 760 to 884. */
const SLAYER_NAIL_RUNES = `554:${LATE_NAIL_RUNES[554] + 54},561:${LATE_NAIL_RUNES[561] + 5}`;
export const QUESTS_FIRST_RUNES: Readonly<Record<number, number>> = { 554: 140 + LATE_NAIL_RUNES[554], 555: 115, 556: 300, 557: 110, 561: LATE_NAIL_RUNES[561], 562: 50 };
const QUESTS_FIRST_RUNE_STEP: RowStep = {
    ...LATE_QUEST_RUNES_STEP, text: guildRunes(`ALCH=1 KEEP_COINS=${LATE_QUEST_COINS} `, QUESTS_FIRST_LAWS, QUESTS_FIRST_RUNES), skipIfOwnedMin: QUESTS_FIRST_QUEST_LAWS,
};

// Prince Ali Rescue's dye and paste. The berries grow 38 tiles from the end of Demon Slayer and the onions beside Fred, where
// Sheep Shearer ends. From the Draynor bank the berries and the onions took a walk to Port Sarim and Rimmington.
const PRINCE_BERRIES_STEP: RowStep = { text: 'scripts/aio-skiller.ts foraging spawn 1951 1 TICKS=100 HOLD=1', skipIfQuest: 'Prince Ali Rescue', skipIfOwnedIds: [1951] };
const PRINCE_ONIONS_STEP: RowStep = { text: 'scripts/aio-skiller.ts foraging spawn 1957 2 TICKS=100 HOLD=1', skipIfQuest: 'Prince Ali Rescue', skipIfOwnedIds: [1957, 1765] };

/**
 * The free quests after Slayer, with Sheep Shearer in the wool visit of Prince Ali Rescue. 20 more balls and Fred take about 300
 * ticks there, and a row of its own took 598 to 730 (hosted runs 51783233724 and 51784369973). Prince Ali Rescue ends 35 tiles
 * from Dommik, who sells the sickle mould of the Morytania prep.
 */
function lateFreeQuestSteps(steps: readonly RowStep[]): RowStep[] {
    const at = steps.findIndex(s => s.text === 'scripts/route/strict-wool.ts 3'), end = steps.findIndex(s => s.text === 'scripts/aio-quester.ts sweep prince');
    if (at < 1 || end < at) throw Error('qp-free-late has no wool visit before Prince Ali Rescue');
    const quest = 'Sheep Shearer', balls = 23;
    return [
        FREE_QUEST_RUNES_STEP,
        // Demon Slayer's 25 bones leave no slot for runes: a walk of 387 tiles from the bank at Seers' Village.
        { text: 'scripts/aio-logistics.ts walk-to 3185 3436 0', quest: 'Demon Slayer' },
        ...steps.slice(0, at - 1).flatMap(s => s.text === 'scripts/aio-quester.ts sweep demon' ? [s, PRINCE_BERRIES_STEP] : [s]),
        // The balls, the shears, and the tinderbox and two logs of the fire (foraging.ts fireKitSlots).
        { ...steps[at - 1]!, quest, needsFreeSlots: balls + 1 + 3, needsPackClearOf: undefined, skipIfPackHas: SHEEP_WOOL_IDS },
        // The fire of the skin paste burns while the sheep are shorn. As a gather the bot stands beside it for 131 ticks.
        { text: `scripts/route/strict-wool.ts ${balls} ASHES=1`, quest },
        sweep('sheep', quest),
        { ...steps[at]!, skipIfOwnedIds: [BALL_OF_WOOL], skipIfOwnedMin: 3 },
        ...steps.slice(at + 1, end),
        PRINCE_ONIONS_STEP,
        { ...FREE_QUEST_RUNES_STEP, skipIfPackHas: undefined },
        steps[end]!,
        SICKLE_MOULD_STEP,
        // The jug of water of Monk's Friend stands 26 tiles from Dommik. As an errand it runs before Prince Ali Rescue, and
        // then the quest starts its supplies from Al Kharid and not from Lumbridge (120 ticks and a walk back).
        { text: 'scripts/aio-skiller.ts foraging spawn 1937 1 TICKS=400 NEAR=3302,3170,0', skipIfQuest: "Monk's Friend", skipIfOwnedIds: [1937] },
        ...steps.slice(end + 1),
    ];
}

export const PLAN_ROW_SCRIPT = 'scripts/ironman-live-run/plan-row-live.ts';

export const STAGED_HELPER: Readonly<Record<string, string>> = {
    'qp-free-early': 'quest_arrav_staged',
    'heroes-quest': 'quest_hero_assist_staged',
};
export function stagedHelperEnv(helpers: readonly string[]) {
    return {
        ARRAV_HELPER_READY: helpers.includes(STAGED_HELPER['qp-free-early']!) ? '1' : '0',
        HERO_HELPER_ASSIST: helpers.includes(STAGED_HELPER['heroes-quest']!) ? '1' : '0',
    };
}

// A carried session needs these controls on every row, including partner rows.
export const STAGE_GUARDS = {
    RANDOM_EVENTS: '1', PRAYER_GUARD: '1', EAT_GUARD: '1', DEATH_RECOVERY: '1',
    FLEE_GUARD: '1', SESSION_HP_FLOOR: '1',
} as const;

export function assertStageGuards(env: Readonly<Record<string, string | undefined>>): void {
    for (const [key, expected] of Object.entries(STAGE_GUARDS)) {
        if (env[key] !== expected) throw Error(`Ironman stage requires ${key}=${expected} before login`);
    }
}

/**
 * The ticks without progress (packages/core/src/ledger.ts stalled) that end a step of a solo row. The longest stretch in
 * sound play is 318 ticks: a sheep on its way to the pen in Sheep Herder, on the live server. The check runs every 50
 * ticks, so a stand ends within 500. The runner then plays the step again once (stage-receipt.ts stallRerunsOf).
 */
export const ROW_STALL_TICKS = 450;

export function stageGameplay(needsAlt: boolean, env: Readonly<Record<string, string | undefined>>, row?: string) {
    return {
        ...STAGE_GUARDS,
        ROUTE_SERVICE: env.ROUTE_SERVICE === '0' ? '0' : '1',
        Q_BURST: '1', LOOT_WATCH: '0', VALUE_GUARD: '0', SHOP: '1',
        STALL_TICKS: row === 'heroes-quest' ? String(heroQuestCap(env.HERO_CAP))
            : needsAlt ? undefined : (env.STALL_TICKS ?? String(ROW_STALL_TICKS)),
        IRONMAN_LIVE_STAGE: '1',
    };
}
export const stageIdFor = (index: number, row: string) => `plan-${String(index).padStart(2, '0')}-${row}`;

type GameplayEnv = Readonly<Record<string, string | undefined>>;

/** Only these gameplay controls may be logged. Never copy the worker environment into a receipt. */
export function stageProfile(stage: Pick<StageDef, 'needsAlt' | 'args'>, env: GameplayEnv) {
    const row = stage.args?.[1];
    return {
        ...stageGameplay(!!stage.needsAlt, env, row),
        IRONMAN_ELIGIBLE: env.IRONMAN_ELIGIBLE,
        ARRAV_HELPER_READY: row === 'qp-free-early' ? env.ARRAV_HELPER_READY : undefined,
        HERO_HELPER_ASSIST: row === 'heroes-quest' ? env.HERO_HELPER_ASSIST : undefined,
    };
}

export function assertStageProfile(expected: ReturnType<typeof stageProfile>, actual: GameplayEnv, label: string) {
    for (const [key, value] of Object.entries(expected)) {
        if (actual[key] !== value) throw Error(`Ironman gameplay mismatch for ${label}: expected ${key}=${value ?? 'unset'}`);
    }
}

/** The coins for the staff, the set, the runes and the two ships of the Magic board, and what a first visit at the rune shop leaves of them. */
const MAGIC_BOARD_COINS = 35_000, MAGIC_BOARD_COINS_LEFT = 31_000, STAFF_OF_EARTH = 1385;
type StepRow = Extract<RowSpec, { steps: RowStep[] }>;
/** The air runes of the teleports of the Fremennik Trials and Throne of Miscellania after the Slayer row. */
export const LATE_TRIALS_AIRS = 40;
/** The earth runes of the Lumbridge Teleports of the Slayer row, 25 to 54 in 51 whole routes, and 11 for the quests after it. The
 *  trip for Horror from the Deep brings them to the other orders. With none, a Slayer task takes 454 ticks outside its fight
 *  against 392 (26 and 51 whole routes). */
export const SLAYER_ROW_EARTHS = 60;
/** Horror from the Deep ends inside the lighthouse. The shark step of the Trials leaves it; before another step the prep does. */
const lighthouseExit = (spec: StepRow): StepRow => {
    const next = spec.steps.findIndex(s => s.text.includes('sweep horror')) + 1;
    if (!next || spec.steps[next]?.text.endsWith('frem-ikov-misc-prep.ts sharks')) return spec;
    return { ...spec, steps: spec.steps.toSpliced(next, 0, { text: 'scripts/route/frem-ikov-misc-prep.ts exit' }) };
};
/** Horror from the Deep takes 8 nails and In Search of the Myreque 30. One mine trip makes the 38 with the runes of LATE_NAIL_RUNES,
 *  and the prep of the Myreque then skips its own. Without the runes the trip makes the 8. */
const LATE_NAILS = `38 -- QUEST=horror LEAST=${HORROR_NAILS} `;
/** The steel nails before the other steps of the row. Scorpion Catcher can end with 87 damage of poison to come and no dose
 *  (scorpion-poison.ts). The next quest takes 12 salmon at its bank and eats them, and the nail trip carries no food. */
const nailsFirst = (spec: StepRow): StepRow => {
    const nails = (s: RowStep) => s.text.includes('steel-nails.ts');
    // Owned nails skip the step. A started Scorpion Catcher is then the first step of a new entry, and a started quest comes
    // before the coin farm (plan-row-live.ts resumeBeforeFarm). The farm banks the pack, and the sweep takes back only an
    // empty scorpion cage (stop at 15 % of the row, hosted run 51785226923).
    const once = (s: RowStep): RowStep => ({ ...s, text: s.text.replace(/8 -- QUEST=horror$/, LATE_NAILS + NAIL_CASTS), skipIfOwnedIds: [STEEL_NAILS], skipIfOwnedMin: HORROR_NAILS });
    return { ...spec, steps: [...spec.steps.filter(nails).map(once), ...spec.steps.filter(s => !nails(s))] };
};
/** The Agility potion of Tai Bwo Wannai Trio pays 200 coins for the Brimhaven arena, the ship and the vials: 257 and 342
 *  coins in two runs, and it asks for 260 in the pack. */
const POTION_TRIP_COINS = 400;
/** A row that now pays for Horror from the Deep or the 5,000 coins of the Trials: a new process reads the bank before it
 *  decides on a coin farm, and the potion trip counts. */
const paysForQuests = (spec: StepRow): StepRow => ({
    ...spec, fundingBank: 'nearest',
    steps: spec.steps.map(s => (s.text.endsWith('tbwt-agility-potion.ts') ? { ...s, coins: POTION_TRIP_COINS } : s)),
});
/**
 * More law runes in the Magic Guild visit of the last quests. From the dwarf cannon to the end the order of HaggisNew uses 18
 * to 21 laws. With Horror from the Deep and Scorpion Catcher in the last rows it is 30 to 35, and with Big Chompy Bird Hunting
 * too 40 or 41 (hosted runs 51797493774, 51795654211 and 51795641525). 12 of 19 runs had none in the last row, and each
 * missing law took about 90 ticks. A visit of its own takes about 310 ticks, so `least`, the change of the count that skips
 * the visit, is smaller than `laws`.
 */
const lateLaws = (laws: number, least = 0) => (spec: StepRow): StepRow => {
    const visit = (s: RowStep) => s.text.startsWith('scripts/route/guild-runes.ts ');
    if (!spec.steps.some(visit)) throw new Error('order cut: no Magic Guild visit before the last quests');
    return { ...spec, steps: spec.steps.map(s => (visit(s)
        ? { ...s, text: s.text.replace(/ LAWS=(\d+) /, (_, n) => ` LAWS=${Number(n) + laws} `), skipIfOwnedMin: s.skipIfOwnedMin! + least } : s)) };
};
const teleports = (names: string) => names.split(' ').map(n => `magic:${n}_teleport`);
/** The teleports of the last quests, in their order (hosted runs 52658689648 and 52658005210). The list of Dwarf Cannon goes on to
 *  the visit of Betty in Horror from the Deep, who sells the element runes. */
const LATE_CASTS: Readonly<Record<string, readonly string[]>> = {
    'qp-free-late': teleports('varrock varrock varrock varrock lumbridge lumbridge lumbridge lumbridge lumbridge ardougne'),
    'dwarf-cannon': teleports('camelot falador camelot ardougne falador camelot falador varrock lumbridge falador camelot falador camelot falador'),
};
/** The teleports of the rows between the kit step and craft-flax, whose TELEGRAB_AIR_STEP passes Betty, in the order of the plan
 *  (hosted run 52701808460, seed 24; seeds 11, 17 and 21 cast the same 207 air runes). */
const EARLY_CASTS: Readonly<Record<string, readonly string[]>> = {
    'fish-3t-shilo': teleports('lumbridge lumbridge lumbridge'),
    'smith-15-unlock': teleports('falador'),
    'knights-sword': teleports('falador falador falador falador falador varrock'),
    'grand-tree': teleports('varrock varrock varrock lumbridge'),
    'monkey-madness': teleports('lumbridge lumbridge lumbridge'),
    'wc-3t-draynor': teleports('lumbridge'),
    'dig-site': teleports('varrock varrock varrock lumbridge'),
    'mine-zoo-iron': teleports('camelot'),
    'cook-catherby': teleports('camelot'),
    'dragon-slayer': teleports('varrock falador falador falador lumbridge camelot camelot'),
    'merlins-crystal': teleports('varrock falador falador camelot camelot'),
    'holy-grail': teleports('falador falador lumbridge camelot camelot camelot camelot camelot'),
    'qp-early-xp': teleports('varrock varrock varrock varrock varrock falador falador falador lumbridge camelot camelot'),
    'qp-mid-skilling': teleports('varrock lumbridge camelot camelot'),
};
/** The runes that `order` casts from imp-catcher to craft-flax and that Betty sells, with the fires of the Superheat casts. */
export function earlyRunesNeeded(order: readonly string[]): Record<number, number> {
    const end = order.indexOf('craft-flax'), rows = order.slice(order.indexOf('imp-catcher') + 1, end < 0 ? undefined : end);
    const need: Record<number, number> = rows.includes('knights-sword') ? { 554: 4 * EARLY_SMITHING_RUNES[561]! } : {};
    for (const comp of rows.flatMap(row => EARLY_CASTS[row] ?? []))
        for (const [id, n] of Object.entries(spellRunes(comp)!)) if (Number(id) !== LAW_RUNE) need[Number(id)] = (need[Number(id)] ?? 0) + n;
    return need;
}
/**
 * The purse at the start of imp-catcher. The river kit costs 4,763 coins from a full shelf. After it a route with its 38 laws needs 8,778 coins to reach
 * Monkey Madness with no farm there: each route that farmed lacked exactly the difference. Most accounts that bought from a full law shelf stand here with 13,000 to
 * 14,800. A farm at Monkey Madness costs about 300 ticks of way, and lundail-runes ends at the bank beside the knights.
 */
const EARLY_ROW_COINS = { coins: 8_530, laws: TUTAB_QUEST_LAWS + RUNECRAFT_LAWS, cast: 16, until: { id: 314, count: 400 } };
/** Cut late-casts: the rune visit of a row looks at each rune of its teleports. */
const withCasts = (spec: StepRow, casts: readonly string[]): StepRow => ({
    ...spec, steps: spec.steps.map(s => (s.text.startsWith('scripts/route/guild-runes.ts ') ? { ...s, casts } : s)),
});
/** The gnome course to Agility 99: 2,162 XP in a lap of 59 ticks. The quests alone leave about 166,000 XP, or 4,530 ticks, when the Wilderness laps did not run. */
export const AGILITY_99_STEP: RowStep = { text: 'scripts/aio-skiller.ts agility order gnome 99 AGI_POTION=0 AGI_MAX_TICKS=8000', trains: { skill: 'Agility', level: 99 } };
/** Laps that failed on the way from Lundail leave Agility short after the last quest that trains it. */
const agilityTo99 = (spec: StepRow): StepRow => (spec.steps.includes(AGILITY_99_STEP) ? spec : { ...spec, steps: [...spec.steps, AGILITY_99_STEP] });
/** The rest of the laps of The Grand Tree (quest-grandtree.ts GT_COURSE) after a stop on the course. */
export const AGILITY_25_STEP: RowStep = {
    text: 'scripts/aio-skiller.ts agility order gnome 25 AGI_POTION=0 AGI_MAX_TICKS=4000 AGI_END_GROUND=1', trains: { skill: 'Agility', level: 25 }, onGnomeCourse: true,
};
/** The gnome course to the ladder of One Small Favour (favour_ladder_agility). Shilo Village needs 32 of it. */
export const AGILITY_36_STEP: RowStep = {
    text: 'scripts/aio-skiller.ts agility order gnome 36 AGI_POTION=0 AGI_MAX_TICKS=4000 AGI_END_GROUND=1', trains: { skill: 'Agility', level: 36 },
};
/** The course to Agility 60 before Shilo Village. The bridge and the rocks there refuse 46% of the tries at 36 and 30% at 60
 *  (quest_zombiequeen.rs2 stat_random 75,250), and a fall from the bridge costs 30% of the Hitpoints level. */
const AGILITY_60_STEP: RowStep = {
    text: 'scripts/aio-skiller.ts agility order gnome 60 AGI_POTION=0 AGI_MAX_TICKS=4000 AGI_END_GROUND=1', trains: { skill: 'Agility', level: 60 },
};
/** The coins of One Small Favour at Crafting 25 to 40: the fares, and the landing lights whose gems break at 500 coins each. */
const LAMP_COINS = 3_000;
/** The quests that `first-quests-carry` and its like put beside Rune Mysteries. A one-board account plays them after its board. */
const LATE_FREE_QUESTS: readonly RowStep[] = [sweep('hunt', "Pirate's Treasure"), sweep('gobdip', 'Goblin Diplomacy'), sweep('haunted', 'Ernest the Chicken'), sweep('blackknight', "Black Knight's Fortress")];
const BODY_TALISMAN = 1446;
/** The pickaxe costs 32,000 coins. The rod, the feathers, the staff of water and the supplies of the lamp quest take the rest. */
const RUNE_BOARD_COINS = 38_000;
/** The fish for the guards and for Shilo Village, of which few must be trout, because a fire burns trout below Cooking 49. */
const RUNE_RIVER_STEP: RowStep = { text: 'scripts/route/river-trout.ts 4 20', skipIfOwnedIds: [333, 329], skipIfOwnedMin: 12 };
/** The Defence style: with Strength the account stayed at Defence 26, ate all its fish on the guards (seed 8 of hosted run 52927593011)
 *  and lost to a wolf in the lamp quest (seed 12 of run 52927596465). */
const RUNE_GUARDS = 'scripts/aio-fighter.ts ardougne_guard BANK_PACK=1 COMBAT_FOOD=12 COMBAT_STYLE=defence';
/** Lobsters of Catherby, where no other account of the plan waits for a stall. A failed trip does not stop the row. */
const runeMeals = (count: number): RowStep => ({ text: `scripts/route/morytania-prep.ts meals ${count}`, tries: 1 });
/** Ten tries for the talisman: 3 kills of 128 drop it, and a try ends when the food does. The row plays a text once after it passed,
 *  so each try has its own numbers. */
const RUNE_TALISMAN_STEPS: readonly RowStep[] = Array.from({ length: 10 }).flatMap((_, i, all): RowStep[] => [
    ...(i ? [runeMeals(12 + i)] : []), { text: `scripts/eat-to-full.ts AT=${45 + i} BANK=1` },
    { text: `${RUNE_GUARDS} MAX_KILLS=500 "UNTIL_ITEM=body talisman"`, ...(i < all.length - 1 && { tries: 1 }) },
].map(s => ({ ...s, skipIfOwnedIds: [BODY_TALISMAN] })));
/** A guard gives about 700 Hitpoints XP and 2,200 Defence XP in 28 ticks. Shilo Village stopped accounts of 49 to 53 Hitpoints. */
const RUNE_HITPOINTS_STEPS: readonly RowStep[] = Array.from({ length: 5 }, (_, i) => (
    { text: `${RUNE_GUARDS} MAX_KILLS=${15 + i} UNTIL_ITEM=`, skipAtLevel: { skill: 'Hitpoints', level: 60 }, tries: 1 }));
const SLAY_CAKES_STEP: RowStep = { text: 'scripts/route/stall-cakes.ts 20 BANK_PACK=1', skipIfOwnedIds: [...PLAIN_FOOD], skipIfOwnedMin: 20, skipAtLevel: { skill: 'Slayer', level: 30 } };
/** The nails, the axe and the wire serve quests that an account for one board does not play. */
const withoutNailKit = (spec: StepRow): StepRow => ({ ...spec, steps: spec.steps.filter(s => !s.text.includes('gnome-mine.ts')) });
/** Fishing 74 to 99 and Cooking 99 at the Lumbridge river, with the cooks on fires of its own beside it (research/gathering-tricks.md). */
const RIVER_FISH = 'scripts/aio-skiller.ts fishing staged fly 4000 30000 FISH_KNIFE=1 FISH_BANK=lumbridge FISH_UNTIL_LEVEL=99 FISH_COOK_99=1';
/** The rod and the feathers of that row. Gerrant is on the way from the boat to the Wizards' Tower, and the bank stop for the
 *  coins also takes the four beads of Imp Catcher. They cost 4,491 coins on a full shelf with both boats. A short shelf costs
 *  more, and the step waits logged out until these coins pay. */
export const RIVER_KIT_STEP: RowStep = {
    text: `${RIVER_FISH} FISH_KIT_ONLY=3109/3167 FISH_KIT_ALSO=1470,1472,1474,1476`,
    needsLevel: { skill: 'Fishing', level: 74 }, needsCoins: 4_500, extra: true, skipAtLevel: { skill: 'Fishing', level: 99 },
};
/** Without the Grab casts Magic ends Watch Tower 3 to 11 Ardougne Teleports below 99. They start at the Yanille bank, where
 *  Biohazard takes its kit, and replace its walk to Ardougne. The laws are those beyond the holds of the later quests. */
export const MAGIC_99_STEP: RowStep = {
    text: 'scripts/aio-skiller.ts magic teleport ardougne 14 200 MEMBERS=1 TELEPORT_TO_LEVEL=99',
    skipAtLevel: { skill: 'Magic', level: 99 }, needsOwnedId: LAW_RUNE, needsOwnedMin: 75,
};
/** Superheat Item for the bars of the nails, with the coal of the Mining Guild from Mining 60. */
const NAIL_CASTS = 'GUILD_COAL=1 STEEL_SUPERHEAT=1';
/** Almera's house, over White Wolf Mountain with Protect from Melee and the six earth runes of the quest. Without the runes the
 *  sweep goes to Betty first, so the walk would be lost. With the Book on baxtorian the quest is past the house. The walk
 *  passes the bank of Catherby. The coins there pay for the next runes after a death in Glarial's tomb. */
export const ALMERA_WALK_STEP: RowStep = {
    text: 'scripts/aio-logistics.ts walk-to 2523 3495 0 --leave=995:20@2809,3440', quest: 'Waterfall Quest', extra: true,
    needsLevel: { skill: 'Prayer', level: 43 }, needsOwnedId: 557, needsOwnedMin: 6, skipIfOwnedIds: [292],
};
/** Roving Elves takes six laws with the cast to its bank. From four laws on it casts Camelot Teleport for the rest, about 50 ticks more in all.
 *  A visit to the store takes about 310 ticks, and each way out of Tirannwn on foot about 250 more than a cast. */
const ROVING_RUNES_STEP: RowStep = {
    text: guildRunes(`ALCH=1 KEEP_COINS=${LATE_QUEST_COINS} `, 10, { 555: 6 }), quest: 'Roving Elves',
    needsLevel: GUILD_DOOR, extra: true, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: 4,
};
/** The goods that Eblis and Malak ask for in Desert Treasure, which no shop sells. Charcoal, spice, garlic and the spiked boots lie beside
 *  the way of the script. A started quest skips these steps: its goods are then in the bank, in the pack or with Eblis. */
export const TREASURE_QUEST = 'Desert Treasure';
/** The coins that stay for the passes, the axe, the cake and the spice. */
const TREASURE_COINS = 1_500;
/** The goods steps and the quest cast up to 30 (extra:treasure-row), and the way out of a lost fight is a teleport. */
const TREASURE_LAWS = 32, TREASURE_MIN_LAWS = 26;
/** The blasts that last for the guardians and the trolls, and the bolts for all of them when the store has no death rune (treasure.ts boltsFor). */
const TREASURE_BLASTS = 170, TREASURE_BOLTS = 280;
const TREASURE_KIT: readonly RowStep[] = [
    // Fire Blast and Water Blast for the guardians (treasure.ts runesFor), Fire Bolt for the cold and the blood rune for Eblis.
    { text: guildRunes(`ALCH=1 NEED_ALL=1 LAW_SPARE=${TREASURE_LAWS} KEEP_COINS=${TREASURE_COINS} `, TREASURE_LAWS, { 554: 60, 555: 100, 556: 900, 557: 20, 560: 185, 562: 30, 565: 1 }), needsLevel: GUILD_DOOR, skipIfOwnedIds: [560], skipIfOwnedMin: TREASURE_BLASTS, ownCoins: 18_700 },
    // The shelf of death runes was empty on more than half of the live looks (live-shelves.json), and the one of chaos runes on less than a third.
    { text: guildRunes(`ALCH=1 NEED_ALL=1 KEEP_COINS=${TREASURE_COINS} `, 0, { 562: TREASURE_BOLTS }), needsLevel: GUILD_DOOR, skipIfOwnedIds: [560], skipIfOwnedMin: TREASURE_BLASTS, ownCoins: 14_000 },
    // Other players empty the law shelf of the store. The way out of the ice and of a lost fight is a teleport, so the laws that it lacks come from the altar.
    { text: `scripts/route/rc-body-loop.ts -- LAW_STOCK=${TREASURE_LAWS} CAP=6000`, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: TREASURE_MIN_LAWS, needsLevel: { skill: 'Runecraft', level: 54 } },
    // The grove step chops with what the bank holds, and the slayer sale can leave no axe there.
    { text: 'scripts/aio-market.ts shop-buy bob 600 ITEMS=^Steel.axe$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 BANK_PACK=1 BANK_AT=0 FLOAT=400 COIN_RESERVE=0 MAX_SPEND=400', skipIfOwnedIds: [1359, 1357, 1355, 1361, 1353, MAGIC_LOGS] },
    { text: 'scripts/aio-skiller.ts woodcutting yews 3000 12 TREE=magic WOOD_GROVE=seers-magic WC_BURY=0 MAX_TRIPS=1', skipIfOwnedIds: [MAGIC_LOGS], skipIfOwnedMin: 12, needsAll: true },
    { text: 'scripts/route/morytania-prep.ts meals 20', skipIfOwnedIds: [...PLAIN_FOOD], skipIfOwnedMin: 14 },
    { text: 'scripts/route/steel-nails.ts 12 -- BARS_ONLY=1', skipIfOwnedIds: [2353], skipIfOwnedMin: 6, needsAll: true },
    // Dunstan puts an iron bar on the climbing boots, and no shop sells one.
    { text: IRON_BAR_STEP, skipIfOwnedIds: [2351, 3107] },
    // Six glass and no product: with a target level the worker ends at once on an account that has the level.
    { text: 'scripts/aio-skiller.ts crafting glass ENTRANA=1 MEMBERS=1 MAX_MAKE=0 CAP=4000 KEEP_MOLTEN_GLASS=6', skipIfOwnedIds: [1775], skipIfOwnedMin: 6, needsAll: true },
    { text: 'scripts/route/morytania-prep.ts silver-bar', skipIfOwnedIds: [2355] },
];
export const TREASURE_GOODS: readonly RowStep[] = TREASURE_KIT.map(step => ({ ...step, quest: TREASURE_QUEST, skipIfStarted: TREASURE_QUEST }));
/** What a late quest takes from the stock: law runes, coins, other runes and the hitpoints of meals that its fights can take. */
interface LateStock { laws: number; coins: number; heal: number; runes?: Readonly<Record<number, number>> }
/** Casts that the router of a walk or a second try can take. */
const LATE_SPARE_LAWS = 4;
/** The laws and the runes of a visit from a full shelf cost about 2,000 coins. A dearer shelf fails the step, which names the coins. */
const LATE_RUNE_COINS = 3_000;
const CAKE_ID = 1891, CAKE_HEAL = 12, LUMBRIDGE_CAST = '563:2,556:6,557:2';
/**
 * One stock for all late quests, in front of the first (cut `late-stock`). A run ends its last board with no law rune, 1,536 to 3,676
 * coins and what is left of its food (hosted probe 52661805609). No board is open, so the knights cost no score. Meals come back
 * uneaten from most fights, so the stock holds those of the hardest fight and of one more. A start inside a quest makes no trip.
 */
function lateStockSteps(quests: readonly { steps: readonly RowStep[]; stock: LateStock }[], from: { lundail: boolean; batch: boolean }): RowStep[] {
    const first = quests[0]!.steps.at(-1)!.quest!, sum = (of: (s: LateStock) => number) => quests.reduce((n, q) => n + of(q.stock), 0);
    const runes: Record<number, number> = {};
    for (const q of quests) for (const [id, n] of Object.entries(q.stock.runes ?? {})) runes[Number(id)] = (runes[Number(id)] ?? 0) + n;
    const coins = sum(s => s.coins), laws = sum(s => s.laws) + LATE_SPARE_LAWS, heals = quests.map(q => q.stock.heal).sort((a, b) => b - a);
    const cakes = Math.ceil(((heals[0] ?? 0) + (heals[1] ?? 0)) / CAKE_HEAL);
    const once = { quest: first, skipIfStarted: first, extra: true } as const;
    // The Law altar takes no coins. Below this count one load of 25 gives all laws and one spare.
    const batchLaws = laws - 2 * LATE_SPARE_LAWS;
    const [steal, enough] = from.batch ? [coins, coins] : [coins + LATE_RUNE_COINS - 1_500, coins + LATE_RUNE_COINS];
    return [
        { text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=${steal} TICKS=2000`, ...once, skipIfCoins: enough, fundsRest: true },
        ...(cakes ? [{ text: `scripts/route/stall-cakes.ts ${cakes} BANK_PACK=1`, ...once, skipIfOwnedIds: [CAKE_ID, ...DRAGON_STALL_SKIP_FISH], skipIfOwnedMin: cakes }] : []),
        // The essence wizard of Yanille is about 60 ticks from the knights. The batch banks the whole pack and ends in Falador.
        ...(from.batch ? [{ text: `scripts/route/rc-body-loop.ts -- LAW_STOCK=${batchLaws} CAP=6000`, ...once, needsLevel: { skill: 'Runecraft', level: 54 }, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: batchLaws }] : []),
        // With the cut `lundail-stock` Lundail first, by the lever beside the knights: 28 laws cost 1,563 coins on his full shelf of 250, the median of 88 live looks.
        // The Guild had no law on 54 of 134 looks, and below about 700 laws it asks 240 coins each. It sells what Lundail lacks.
        // The pack keeps the runes of the teleport to Lumbridge, on the way to the desert.
        ...(from.lundail ? [{ text: `scripts/route/lundail-laws.ts ${laws} RUNES_HELD=${runeArg(runes)} PACK_KEEP=${LUMBRIDGE_CAST}`, ...once }] : []),
        { text: `${guildRunes(`ALCH=1 NEED_ALL=1 LAW_SPARE=${LATE_SPARE_LAWS} KEEP_COINS=${coins} `, laws, runes)} CARRY=${LUMBRIDGE_CAST}`, ...once, needsLevel: GUILD_DOOR, skipIfOwnedIds: [LAW_RUNE], skipIfOwnedMin: laws - LATE_SPARE_LAWS },
    ];
}
/** The pickaxe, the knife and the log of the 3-tick swing, and the runes of six steel bars and an adamant bar. */
const GNOME_KIT = 'QUEST_SWEEP_NEXT_KIT=1275|1271|1273|1269|1267|1265:1,946:1,1511:1,561:7,554:28';
/** The first two quests of an account for one board: the coins of the men and of Betty pay for the runes of Waterfall Quest. */
const PAID_START: Readonly<Record<string, (spec: StepRow) => StepRow>> = {
    'restless-ghost': spec => ({ ...spec, steps: [
        { text: 'scripts/aio-skiller.ts thieving pickpocket-at-site man 6 30 840 MEMBERS=1 WALK=1 HP_FLOOR=3 EAT_AT=3 REST=1', skipAtLevel: { skill: 'Thieving', level: 5 } },
        { text: 'scripts/generated/quest-priest.ts', quest: 'The Restless Ghost' },
    ] }),
    waterfall: spec => ({ ...spec, steps: [
        { text: 'scripts/route/sell-goods.ts betty', quest: 'Waterfall Quest', skipIfOwnedIds: [557], skipIfOwnedMin: 6 },
        strictSweep('waterfall', 'Waterfall Quest'),
    ] }),
};
/** The six logs of Tree Gnome Village, the pack of the next rows, and the stop for the kit of Waterfall Quest. */
const FIRST_LOGS_KIT = 'FM_UNLOCK_SPARE_LOGS=6 FM_UNLOCK_KEEP=946,1265,1511,555,556,557,995,2309,1277 FM_UNLOCK_WATERFALL=1';
/** The Attack XP before the reward of Fight Arena (304,375) that makes level 99 with it. */
export const ARENA_LAST_XP = xpForLevel(99) - 304_375;

/**
 * The rows of an order that trains one melee skill on the rock crabs. `crabs`: the words of scripts/iron-crabs.ts. `quick`: a full pack of
 * kebabs, no stop at the Draynor bank, whole talks in one input for Ned and the two boats, and the quiet way through the falls hall.
 */
const crabBoard = (crabs: string, skill: 'Defence' | 'Strength', quick = false): Readonly<Record<string, (spec: StepRow) => StepRow>> => ({
    'restless-ghost': spec => ({ ...spec, steps: [
        // The quest first: he has full hitpoints and the food of the tutorial then. After the thief stage the swamp was closed to
        // him at 9 hitpoints (hosted run 52931134222, seed 12).
        { text: 'scripts/generated/quest-priest.ts', quest: 'The Restless Ghost' },
        { text: `scripts/iron-thief.ts -- BUY=scimitar CAP=2500${quick ? ' MEALS=21' : ''}`, skipIfOwnedIds: [1329] },
    ] }),
    waterfall: spec => {
        const paid = PAID_START.waterfall!(spec);
        return { ...paid, steps: [...paid.steps!.map(step => step.text.endsWith(' betty') ? { ...step, text: `${step.text} rope${quick ? ' quick' : ''}` }
            : quick && step.text.includes(' sweep waterfall') ? { ...step, text: `${step.text} WALK_TALK_PLANS=1 WATERFALL_QUIET=1` } : step),
            // No meals from the stall: with Defence as the trained skill the account never fell below 10 hitpoints in the east half
            // (hosted runs 52928558764 and 52929857929). The bank trip cost 250 to 520 ticks and left the scimitar in the bank.
            { text: `scripts/iron-crabs.ts -- ${crabs}`, trains: { skill, level: 99 } },
        ] };
    },
});
/** What each cut of an order (ironman-schedule.ts ORDER_CUTS) changes in the steps of a row, after the quest moves. */
const CUT_ROWS: Readonly<Record<string, Readonly<Record<string, (spec: StepRow) => StepRow>>>> = {
    'camp-99': {
        // The arrows of the kills to Ranged 99, without those of the bones.
        'ranged-dragons': spec => stepTexts(spec, { [CAMP_ARROW_STEP]: `${CAMP_ARROW_STEP} CAMP_BONES=0`, [PRAYER_DRAGON_STEP]: CAMP_99_STEP }),
    },
    // The camp ends at Ranged 99 and keeps bones for the Ectofuntus, one more for Toban. The Morytania chain
    // worships them before Shades of Mort'ton: both take their kit from the Canifis bank.
    'ecto-bones': {
        'ranged-dragons': spec => ({ ...spec, steps: spec.steps.map(s =>
            s.text.startsWith('scripts/route/ranged-dragons.ts') ? { ...s, text: `${CAMP_99_STEP} KEEP_BONES=${ECTO_BONES_KEPT + 1}` }
                : s.text === CAMP_ARROW_STEP ? { ...s, text: `${CAMP_ARROW_STEP} CAMP_BONES=0` } : s) }),
        regicide: spec => stepSetting(spec, 'regicide-prep.ts', `KEEP_BONES=${ECTO_BONES_KEPT}`),
        'qp-morytania-chain': spec => {
            const priest = spec.steps.findIndex(s => s.text.includes(' sweep priestperil'));
            if (priest < 0) throw new Error('order cut: the Morytania chain has no Priest in Peril');
            return { ...spec, steps: spec.steps.toSpliced(priest + 1, 0, ECTO_STEP) };
        },
    },
    'hunt-arrows': { 'arrows-own': spec => stepReplace(spec, `arrows-own.ts ${ARROWS_OWN_GOAL} `, `arrows-own.ts ${HUNT_PICKUP_ARROWS} `) },
    // Ranged 99 at the baby dragons beside the camp, once it has its bones: Toban's alone, or those of ecto-bones, which stands before this cut.
    'camp-babies': {
        'ranged-dragons': spec => {
            if (spec.steps.some(s => s.text.includes('PRAYER_99_BONES'))) throw new Error('order cut: camp-babies needs camp-99 or ecto-bones before it');
            const kept = spec.steps.some(s => s.text.startsWith('scripts/route/ranged-dragons.ts') && s.text.includes(' KEEP_BONES='));
            const cut = stepSetting(spec, 'scripts/route/ranged-dragons.ts', `${kept ? '' : 'KEEP_BONES=1 '}AFTER_BONES=babies`);
            // A trip that ends hurt and without food teleports to Falador and fails on the walk to the bank: the step starts there, with a meal.
            return { ...cut, steps: cut.steps.map(s => (s.text.startsWith('scripts/route/ranged-dragons.ts') ? { ...s, tries: 2, mustPass: true } : s)) };
        },
    },
    // The bone yard gives the Prayer XP. After a stop in its root hunt, the prep would count the Ranged XP of that hunt and
    // take up to 35 big bones from the giants of Edgeville.
    'bone-yard': { 'qp-frem-ikov-misc': spec => stepSetting(spec, 'frem-ikov-misc-prep.ts ikov', 'IKOV_BIG_BONES=0') },
    // The Lundail trip stands before Imp Catcher, whose Magic 44 then casts the Falador Teleports and the Superheat bars of
    // the Smithing rows. The Knight's Sword takes the raw meats of Druidic Ritual, which stands after it.
    'early-lundail': {
        'sea-slug': spec => stepSetting(spec, ' sweep seaslug', PASSING_STOPS[0]!),
        'lundail-runes': spec => ({ ...spec, steps: spec.steps.map(({ needsLevel: _, ...s }) => ({ ...s, text: lundailBuyText(EARLY_LUNDAIL_BUY), skipIfOwnedMin: EARLY_LUNDAIL_BUY.law })) }),
        'smith-15-unlock': spec => stepSetting(spec, 'smith-unlock.ts', 'UNLOCK_TELEPORT=1 UNLOCK_SUPERHEAT=1 UNLOCK_BUCKET=1 PACK_KEEP=563:6,556:18,554:2,555:5'),
        'knights-sword': spec => stepSetting(stepSetting(spec, ' sweep squire ', PASSING_STOPS[0]!), 'steel-nails.ts', `${NAIL_CASTS} BRONZE_WIRE=4 PACK_KEEP=2132:1,2134:1,2136:1,2138:1,1985:1,1059:1,329|333|1891|1893:4,995:100`),
        'dragon-slayer': spec => stepSetting(spec, 'steel-nails.ts', NAIL_CASTS),
    },
    // A new account that plays for one melee board alone: the scimitar of Zeke from the coins of the warriors, two quests, then the rock
    // crabs. For Defence, Merlin's Crystal and Holy Grail give 382,500 XP in 5,216 ticks (hosted run 52925523528), and the crabs give
    // that in 2,800.
    'defence-board': crabBoard('SKILL=defence CAP=10000', 'Defence'),
    'strength-board': crabBoard('SKILL=strength DEFENCE=25 CAP=7000', 'Strength', true),
    // A new account that plays for Attack 99 alone: four quests, and the fights of the last one bring Attack to the XP that its reward lacks.
    // The order walks to Almera and pays no boat, and the rune sale to Betty pays for its kit, so no man is robbed first (fundsRest).
    // Tree Gnome Village needs six logs, and no fire moves the Attack board, so this row cuts the logs alone. The knife
    // (42 ticks) and the gloves of the ghost row are for later quests.
    'attack-board': {
        'restless-ghost': spec => stepReplace(spec, ' GHOST_ROUTE_KNIFE=1', '', ' GHOST_ROUTE_GLOVES=1', ''),
        waterfall: spec => ({ ...spec, steps: [
            { text: `scripts/route/fm-unlock.ts 1 ${FIRST_LOGS_KIT}`, quest: 'Waterfall Quest', skipIfOwnedIds: [1511], skipIfOwnedMin: 6, fundsRest: true },
            ...spec.steps.map(s => s.text.includes('walk-to 2523 3495') ? { ...s, fundsRest: true as const } : s),
        ] }),
        'fight-arena': spec => stepSetting(spec, ' sweep arena', `ARENA_ATTACK_XP=${ARENA_LAST_XP}`),
    },
    // A new account that plays for Ranged 99 alone. Hazeel Cult pays 2,005 coins and Thieving 5 for the cake
    // stall. The coins buy the arrows that the crabs break, and the starting bow is enough for them.
    'ranged-board': {
        'ranged-dragons': spec => ({ ...spec, stockBank: undefined, steps: [
            // Betty pays the two boats for the runes of the start. The evil side has no fight for the 10 Hitpoints of a new account, and
            // its Thieving XP opens the cake stall.
            { text: 'scripts/route/sell-goods.ts betty', quest: 'Hazeel Cult', skipIfOwnedIds: [557], skipIfOwnedMin: 6, fundsRest: true },
            sweep('hazeelcult', 'Hazeel Cult', ['HAZEEL_SIDE=evil']),
            { text: `scripts/route/stall-cakes.ts ${CRAB_CAKES}`, trains: { skill: 'Ranged', level: 99 }, skipIfOwnedIds: [1891, 1901], skipIfOwnedMin: CRAB_CAKES },
            // The wolf on the road to the crabs is deadly below Hitpoints 43: the cows beside the market give them.
            { text: 'scripts/aio-logistics.ts walk-to 2614 3293 0', trains: { skill: 'Hitpoints', level: 43 }, skipIfOwnedIds: [882], skipIfOwnedMin: COW_ARROWS },
            { ...crabArrows(882, COW_ARROWS, 'aemads-adventuring-supplies'), trains: { skill: 'Hitpoints', level: 43 } },
            { text: 'scripts/iron-ranged-crabs.ts COWS=43 CRABS=0', trains: { skill: 'Hitpoints', level: 43 } },
            // One visit to Hickton with the coins in the pack: the shop buyer goes to the bank after each 50 arrows.
            { text: 'scripts/aio-logistics.ts walk-to 2822 3442 0', trains: { skill: 'Ranged', level: 99 }, skipIfOwnedIds: [882], skipIfOwnedMin: CRAB_BRONZE_ARROWS },
            crabArrows(884, CRAB_IRON_ARROWS), crabArrows(882, CRAB_BRONZE_ARROWS),
            { text: 'scripts/iron-ranged-crabs.ts DEFENCE=30 CAP=12000', trains: { skill: 'Ranged', level: 99 } },
        ], evidence: 'extra:iron-ranged-crabs-full-def30-cows' }),
    },
    // A new account that plays for Prayer 99 alone: four quests, then the bone yard (extra:solo-prayer-yard). The men give
    // Thieving 5 for the cake stall, Betty the coins and the earth runes of Waterfall Quest, and Aemad the coins of Holy Grail.
    // The steel armour cuts the hits of the yard from 261 to about 165, so 15 cakes carry 30 Hitpoints through it.
    'prayer-board': {
        ...PAID_START,
        'merlins-crystal': spec => ({ ...spec, steps: [
            { text: 'scripts/route/sell-goods.ts aemad', quest: "Merlin's Crystal", skipIfOwnedIds: [995], skipIfOwnedMin: 1_000 },
            { text: `scripts/route/stall-cakes.ts ${YARD_CAKES + YARD_SPARE} BANK_PACK=1 KEEP_BREAD=1`, quest: "Merlin's Crystal", skipIfOwnedIds: [1891], skipIfOwnedMin: YARD_CAKES + YARD_SPARE },
            strictSweep('merlin', "Merlin's Crystal"),
        ] }),
        'holy-grail': spec => ({ ...spec, steps: [strictSweep('grail', 'Holy Grail')] }),
        // A death takes the cakes of the pack, and the row then plays again from its first step.
        'pray-finish': spec => ({ ...spec, steps: [
            { text: `scripts/route/stall-cakes.ts ${YARD_CAKES} BANK_PACK=1`, trains: { skill: 'Prayer', level: 99 }, skipIfOwnedIds: [1891, 1901], skipIfOwnedMin: YARD_CAKES_LEAST },
            { text: `scripts/route/bone-yard.ts 99 CAP=26000 FOOD_PACK=${YARD_CAKES} YARD_ARMOUR=1 YARD_ONLY=1`, trains: { skill: 'Prayer', level: 99 } },
        ] }),
    },
    // A new account that plays for Cooking 99 alone. It fishes and cooks at the Lumbridge river with the feathers of its own chickens.
    'cooking-board': {
        'cook-catherby': spec => ({ ...spec, steps: [{ text: 'scripts/ironman-cooking-specialist.ts CAP=9000', trains: { skill: 'Cooking', level: 99 } }], evidence: 'route ironman-plan-stages cook-catherby with the order CookOnly' }),
    },
    // A new account that plays for Fishing 99 alone. The script goes on from what the account holds, so a try after a lost
    // connection repeats no part, and its CAP counts the ticks of all tries.
    'fishing-board': {
        'fish-3t-shilo': spec => ({ ...spec, steps: [{ text: 'scripts/iron-fishing-specialist.ts CAP=4067', trains: { skill: 'Fishing', level: 99 }, tries: 4, mustPass: true }], evidence: 'extra:specialist-iron-fishing' }),
    },
    // A new account that plays for Magic 99 alone. The knights pay for the runes, and the last script goes on from what the
    // account holds. DONE_TICKS is the most that the two steps before it take, so that its CAP covers the whole board.
    'magic-board': {
        'magic-curse-99': spec => ({ ...spec, steps: [
            { text: 'scripts/aio-skiller.ts thieving bootstrap55 TARGET=55 CAP=2500 SELL_KIT=1', trains: { skill: 'Thieving', level: 55 } },
            { text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=${MAGIC_BOARD_COINS} TICKS=4000`, trains: { skill: 'Magic', level: 19 }, skipIfCoins: MAGIC_BOARD_COINS_LEFT, skipIfOwnedIds: [STAFF_OF_EARTH] },
            { text: 'scripts/iron-magic-specialist.ts CAP=14795 DONE_TICKS=4700', trains: { skill: 'Magic', level: 99 }, tries: 4, mustPass: true },
        ], evidence: 'extra:iron-magic-coins, then extra:specialist-iron-magic' }),
    },
    // A new account that plays for Mining 99 alone. The script skips the tutorial itself, so the start stage plays the whole run in one login.
    // The row plays the same script for an account that lost its connection: it goes on from the place and the items of the account.
    'mining-board': {
        [START_ROW]: spec => ({ ...spec, steps: [MINING_BOARD_STEP], evidence: 'extra:iron-mining-solo' }),
        'mine-zoo-iron': ({ checkSaves: _, ...spec }) => ({ ...spec, steps: [MINING_BOARD_STEP], evidence: 'extra:iron-mining-solo' }),
    },
    // An account that plays for Smithing 99 alone: the quests that open One Small Favour, then both of its lamps, in place of the
    // iron. Sheep Shearer and its wool give Crafting 25, Druidic Ritual gives Herblore 28, and the gnome course gives Agility 36.
    // The furnace loop stays behind them for the XP that an account with one Smithing pick in the desert still lacks.
    'smith-lamps': {
        'smith-iron-furnace': spec => ({
            ...spec, fundingBank: 'nearest',
            steps: [
                quester('runemysteries', 'Rune Mysteries Quest'),
                ...(PLAN_ROWS['sheep-shearer'] as StepRow).steps,
                sweep('druid', 'Druidic Ritual'),
                // The course takes a start west of White Wolf Mountain only (agility/entry.ts gnomeEntry).
                { text: 'scripts/aio-logistics.ts walk-to 2461 3382 0', skipAtLevel: AGILITY_36_STEP.trains },
                AGILITY_36_STEP,
                ...(PLAN_ROWS['shilo-village'] as StepRow).steps.filter(s => s !== SHILO_VIAL_STEP),
                { text: FAVOUR_SMITHING_STEP, trains: { skill: 'Smithing', level: 99 }, needsQuests: FAVOUR_QUESTS, tries: 2, mustPass: true, coins: LAMP_COINS },
                ...spec.steps.map(({ trainsOutputs: _, ...step }) => step),
            ],
            evidence: 'extra:smith-lamps-row plays the row from the state of a live account at its furnace, and extra:favour-iron-smith the quest alone',
            checkSaves: smithCheck('smith-iron-furnace', 0, 0),
        }),
    },
    // A new account that plays for Thieving 99 alone. Its pockets pay The Feud, and the blackjack of the quest gives the rest.
    'thieving-board': {
        'thieve-knights': spec => ({ ...spec, steps: [{ text: 'scripts/iron-thief.ts -- CAP=6000', trains: { skill: 'Thieving', level: 99 } }], evidence: 'extra:iron-thief-route' }),
    },
    // The nails and the adamant axe come from the mine under the Grand Tree, where that quest ends, and from the anvil of
    // Varrock on the way to the willows. The Mining Guild trip after The Knight's Sword goes, and the bank stop for the next
    // rows stays. A stop without the runes of the bars makes the guild trip as before. It changes the nail step of `early-lundail`.
    'gnome-mine': {
        'knights-sword': spec => ({ ...spec, steps: spec.steps.map(s => {
            if (!s.text.includes('steel-nails.ts')) return s;
            const keep = / (PACK_KEEP=\S+)/.exec(s.text)?.[1];
            if (!keep) throw new Error('order cut: gnome-mine needs the kit of early-lundail');
            return { text: `scripts/route/gnome-mine.ts kit -- NAILS=12 BRONZE_WIRE=4 ${keep}` };
        }) }),
        'grand-tree': spec => {
            const row = stepSetting(spec, ' sweep grandtree ', GNOME_KIT);
            return { ...row, steps: [...row.steps, { text: 'scripts/route/gnome-mine.ts mine -- NAILS=12' }] };
        },
        'wc-3t-draynor': spec => ({ ...spec, steps: [{ text: 'scripts/route/gnome-mine.ts smith -- NAILS=12 BRONZE_WIRE=4', skipIfOwnedIds: [1355, 1357, 1359], skipIfOwnedMin: 1 }, ...spec.steps] }),
    },
    // The laws come from Tutab, whose shop the zoo walk of Monkey Madness passes: live Haggisnt found 19 of 250 laws at Lundail
    // and walked the legs of six quests. The Runecraft row takes its laws from the same purchase.
    'tutab-laws': {
        'lundail-runes': spec => ({ ...spec, steps: spec.steps.map(s => ({ ...s, text: s.text.replace(/lundail-laws\.ts \d+/, `lundail-laws.ts ${TUTAB_CUT_LUNDAIL_LAWS} LAWS_MIN=${TUTAB_CUT_LAWS_MIN} LAW_FLOOR=${TUTAB_CUT_LAW_FLOOR}`), skipIfOwnedMin: TUTAB_CUT_LAW_FLOOR })) }),
        'monkey-madness': spec => {
            const row = stepSetting(spec, 'aio-quester.ts mm ', `MM_LAWS=${TUTAB_QUEST_LAWS + RUNECRAFT_LAWS}`);
            return { ...row, steps: [MM_LAW_STEP, ...row.steps] };
        },
        'magic-alch-lundail': spec => {
            const row = stepReplace(spec, `lundail-laws.ts ${ALCH_TRIP_LAWS} `, `lundail-laws.ts ${ALCH_TRIP_LAWS + RUNECRAFT_LAWS} `,
                `tutab-runes.ts LAWS=${TUTAB_TRIP_LAWS} `, `tutab-runes.ts LAWS=${TUTAB_TRIP_LAWS + RUNECRAFT_LAWS} `, `ALCH=1 LAWS=${ALCH_TRIP_LAWS} `, `ALCH=1 LAWS=${ALCH_TRIP_LAWS + RUNECRAFT_LAWS} `);
            return { ...row, steps: row.steps.map(s => (s.skipIfOwnedIds?.[0] === LAW_RUNE && s.skipIfOwnedMin !== undefined ? { ...s, skipIfOwnedMin: s.skipIfOwnedMin + RUNECRAFT_LAWS } : s)) };
        },
    },
    // A thin nature shelf ends the alchs of the row early: with 77 natures of 250, Magic closed 58,000 ticks later (hosted run
    // 52670623080, seed 14). No board counts the logged-out ticks.
    // The laws wait in the same cellar: with fewer than the skip count of the Tutab step, the row takes 408 ticks to Tutab and 287 to the
    // Magic Guild (hosted run 52738254054, seed 48). withLawsMin sets the count after the other cuts.
    // The Superheat casts of the Smithing rows take the 21 natures of lundail-runes. With 2 the Smithing unlock went to the furnace: 939
    // ticks against 445 (hosted run 52737741183, seeds 49 and 48).
    'nature-wait': {
        'lundail-runes': spec => stepSetting(spec, 'lundail-laws.ts', `HELD_WAIT=${HELD_NATURE_WAIT_TICKS} THIN_WAIT=${THIN_LAW_WAIT_TICKS}`),
        'magic-alch-lundail': spec => stepSetting(spec, 'lundail-laws.ts', `NATURE_WAIT=${NATURE_WAIT_TICKS}`),
    },
    // The knight farm waits logged out for a thin bakery shelf, up to three looks, before it steals at the stall, and
    // thieve-knights starts at the knights, where knight-coins ends, with no bank trip.
    'knight-food': {
        'knight-coins': spec => stepReplace(spec, ' TICKS=2000"', ` TICKS=2000 KNIGHT_SHOP_WAITS=${KNIGHT_SHOP_WAITS}"`),
        'thieve-knights': spec => stepReplace(spec, ' TICKS=20000"', ` TICKS=20000 KNIGHT_SHOP_WAITS=${KNIGHT_SHOP_WAITS} KNIGHT_BANK_FIRST=0"`),
    },
    // The first rows take the kit of the later ones on their way: the gloves of Witch's House, the logs of the fires, the six
    // earth runes of Waterfall Quest and the arrow shafts of Fletching 10.
    'first-quests-carry': {
        'restless-ghost': spec => stepSetting(spec, 'quest-priest.ts', 'GHOST_ROUTE_GLOVES=1 GHOST_ROUTE_LOGS=1'),
        'fm-30-unlock': spec => stepSetting(spec, 'fm-unlock.ts', FIRST_LOGS_KIT),
        waterfall: spec => ({ ...spec, steps: [ALMERA_WALK_STEP, strictSweep('waterfall', 'Waterfall Quest')] }),
        'knight-coins': spec => stepSetting(spec, 'strict-imp-beads.ts', 'STRICT_IMP_AEMAD=1'),
        'wc-3t-draynor': spec => ({ ...spec, steps: [...spec.steps, { text: 'scripts/route/fletch-unlock.ts 10', skipAtLevel: { skill: 'Fletching', level: 10 } }] }),
    },
    'chompy-late': {
        // Ranged 99 comes before ranged-30-unlock, so no row shoots bronze arrows.
        'qp-free-early': spec => ({ ...spec, steps: spec.steps.filter(s => s !== RANGED_30_ARROW_STEP) }),
        'qp-free-late': lateLaws(10),
        'dwarf-cannon': lateLaws(10, 8),
    },
    // The bank stop of Tribal Totem makes room for the Karamja visit of the next quest, and the prayer comes from the church
    // on the way to the ship: the potion then needs no trip to Ardougne and back.
    // The bar tour passes the swamp of the toad's legs, wherever the order plays Scorpion Catcher.
    'toad-legs-pass': Object.fromEntries(['qp-mid-skilling', 'qp-mid-late'].map(row => [row, (spec: StepRow): StepRow =>
        spec.steps.some(s => s.text.includes(' sweep scorpion')) ? stepSetting(spec, ' sweep scorpion', 'QUEST_TOAD_LEGS=1') : spec])),
    // The scorpion of the monastery stands one tile from the robes, wherever the order plays Scorpion Catcher.
    'monk-robes': Object.fromEntries(['qp-mid-skilling', 'qp-mid-late'].map(row => [row, (spec: StepRow): StepRow =>
        spec.steps.some(s => s.text.includes(' sweep scorpion')) ? stepSetting(spec, ' sweep scorpion', 'QUEST_MONK_ROBES=1') : spec])),
    // The last quests cast about one law in 100 ticks, and the Magic Guild shelf holds none of them while other players buy there.
    'law-batch': { 'qp-early-late': spec => ({ ...spec, steps: [LATE_LAW_STEP, ...spec.steps] }) },
    'karamja-visit': { 'qp-mid-late': spec => stepSetting(spec, ' sweep totem', 'QUEST_KARAMJA_VISIT=1') },
    // The bars and tips that no later row takes stay in the ground.
    'small-reserve': {
        'smith-superheat-shop-99': spec => ({
            ...stepReplace(spec, ` 99 ${SUPERHEAT_RESERVE_BARS} iron `, ` 99 ${QUEST_IRON_BARS} iron `, `IRON_ARROW_TARGET=${IRON_ARROW_GOAL}`, `IRON_ARROW_TARGET=${OWN_ARROW_TIPS}`),
            checkSaves: smithCheck('smith-superheat-shop-99', QUEST_IRON_BARS, OWN_ARROW_TIPS),
        }),
        'smith-iron-furnace': spec => {
            const row = stepReplace(spec, ` 99 ${IRON_KIT_BARS} iron `, ` 99 ${QUEST_IRON_BARS} iron `, `IRON_ARROW_TARGET=${IRON_ARROW_GOAL}`, `IRON_ARROW_TARGET=${OWN_ARROW_TIPS}`);
            const trainsOutputs = [{ ids: [IRON_BAR], min: QUEST_IRON_BARS }, { ids: [IRON_TIPS, IRON_ARROW], min: OWN_ARROW_TIPS }];
            return { ...row, steps: row.steps.map(s => ({ ...s, trainsOutputs })), checkSaves: smithCheck('smith-iron-furnace', QUEST_IRON_BARS, OWN_ARROW_TIPS) };
        },
    },
    // Horror from the Deep and In Search of the Myreque come after Herblore 99, and the steps before them make the steel there.
    // The thread of Creature of Fenkenstrain in the shop visit of qp-free-early. A visit of its own took 69 to 71 ticks.
    'late-supplies': {
        'qp-free-early': spec => {
            // The whole step changes: its skip limit is the same number as the target in its text.
            const today = threadAndDigKitOrder(CURSE_KIT_THREAD + 1).text;
            if (!spec.steps.some(s => s.text === today)) throw Error('late-supplies: qp-free-early has no thread visit');
            return { ...spec, steps: spec.steps.map(s => (s.text === today ? { ...s, ...threadAndDigKitOrder(ALL_THREAD) } : s)) };
        },
    },
    'no-steel-kit': {
        'smith-superheat-shop-99': spec => stepReplace(spec, ` STEEL_KIT=${LATER_STEEL_KIT}`, ''),
    },
    'horror-scorpion-late': {
        // The trip buys no runes for the casts of a quest that waits.
        'magic-alch-lundail': spec => ({ ...spec, steps: spec.steps.map(s => (s === ALCH_GUILD_STEP ? ALCH_GUILD_NO_HORROR
            : { ...s, text: s.text.replace(HORROR_TRIP_SETTING, `RUNES_IF_FUNDED=${runeArg(TELEPORT_TRIP_RUNES)}`) })) }),
        'slayer-99': spec => ({ ...spec, spareAlch: `${spec.spareAlch},557:${SLAYER_ROW_EARTHS}` }),
        'qp-free-late': lateLaws(12),
        'dwarf-cannon': lateLaws(12, 9),
        'qp-mid-late': spec => paysForQuests(lighthouseExit(nailsFirst(spec))),
    },
    // With `horror-scorpion-late` the two quests stand in one row, and no Lundail trip before it buys the runes of the second. The
    // bar tour of the first passes Betty and Gerrant.
    'sarim-shops': { 'qp-mid-late': spec => (spec.steps.some(s => s.text.includes(' sweep horror')) ? stepSetting(spec, ' sweep scorpion', 'QUEST_SARIM_SHOPS=1') : spec) },
    'trials-late': {
        'magic-alch-lundail': spec => stepSetting(spec, 'lundail-laws.ts', 'LAPS_TO_AGILITY=99'),
        'qp-frem-ikov-misc': lighthouseExit,
        'qp-mid-late': paysForQuests,
        // The Trials and the Throne cast from the airs that the Slayer row leaves, and Tai Bwo Wannai Trio needs 24 of them on
        // Karamja, where no shop sells any.
        'slayer-99': spec => ({ ...spec, spareAlch: spec.spareAlch?.replace(`556:${SLAYER_ROW_AIRS}`, `556:${SLAYER_ROW_AIRS + LATE_TRIALS_AIRS}`) }),
        'qp-troll-chain': agilityTo99,
    },
    // The scimitar needs no poison, and an account that already owns the dagger keeps it.
    'slayer-scimitar': {
        'slayer-99': spec => ({ ...spec, steps: spec.steps.flatMap(s => s.text === WEAPON_POISON_STEP.text ? [SLAYER_SCIMITAR_STEP, { ...s, skipIfOwnedIds: [...s.skipIfOwnedIds!, DRAGON_SCIMITAR] }] : [s]) }),
        // The Slayer row buys the scimitar in its first steps, so a poison made here is never used (575 ticks, seeds 12 and 16 of 52685315548).
        'rune-pickaxe': spec => ({ ...spec, steps: spec.steps.filter(s => s.text !== WEAPON_POISON_STEP.text) }),
    },
    // extra:river-order-kit against extra:river-order-plain, and extra:river-stops for a stop at 25, 50 and 75 percent.
    'river-fish': {
        'imp-catcher': spec => ({ ...spec, steps: [RIVER_KIT_STEP, ...spec.steps] }),
        // At Fishing 99 a resumed row still has to finish Cooking.
        // The quests after it eat about 28 fish, and Dragon Slayer steals cakes for 363 to 407 ticks when the bank holds fewer
        // than 22 (DRAGON_STALL_SKIP_MIN). The last load in the pack is about 21, so one more load goes to the bank.
        'fish-3t-shilo': spec => ({ ...spec, steps: [{ text: `${RIVER_FISH} FISH_FOOD_LOADS=1` }] }),
        'slayer-99': spec => ({ ...spec, steps: [SLAYER_MEALS_STEP, ...spec.steps] }),
    },
    'river-reserve': {
        'fish-3t-shilo': spec => stepReplace(spec, 'FISH_FOOD_LOADS=1', 'FISH_FOOD_LOADS=3'),
    },
    // The glass row waits logged out while the seaweed of Entrana grows, with 9 buckets and 18 glass a cycle. It casts no
    // Telekinetic Grab, so it visits no rune shop, and the laws of the Lundail trip cast teleports instead.
    'glass-relog': {
        'craft-flax': spec => ({ ...spec, steps: stepReplace(spec, ' TELEGRAB=1', ' SEAWEED_RELOG=1 SEAWEED_BATCH=18 BUCKETS=9').steps.filter(s => s.trains) }),
        watchtower: spec => ({ ...spec, steps: [...spec.steps, MAGIC_99_STEP] }),
    },
    // One Small Favour ends the Runecraft row: the loop stops at the XP that both lamps leave, with the laws of its own batch
    // for the quest, so an empty rune shop cannot stop it. The last step finishes the level when the quest could not run. A quest
    // that fails stops the row: its points are an output of the row, and the last loop takes the XP of the lamps in 13,000 ticks.
    'favour-runecraft': {
        // The herbs of the guam tea come from druids that the row kills in any case.
        'herb-34-unlock': spec => stepReplace(spec, ' 34 CAP=30000', ` 34 CAP=30000 HERB_RESERVE=${TEA_HERB_RESERVE}`),
        'rc-fire-yanille': spec => {
            const [guild, loop] = spec.steps as [RowStep, RowStep];
            return {
                ...spec,
                steps: [{ ...guild, text: LAMP_GUILD_STEP }, { ...loop, text: `${loop.text.replace(`KEEP_LAWS=${RUNECRAFT_KEEP_LAWS}`, `KEEP_LAWS=${LAMP_KEEP_LAWS}`)} LAMP_XP=${LAMPS_XP}` },
                    { text: FAVOUR_RUNECRAFT_STEP, trains: { skill: 'Runecraft', level: 99 }, needsQuests: FAVOUR_QUESTS, tries: 2, mustPass: true, coins: FAVOUR_COINS }, loop],
                evidence: 'extra:rc-row plays the row from the bank of a whole run, extra:rc-row-no-herbs the row with no herb for the tea, extra:rc-row-low-coins the row that farms the coins of the quest, extra:favour-lights-no-coins the lights with gems that break and no coins, extra:favour-full the quest alone, extra:herb-34-unlock-reserve the herb row that keeps its herbs, and extra:favour-lamps-runecraft both lamps on Runecraft',
            };
        },
        'slayer-99': spec => ({
            ...spec,
            // The quest is done by then, and its script ends at once with no lamp left. It plays a quest and uses a lamp that the
            // Runecraft row went on without.
            steps: spec.steps.map(s => s.text === FAVOUR_STEP_TEXT ? { ...s, tries: 2 } : s),
            evidence: 'extra:slayer-row plays the row from Slayer 1 and the bank of a whole run, extra:slayer-row-lamp-left a lamp that the row before left, and extra:slayer-row-sale-bare the kit of its start',
        }),
    },
    // A string for each willow longbow to Fletching 99: 474 bows, and the 2 strings that fletch-willow leaves.
    // A load of 28 takes 196 ticks at the Gnome Stronghold and 218 at Seers' Village. The worker picks the site by the walk alone,
    // and from the Goblin Village, where the row starts, the two walks cost the same.
    'all-strings': {
        'flax-bowstrings': spec => ({
            ...stepSetting(stepReplace(spec, `PRODUCT_TARGET=${ROW_STRINGS}`, `PRODUCT_TARGET=${ALL_BOW_STRINGS}`), ' crafting bowstrings ', 'SPIN_SITE=gnome'),
            checkSaves: stringCheck(ALL_BOW_STRINGS),
        }),
    },
    // An account for the Runecraft board alone (ORDER_CUTS rune-board). The body talisman opens the
    // batches at the Body altar, and both lamps of One Small Favour give half of the XP. The law talisman of the troll quests would save some ticks, but the Troll General killed
    // seed 9 of hosted run 52920206479 there.
    'rune-board': {
        // Plague City ends beside the knights. One farm pays the rune pickaxe, the rod, the staff and the lamp quest.
        'plague-city': spec => ({ ...spec, steps: [...spec.steps, { text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=${RUNE_BOARD_COINS} TICKS=6000`, skipIfOwnedIds: [1275], skipIfCoins: RUNE_BOARD_COINS }] }),
        // The river lies on the way to Ardougne. Without fish the entry check refused the guards on five of nine seeds of hosted run
        // 52925518334, and the account entered Shilo Village too weak on seeds 7 and 10 of runs 52926370217 and 52926373365.
        'body-talisman': spec => ({ ...spec, steps: [...(PLAN_ROWS['sheep-shearer'] as StepRow).steps, RUNE_RIVER_STEP, ...RUNE_TALISMAN_STEPS, ...RUNE_HITPOINTS_STEPS] }),
        'knights-sword': withoutNailKit, 'grand-tree': withoutNailKit,
        'rune-mysteries': spec => ({ ...spec, steps: spec.steps.filter(s => s.quest === 'Rune Mysteries Quest') }),
        'family-crest': spec => ({ ...spec, steps: [...spec.steps, ...LATE_FREE_QUESTS] }),
        'shilo-village': spec => ({ ...spec, steps: [
            // Two of three accounts without food died in the Shilo Village fight. The guards left one at 17 of 64 Hitpoints with 21 fish in
            // the bank, and the course refused it (seed 18 of hosted run 52929676668).
            { text: 'scripts/eat-to-full.ts AT=58 BANK=1', quest: 'Shilo Village' },
            { ...runeMeals(12), skipIfOwnedIds: [...PLAIN_FOOD], skipIfOwnedMin: 16, quest: 'Shilo Village' },
            { text: 'scripts/aio-logistics.ts walk-to 2461 3382 0', skipAtLevel: AGILITY_60_STEP.trains }, AGILITY_60_STEP,
            // Shilo Village fills the prayer points in Ardougne first: two boats.
            ...stepSetting(spec, ' sweep junglepotion ', 'QUEST_SPARE_COINS=60').steps] }),
        'rc-fire-yanille': spec => ({ ...spec, fundingBank: 'nearest', steps: [
            { text: 'scripts/aio-market.ts ITEMS=^Staff.of.water$ STOCK_TARGET=1 STOP_AT_TARGET=1 MAX_ITEMS=1 MAX_SPEND=2000 FLOAT=2100 COIN_RESERVE=0 BANK_PACK=1 OFFLINE_WAIT_TICKS=1000 -- shop-buy zaff 1500', skipIfOwnedIds: [1383, 1395, 1403] },
            // This order has no visit to Lundail before the row: player killers stand on that way, and other accounts empty his law shelf.
            // Without laws the loop makes batches from the bank, which cost about 5,000 ticks more in all (hosted run 52932027346).
            ...spec.steps.filter(s => !s.text.includes('guild-runes.ts')).map(s => ({ ...s, text: s.text.replace(/KEEP_LAWS=\d+/, `KEEP_LAWS=${FAVOUR_LAWS} BODY_BATCH=1`) })),
        ] }),
    },
    // An account for the Herblore board alone (ORDER_CUTS herb-board). It ends at the wall on the tick of Herblore 99.
    // The quest stops at the purse stage, where the wall opens, so the row does not promise the quest.
    'herb-board': {
        'druidic-ritual': spec => ({ ...spec, steps: [
            { text: 'scripts/route/herb-board.ts meats', quest: 'Druidic Ritual' },
            { text: 'scripts/generated/quest-druid.ts DRUID_CABBAGES=8', quest: 'Druidic Ritual' },
        ] }),
        'herb-druids': spec => ({ ...spec, steps: [
            { text: 'scripts/route/herb-board.ts coast', skipIfQuest: 'Jungle Potion' },
            { text: 'scripts/generated/quest-junglepotion.ts JP_LOW_COMBAT=1 JP_STOP=purse', skipIfQuest: 'Jungle Potion' },
            { text: `${HERB_PURSE_STEP} EXIT=stay`, trains: { skill: 'Herblore', level: 99 } },
        ] }),
    },
    // An account for the Woodcutting board alone (ORDER_CUTS wood-board), from its first login after the tutorial. It banks no logs.
    'wood-board': {
        'wc-3t-draynor': ({ checkSaves: _, ...spec }) => ({ ...spec, steps: [{ text: 'scripts/iron-woodcutting-solo.ts -- CAP=5600', trains: { skill: 'Woodcutting', level: 99 } }] }),
    },
    // An account for the Agility board alone (ORDER_CUTS agility-board): one script from the tutorial to 99, by the Brimhaven arena
    // and the Wilderness course. It goes on after a lost login from the level and the place of the account.
    'agility-board': {
        [START_ROW]: spec => ({ ...spec, steps: [AGILITY_BOARD_STEP], evidence: 'extra:iron-agility-solo' }),
    },
    // An account for the Fletching board alone (ORDER_CUTS fletch-board): one script from the tutorial to 99, on the oaks south of
    // Falador. It goes on after a lost login with the axe, the knife and the bow of its pack.
    'fletch-board': {
        [START_ROW]: spec => ({ ...spec, steps: [FLETCH_BOARD_STEP], evidence: 'extra:iron-fletching-solo' }),
        'fletch-10-unlock': ({ checkSaves: _, ...spec }) => ({ ...spec, steps: [FLETCH_BOARD_STEP], evidence: 'extra:iron-fletching-solo' }),
    },
    // An account for the Crafting board alone (ORDER_CUTS craft-board): one script from the tutorial to 99, by Sheep Shearer and the gem
    // trader of Al Kharid. A helper sells the gems into the shop there. No other order has this cut, and no other row buys goods of a helper.
    'craft-board': {
        [START_ROW]: spec => ({ ...spec, steps: [CRAFT_BOARD_STEP], evidence: 'extra:iron-crafting-gems' }),
        'craft-flax': ({ checkSaves: _, ...spec }) => ({ ...spec, steps: [CRAFT_BOARD_STEP], evidence: 'extra:iron-crafting-gems' }),
    },
    // An account for the Firemaking board alone (ORDER_CUTS fire-board): one script from the tutorial to 99, on the logs that lie on
    // the top floor of Lumbridge castle. It goes on after a lost login from the XP and the place of the account.
    'fire-board': {
        [START_ROW]: spec => ({ ...spec, steps: [FIRE_BOARD_STEP], evidence: 'extra:iron-firemaking-solo' }),
        'fm-30-unlock': ({ checkSaves: _, ...spec }) => ({ ...spec, steps: [FIRE_BOARD_STEP], evidence: 'extra:iron-firemaking-solo' }),
    },
    // An account for the Slayer board alone (ORDER_CUTS slay-board): Lost City opens Chaeldar, whose tasks are the longest.
    'slay-board': {
        'knights-sword': withoutNailKit, 'grand-tree': withoutNailKit,
        'rune-mysteries': spec => ({ ...spec, steps: spec.steps.filter(s => s.quest === 'Rune Mysteries Quest') }),
        'family-crest': spec => ({ ...spec, steps: [...spec.steps, ...LATE_FREE_QUESTS] }),
        // The coin farm of the row ends beside the baker's stall. The river trip for the meals took 1,089 to 1,323 ticks
        // and failed in one of three plays, so the Slayer worker buys its fish at Alfonse's (buySlayerMeals).
        'slayer-99': spec => ({ ...spec, steps: [SLAY_CAKES_STEP, strictSweep('zanaris', 'Lost City'), ...spec.steps.filter(s => s.text !== SLAYER_MEALS_STEP.text)] }),
    },
    // The second Smithing pick of The Tourist Trap spares 124 bars and 25 platebodies of the Superheat row. The Grand Tree
    // trains the Agility 25 that it needs, and laps of the Wilderness course on the way from Lundail give the rest of the pick.
    'two-smithing-picks': {
        'tourist-trap': spec => stepReplace(spec, 'TOURIST_TRAP_PICKS=agility,smithing', 'TOURIST_TRAP_PICKS=smithing,smithing'),
        'grand-tree': spec => { const row = stepSetting(spec, ' sweep grandtree ', 'GT_COURSE=1'); return { ...row, steps: [AGILITY_25_STEP, ...row.steps] }; },
        'magic-alch-lundail': spec => stepSetting(spec, 'lundail-laws.ts', 'LAPS_TO_AGILITY=99'),
        'qp-troll-chain': agilityTo99,
    },
    // Cook's Assistant runs after Family Crest (6 open boards instead of 22); Gerrant's raw sardines lift Cooking 1 -> 15
    // during river-fish. Uses sweep cook because cook-job refuses travel/banking from Varrock.
    'cook-late': {
        'imp-catcher': spec => ({
            ...spec,
            steps: spec.steps.map(s => (s.text.includes('FISH_KIT_ONLY=') ? { ...s, needsCoins: (s.needsCoins ?? 0) + 250 } : s)),
        }),
        'cooks-assistant': () => ({
            steps: [sweep('cook', "Cook's Assistant")],
            evidence: 'extra:cook-late-sweep (sweep cook from Varrock East bank with banked empty bucket and teleports)',
        }),
    },
    // Scorpion Catcher can end poisoned with no dose and no meal left, and Horror from the Deep has a fight with no way out.
    'horror-meals': {
        'qp-mid-late': spec => {
            const at = spec.steps.findIndex(s => s.text.includes(' sweep horror'));
            return at < 0 ? spec : { ...spec, steps: spec.steps.toSpliced(at, 0, { text: 'scripts/route/stall-cakes.ts 6 hurt', quest: 'Horror from the Deep' }) };
        },
    },
    // The four quests of the row cost 100 to 160 hitpoints. The river step looks at the meals too, so no trout count skips it.
    'troll-meals': {
        'qp-troll-chain': spec => ({ ...spec, steps: spec.steps.map(s => {
            if (s.text !== 'scripts/route/river-trout.ts 10') return s;
            const { skipIfOwnedIds: _ids, skipIfOwnedMin: _min, ...step } = s;
            return { ...step, text: 'scripts/route/river-trout.ts 10 10' };
        }) }),
    },
};

const GHOSTS_AHOY = 'Ghosts Ahoy';
/** The first talks of Ghosts Ahoy draw the colours of the flag. */
const AHOY_TALKS_STEP: RowStep = { text: 'scripts/generated/quest-ahoy.ts AHOY_PART=talks', quest: GHOSTS_AHOY, skipIfStarted: GHOSTS_AHOY, extra: true };
/** The coins of The Feud at its start: the camels, the drinks, the small coins of the way and the disguise of Ali Morrisane (feudNeeds). */
const FEUD_COINS = 600;
/** The steps of each late quest (ironman-schedule.ts LATE_QUESTS). They end the row lateQuestRow in the order of the cuts. */
export const LATE_QUEST_STEPS: Readonly<Record<string, { steps: readonly RowStep[]; stock: LateStock; evidence: string }>> = {
    'roving-elves': {
        steps: [ROVING_RUNES_STEP, quester('roving', 'Roving Elves')],
        // Two Ardougne Teleports and the way out (rovingRunes), a rope, and the guardian (FIGHT_HEAL).
        stock: { laws: 6, coins: 50, heal: 130, runes: { 555: 6, 556: 13, 557: 1 } },
        evidence: 'Roving Elves: extra:roving-full from Varrock with the goods of a late account, extra:roving-early from the end of Regicide, and extra:roving-resume-3, extra:roving-resume-tomb, extra:roving-resume-ledge, extra:roving-resume-5 and extra:roving-resume-gift from a stop inside it. extra:roving-few-laws comes from Uzer with three law runes in the bank, extra:roving-no-laws walks out of Tirannwn without one, and extra:roving-lost-pebble goes to Golrie',
    },
    // The amulet of ghostspeak is on after Creature of Fenkenstrain, and the tokens of ecto-bones pay the tolls. The first talks draw
    // the colours of the flag, so the sweep after them fetches only the dyes that it takes. It ends outside Port Phasmatys.
    'ghosts-ahoy': {
        steps: [AHOY_TALKS_STEP, strictSweep('ahoy', GHOSTS_AHOY)],
        // Varrock Teleport after the first talks and Camelot Teleport at the end. The kit, and 25 coins for each Rune-Draw game.
        stock: { laws: 2, coins: 1_200, heal: 40, runes: { 554: 1, 556: 8 } },
        evidence: 'Ghosts Ahoy: extra:ahoy-gather from the castle of Fenkenstrain with the goods of a late account, extra:ahoy-full with the kit in the bank, extra:ahoy-far from Varrock, extra:ahoy-no-bones there without bones or tokens, extra:ahoy-weak and extra:ahoy-wreck-weak with half of the hitpoints, and extra:ahoy-wreck, extra:ahoy-island and extra:ahoy-petition, extra:ahoy-key from a stop inside it',
    },
    // Ghosts Ahoy ends with a Camelot Teleport beside the bank of Seers' Village, where this sweep starts.
    'mountain-daughter': {
        // Without QUEST_SWEEP_STRICT_SOURCES: the spawns of a rope and an axe cost about 240 ticks more than the shelf of Aemad.
        steps: [noTollSweep('mdaughter', 'Mountain Daughter', STRICT_SWEEP_ENV.slice(0, 1))],
        // Three Camelot Teleports. A rope and an axe.
        stock: { laws: 3, coins: 400, heal: 0, runes: { 556: 15 } },
        evidence: 'Mountain Daughter: extra:mdaughter-full with the kit in the bank, extra:mdaughter-gather without it, extra:mdaughter-after-ahoy behind Ghosts Ahoy, extra:mdaughter-crowded with the leftovers of the quests before it in the pack, extra:mdaughter-weak and extra:mdaughter-cave-weak with half of the hitpoints, and extra:mdaughter-rock, extra:mdaughter-cave and extra:mdaughter-grave from a stop inside it',
    },
    // The Feud ends beside Ali Morrisane, where The Golem buys its papyrus.
    // The camels, the drinks and the small coins (feudNeeds). Two Lumbridge Teleports.
    'the-feud': { steps: [quester('feud', 'The Feud')], stock: { laws: 2, coins: FEUD_COINS, heal: 40, runes: { 556: 6, 557: 2 } }, evidence: 'The Feud: extra:feud-full, extra:feud-full-pack and extra:feud-weak, and extra:feud-resume-join, extra:feud-resume-bare, extra:feud-resume-lost and extra:feud-resume-fight from a stop inside it' },
    // Dondakan's last word is followed by Camelot Teleport, one cast from the bank of Roving Elves.
    'between-a-rock': {
        steps: [quester('dwarfrock', 'Between a Rock...')],
        // Three Falador and five Camelot Teleports (rockCasts). An adamant pickaxe at Nurmof, the ferries and the ammo mould.
        stock: { laws: 8, coins: 4_000, heal: 90, runes: { 555: 3, 556: 34 } },
        evidence: 'Between a Rock: extra:dwarfrock-full from Varrock with the goods of a late account, and extra:dwarfrock-resume-pages, extra:dwarfrock-resume-told, extra:dwarfrock-resume-parts, extra:dwarfrock-resume-inside and extra:dwarfrock-resume-lost from a stop inside it. extra:dwarfrock-no-laws and extra:dwarfrock-resume-no-laws have no law rune and few coins',
    },
    // Two Lumbridge Teleports and one to Varrock. Papyrus, jugs of water and two passes.
    'the-golem': { steps: [quester('golem', 'The Golem')], stock: { laws: 3, coins: 200, heal: 0, runes: { 554: 1, 556: 9, 557: 2 } }, evidence: 'The Golem: extra:golem-full, and extra:golem-resume-elissa, extra:golem-resume-turn and extra:golem-resume-lost from a stop inside it' },
    'desert-treasure': { steps: [...TREASURE_GOODS, quester('treasure', TREASURE_QUEST)], stock: { laws: 0, coins: 0, heal: 0 }, evidence: 'Desert Treasure: extra:treasure-row from the goods of a real account, extra:treasure-live with the goods in the bank, extra:treasure-smoke, extra:treasure-ice, extra:treasure-blood, extra:treasure-shadow and extra:treasure-pyramid for each part, extra:treasure-hungry without a meal in the bank, extra:treasure-bolts without a death rune, extra:treasure-banked-cross after a meal trip that banked the pack, and extra:treasure-resume-9 and extra:treasure-resume-11 from a stop inside it' },
};

/** `spec` with the step texts of `texts` replaced. Each one must be a step of the row. */
function stepTexts(spec: StepRow, texts: Readonly<Record<string, string>>): StepRow {
    for (const text of Object.keys(texts)) if (!spec.steps.some(s => s.text === text)) throw new Error(`order cut: no step ${text}`);
    return { ...spec, steps: spec.steps.map(s => (texts[s.text] === undefined ? s : { ...s, text: texts[s.text]! })) };
}

/** `spec` with each `from` of the pairs replaced by its `to`. Each `from` must stand in one step of the row. */
function stepReplace(spec: StepRow, ...pairs: string[]): StepRow {
    let steps = spec.steps;
    for (let i = 0; i < pairs.length; i += 2) {
        const [from, to] = [pairs[i]!, pairs[i + 1]!];
        if (steps.filter(s => s.text.includes(from)).length !== 1) throw new Error(`order cut: ${from.trim()} is not in one step`);
        steps = steps.map(s => ({ ...s, text: s.text.replace(from, () => to) }));
    }
    return { ...spec, steps };
}

/** `spec` with `setting` at the end of each step of `script`. The row must have one. */
function stepSetting(spec: StepRow, script: string, setting: string): StepRow {
    if (!spec.steps.some(s => s.text.includes(script))) throw new Error(`order cut: no step of ${script}`);
    return { ...spec, steps: spec.steps.map(s => (s.text.includes(script) && !s.text.includes(setting) ? { ...s, text: `${s.text} ${setting}` } : s)) };
}

/** The Lundail trip leaves with the laws that skip the Tutab trip. */
function withLawsMin(spec: StepRow): StepRow {
    const min = spec.steps.find(s => s.text.startsWith('scripts/route/tutab-runes.ts'))?.skipIfOwnedMin;
    return min === undefined ? spec : stepSetting(spec, 'lundail-laws.ts', `LAWS_MIN=${min}`);
}

/** The quests that the cuts of an order move past Legends' Quest. The rows before it wait for a level 99, so the XP of these comes too late to count. */
export function lateQuests(order: readonly string[], cuts: readonly string[]): string[] {
    const legends = order.indexOf('legends-quest'), tables = questMoves(order);
    return questMoves(order, cuts).filter(m => !tables.some(t => t.quest === m.quest && t.to === m.to) && order.indexOf(m.from) < legends && order.indexOf(m.to) > legends).map(m => m.quest);
}

/** Do the late quests (questsLate) come before Runecraft? No row before them then brings their runes and bones. */
const questsBeforeRunecraft = (order: readonly string[]): boolean => questsLate(order) && order.indexOf('qp-free-late') < order.indexOf('rc-fire-yanille');

/** The quest that a step plays and that can go on from its journal (questResumable): a sweep, a cook-job or a quest script of its own. */
export function resumableQuestOf(text: string): string | undefined {
    const slug = /^scripts\/(?:aio-quester\.ts (?:sweep |cook-job )?|generated\/quest-)([a-z0-9]+)(?:\.ts)?(?=\s|$)/.exec(text)?.[1];
    return slug && questResumable(slug) ? slug : undefined;
}

/** Cut quest-again: a quest that stops (a death, low hitpoints) runs once more and goes on from the journal stage
 *  (resumableQuestOf). A row with a partner keeps one try, because the partner is staged for one meeting. A Lundail trip has
 *  three tries: a death there costs the coins of the trip, and without the trip the later rows buy at the Guild and train
 *  Magic by Curse. The Mort'ton supply plays twice: its druids can drop no tarromin in the 1,800 ticks of one try. */
const questsAgain = (spec: StepRow): StepRow => spec.needsAlt ? spec : {
    ...spec, steps: spec.steps.map(s => s.text.startsWith('scripts/route/lundail-laws.ts ') ? { ...s, tries: 3 }
        : resumableQuestOf(s.text) || /^scripts\/route\/morytania-prep\.ts(?: mortton)?$/.test(s.text) ? { ...s, tries: 2, mustPass: true } : s),
};
const lastRows = new Map<string, string | undefined>();
/** lateQuestRow of `order` with the moves of its `cuts`. */
function lastRowOf(order: readonly string[], cuts: readonly string[]): string | undefined {
    const own = cuts.filter(cut => !Object.hasOwn(LATE_QUEST_STEPS, cut)), key = JSON.stringify([order, own]);
    if (!lastRows.has(key)) lastRows.set(key, lateQuestRow(order, withQuestMoves(order, loadIronmanActivities(), own)));
    return lastRows.get(key);
}

/** The spec of `row` in `order`, with each moved quest (questMoves) in the row that plays it and the changes of its `cuts`. */
export function planRowSpec(row: string, order: readonly string[], cuts: readonly string[] = []): RowSpec | undefined {
    let spec = movedRowSpec(row, order, cuts);
    if (!spec || !('steps' in spec)) return spec;
    const questsFirst = questsBeforeRunecraft(order);
    if (questsFirst) {
        // Each tick of Demon Slayer costs four boards here, so its bones come from the yard of the row that buries them.
        if (row === 'pray-finish') spec = stepTexts(spec, { [BONE_YARD_STEP]: `${BONE_YARD_STEP} KEEP_BONES=${DEMON_BONES}` });
        // The quests end with the staff of fire in the hand, and the fighter changes only an empty hand: 28 ticks a guard, 20 with the
        // scimitar of the bank.
        if (row === 'body-talisman') spec = stepSetting(spec, 'aio-fighter.ts', 'RECONCILE_LOADOUT=1');
    }
    spec = cuts.reduce((s, cut) => CUT_ROWS[cut]?.[row]?.(s) ?? s, spec);
    // Others buy at Lundail too: two of seven runs left him with 62 and 96 airs, and then walked the way of each later teleport.
    if (row === 'imp-catcher' && cuts.includes('early-lundail') && order.slice(0, order.indexOf(row)).includes('lundail-runes'))
        spec = { ...spec, steps: spec.steps.map(s => (s.text.includes(' FISH_KIT_ONLY=') ? { ...s, runesNeeded: earlyRunesNeeded(order) } : s)) };
    if (row === 'imp-catcher' && order[order.indexOf(row) - 1] === 'lundail-runes' && order.slice(0, order.indexOf(row)).includes('thieve-knights') && cuts.includes('tutab-laws') && order.indexOf('monkey-madness') > order.indexOf(row))
        spec = { ...spec, steps: spec.steps.map((s, i) => (i ? s : { ...s, coinsAhead: EARLY_ROW_COINS })) };
    if (cuts.includes('quest-herbs') && spec.steps.some(s => HERB_HUNTS.test(s.text))) {
        const herbs = laterQuestHerbs(row, order, cuts);
        if (herbs) spec = { ...spec, steps: spec.steps.map(s => (HERB_HUNTS.test(s.text) ? { ...s, text: `${s.text} HERB_RESERVE=${herbs}` } : s)) };
    }
    const ends = cuts.filter(cut => Object.hasOwn(LATE_QUEST_STEPS, cut)).map(cut => LATE_QUEST_STEPS[cut]!);
    if (ends.length && row === lastRowOf(order, cuts)) {
        // A stop in a late quest starts the row again. A step without an end of its own would then bank the pack of that quest.
        const own = [...new Set(spec.steps.flatMap(step => step.quest ?? []))];
        const steps = spec.steps.map(step => (own.length && !step.quest && !step.trains && !step.skipAtLevel ? { ...step, skipIfQuestsDone: own } : step));
        // With the shared stock no quest visits the Guild for itself, but one with a farm of its own (ownCoins) buys its runes right before it.
        const late = cuts.includes('late-stock')
            ? [...lateStockSteps(ends, { lundail: cuts.includes('lundail-stock'), batch: cuts.includes('law-batch') }), ...ends.flatMap(q => q.steps.filter(step => step.ownCoins || !step.text.startsWith('scripts/route/guild-runes.ts ')))]
            : ends.flatMap(q => q.steps);
        spec = { ...spec, steps: [...steps, ...late], evidence: [spec.evidence, ...ends.map(q => q.evidence)].join('; ') };
    }
    if (cuts.includes('feud-coins')) spec = { ...spec, steps: spec.steps.map(step => (step.quest === 'The Feud' ? { ...step, ownCoins: FEUD_COINS } : step)) };
    if (cuts.includes('quest-again')) spec = questsAgain(spec);
    // Take the sword on the first pass through Al Kharid when the course opens the tree before the desert.
    if (cuts.includes('two-smithing-picks') && order.includes('grand-tree') && order.indexOf('grand-tree') < order.indexOf('tourist-trap')) {
        if (row === 'tourist-trap') spec = { ...spec, steps: spec.steps.filter(step => step.text !== FIRE_MELEE_WEAPON_STEP.text) };
        if (row === 'grand-tree') {
            if (order[order.indexOf(row) + 1] !== 'monkey-madness') spec = stepReplace(spec, ' QUEST_CHAIN_NEXT=mm', '');
            spec = { ...spec, steps: spec.steps.flatMap(step => step.text.includes(' sweep grandtree ') ? [FIRE_MELEE_WEAPON_STEP, step] : [step]) };
        }
    }
    if (cuts.includes('steel-scimitar')) spec = { ...spec, steps: spec.steps.map(step => (step.text === FIRE_MELEE_WEAPON_STEP.text ? SECOND_MELEE_WEAPON_STEP : step)) };
    // When Superheat and all three Magic rewards precede Lundail, the trip must finish Magic.
    if ((row === 'arrows-own' || row === 'ranged-dragons') && spec.steps.some(s => s.text.includes('arrows-own.ts'))) {
        const beforeAlch = order.slice(0, Math.max(0, order.indexOf('magic-alch-lundail')));
        if ([row, 'smith-superheat-shop-99', 'qp-frem-ikov-misc', 'witchs-potion', 'watchtower'].every(id => beforeAlch.includes(id))) {
            const late = lateQuests(order, cuts);
            // Without the Ranged XP of Horror and Chompy the camp spent 800 arrows
            // before reaching 99 (hosted 52066205061). Fund the whole bow hunt and camp.
            if (row === 'arrows-own' && late.includes('Horror from the Deep')) {
                spec = stepReplace(spec, `ARROWS_NEED=${IRON_ARROW_NEED}`, `ARROWS_NEED=${ARROWS_OWN_GOAL}`);
            }
            const keep = late.length ? `KEEP_ALCH_BOWS=1 ${JSON.stringify(`LATE_QUESTS=${late.join(',')}`)}` : 'KEEP_ALCH_BOWS=1';
            spec = stepSetting(spec, 'arrows-own.ts', keep);
            if (spec.steps.some(s => s.text.includes('ranged-dragons.ts'))) spec = stepSetting(spec, 'ranged-dragons.ts', keep);
        }
    }
    // In a saved order Superheat can sit after both the furnace and every customer of its stock.
    // At 99 the worker skips all three steps. Prove that the skip preserved the remaining stock.
    if (row === 'smith-superheat-shop-99' && spec.checkSaves) {
        const before = order.slice(0, order.indexOf(row));
        const spent = ['smith-iron-furnace', 'arrows-own', 'qp-frem-ikov-misc', 'magic-curse-99', 'qp-troll-chain'];
        if (order.includes(row) && spent.every(id => before.includes(id))
            && order.slice(order.indexOf(row) + 1).every(id => id === 'rc-fire-yanille' || id === 'slayer-99')) {
            const production = spec.checkSaves;
            spec = { ...spec, checkSaves(start, end, log) {
                if (start.skills[SMITHING_SKILL]?.level !== 99) return production(start, end, log);
                const bars = bankedCount(start, IRON_BAR);
                smithCheck(row, bars, savedCount(start, IRON_TIPS) + savedCount(start, IRON_ARROW))(start, end);
            } };
        }
    }
    // One visit buys the runes of all nine rows, those of the moved quests too.
    if (row === 'qp-free-late' && questsFirst) spec = { ...spec, steps: [QUESTS_FIRST_RUNE_STEP, ...spec.steps.filter(s => !s.text.startsWith('scripts/route/guild-runes.ts'))] };
    if (cuts.includes('late-casts') && Object.hasOwn(LATE_CASTS, row)) spec = withCasts(spec, LATE_CASTS[row]!);
    if (row === 'slayer-99' && cuts.includes('late-supplies') && spec.spareAlch && order.indexOf(row) < order.indexOf('qp-mid-late')) {
        spec = { ...spec, spareAlch: `${spec.spareAlch},${SLAYER_NAIL_RUNES}` };
    }
    // The quests that cast with LATE_TRIALS_AIRS are over when this row sells.
    if (row === 'slayer-99' && questsFirst) spec = { ...spec, spareAlch: spec.spareAlch?.replace(`556:${SLAYER_ROW_AIRS + LATE_TRIALS_AIRS}`, `556:${SLAYER_ROW_AIRS}`) };
    if (row === 'magic-alch-lundail' && cuts.includes('nature-wait')) spec = withLawsMin(spec);
    const late = row === 'magic-alch-lundail' ? lateQuests(order, cuts) : [];
    return late.length ? stepSetting(spec, 'lundail-laws.ts', JSON.stringify(`LATE_QUESTS=${late.join(',')}`)) : spec;
}

/** The spec of `row` with the quest moves alone: the steps of a moved quest leave `from` and close `to`, or open it (`first`).
 *  The Morytania prep makes the kit of Nature Spirit and the Myreque in the row that plays them. */
function movedRowSpec(row: string, order: readonly string[], cuts: readonly string[]): RowSpec | undefined {
    const listed = PLAN_ROWS[row];
    if (!listed || !('steps' in listed)) return listed;
    const moves = questMoves(order, cuts);
    const spec = !questsLate(order) ? listed
        : row === 'qp-free-late' && order.indexOf('sheep-shearer') > order.indexOf(row) ? { ...listed, steps: lateFreeQuestSteps(listed.steps) }
        : row === 'dwarf-cannon' ? { ...listed, steps: [LATE_QUEST_RUNES_STEP, ...listed.steps.map(s => ({ ...s, text: `${s.text} LEGS_CAST=1` }))] } : listed;
    const gone = new Set(moves.filter(m => m.from === row).map(m => m.quest));
    if (!moves.some(m => m.from === row || m.to === row)) return spec;
    const added = (first: boolean) => moves.filter(m => m.to === row && !!m.first === first).flatMap(m => {
        const from = PLAN_ROWS[m.from]!;
        return 'steps' in from ? from.steps.filter(s => s.quest === m.quest) : [];
    });
    const opening = added(true);
    const prep = opening.some(s => s.quest === 'Nature Spirit') ? [{ text: 'scripts/route/morytania-prep.ts fenk', afterInPlace: true as const }] : [];
    const kept = spec.steps.filter(s => !s.quest || !gone.has(s.quest)).map(s => gone.has('Nature Spirit') && s.text === MORYTANIA_PREP
        ? { ...s, text: `${MORYTANIA_PREP} mortton` }
        // The row leaves Morytania after Mort'ton: the sweep takes the Varrock Teleport runes of the exit step.
        : gone.has('Haunted Mine') && s.quest === 'Shades of Mortton' ? { ...s, text: `${s.text} MORYTANIA_EXIT=1` } : s);
    // The Haunted Mine ends below the ground of Morytania, and the row's own steps start at a shop in Varrock.
    const exit = opening.some(s => s.quest === 'Haunted Mine') ? [{ text: `${MORYTANIA_PREP} exit` }] : [];
    // The boat home lands beside the warhammer shop. The teleport of the quest's end would pass it.
    const closing = added(false).map(s => s.text === 'scripts/aio-quester.ts sweep misc' ? { ...s, text: `${s.text} MISC_EXIT=boat` } : s);
    const warhammer = closing.some(s => s.quest === 'Throne of Miscellania') ? [WARHAMMER_STEP] : [];
    // The coins come before Tribal Totem, on its way out of Ardougne.
    const totem = warhammer.length ? kept.findIndex(s => s.text === 'scripts/aio-quester.ts sweep totem') : -1;
    if (totem >= 0) kept.splice(totem, 0, LATE_COINS_STEP);
    return { ...spec, steps: [...prep, ...opening, ...exit, ...kept, ...closing, ...warhammer] };
}

export interface PlanRowInfo {
    index: number;
    row: string;
    spec: RowSpec;
    /** The planner train target of the row (game skill name), if it has one. */
    train?: { skill: string; level: number };
    /** Coins the planner spends at the start of the row. */
    coinCost: number;
}

let cachedStages: StageDef[] | undefined;
let cachedInfo: Map<string, PlanRowInfo> | undefined;

/**
 * One stage for each planner row, after the start stage. The outputs are what the planner's schedule holds after the
 * row: its cumulative quest points, every skill it has taken to 99, the row's own quests, its train level and the
 * items it makes. Every stage runs plan-row-live.ts through run-module.ts with `--row <id>`.
 */
export function planStages(): readonly StageDef[] {
    checkPlanCache();
    if (cachedStages) return cachedStages;
    const schedule = planSchedule();
    const order = planOrder(), cuts = planCuts();
    const byId = new Map(withQuestMoves(order, practicePlan()?.activities ?? loadIronmanActivities(), cuts).map(a => [a.id, a]));
    const hasFenk = order.includes('qp-fenkenstrain');
    const batchWire = hasFenk && order.indexOf('shilo-village') < order.indexOf('qp-fenkenstrain');
    const stages: StageDef[] = [];
    const info = new Map<string, PlanRowInfo>();
    const add = (index: number, row: string, outputs: StageDef['outputs'], train?: PlanRowInfo['train'], coinCost = 0) => {
        let spec = planRowSpec(row, order, cuts);
        if (!spec) throw new Error(`plan row ${row} has no entry in PLAN_ROWS`);
        // With Lundail later in the order the dungeon has no safe return on foot. Keep wool first for the pack check.
        if (row === 'monkey-madness' && 'steps' in spec && order.indexOf('lundail-runes') > order.indexOf(row) && !cuts.includes('tutab-laws'))
            spec = { ...spec, steps: spec.steps.flatMap(s => s.text.startsWith('scripts/aio-quester.ts mm ') ? [MM_LAW_STEP, s] : [s]) };
        if (hasFenk && 'steps' in spec && ((row === 'qp-morytania-chain' && order.indexOf('qp-morytania-chain') < order.indexOf('qp-fenkenstrain')) || (row === 'shilo-village' && batchWire))) {
            spec = { ...spec, steps: spec.steps.map(step => {
                if (step.text === 'scripts/route/morytania-prep.ts') return { ...step, text: step.text + ' fenk' };
                if (step.text === 'scripts/route/bronze-wire.ts') return { ...step, text: step.text + ' 4', skipIfOwnedMin: 4 };
                return step;
            }) };
        }
        const id = stageIdFor(index, row);
        stages.push({
            id, kind: 'module', script: PLAN_ROW_SCRIPT, args: ['--row', row], outputs,
            ...('steps' in spec && spec.needsAlt ? { needsAlt: true } : {}),
            ...('steps' in spec && spec.needsAlt && spec.altRole ? { altRole: spec.altRole } : {}),
            ...('steps' in spec && spec.needsAlt && spec.altPrep ? { altPrep: spec.altPrep } : {}),
            ...('steps' in spec && spec.needsAlt && spec.altPrep && spec.altPrepEnv ? { altPrepEnv: spec.altPrepEnv } : {}),
        });
        info.set(id, { index, row, spec, ...(train ? { train } : {}), coinCost });
    };
    add(0, START_ROW, { qpAtLeast: 0 });
    let qp = 0;
    const at99 = new Set<string>(), side99 = new Set<string>();
    const placed = new Map(schedule.order.map(step => [step.id, step]));
    order.forEach((id, i) => {
        const step = placed.get(id) ?? (id === 'slayer-99' ? { id, qpGained: 0, skillsCompletedHere: ['slayer'] }
            : id === 'qp-fenkenstrain' ? { id, qpGained: byId.get(id)?.qp ?? 2, skillsCompletedHere: [] } : undefined);
        if (!step) throw Error(`No placement for ${id}`);
        const act = byId.get(step.id);
        qp += step.qpGained;
        const spec = planRowSpec(step.id, order, cuts);
        const train = act?.train ? { skill: gameSkill(act.train.skill), level: act.train.toLevel }
            : id === 'slayer-99' ? { skill: 'Slayer', level: 99 } : undefined;
        for (const s of step.skillsCompletedHere) {
            at99.add(gameSkill(s));
            side99.add(gameSkill(s));
        }
        if (train?.level === 99) side99.delete(train.skill);
        if (i === order.length - 1) side99.clear();
        const quests = spec && 'steps' in spec ? [...new Set(spec.steps.flatMap(s => (s.quest ? [s.quest] : [])))] : [];
        const items = spec && 'steps' in spec ? spec.items ?? [] : [];
        const skipLevels = spec && 'steps' in spec ? spec.steps.map(s => s.skipAtLevel) : [];
        const itemsUnlessLevel = skipLevels.length && skipLevels.every(l => l && l.skill === skipLevels[0]!.skill && l.level === skipLevels[0]!.level)
            ? skipLevels[0] : undefined;
        add(i + 1, step.id, {
            qpAtLeast: qp,
            ...(at99.size ? { skillsAt99: [...at99] } : {}),
            ...(side99.size ? { side99: [...side99] } : {}),
            ...(quests.length ? { questsComplete: quests } : {}),
            ...(train && train.level < 99 ? { levelsAtLeast: { [train.skill]: train.level } } : {}),
            ...(items.length ? { itemsHeld: items, ...(itemsUnlessLevel ? { itemsUnlessLevel } : {}) } : {}),
        }, train, act?.coins?.cost ?? (id === 'qp-fenkenstrain' ? 50 : 0));
    });
    cachedStages = stages;
    cachedInfo = info;
    return stages;
}

/** The row behind a plan stage id. */
export function planRowInfo(stageId: string): PlanRowInfo | undefined {
    planStages();
    return cachedInfo!.get(stageId);
}

/** The job setting with which a person puts steps before one row, once (personSteps). */
export const PERSON_STEPS_ENV = 'PLAN_ROW_FIRST';
export interface PersonSteps { setting: string; stage: string; steps: RowStep[] }
/** The settings of the ore and smelting steps, which no row of an order plays by itself. */
const PERSON_STEP_KEYS = ['ORE_PROFILE', 'ORE_SITE', 'NO_ORE_TICKS', 'HURT_START', 'ORE_RESERVE'];
/**
 * Each script and each setting that a step names after parseStep has decoded it, also in the step that a wrapper starts
 * (route/retry-safe-stop.ts). Throws on a text that is no step.
 */
function stepNames(text: string): { scripts: string[]; keys: string[] } {
    const { script, args, env } = parseStep(text);
    const inner = [...args, ...Object.values(env)].filter(a => a.includes('scripts/')).map(stepNames);
    return {
        scripts: [script, ...inner.flatMap(i => i.scripts)],
        keys: [...Object.keys(env), ...args.flatMap(a => /^([A-Z][A-Z0-9_]*)=/.exec(a)?.[1] ?? []), ...inner.flatMap(i => i.keys)],
    };
}

/**
 * The steps that a person asks for before a row: `<stage>:<n>|<good> <step>|<good> <step>`. A good is `<item id>:<count>`, or
 * `free:<slots>` for room in the pack. A new number asks again. The steps come only from the scripts and settings that the rows of
 * the order use, so no guard of the run can be set. Throws, with the reason, on anything else.
 */
export function personSteps(setting: string | undefined): PersonSteps | null {
    if (!setting) return null;
    const no = (why: string): never => { throw Error(`${PERSON_STEPS_ENV}: ${why}`); };
    const [word = '', ...texts] = setting.split('|').map(t => t.trim()), [, stage = word, n] = /^(.*):(\d+)$/.exec(word) ?? [];
    const stages = planStages();
    if (!stages.some(s => s.id === stage)) no(`${stage} is no stage of this order`);
    if (!n) no('no number after the stage');
    if (!texts.length) no('no step');
    const known = stages.flatMap(s => { const spec = planRowInfo(s.id)!.spec; return 'steps' in spec ? spec.steps.map(x => stepNames(x.text)) : []; });
    const scripts = new Set(known.flatMap(k => k.scripts)), keys = new Set([...known.flatMap(k => k.keys), ...PERSON_STEP_KEYS]);
    const steps = texts.map((part): RowStep => {
        const [, what, count, text] = /^(free|\d+):(\d+)\s+(.+)$/.exec(part) ?? no(`no good before the step: ${part.slice(0, 80)}`);
        const names = ((): ReturnType<typeof stepNames> => { try { return stepNames(text!); } catch (error) { return no(`no script: ${error instanceof Error ? error.message : error}`); } })();
        for (const script of names.scripts) if (!scripts.has(script)) no(`no row of this order plays ${script}`);
        for (const key of names.keys) if (!keys.has(key)) no(`no step of this order sets ${key}`);
        return { text: text!, ...(what === 'free' ? { needsFreeSlots: Number(count) } : { skipIfOwnedIds: [Number(what)], skipIfOwnedMin: Number(count) }) };
    });
    return { setting, stage, steps };
}

/** The plan stage that runs a planner row. */
export function planStageForRow(row: string): StageDef | undefined {
    return planStages().find(s => s.args?.[1] === row);
}

/** Rows the runner cannot play yet, in plan order: the first one is where a run stops. */
export function planGaps(): Array<{ stage: string; reason: string }> {
    return planStages().flatMap(s => {
        const spec = planRowInfo(s.id)!.spec;
        return 'gap' in spec ? [{ stage: s.id, reason: spec.gap }] : [];
    });
}

if (import.meta.main) {
    const gaps = new Map(planGaps().map(g => [g.stage, g.reason]));
    for (const s of planStages()) {
        const gap = gaps.get(s.id);
        console.log(`${s.id}\t${gap ? `GAP ${gap}` : JSON.stringify(s.outputs)}`);
    }
    console.log(`PLAN stages=${planStages().length} gaps=${gaps.size} first_gap=${planGaps()[0]?.stage ?? 'none'}`);
}
