// Woodcutting to TARGET (default 45) with the 3-tick knife reset, under CAP game ticks (default 3000), without dying.
// Preset wc_fresh: a fresh account (bronze axe, Hitpoints 10, Lumbridge 3222,3218). Bench extra:woodcut-bury-block5:
// Woodcutting 1 and Prayer 1 at the Draynor bank with a rune axe, a knife and banked dragon bones; extra:woodcut-givers-
// block5: the same with a giver account that brings the bones.
// Plan: coins from Lumbridge men, the knife (ground spawn 3224,3202) and a better axe from Bob (3232,3203), each only
// when the account lacks it; then 3-tick woodcutting at the site (WC_SITE): the trees with the most XP a tick for the
// held axe. With bones in the pack, one bone is buried in each 3-tick cycle with no roll lost. Each cycle drops one
// spare log (an oak or better log, or a normal log above 4; above 1 with givers).
// Env: TARGET, CAP; WC_SITE=lumbridge (default) | draynor; PRAYER_TARGET (default 0: none); WC_BURY=0 never buries;
// WC_BANK_BONES=1 takes more bones from the site bank when the pack has none (a site with a bank: draynor);
// WC_GIVERS=<name>[,<name>...] has helper accounts bring the bones to the trees by trade (scripts/site-givers.ts; the
// helpers hold the bones in the site bank), WC_GIVER_PACK caps their pack; WC_KNIFE=0 chops with no knife reset;
// WC_QUICK=0 walks to each new tree before the next knife cycle.
// WC_TREE=<kind> (tree, oak, willow, maple, yew, magic) chops only that kind (normal trees still give the knife log).
// WC_FLETCH=longbow keeps the chopped logs and, with a full pack, cuts them into unstrung longbows (Make X, 2 ticks a
// log, cut_logs.rs2:81-103) and drops the bows; WC_FLETCH=shafts keeps normal logs, cuts 15 arrow shafts a log, then
// attaches held feathers and arrowheads (arrows.rs2, no delay: up to 5 attaches a tick). The run goes on to
// FLETCH_TARGET (default 99). A roll is 3 ticks and a cut is 2, so the two never share a tick: a chop click clears
// the fletch weak queue (OpLocHandler.ts clearPendingAction).
// WC_BANK_LOGS=<n> keeps the better logs and banks them at the site bank (a site with a bank: draynor) with a full pack,
// until n are banked. Each trip's ticks, from the bank click to the next knife cycle, go in the LOG_BANK_RESULT line.
// WC_BURN_TARGET=<level> keeps the better logs and, with a full pack, burns them on the site's burn line beside the
// trees (packages/workers/src/gather/wc-burn.ts) until Firemaking reaches the level; only then does WC_BANK_LOGS bank
// a full pack. A burn costs 4 ticks a log and no bank trip. The tinderbox comes from the pack or the site bank.
// WC_BURN_TRACE=1 prints each burn step with the line's fires.
// Code-read facts (vendor/rs-sdk/server/content/scripts):
// - The server gives 25x XP: a normal log is 625 XP, oak 937.5, willow 1687.5 (skill_woodcutting/configs/trees.dbrow
//   productexp, in tenths). A dragon bone is 1800 Prayer XP (skill_prayer/configs/bones.obj bone_exp 720).
// - The best axe in the pack or worn is used, with no level check (woodcut.rs2:220-240 woodcutting_axe_checker).
//   The content has bronze to rune axes and no dragon axe (skill_woodcutting/configs/axes/axes.obj).
// - A pickpocket fail on a man hits for 1 and stuns 8 ticks (pickpocket.dbrow; success 180-240 of 256). With 10 HP
//   the bot can take about 8 fails, so about 24 successes (72 coins): enough for the iron axe (56), seldom the steel
//   axe (200). The bot aims for steel only when its Hitpoints can pay for it. Bob sells no axe above steel
//   (areas/area_lumbridge/configs/lumbridge.inv [axeshop]).
// - Shops pay little for logs (general store 400/1000 with delta 30: oak logs 8 coins, then less), so no log sales.
// - The bury cycle. The engine runs every client message of a tick before the players' turns (engine World.ts
//   processClientsIn, then processPlayers). Bury (bury_bone.rs2) clears the interaction and the weak queue
//   (OpHeldHandler.ts clearPendingAction, p_stopaction) and sets p_delay(0): delayed until the next tick
//   (PlayerOps.ts P_DELAY, delayedUntil = tick + 1). A delayed player's next-tick messages are refused
//   (OpLocHandler.ts, OpHeldUHandler.ts), and the delay ends in that tick's player turn (World.ts processPlayers).
//   Cycle: tick A knife on log + Make 1 (%action_delay = A + 2, cut_logs.rs2:83-85) + Bury; A+1 refused, the bone
//   goes and its XP lands; A+2 Chop rolls at once (%action_delay = map_clock, woodcut.rs2:97-99); A+3 the next
//   cycle. One roll and one bone each 3 ticks, and the fletch never runs, so no log is used.
// - Sites (danger from bun research/route-danger.ts on the walk paths):
//   Lumbridge: the box x 3214-3239, z 3226-3250 (normal trees and the castle willow pair 3233,3244 and 3234,3238).
//   Giant spiders at 3200,3238 and 3203,3239 and a brown bear at 3176,3223 are outside it.
//   Draynor: the box x 3078-3110, z 3224-3258 beside the bank at 3092,3243: willows 3082,3237, 3085,3235, 3087,3231,
//   3088,3227 and 3088,3234, normal trees 3083,3242, 3086,3243, 3099,3242, 3099,3247, 3101,3252, 3106,3256 and
//   3109,3256 (maps/m48_50.jm2, locs 1308 and 1278). Dark wizards (young_dark_wizard, vislevel 7) at 3084,3236 and
//   3085,3238 hunt an account of combat 14 or less outside the Wilderness (all.hunt [ranged] check_nottoostrong;
//   engine Npc.ts: combat > 2 x vislevel is skipped), so the site needs combat 15. A jail guard (aggressive_melee
//   with no nottoostrong check, all.hunt; huntrange 5, draynor.npc) spawns at 3109,3237 and wanders to 3107,3241,
//   where the bench engine trace shows it hunt the bot at a tree 6 tiles away and the giver on its path. The bot uses
//   no tree within 12 tiles of the spawn: that leaves out both oaks (3102,3242, 3106,3247), the normal trees at
//   3099,3242 and 3099,3247, and the trees at 3104-3110,3228-3244.
import { openBot, finish, countItems, releasePrayerGuard, sessionDied } from '../../packages/core/src/bot';
import { leaveRuneStarter, onStarterIsland } from '../rune-starter';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { depositPack } from '../../packages/core/src/deposit';
import {
    depositBatchFast,
    fastBankWaitUntil,
    hasFastBankDirect,
    isInstantBankAmount,
    withdrawBatchFast,
} from '../../packages/core/src/bank-trip';
import { approach } from '../../packages/workers/src/logistics/walk';
import { gearById } from '../../packages/workers/src/gather/tools';
import { componentId } from '../../packages/core/src/logout';
import { xpForLevel } from '../../packages/planner/src/curve';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { envReserveCounts } from '../../packages/core/src/walk-leg';
import { canSendCountNow, clearCountFlag, sendCountNow, twoTickMenuBatchOption } from '../../packages/workers/src/bank-artisan/crafting-production';
import { fletchLogMenuOption, fletchLongbowPlan, longbowLogsNeeded, shaftLogsNeeded, shouldBankFletchedLongbows, willowLogsForBankStrings } from '../../packages/workers/src/bank-artisan/fletching';
import { onEntrana } from '../../packages/core/src/danger';
import { reserveUserEvents } from '../../packages/workers/src/bank-artisan/burst';
import {
    decomposeInstantBankAmounts,
    isBesideTreeLoc,
    openBankBoothDirect,
    treeEdgeDistance,
} from '../../packages/workers/src/gather/woodcutting';
import { BURN_LINES, burnLineTiles, burnLogsNeeded, burnNow, burnStartTile, burnXpGuess, canBurn, draynorLumbridgeTeleportRunes, nextBurnTile, preArmFiremakingKnife, shouldCollectQuestAsh, shouldDeferStartBank, shouldWieldBestAxe, wcPackFullAt, type BurnTile } from '../../packages/workers/src/gather/wc-burn';
import { newGiver, stage, refollow, beside, handOver, staged, giverStats, type Giver } from '../site-givers';
import { countById, countWhere, sumCounts } from '../../packages/core/src/inventory-count';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { castable } from '../../packages/workers/src/quest/teleport-runes';
import { passAsh, questAshMoment, QUEST_ASH_TARGET, recordQuestFire, WILLOW_LOGS } from '../../packages/workers/src/gather/wc-burn';

const CAP = Number(process.env.CAP ?? 3000);
const TARGET = Number(process.env.TARGET ?? 45);
const PRAYER_TARGET = Number(process.env.PRAYER_TARGET ?? 0);
const BURY = process.env.WC_BURY !== '0';
const BANK_BONES = process.env.WC_BANK_BONES === '1';
const GIVERS = (process.env.WC_GIVERS ?? '').split(',').map(n => n.trim()).filter(Boolean);
// The largest pack a giver brings (default: the free slots); a smaller pack means more trades of the same cost.
const GIVER_PACK = Number(process.env.WC_GIVER_PACK ?? 28);
const ONLY_TREE = process.env.WC_TREE ?? '';
const FLETCH = process.env.WC_FLETCH ?? '';
// WC_FLETCH_BANK=1 with WC_FLETCH=longbow banks the bows at the site bank, for stringing later, instead of dropping them.
const FLETCH_BANK = process.env.WC_FLETCH_BANK === '1';
const FLETCH_USE_BANK_STRINGS = process.env.FLETCH_USE_BANK_STRINGS === '1';
const FLETCH_STRING_RESERVE = Math.max(0, Number(process.env.FLETCH_STRING_RESERVE ?? 1));
const BOWS = /(long|short)bow$/i;
const FLETCH_TARGET = Number(process.env.FLETCH_TARGET ?? 99);
const BANK_LOGS = Number(process.env.WC_BANK_LOGS ?? 0);
const BURN_TARGET = Number(process.env.WC_BURN_TARGET ?? 0);
const TINDERBOX = /^tinderbox$/i;
// Step 3b banks the other pack items when at least this many would cost log room.
const JUNK_MIN = 3;
// Arrowheads by metal (arrows.dbrow), most XP first, and the feather and shaft objects.
const ARROWHEADS = [44, 43, 42, 41, 40, 39];
const FEATHER = 314, SHAFT = 52, HEADLESS = 53;
const LUMBRIDGE = { x: 3222, z: 3218 };
const KNIFE_AT = { x: 3224, z: 3202 };
const BOB_AT = { x: 3230, z: 3203 };
const COINS = /^coins$/i;
const NORMAL_LOGS = /^logs$/i;
const DROP_LOGS = /^(oak|willow|maple|yew|magic) logs$/i;

type Pt = { x: number; z: number };
type Site = { anchor: Pt; more?: Pt[]; box: { x0: number; x1: number; z0: number; z1: number }; bank?: Pt; avoid: (Pt & { r: number })[]; minCombat: number };
const SITES: Record<string, Site> = {
    // Include the two trees at 3212,3232 and 3213,3238 on the way to the sheep pen (m50_50).
    lumbridge: { anchor: { x: 3226, z: 3237 }, box: { x0: 3212, x1: 3239, z0: 3226, z1: 3250 }, avoid: [], minCombat: 0 },
    draynor: { anchor: { x: 3088, z: 3238 }, more: [{ x: 3072, z: 3254 }, { x: 3080, z: 3266 }], box: { x0: 3060, x1: 3110, z0: 3224, z1: 3274 }, bank: { x: 3092, z: 3243 }, avoid: [{ x: 3109, z: 3237, r: 12 }], minCombat: 15 },
    // Seers Village bank (2727,3493) with 5 nearby Oak trees (2732,3491; 2734,3484; 2719,3481; 2720,3478; 2712,3501) and normal trees, zero aggressive NPCs.
    seers: { anchor: { x: 2730, z: 3489 }, box: { x0: 2705, x1: 2742, z0: 3474, z1: 3504 }, bank: { x: 2727, z: 3493 }, avoid: [], minCombat: 0 },
    // The willows north of the Seers Village bank, for an account below the combat level of the Draynor site.
    'seers-willow': { anchor: { x: 2708, z: 3509 }, box: { x0: 2698, x1: 2722, z0: 3498, z1: 3520 }, bank: { x: 2727, z: 3493 }, avoid: [], minCombat: 0 },
};
const siteName = process.env.WC_SITE ?? 'lumbridge';
const SITE = SITES[siteName];
// A start farther than this from both Lumbridge and the site moves there with the shared danger-aware walker first. The
// plain client walk has no danger map: from Ardougne it crossed White Wolf Mountain, where wolves killed a level-3 account.
const FAR_START = 150;

// Axes, weakest first: the server picks the best one held (woodcut.rs2:220-240).
const AXES = ['bronze', 'iron', 'steel', 'black', 'mithril', 'adamant', 'rune'] as const;
type Axe = (typeof AXES)[number];
type Chance = Record<Axe, [number, number]>;
// trees.dbrow: [levelrequired, productexp / 10, logs before it falls, successchance low/high per axe]. A normal tree
// (respawnrate 0) falls on every log; the others fall on 1 log in 8 (woodcut.rs2:168-174, 184).
const TREES: { re: RegExp; kind: string; level: number; xp: number; logs: number; chance: Chance }[] = [
    { re: /^(tree|dead tree|evergreen)$/i, kind: 'tree', level: 1, xp: 25, logs: 1, chance: { bronze: [64, 200], iron: [96, 300], steel: [128, 400], black: [144, 450], mithril: [160, 500], adamant: [192, 600], rune: [224, 700] } },
    { re: /^oak$/i, kind: 'oak', level: 15, xp: 37.5, logs: 8, chance: { bronze: [32, 100], iron: [48, 150], steel: [64, 200], black: [72, 225], mithril: [80, 250], adamant: [96, 300], rune: [112, 350] } },
    { re: /^willow$/i, kind: 'willow', level: 30, xp: 67.5, logs: 8, chance: { bronze: [16, 50], iron: [24, 75], steel: [32, 100], black: [36, 112], mithril: [40, 125], adamant: [48, 150], rune: [56, 175] } },
    { re: /^maple tree$/i, kind: 'maple', level: 45, xp: 100, logs: 8, chance: { bronze: [8, 25], iron: [12, 37], steel: [16, 50], black: [18, 56], mithril: [20, 62], adamant: [24, 75], rune: [28, 87] } },
    { re: /^yew$/i, kind: 'yew', level: 60, xp: 175, logs: 8, chance: { bronze: [4, 12], iron: [6, 19], steel: [8, 25], black: [9, 28], mithril: [10, 31], adamant: [12, 37], rune: [14, 44] } },
    { re: /^magic tree$/i, kind: 'magic', level: 75, xp: 250, logs: 8, chance: { bronze: [2, 6], iron: [3, 9], steel: [4, 12], black: [5, 13], mithril: [5, 15], adamant: [6, 18], rune: [7, 21] } },
];
// The bones a bank restock takes, most Prayer XP first: dragon (bone_exp 720), babydragon (300), big (150), bones,
// burnt bones, bat bones and wolf bones (45) (skill_prayer/configs/bones.obj; object ids from pack/obj.pack). In the
// pack the bot buries any item with a Bury option (bury_bone.rs2 [opheld1,_bones]).
const BONE_IDS = [536, 534, 532, 526, 528, 530, 2859];

const s = await openBot(process.argv[2]!).catch(e => finish([], false, `login: ${String(e)}`));
const givers: Giver[] = [];
const sessions = () => [s, ...givers.map(g => g.s)];
try {
    // A giver waits by design (beside the trees, or once Prayer needs no more bones), so its no-progress stop is not a
    // fault; a death, a stop file or a lost lease ends the run.
    for (const name of GIVERS) {
        const g: Giver = newGiver(await openBot(name, { onStop: async (_gs, why) => { if (!/^no progress/.test(why)) g.failure ??= why; } }));
        givers.push(g);
    }
    await waitUntil(
        s,
        () => !!s.sdk.getState()?.player
            && (s.sdk.getSkill('Hitpoints')?.level ?? 0) > 0
            && (s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0) > 0,
        { timeoutTicks: 5 },
    );
    if(process.env.SUPPLY_LOGS!==undefined){const [{runWoodSupply},{runShafts,runHeadless}]=await Promise.all([import('../../packages/workers/src/gather/woodcutting'),import('../../packages/workers/src/bank-artisan/fletching')]);const r=await runWoodSupply(s,Number(process.env.SUPPLY_LOGS),Number(process.env.SUPPLY_HEADLESS??0),CAP,{runShafts:(sess,opts)=>runShafts(sess,{...opts,reserve:opts.reserve??0}),runHeadless:(sess,opts)=>runHeadless(sess,{...opts,shaftReserve:opts.shaftReserve??0,featherReserve:opts.featherReserve??0})});await finish([s],r.ok,'wood-supply '+JSON.stringify(r));}
    if (!SITE) await finish([s], false, `unknown WC_SITE ${siteName}: ${Object.keys(SITES).join(', ')}`);
    const site = SITE!;

    // A new live account starts on Tutorial Island (3094,3106); skip it before the clock starts.
    const p0 = s.sdk.getState()?.player;
    if (onStarterIsland(p0)) {
        await leaveRuneStarter(s,()=>false);
        console.log('MILESTONE tutorial ok');
    }
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const xp = () => s.sdk.getSkillXp('Woodcutting') ?? 0;
    const lvl = () => s.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
    const pxp = () => s.sdk.getSkillXp('Prayer') ?? 0;
    const plvl = () => s.sdk.getSkill('Prayer')?.baseLevel ?? 0;
    const fxp = () => s.sdk.getSkillXp('Fletching') ?? 0;
    const flvl = () => s.sdk.getSkill('Fletching')?.baseLevel ?? 0;
    const fmxp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
    const fmlvl = () => s.sdk.getSkill('Firemaking')?.baseLevel ?? 0;
    if (BURN_TARGET > 0 && !BURN_LINES[siteName]) await finish([s], false, `WC_BURN_TARGET: site ${siteName} has no burn line: ${Object.keys(BURN_LINES).join(', ')}`);
    if (FLETCH && FLETCH !== 'longbow' && FLETCH !== 'shafts') await finish([s], false, `unknown WC_FLETCH ${FLETCH}: longbow, shafts`);
    const hp =() => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const coins = () => countItems(s, COINS);
    const invLen = () => st()?.inventory?.length ?? 0;
    const slotOf = (re: RegExp) => (s.sdk.getInventory() ?? []).find((i: any) => re.test(i.name))?.slot;
    const held = () => [...(st()?.inventory ?? []), ...((st() as any)?.equipment ?? [])].filter((i: any) => i);
    const has = (re: RegExp) => held().some((i: any) => re.test(i.name));
    const axeHeld = (): Axe | null => { for (let k = AXES.length - 1; k >= 0; k--) if (has(new RegExp(`^${AXES[k]} axe$`, 'i'))) return AXES[k]!; return null; };
    const tier = (a: Axe | null) => (a ? AXES.indexOf(a) : -1);
    const bone = () => (s.sdk.getInventory() ?? []).map((i: any) => ({ slot: i.slot, op: i.optionsWithIndex?.find((o: any) => /^bury$/i.test(o.text))?.opIndex }))
        .find(b => b.op !== undefined) as { slot: number; op: number } | undefined;
    const boneCount = () => (s.sdk.getInventory() ?? []).filter((i: any) => i.optionsWithIndex?.some((o: any) => /^bury$/i.test(o.text))).length;
    const cheb = (a: { x: number; z: number }, p: { worldX: number; worldZ: number }) => Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));
    // The site's combat floor is checked before any step: the Lumbridge steps would otherwise walk a weak account to a
    // site it cannot use.
    const combat0 = pos()?.combatLevel ?? 0;
    if (combat0 < site.minCombat) await finish([s], false, `site ${siteName} needs combat ${site.minCombat}, the account has ${combat0}`);
    const xp0 = xp(), pxp0 = pxp(), fxp0 = fxp(), fmxp0 = fmxp();
    const t0 = s.tick();
    const now = () => s.tick() - t0;
    const left = () => CAP - 20 - now();

    // Death: HP 0 once the stats are known, or a jump of more than 20 tiles in one tick (a respawn). Bones: a drop in
    // the pack count outside the bank is a bury.
    let hpMin = hp();
    let died = false;
    // A death is the server's (sessionDied): a blank state in a disconnect reads HP 0 and no position.
    const life0 = (({ isDead, respawnCount, lifeId }: any = {}) => ({ isDead, respawnCount, lifeId }))(s.sdk.getState()?.player);
    let banking = false, buried = 0, bones = boneCount();
    const off = s.onTick(() => {
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(life0, s.sdk.getState()?.player)) died = true;
        const b = boneCount();
        if (!banking && b < bones) buried += bones - b;
        bones = b;
    });

    const marks: string[] = [];
    const mark = (name: string) => {
        if (marks.some(m => m.startsWith(`${name}@`))) return;
        marks.push(`${name}@${now()}`);
        console.log(`MILESTONE ${name} ${now()}`);
    };
    const checkLevels = () => {
        const l = lvl();
        for (const m of [15, 30, 45]) if (l >= m) mark(`level${m}`);
        for (let m = 55; m <= l; m += 10) mark(`level${m}`);
        for (let m = 10; m <= plvl() && pxp() > pxp0; m += 10) mark(`prayer${m}`);
        if (plvl() >= 99) mark('prayer99');
        if (l >= 99) mark('level99');
    };

    let walkTicks = 0, thiefTicks = 0, shopTicks = 0, chopTicks = 0, dropTicks = 0, approachTicks = 0, bankTicks = 0, noTreeTicks = 0;
    let fletchTicks = 0, fletchCalls = 0, logsCut = 0, bowsDropped = 0, bowsBanked = 0, headlessMade = 0, arrowsMade = 0;
    // WC_BANK_LOGS: logs banked, each trip's logs and ticks, and the tick the open trip started (-1: none).
    let logsBanked = 0, tripStart = -1, wielded = false, bankLogsRead = false;
    const tripLogs: number[] = [], tripTicks: number[] = [];
    // WC_BURN_TARGET: logs burnt, burn passes, the pass ticks and their walks, refused lights and relights.
    let burnt = 0, burnPasses = 0, burnTicks = 0, burnWalkTicks = 0, burnRefusals = 0, burnRelights = 0;
    const questFires = new Map<string, number>();
    const previousFires = new Map<string, number>();
    const saveAsh = process.env.IRONMAN_LIVE_STAGE === '1' && BURN_TARGET === 99 && BANK_LOGS > 0 && siteName === 'draynor';
    let ashTaken = 0;
    let tries = 0, stuns = 0, cycles = 0, buryCycles = 0, plainClicks = 0, approaches = 0, drops = 0, bans = 0, dialogs = 0, banks = 0, quick = 0, cycleDrops = 0, modalCloses = 0, trades = 0, tradeTicks = 0;
    let axe: Axe | null = axeHeld();
    // Bones left in the site bank: -1 until the bank is seen.
    let bankBones = -1;
    let lastFail = '';
    const kinds: Record<string, number> = {};
    const end = async (ok: boolean, why: string): Promise<never> => {
        off();
        const ticks = now();
        const gained = xp() - xp0;
        console.log(`RATE woodcutting ${gained} ${ticks}`);
        if (pxp() > pxp0) console.log(`RATE prayer ${pxp() - pxp0} ${ticks}`);
        if (FLETCH) {
            console.log(`RATE fletching ${fxp() - fxp0} ${ticks}`);
            console.log(`FLETCH_RESULT mode=${FLETCH} fletching=${flvl()} target=${FLETCH_TARGET} fletchXp=${fxp() - fxp0} ticks=${ticks} fletchTicks=${fletchTicks} fletchCalls=${fletchCalls} logsCut=${logsCut} bowsDropped=${bowsDropped} bowsBanked=${bowsBanked} headless=${headlessMade} arrows=${arrowsMade}`);
        }
        if (BANK_LOGS > 0) {
            // A trip with no knife cycle after it (the last one) has no walk back, so it is left out of the per-log cost.
            const full = tripTicks.length, fullLogs = tripLogs.slice(0, full).reduce((a, b) => a + b, 0), fullTicks = tripTicks.reduce((a, b) => a + b, 0);
            console.log(`LOG_BANK_RESULT banked=${logsBanked} target=${BANK_LOGS} trips=${tripLogs.length} logs=${JSON.stringify(tripLogs)} tripTicks=${JSON.stringify(tripTicks)} ticksPerLog=${fullLogs ? (fullTicks / fullLogs).toFixed(3) : '-'} wielded=${wielded} ticks=${ticks}`);
        }
        if (BURN_TARGET > 0) {
            console.log(`RATE firemaking ${fmxp() - fmxp0} ${ticks}`);
            console.log(`LOG_BURN_RESULT burnt=${burnt} firemaking=${fmlvl()} target=${BURN_TARGET} fmXp=${fmxp() - fmxp0} passes=${burnPasses} burnTicks=${burnTicks} burnWalkTicks=${burnWalkTicks} ticksPerLog=${burnt ? (burnTicks / burnt).toFixed(3) : '-'} refusals=${burnRefusals} relights=${burnRelights} ticks=${ticks}`);
        }
        const p = pos();
        const detail = `woodcutting=${lvl()} target=${TARGET} xp=${gained} prayer=${plvl()} prayerXp=${pxp() - pxp0} buried=${buried} ticks=${ticks} site=${siteName} at=${p?.worldX},${p?.worldZ},${p?.level} hp=${hp()} hpMin=${hpMin} died=${died} axe=${axe} `
            + `walkTicks=${walkTicks} thiefTicks=${thiefTicks} shopTicks=${shopTicks} chopTicks=${chopTicks} approachTicks=${approachTicks} dropTicks=${dropTicks} bankTicks=${bankTicks} noTreeTicks=${noTreeTicks} `
            + `tries=${tries} stuns=${stuns} cycles=${cycles} buryCycles=${buryCycles} plainClicks=${plainClicks} approaches=${approaches} quick=${quick} drops=${drops} cycleDrops=${cycleDrops} modalCloses=${modalCloses} banks=${banks} bans=${bans} dialogs=${dialogs} `
            + `trees=${JSON.stringify(kinds)} coins=${coins()} logs=${countItems(s, NORMAL_LOGS)} bankBones=${bankBones} trades=${trades} tradeTicks=${tradeTicks} givers=${JSON.stringify(giverStats(givers))} milestones=${marks.join(',')}`;
        return finish(sessions(), ok, ok ? detail : `${why} ${detail} last=${lastFail}`);
    };
    const check = async (where: string) => {
        if (died) await end(false, `died ${where}`);
        if (left() <= 0) await end(false, `tick cap ${where}`);
    };

    const walk = async (x: number, z: number, tol: number): Promise<boolean> => {
        const w0 = now();
        try {
            for (let i = 0; i < 3 && !died; i++) {
                const p = pos();
                if (p && p.level === 0 && cheb({ x, z }, p) <= tol + 1) return true;
                const r = await s.bot.walkTo(x, z, tol);
                if (!r.success) lastFail = `walk ${x},${z}: ${r.message}`;
            }
            const p = pos();
            return !died && !!p && cheb({ x, z }, p) <= tol + 1;
        } finally { walkTicks += now() - w0; }
    };

    const closeDialog = async (): Promise<boolean> => {
        if (!s.sdk.getDialog()?.isOpen) return false;
        await s.sdk.sendClickDialog(0);
        dialogs++;
        await waitTicks(s, 1);
        return true;
    };

    const start = pos();
    // bot.walkTo plans on one floor only: a start upstairs or underground (the top of the Wizards' Tower, where Imp
    // Catcher ends) takes the route walker, which climbs, however near it is.
    const offGround = !!start && (start.level !== 0 || start.worldZ > 6400);
    const farFromBank = !site.bank || !start || offGround || cheb(site.bank, start) > 30;
    const deferredStartBank = !!site.bank && shouldDeferStartBank({
        observedBank: s.bankObservation?.()?.items,
        hasKnife: slotOf(/^knife$/i) !== undefined,
        bestAxeTier: tier(axeHeld()),
        steelTier: tier('steel'),
        coins: coins(),
        targetNeedAxe: lvl() < TARGET || !axeHeld(),
        offGroundOrFarFromBank: farFromBank,
        axeTiers: AXES,
    });
    if (start && (offGround || onEntrana({ x: start.worldX, z: start.worldZ, level: start.level })
        || (cheb(LUMBRIDGE, start) > FAR_START && cheb(site.anchor, start) > FAR_START)
        || (!!site.bank && cheb(site.bank, start) > 60 && cheb(site.anchor, start) > 60))) {
        const to = deferredStartBank ? KNIFE_AT : (site.bank ?? LUMBRIDGE);
        const a0 = now();
        const r = await approach(s, { ...to, level: 0 }, () => died || left() <= 0);
        walkTicks += now() - a0;
        if (!r.ok) await end(false, `far start ${start.worldX},${start.worldZ}: walk to ${to.x},${to.z}: ${r.reason} ${r.detail}`);
        await check('on the walk from a far start');
    }

    const takeKnife = async () => {
        if (slotOf(/^knife$/i) !== undefined) return;
        if (!(await walk(KNIFE_AT.x, KNIFE_AT.z, 1))) lastFail = `walk to knife: ${lastFail}`;
        for (let i = 0; i < 15 && slotOf(/^knife$/i) === undefined && !died; i++) {
            const g = s.sdk.findGroundItem(/^knife$/i);
            if (!g || g.distance > 6) { await waitTicks(s, 2); continue; }
            const r = await s.bot.pickupItem(g);
            if (!r.success) { lastFail = `pickup knife: ${r.message}`; await waitTicks(s, 1); }
        }
        if (slotOf(/^knife$/i) !== undefined) mark('knife');
        else console.log('WARN no knife: chopping without the 3-tick trick');
        await check('at the knife');
    };
    // A start nearer the knife spawn than the site's bank takes the knife first: the Draynor bank trip and a walk back to
    // the castle cost about 260 tiles (hosted run 47490625856, fletch-10-unlock after the Lumbridge cook job).
    const knifeFrom = pos();
    if (site.bank && knifeFrom && cheb(KNIFE_AT, knifeFrom) < cheb(site.bank, knifeFrom)) await takeKnife();

    // WC_BANK_LOGS and WC_BURN_TARGET carry a full pack of logs, so items an earlier task left in the pack go to the site bank first: a
    // pack with 23 such items carried 5 willows a trip, 117 trips in place of about 23 (route run 47659957184 seed 8,
    // 21-wc-3t-draynor: bankTicks 1,456, approachTicks 1,077). Only the single best unwielded axe, tools still needed,
    // normal logs and bury bones stay.
    const keepBestAxeInPack = (name: string): boolean => {
        if (!/(^|\s)axe$/i.test(name)) return false;
        const best = axeHeld();
        if (!best) return false;
        const wornBest = ((s.sdk.getEquipment?.() ?? []) as any[]).some(e => e && e.slot === 3 && new RegExp(`^${best} axe$`, 'i').test(e.name ?? ''));
        return !wornBest && new RegExp(`^${best} axe$`, 'i').test(name);
    };
    const carryFullPacks = BANK_LOGS > 0 || BURN_TARGET > 0 || FLETCH_BANK;
    const KIT = (i: { id: number; name: string }) => keepBestAxeInPack(i.name) || /^knife$|^logs$/i.test(i.name) || (!carryFullPacks && /pickaxe$/i.test(i.name)) || (BURN_TARGET > 0 && fmlvl() < BURN_TARGET && TINDERBOX.test(i.name)) || (BURY && (PRAYER_TARGET <= 0 || plvl() < PRAYER_TARGET) && BONE_IDS.includes(i.id));
    const clutter = () => ((s.sdk.getInventory() ?? []) as any[]).filter(i => !KIT(i)).length;
    const bankClutter = async () => {
        const n0 = clutter();
        await depositPack(s, KIT);
        await waitUntil(s, () => clutter() === 0, { timeoutTicks: 4 });
        console.log(`WC_PACK_BANKED ${JSON.stringify({ items: n0, left: clutter(), pack: (s.sdk.getInventory() ?? []).length })}`);
    };
    // The first open bank gives the willows that an earlier session of this stage banked. Without them a resumed stage
    // at Woodcutting 99 banked all 145 again beside the 83 there, 554 ticks (live run, wc-3t-draynor).
    const readBankedLogs = () => {
        if (BANK_LOGS <= 0 || bankLogsRead) return;
        bankLogsRead = true;
        logsBanked = countById((st()?.bank?.items ?? []) as any[], WILLOW_LOGS);
        if (logsBanked > 0) console.log(`WC_LOGS_IN_BANK ${JSON.stringify({ willows: logsBanked, target: BANK_LOGS })}`);
    };

    let bankBowStrings = 0;
    let bankUnstrungLongbows = 0;
    let fletchBankRead = false;
    const heldUnstrungLongbows = () => ((s.sdk.getInventory() ?? []) as any[]).filter(i => i.id === 58).length;
    const readFletchBankCounts = (itemsList: readonly any[], depositedUnstrung = 0) => {
        if (!FLETCH_USE_BANK_STRINGS) return;
        fletchBankRead = true;
        const strings = Math.max(0, countById(itemsList, 1777) - FLETCH_STRING_RESERVE);
        const unstrung = countById(itemsList, 58);
        if (itemsList.length > 0 || bankBowStrings === 0) bankBowStrings = strings;
        bankUnstrungLongbows = Math.max(unstrung, bankUnstrungLongbows + depositedUnstrung);
    };

    // ---- Step 0: at a site with a bank, withdraw a missing knife, tinderbox (WC_BURN_TARGET) and best owned axe in
    // one fast bank trip.
    const needTinder = () => BURN_TARGET > 0 && fmlvl() < BURN_TARGET && slotOf(TINDERBOX) === undefined;
    if (!deferredStartBank && site.bank && (slotOf(/^knife$/i) === undefined || tier(axeHeld()) < tier('rune') || needTinder() || FLETCH_USE_BANK_STRINGS)) {
        const p = pos();
        const magicLevel = s.sdk.getSkill('Magic')?.level ?? 1;
        const nearLocalBank = siteName === 'draynor'
            && !!p
            && cheb(site.bank, p) > 100
            && magicLevel >= 31
            && ((st()?.nearbyLocs ?? []).some((l: any) => l.reachable !== false && /bank/i.test(l.name ?? '') && (l.distance ?? 99) <= 10)
                || (st()?.nearbyNpcs ?? []).some((n: any) => n.reachable !== false && /banker/i.test(n.name ?? '') && (n.distance ?? 99) <= 10));
        let usedLocalBank = nearLocalBank;
        let step0Bank = nearLocalBank ? { x: p!.worldX, z: p!.worldZ } : site.bank;
        if (!nearLocalBank && (!p || cheb(site.bank, p) > 14)) await walk(site.bank.x, site.bank.z, 3);
        let opened = await openBankBoothDirect(s, {
            bankTile: step0Bank,
            maxDist: nearLocalBank ? 10 : 14,
            timeoutTicks: 18,
            stop: () => died || left() <= 0,
        });
        if (!opened && nearLocalBank && !died && left() > 0) {
            usedLocalBank = false;
            step0Bank = site.bank;
            if (!pos() || cheb(site.bank, pos()!) > 14) await walk(site.bank.x, site.bank.z, 3);
            opened = await openBankBoothDirect(s, {
                bankTile: site.bank,
                maxDist: 14,
                timeoutTicks: 18,
                stop: () => died || left() <= 0,
            });
        }
        if (opened) {
            // The bank is already open: deposit any non-kit clutter (>=1 item when carrying logs, so coins/amulets do
            // not occupy pack slots across 20+ burn passes and bank trips) before withdrawing tools/exact 200 coins.
            if (((BANK_LOGS > 0 || BURN_TARGET > 0 || FLETCH_BANK) && clutter() >= 1)
                || (FLETCH === 'longbow' && 28 - (s.sdk.getInventory() ?? []).length < 12 && clutter() >= 1)
                || 28 - (s.sdk.getInventory() ?? []).length < 3) await bankClutter();
            const items = () => (st()?.bank?.items ?? []) as any[];
            readBankedLogs();
            readFletchBankCounts(items());
            const reqs: { id: number; amount: number; item: any }[] = [];
            const knife = slotOf(/^knife$/i) === undefined ? items().find(i => /^knife$/i.test(i.name) && i.count > 0) : undefined;
            if (knife) reqs.push({ id: knife.id, amount: 1, item: knife });
            const willHaveKnife = process.env.WC_KNIFE !== '0' && (slotOf(/^knife$/i) !== undefined || !!knife);
            const normalLog = willHaveKnife && slotOf(NORMAL_LOGS) === undefined
                ? items().find(i => NORMAL_LOGS.test(i.name) && i.count > 0)
                : undefined;
            if (normalLog) reqs.push({ id: normalLog.id, amount: 1, item: normalLog });
            const tinder = needTinder() ? items().find(i => TINDERBOX.test(i.name) && i.count > 0) : undefined;
            if (tinder) reqs.push({ id: tinder.id, amount: 1, item: tinder });
            const bankCoinCount = items().find(i => i.id === 995)?.count ?? 0;
            const willBuySteelAtBob = (lvl() < TARGET || !axeHeld()) && coins() + bankCoinCount >= 200;
            for (let k = AXES.length - 1; k >= 0 && tier(AXES[k]!) > tier(axeHeld()); k--) {
                const a = items().find(i => new RegExp(`^${AXES[k]} axe$`, 'i').test(i.name) && i.count > 0);
                if (!a) continue;
                // Do not withdraw a weaker bronze/iron axe when we already have funds to buy a steel axe at Bob's.
                if (willBuySteelAtBob && tier(AXES[k]!) < tier('steel')) break;
                reqs.push({ id: a.id, amount: 1, item: a });
                break;
            }
            const queuedAxeTier = reqs.reduce((best, r) => {
                const m = /^(\w+) axe$/i.exec(r.item.name);
                return m && AXES.includes(m[1]!.toLowerCase() as Axe) ? Math.max(best, tier(m[1]!.toLowerCase() as Axe)) : best;
            }, tier(axeHeld()));
            if (queuedAxeTier < tier('steel') && (lvl() < TARGET || !axeHeld()) && coins() < 200) {
                const bankCoins = items().find(i => i.id === 995 && i.count >= 200 - coins());
                if (bankCoins) reqs.push({ id: bankCoins.id, amount: 200 - coins(), item: bankCoins });
            }
            const bankNow = items();
            const invNow = (s.sdk.getInventory() ?? []) as any[];
            const wornIds = ((s.sdk.getEquipment?.() ?? []) as any[]).filter(Boolean).map(e => e.id as number);
            const telePlan = usedLocalBank
                ? draynorLumbridgeTeleportRunes({
                    siteName,
                    distToSiteBank: cheb(site.bank, p!),
                    magicLevel,
                    bank: {
                        563: countById(bankNow, 563),
                        556: countById(bankNow, 556),
                        557: countById(bankNow, 557),
                    },
                    inv: {
                        563: countById(invNow, 563),
                        556: countById(invNow, 556),
                        557: countById(invNow, 557),
                        4033: countById(invNow, 4033),
                        1842: countById(invNow, 1842),
                    },
                    wornIds,
                    reserve: envReserveCounts(),
                })
                : null;
            const teleRuneIds = new Set((telePlan ?? []).map(tr => tr.id));
            for (const tr of telePlan ?? []) {
                const bItem = bankNow.find(i => i.id === tr.id && i.count >= tr.amount);
                if (bItem) reqs.push({ id: tr.id, amount: tr.amount, item: bItem });
            }
            if (reqs.length > 0) {
                const fastOk = hasFastBankDirect(s)
                    && (await withdrawBatchFast(s, reqs.map(r => ({ id: r.id, amount: r.amount })), fastBankWaitUntil(s), {
                        timeoutTicks: 8,
                        asNote: false,
                    })).ok;
                if (!fastOk) {
                    for (const r of reqs) {
                        if (r.id !== 995 && !teleRuneIds.has(r.id) && r.amount === 1 && has(new RegExp(`^${r.item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'))) continue;
                        const w = await s.bot.withdrawItem(r.item, r.amount, { asNote: false });
                        if (!w.success) lastFail = `withdraw ${r.item.name}: ${w.message}`;
                    }
                }
            }
            const invCount = (id: number) => countById((s.sdk.getInventory() ?? []) as any[], id);
            if (telePlan !== null && castable('magic:lumbridge_teleport', invCount, wornIds, s.sdk.getSkill('Magic')?.level ?? 1)) {
                if (st()?.bank?.isOpen || st()?.modalOpen) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    await waitUntil(s, () => died || (!st()?.bank?.isOpen && !st()?.modalOpen), { timeoutTicks: 3 });
                }
                await s.direct({ type: 'clickComponent', componentId: componentId('magic:lumbridge_teleport'), reason: 'woodcutting to draynor via lumbridge' });
                const landed = await waitUntil(s, () => died || (!!pos() && cheb(LUMBRIDGE, pos()!) <= 12), { timeoutTicks: 10 });
                if (!landed && !died) {
                    const reopened = await openBankBoothDirect(s, { bankTile: step0Bank, maxDist: 10, timeoutTicks: 12, stop: () => died || left() <= 0 });
                    if (reopened) await bankClutter();
                }
            } else if (telePlan?.length && !died) {
                await bankClutter();
            }
            // Walk-closed bank: the next walk or OPLOC clears the bank modal on tick 1 without a separate closeBank tick.
        } else lastFail = 'openBank failed';
        axe = axeHeld();
        console.log(`WC_TOOLS_FROM_BANK ${JSON.stringify({ axe, knife: slotOf(/^knife$/i) !== undefined, tinderbox: slotOf(TINDERBOX) !== undefined })}`);
    }
    if (!deferredStartBank && needTinder()) await end(false, 'WC_BURN_TARGET needs a tinderbox in the pack or the site bank');

    // ---- Step 1: coins from Lumbridge men, one direct click every 2 ticks, only while the axe the coins buy is
    // better than the axe held. A fail costs 1 HP, and hp-floor stops at HP 2 (2x maxHit=1), so stop at HP 4 so a
    // failed attempt lands at HP 3. Goal: 200 (steel) while the HP left can pay for it, else 56 (iron).
    const SHOP: { name: Axe; re: RegExp; cost: number }[] = [{ name: 'iron', re: /^iron axe$/i, cost: 56 }, { name: 'steel', re: /^steel axe$/i, cost: 200 }];
    const goal = () => (coins() + 9 * Math.max(0, hp() - 3) >= 200 ? 200 : 56);
    const buys = (c: number) => [...SHOP].reverse().find(a => c >= a.cost) ?? null;
    // A better axe pays only while Woodcutting XP is still needed, or when the account holds no axe: a Fletching run at
    // TARGET=1 stole for 378 ticks and walked to Bob for a steel axe it never needed (hosted run 47490625856).
    const better = (c: number) => (lvl() < TARGET || !axeHeld()) && tier(SHOP.find(a => a.cost === c)!.name) > tier(axeHeld());
    const th0 = now();
    for (let i = 0; i < 400 && better(goal()) && coins() < goal() && hp() >= 4 && !died && now() - th0 < 500 && left() > 0; i++) {
        if (st()?.modalOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitTicks(s, 1);
            continue;
        }
        const p = pos();
        const man = (st()?.nearbyNpcs ?? [])
            .filter((n: any) => /^(man|woman)$/i.test(n.name) && n.reachable !== false && n.optionsWithIndex?.some((o: any) => /pickpocket/i.test(o.text))
                && (!p || Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) <= 15))
            .sort((a: any, b: any) => a.distance - b.distance)[0] as any;
        if (!man) {
            if (p && cheb(LUMBRIDGE, p) > 15) await walk(LUMBRIDGE.x, LUMBRIDGE.z, 3);
            else await waitTicks(s, 1);
            continue;
        }
        tries++;
        const op = man.optionsWithIndex.find((o: any) => /pickpocket/i.test(o.text)).opIndex;
        const hp0 = hp();
        const coins0 = coins();
        const clickTick = s.tick();
        const msgCursor = Math.max(0, ...(st()?.gameMessages ?? []).map((m: any) => m.observationId ?? 0));
        await s.direct({ type: 'interactNpc', npcIndex: man.index, optionIndex: op, reason: 'SDK' });
        const freshMsgs = () => (st()?.gameMessages ?? []).filter((m: any) => (m.observationId ?? 0) > msgCursor);
        const sawFail = () => freshMsgs().some((m: any) => /You fail to pick/i.test(m.text));
        const sawStun = () => freshMsgs().some((m: any) => /You've been stunned!/i.test(m.text));
        // Detect pickpocket outcome reactively: coins arrive on T+2 on success, while "You fail to pick" arrives on
        // T+2 (2 ticks before damage_self + %stunned = clock + 8 at T+4, thieving.rs2:32-50).
        await waitUntil(
            s,
            () => died || left() <= 0 || coins() > coins0 || sawFail() || sawStun() || hp() < hp0,
            { timeoutTicks: 3 },
        );
        if (sawFail() || sawStun() || hp() < hp0) {
            stuns++;
            if (hp() >= hp0 && !sawStun()) {
                await waitUntil(s, () => died || left() <= 0 || hp() < hp0 || sawStun(), { timeoutTicks: 4 });
            }
            const stunDamageTick = s.tick();
            // %stunned = stunDamageTick + 8; sending at stunDamageTick + 7 executes on server tick stunDamageTick + 8.
            const rem = stunDamageTick + 7 - s.tick();
            if (rem > 0) await waitUntil(s, () => died || left() <= 0 || s.tick() >= stunDamageTick + 7, { timeoutTicks: rem });
        } else if (coins() > coins0) {
            const rem = clickTick + 2 - s.tick();
            if (rem > 0) await waitTicks(s, rem);
        }
    }
    thiefTicks += now() - th0;
    await check('pickpocketing');

    // ---- Step 2: the knife (ground spawn south of the castle), unless the account holds one.
    await takeKnife();

    // ---- Step 3: the best axe the coins buy at Bob's, when it is better than the axe held.
    // woodcut.rs2:220-240 uses an inventory axe identically to a worn axe, so skip optional equipping and walk-close the shop.
    const q0 = now();
    const want = buys(coins());
    if (want && better(want.cost)) {
        await walk(BOB_AT.x, BOB_AT.z, 2);
        const o = await s.bot.openShop(/^bob$/i);
        if (!o.success) lastFail = `openShop bob: ${o.message}`;
        else {
            const b = await s.bot.buyFromShop(want.re, 1);
            if (!b.success) lastFail = `buy ${want.name} axe: ${b.message}`;
        }
        if (has(want.re)) mark(`${want.name}axe`);
        shopTicks += now() - q0;
        await check('at Bob');
    } else if (tier(axeHeld()) < tier('iron')) console.log(`WARN only ${coins()} coins: keeping the ${axeHeld() ?? 'no'} axe`);
    axe = axeHeld();
    if (!axe) await end(false, 'no axe');
    // A pack axe goes in the weapon slot when Attack allows (gear requires.skills.attack): woodcut.rs2 uses a worn
    // axe the same as a held one, and the freed slot holds one more log a pack (when carrying full packs, swapping out
    // an earlier quest weapon like Bronze sword lets the bank visit deposit it for +1 log slot). WC_WIELD=0 disables.
    if (process.env.WC_WIELD !== '0') {
        const item = ((s.sdk.getInventory() ?? []) as any[]).find(i => new RegExp(`^${axe} axe$`, 'i').test(i.name));
        const hasWeapon = ((s.sdk.getEquipment?.() ?? []) as any[]).some(e => e && e.slot === 3);
        const need = item ? gearById(item.id)?.requires.skills.attack ?? 1 : Infinity;
        if (item && shouldWieldBestAxe({ hasWeapon, carryLogs: deferredStartBank || BANK_LOGS > 0 || BURN_TARGET > 0 || FLETCH_BANK, attackLevel: s.sdk.getSkill('Attack')?.baseLevel ?? 1, axeAttackReq: need })) {
            // equipItem's dismissBlockingUI intentionally skips an open bank modal; close it first so OpHeld lands.
            if (st()?.bank?.isOpen || st()?.modalOpen) {
                await s.direct({ type: 'closeModal', reason: 'SDK' });
                await waitUntil(s, () => died || (!st()?.bank?.isOpen && !st()?.modalOpen), { timeoutTicks: 3 });
            }
            await s.bot.equipItem(item);
            wielded = await waitUntil(s, () => ((s.sdk.getEquipment?.() ?? []) as any[]).some(e => e && e.slot === 3 && e.id === item.id), { timeoutTicks: 3 });
            if (!wielded) lastFail = `wield ${item.name} unobserved`;
        }
    }

    // ---- Step 3b: bank clutter (or fulfill a deferred Step 0 visit after buying the steel axe at Bob's).
    if (site.bank && (deferredStartBank || ((BANK_LOGS > 0 || BURN_TARGET > 0) && clutter() >= JUNK_MIN))) {
        const p = pos();
        if (!p || cheb(site.bank, p) > 14) await walk(site.bank.x, site.bank.z, 3);
        const opened = await openBankBoothDirect(s, { bankTile: site.bank, maxDist: 14, timeoutTicks: 18, stop: () => died || left() <= 0 });
        if (opened) {
            if (clutter() >= 1) await bankClutter();
            readBankedLogs();
            if (deferredStartBank) {
                const items = () => (st()?.bank?.items ?? []) as any[];
                readFletchBankCounts(items());
                const reqs: { id: number; amount: number; item: any }[] = [];
                const tinder = needTinder() ? items().find(i => TINDERBOX.test(i.name) && i.count > 0) : undefined;
                if (tinder) reqs.push({ id: tinder.id, amount: 1, item: tinder });
                const normalLog = process.env.WC_KNIFE !== '0' && slotOf(/^knife$/i) !== undefined && slotOf(NORMAL_LOGS) === undefined
                    ? items().find(i => NORMAL_LOGS.test(i.name) && i.count > 0)
                    : undefined;
                if (normalLog) reqs.push({ id: normalLog.id, amount: 1, item: normalLog });
                if (reqs.length > 0) {
                    const fastOk = hasFastBankDirect(s)
                        && (await withdrawBatchFast(s, reqs.map(r => ({ id: r.id, amount: r.amount })), fastBankWaitUntil(s), {
                            timeoutTicks: 8,
                            asNote: false,
                        })).ok;
                    if (!fastOk) {
                        for (const r of reqs) {
                            const w = await s.bot.withdrawItem(r.item, r.amount, { asNote: false });
                            if (!w.success) lastFail = `withdraw ${r.item.name}: ${w.message}`;
                        }
                    }
                }
                console.log(`WC_TOOLS_FROM_BANK ${JSON.stringify({ axe, knife: slotOf(/^knife$/i) !== undefined, tinderbox: slotOf(TINDERBOX) !== undefined, deferred: true })}`);
            }
        } else lastFail = 'openBank failed';
    }
    if (needTinder()) await end(false, 'WC_BURN_TARGET needs a tinderbox in the pack or the site bank');

    const combat = pos()?.combatLevel ?? 0;
    if (combat < site.minCombat) await end(false, `site ${siteName} needs combat ${site.minCombat}, the account has ${combat}`);

    // ---- Step 4: chop at the site to TARGET. Every 3 ticks, in one tick: knife on a normal log, "Make 1",
    // chop the tree (scripts/measure/wc-3tick.ts). With a bone: knife, Make 1 and Bury in one tick, Chop 2 ticks
    // later (the bury cycle above). Without a knife or a normal log: one click, the server chains.
    // The prayer guard stops here. Once Prayer has points it flicks a prayer (two clicks) before the cycle's inputs; the
    // server reads 5 user inputs a player a tick (ClientGameProtCategory USER_EVENT), so the rest of the cycle spills
    // into the next tick, and a Chop before the knife lets the fletch use a log. No site here needs a prayer.
    await releasePrayerGuard(s);
    const needsInitialRestock = !givers.length && BURY && (PRAYER_TARGET <= 0 || plvl() < PRAYER_TARGET) && BANK_BONES && !!site.bank && boneCount() === 0;
    if (!needsInitialRestock && !(await walk(site.anchor.x, site.anchor.z, 2))) lastFail = `walk to trees: ${lastFail}`;
    const make1 = componentId('skill_multi3:make1_a');
    const locClient = s.client as { locTypeOf?: (id: number) => { width?: number; length?: number } } | undefined;
    const edgeDist = (l: { x: number; z: number; id?: number; name?: string }, p: { worldX: number; worldZ: number }) =>
        treeEdgeDistance(p.worldX, p.worldZ, l, locClient);
    const besideTree = (l: { x: number; z: number; id?: number; name?: string }, p: { worldX: number; worldZ: number }) =>
        isBesideTreeLoc(p.worldX, p.worldZ, l, locClient);
    // stat_random(level, low, high): chance about (low x (99 - L) + high x (L - 1)) / 98 / 256.
    const chance = (t: (typeof TREES)[number]) => {
        const [lo, hi] = t.chance[axe!];
        const L = lvl();
        return Math.min(1, (lo * (99 - L) + hi * (L - 1)) / 98 / 256);
    };
    const banned = new Map<string, number>();
    const key = (l: { x: number; z: number }) => `${l.x},${l.z}`;
    const typeOf = (l: any) => TREES.find(t => t.re.test(l.name) && l.optionsWithIndex?.some((o: any) => /chop/i.test(o.text)));
    const standing = (c: any) => (st()?.nearbyLocs ?? []).some((l: any) => l.x === c.x && l.z === c.z && l.id === c.id);
    const inSite = (l: Pt) => l.x >= site.box.x0 && l.x <= site.box.x1 && l.z >= site.box.z0 && l.z <= site.box.z1
        && site.avoid.every(a => Math.max(Math.abs(l.x - a.x), Math.abs(l.z - a.z)) > a.r);
    // At the site bank: keep knife and 1 normal log so each trip carries maximum bones (+1 bone/trip).
    const KEEP_LOGS = 1;
    // XP per tick for the expected stay at the tree, with the walk counted against the true 2x2/3x3 footprint perimeter.
    const longbowPlan = () => (FLETCH === 'longbow' ? fletchLongbowPlan(ONLY_TREE, flvl()) : null);
    const choose = (): any => {
        const p = pos();
        if (!p) return null;
        // Spare normal logs first, up to the count the cycles keep: one with givers or bank-bones, three in a plain run.
        const fewLogs = countItems(s, NORMAL_LOGS) < (givers.length || BANK_BONES || FLETCH || BANK_LOGS || BURN_TARGET ? KEEP_LOGS : 3) && slotOf(/^knife$/i) !== undefined;
        // With no normal log the knife cycle cannot run, and each roll takes 4 ticks, not 3 (woodcut.rs2 sets
        // %action_delay to map_clock + 3). The first log pays for a walk to any normal tree in the site: hosted run
        // 47657777378, adamant axe at Woodcutting 90, chose only willows (cycles=0) and gained 256,500-271,687 XP in
        // 1,180 ticks, 1.12-1.17x the steel axe with 386 knife cycles, against 1.5x per roll.
        const noKnifeLog = fewLogs && process.env.WC_KNIFE !== '0' && countItems(s, NORMAL_LOGS) === 0;
        const wantTree = longbowPlan()?.treeKind || ONLY_TREE;
        let best: any = null, bestScore = 0;
        for (const l of (st()?.nearbyLocs ?? []) as any[]) {
            if (l.reachable === false) continue;
            const t = typeOf(l);
            if (!t || lvl() < t.level || !inSite(l)) continue;
            if (wantTree && t.kind !== wantTree && !(fewLogs && t.kind === 'tree')) continue;
            if ((banned.get(key(l)) ?? 0) > now()) continue;
            const pc = chance(t);
            const walkT = edgeDist(l, p) / 2;
            let score = (t.xp * t.logs) / (walkT + 2 + (3 * t.logs) / pc);
            // Spare normal logs first: a missed 3-tick click can fletch one.
            if (fewLogs && t.kind === 'tree') score *= noKnifeLog ? 1000 : 3;
            if (score > bestScore) { bestScore = score; best = { ...l, kind: t.kind, op: l.optionsWithIndex.find((o: any) => /chop/i.test(o.text)).opIndex }; }
        }
        return best;
    };
    // Normal logs above the kept count, and every better log, go on the ground.
    const dropLogs = async () => {
        const d0 = now();
        const keepNorm = givers.length || BANK_BONES ? KEEP_LOGS : 4;
        for (let r = 0; r < 6 && !died; r++) {
            const inv = (s.sdk.getInventory() ?? []) as any[];
            const normal = inv.filter(i => NORMAL_LOGS.test(i.name)).slice(keepNorm);
            const slots = [...inv.filter(i => DROP_LOGS.test(i.name)), ...normal].map(i => i.slot);
            if (slots.length === 0) break;
            const sent = await dropSlotsBurst(a => s.direct(a), slots);
            // Skip trailing waitTicks(1) only when pack is already < 27 and this 1-slot drop leaves room inside USER_EVENT_CAP=5.
            if (slots.length <= 5) {
                if (sent === 1 && invLen() < 27) break;
                await waitTicks(s, 1);
                break;
            }
            await waitTicks(s, 1);
        }
        drops++;
        dropTicks += now() - d0;
    };
    let boneXp = 0;
    const canBank = () => BANK_BONES && !!site.bank && bankBones !== 0;
    const spareLogs = () => (s.sdk.getInventory() ?? []).filter((i: any) => DROP_LOGS.test(i.name)).length + Math.max(0, countItems(s, NORMAL_LOGS) - KEEP_LOGS);
    const restock = async () => {
        const b0 = now();
        banking = true;
        try {
            // Direct nearest booth Use-quickly (op2) skips closeDialog() and intermediate walkTo() stops.
            const p = pos();
            let opened = false;
            if (p && cheb(site.bank!, p) <= 14) {
                opened = await openBankBoothDirect(s, {
                    bankTile: site.bank!,
                    maxDist: 14,
                    timeoutTicks: 22,
                    stop: () => died || left() <= 0,
                    fallback: false,
                });
            }
            if (!opened) {
                if (!pos() || cheb(site.bank!, pos()!) > 14) {
                    if (!(await walk(site.bank!.x, site.bank!.z, 3))) { lastFail = `walk to bank: ${lastFail}`; return; }
                }
                opened = await openBankBoothDirect(s, {
                    bankTile: site.bank!,
                    maxDist: 14,
                    timeoutTicks: 18,
                    stop: () => died || left() <= 0,
                    fallback: true,
                });
            }
            if (!opened) { lastFail = 'openBank failed'; bankBones = 0; return; }
            readBankedLogs();

            const inv = (s.sdk.getInventory() ?? []) as any[];
            const heldBetter = inv.filter(i => DROP_LOGS.test(i.name)).length;
            const heldUnstrungBefore = inv.filter(i => i.id === 58).length;
            const items = () => (st()?.bank?.items ?? []) as any[];
            const depReqs: { id: number; slot: number; amount: number; count: number }[] = [];
            const seenDep = new Set<number>();
            const depositExtraClutter = (BANK_LOGS > 0 && !burnLeft()) || FLETCH_BANK;
            for (const item of inv) {
                const isTargetDep = DROP_LOGS.test(item.name)
                    || (FLETCH_BANK && BOWS.test(item.name))
                    || (ashTaken && item.id === 592)
                    || (depositExtraClutter && !KIT(item));
                if (!isTargetDep || seenDep.has(item.id)) continue;
                seenDep.add(item.id);
                depReqs.push({ id: item.id, slot: item.slot, amount: -1, count: inv.filter(x => x.id === item.id).length });
            }
            if (!buryOn()) {
                for (const id of BONE_IDS) {
                    if (seenDep.has(id)) continue;
                    const item = inv.find(i => i.id === id);
                    if (item) {
                        seenDep.add(id);
                        depReqs.push({ id, slot: item.slot, amount: -1, count: inv.filter(x => x.id === id).length });
                    }
                }
            }
            const normalTotal = countItems(s, NORMAL_LOGS);
            const extraNormal = normalTotal - KEEP_LOGS;
            const normalItem = inv.find(i => NORMAL_LOGS.test(i.name));
            let needNormalLogBack = false;
            if (extraNormal > 0 && normalItem) {
                if (isInstantBankAmount(extraNormal)) {
                    depReqs.push({ id: normalItem.id, slot: normalItem.slot, amount: extraNormal, count: extraNormal });
                } else {
                    depReqs.push({ id: normalItem.id, slot: normalItem.slot, amount: -1, count: normalTotal });
                    needNormalLogBack = true;
                }
            }

            if (buried > 0) boneXp = (pxp() - pxp0) / buried;
            const depRemovedSlots = sumCounts(depReqs);
            const projectedInvLen = inv.length - depRemovedSlots + (needNormalLogBack ? 1 : 0);
            const willHaveLog = normalTotal > 0;
            const fill = slotOf(/^knife$/i) !== undefined && willHaveLog;
            const freeAfter = 28 - projectedInvLen;
            const before = boneCount();
            const need = PRAYER_TARGET > 0 && boneXp > 0 ? Math.ceil((xpForLevel(PRAYER_TARGET) - pxp()) / boneXp) - before : Infinity;
            const room = !buryOn() ? 0 : Math.min(need, (fill ? 28 : 25) - projectedInvLen);
            const best = BONE_IDS.map(id => items().find(i => i.id === id && i.count > 0)).find(i => i);
            const wantBones = best && room > 0 ? Math.min(room, best.count) : 0;
            const useAllBones = wantBones > 0 && room >= freeAfter && best!.count >= freeAfter;
            const boneAmounts = wantBones <= 0 ? [] : useAllBones ? [-1] : decomposeInstantBankAmounts(wantBones);
            const noteMode = st()?.bank?.noteMode;

            // Single-tick combined deposit + bone withdraw burst within USER_EVENT_CAP=5 (bank slots never shift while open).
            if (
                hasFastBankDirect(s)
                && !needNormalLogBack
                && noteMode !== true
                && depReqs.length + boneAmounts.length > 0
                && depReqs.length + boneAmounts.length <= 5
            ) {
                for (const d of depReqs) {
                    await s.direct({ type: 'bankDeposit', slot: d.slot, amount: d.amount, reason: 'SDK' });
                }
                for (const amt of boneAmounts) {
                    await s.direct({ type: 'bankWithdraw', slot: best!.slot, amount: amt, reason: 'SDK' });
                }
                // WC_BANK_LOGS: the next tree's click goes out in the deposit's tick. The server runs the deposits first,
                // then the click closes the bank (OpLocHandler clearPendingAction) and walks there; the pack is the receipt.
                const needsMoreBowsAfterDeposit =
                    !FLETCH_BANK
                    || !FLETCH_USE_BANK_STRINGS
                    || willowLogsForBankStrings(fxp(), xpForLevel(FLETCH_TARGET), bankBowStrings, bankUnstrungLongbows + heldUnstrungBefore) > 0;
                if ((BANK_LOGS > 0 || (FLETCH_BANK && needsMoreBowsAfterDeposit)) && boneAmounts.length === 0 && depReqs.length + 2 <= 5) {
                    const next = choose();
                    if (next) {
                        await s.direct({ type: 'interactLoc', x: next.x, z: next.z, locId: next.id, optionIndex: next.op, reason: 'SDK' });
                        preApproach = next;
                    }
                }
                const depIds = new Set(depReqs.filter(d => d.id !== normalItem?.id).map(d => d.id));
                const depsSettled = () => {
                    const curInv = (s.sdk.getInventory() ?? []) as any[];
                    for (const id of depIds) if (curInv.some(i => i.id === id)) return false;
                    if (extraNormal > 0 && countItems(s, NORMAL_LOGS) > KEEP_LOGS) return false;
                    return true;
                };
                const bonesSettled = () => {
                    if (wantBones <= 0) return true;
                    if (useAllBones) {
                        const remBank = items().find(i => i.id === best!.id)?.count ?? 0;
                        return boneCount() >= before + freeAfter || invLen() >= 28 || (remBank === 0 && boneCount() > before);
                    }
                    return boneCount() >= before + wantBones;
                };
                await waitUntil(s, () => died || left() <= 0 || (depsSettled() && bonesSettled()), { timeoutTicks: 8 });
            } else {
                // Multi-tick fallback when >5 packets, non-instant normal-log excess, or noteMode reset is needed.
                if (depReqs.length > 0) {
                    if (hasFastBankDirect(s)) {
                        await depositBatchFast(s, depReqs.map(d => ({ id: d.id, amount: d.amount })), fastBankWaitUntil(s), { timeoutTicks: 8 });
                    } else {
                        for (const d of depReqs) {
                            const item = (s.sdk.getInventory() ?? []).find((i: any) => i.id === d.id);
                            if (item) { const r = await s.bot.depositItem(item, d.amount); if (!r.success) lastFail = `deposit ${item.name}: ${r.message}`; }
                        }
                    }
                }
                if (needNormalLogBack && slotOf(NORMAL_LOGS) === undefined) {
                    const logBank = items().find(i => NORMAL_LOGS.test(i.name) && i.count > 0);
                    if (logBank) {
                        if (hasFastBankDirect(s)) {
                            await withdrawBatchFast(s, [{ id: logBank.id, amount: 1 }], fastBankWaitUntil(s), { timeoutTicks: 8, asNote: false });
                        } else {
                            await s.bot.withdrawItem(logBank, 1, { asNote: false });
                        }
                    }
                }
                const freshBest = BONE_IDS.map(id => items().find(i => i.id === id && i.count > 0)).find(i => i);
                const freeNow = 28 - invLen();
                const roomNow = !buryOn() ? 0 : Math.min(need, (slotOf(/^knife$/i) !== undefined && slotOf(NORMAL_LOGS) !== undefined ? 28 : 25) - invLen());
                if (freshBest && roomNow > 0) {
                    const allNow = roomNow >= freeNow && freshBest.count >= freeNow;
                    const takeNow = Math.min(roomNow, freshBest.count);
                    if (hasFastBankDirect(s) && allNow) {
                        await withdrawBatchFast(s, [{ id: freshBest.id, amount: -1 }], fastBankWaitUntil(s), { timeoutTicks: 8, asNote: false });
                    } else if (hasFastBankDirect(s)) {
                        if (st()?.bank?.noteMode === true) {
                            await s.direct({ type: 'clickComponent', componentId: 5387, reason: 'SDK' });
                            await waitUntil(s, () => died || left() <= 0 || st()?.bank?.noteMode === false, { timeoutTicks: 6 });
                        }
                        if (st()?.bank?.noteMode !== true) {
                            const steps = decomposeInstantBankAmounts(takeNow);
                            for (let offset = 0; offset < steps.length && !died; offset += 5) {
                                const chunk = steps.slice(offset, offset + 5);
                                const prevB = boneCount();
                                const chunkSum = chunk.reduce((a, b) => a + b, 0);
                                for (const amt of chunk) {
                                    await s.direct({ type: 'bankWithdraw', slot: freshBest.slot, amount: amt, reason: 'SDK' });
                                }
                                await waitUntil(s, () => died || left() <= 0 || boneCount() >= prevB + chunkSum, { timeoutTicks: 6 });
                            }
                        } else {
                            const w = await s.bot.withdrawItem(freshBest, takeNow, { asNote: false });
                            if (!w.success) lastFail = `withdraw ${freshBest.name}: ${w.message}`;
                        }
                    } else {
                        const w = await s.bot.withdrawItem(freshBest, allNow ? -1 : takeNow, { asNote: false });
                        if (!w.success && !allNow) lastFail = `withdraw ${freshBest.name}: ${w.message}`;
                    }
                }
            }

            bankBones = countWhere(items(), i => BONE_IDS.includes(i.id));
            const depositedUnstrung = Math.max(0, heldUnstrungBefore - ((s.sdk.getInventory() ?? []) as any[]).filter(i => i.id === 58).length);
            readFletchBankCounts(items(), depositedUnstrung);
            // A withdrawal that gives no bone ends the restocks, so the bot does not walk the bank loop for nothing.
            if (BANK_BONES && room > 0 && boneCount() <= before) {
                console.log(`WARN restock gave no bones: bank ${JSON.stringify(items().slice(0, 8).map(i => [i.id, i.count]))} room=${room} ${lastFail}`);
                bankBones = 0;
            }
            const deposited = heldBetter - ((s.sdk.getInventory() ?? []) as any[]).filter(i => DROP_LOGS.test(i.name)).length;
            if (BANK_LOGS > 0 && deposited > 0) { logsBanked += deposited; tripLogs.push(deposited); tripStart = b0; }
            // Walk-closed bank: the next approach OPLOC1 / walk clears the bank modal synchronously without a closeBank tick.
            banks++;
        } finally {
            bones = boneCount();
            banking = false;
            bankTicks += now() - b0;
        }
        // No walk back: the next approach walks to the tree it picks, and with no tree in view the loop walks to the anchor.
    };
    // Bones go in the ground until Prayer reaches PRAYER_TARGET (no target: every bone held).
    const buryOn = () => BURY && (PRAYER_TARGET <= 0 || plvl() < PRAYER_TARGET);
    // Givers (WC_GIVERS, scripts/site-givers.ts) bring the bones to the trees, so the bot never banks for them. A pack
    // is the free slots of the bot's pack less two logs (the knife's normal log, held or to come, and the log of the
    // roll before the trade, which arrives too late to drop), and no more than PRAYER_TARGET needs less the bones held
    // and on the way. With givers the cycles keep one normal log, not four. When the pack has no bone, the bot trades with a ready
    // giver that stands next to it, right after a roll: the trade window stops the tree, so each trade costs its
    // ticks, and one full pack a trade gives the fewest trades.
    const giverSite = site.bank ? { bank: site.bank, ids: BONE_IDS } : undefined;
    if (givers.length && !giverSite) await end(false, `site ${siteName} has no bank for the givers`);
    const isLog = (i: any) => NORMAL_LOGS.test(i.name) || DROP_LOGS.test(i.name);
    const isBone = (i: any) => i.optionsWithIndex?.some((o: any) => /^bury$/i.test(o.text));
    const packSlots = () => Math.min(GIVER_PACK, 28 - (s.sdk.getInventory() ?? []).filter((i: any) => !isLog(i) && !isBone(i)).length - 2);
    const bonesLeft = () => {
        if (buried > 0) boneXp = (pxp() - pxp0) / buried;
        const need = PRAYER_TARGET > 0 && boneXp > 0 ? Math.ceil((xpForLevel(PRAYER_TARGET) - pxp()) / boneXp) : Infinity;
        return need - boneCount() - staged(givers);
    };
    const giverLeft = () => givers.some(g => !g.empty && (g.ready || g.flight)) || givers.some(g => !g.empty) && bonesLeft() > 0;
    const takeBones = async (g: Giver) => {
        const t0 = now();
        // Room for the whole pack: keep 1 normal log. When the final drop burst is <= 3 slots and satisfies the room
        // target, skip trailing waitTicks(1) so dropItem(<=3) + handOver's interactPlayer(2) fit within USER_EVENT_CAP=5.
        let pendingDropped = 0;
        for (let r = 0; r < 4 && 28 - invLen() + pendingDropped < g.n; r++) {
            const inv = (s.sdk.getInventory() ?? []) as any[];
            const keep = inv.find(i => NORMAL_LOGS.test(i.name));
            const slots = inv.filter(i => isLog(i) && i !== keep).map(i => i.slot);
            if (!slots.length) break;
            const deficit = g.n - (28 - invLen());
            const batch = deficit <= 5 ? slots.slice(0, Math.min(slots.length, Math.max(1, deficit))) : slots.slice(0, 5);
            await dropSlotsBurst(a => s.direct(a), batch);
            if (28 - invLen() + batch.length >= g.n && batch.length <= 3) {
                pendingDropped = batch.length;
                break;
            }
            await waitTicks(s, 1);
        }
        if (28 - invLen() + pendingDropped < g.n) await end(false, `no room for a giver pack of ${g.n}`);
        // A dialog makes the bot busy, and the server holds its trade request until the dialog closes (engine trace:
        // `act target=NetworkPlayer ... access=false modal=2` for 10 ticks, then a trade that did not reconcile). A
        // Woodcutting level from the last roll can still have its dialog queued, and two levels queue two dialogs.
        for (let r = 0; r < 4 && (s.sdk.getDialog()?.isOpen || lvl() > lastLvl); r++) {
            lastLvl = lvl();
            if (s.sdk.getDialog()?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitTicks(s, 1);
        }
        await handOver(s, g, () => died || left() <= 0);
        trades++;
        tradeTicks += now() - t0;
        bones = boneCount();
    };
    const prayerLeft = () => PRAYER_TARGET > 0 && buryOn() && (boneCount() > 0 || canBank() || giverLeft());
    const willowLogsNeeded = () =>
        FLETCH === 'longbow' && FLETCH_USE_BANK_STRINGS
            ? willowLogsForBankStrings(fxp(), xpForLevel(FLETCH_TARGET), bankBowStrings, bankUnstrungLongbows + heldUnstrungLongbows())
            : Infinity;
    const fletchLeft = () => !!FLETCH && flvl() < FLETCH_TARGET && willowLogsNeeded() > 0;
    const betterHeld = () => ((s.sdk.getInventory() ?? []) as any[]).filter(i => DROP_LOGS.test(i.name)).length;
    const bankLogsLeft = () => BANK_LOGS > 0 && logsBanked < BANK_LOGS;
    // WC_BURN_TARGET: the better logs Firemaking can burn, and the logs the target still needs (the XP a log is measured
    // at each burn, by log id; before the first, the config value).
    const burnLeft = () => BURN_TARGET > 0 && fmlvl() < BURN_TARGET;
    const burnable = () => ((s.sdk.getInventory() ?? []) as any[]).filter(i => DROP_LOGS.test(i.name) && canBurn(i.id, fmlvl()));
    const burnXp = new Map<number, number>();
    const burnNeed = () => {
        if (!burnLeft()) return 0;
        const id = burnable()[0]?.id;
        const per = id === undefined ? 0 : burnXp.get(id) ?? burnXpGuess(id);
        return per > 0 ? burnLogsNeeded(xpForLevel(BURN_TARGET), fmxp(), per) : Infinity;
    };
    const burnTiles = burnLineTiles(BURN_LINES[siteName] ?? []);
    const burnRefused = new Map<string, number>();
    const fireAt = (t: BurnTile) => (st()?.nearbyLocs ?? []).some((l: any) => l.x === t.x && l.z === t.z && /^fire$/i.test(l.name));
    const burnBlocked = (t: BurnTile) => fireAt(t) || (burnRefused.get(key(t)) ?? -1) > now();
    // Run to a line tile with the server's path (MoveClick also closes a level-up dialog), until on it or still.
    const walkToTile = async (t: BurnTile) => {
        const w0 = now();
        await s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
        let prev = pos();
        for (let k = 0; k < 20 && !died; k++) {
            await waitTicks(s, 1);
            const p = pos();
            if (p && p.worldX === t.x && p.worldZ === t.z) break;
            if (k >= 1 && p && prev && p.worldX === prev.worldX && p.worldZ === prev.worldZ) break;
            prev = p;
        }
        burnWalkTicks += now() - w0;
    };
    // Burn n logs on the site's burn line, starting at the free main tile nearest the player (wc-burn.ts BURN_LINES).
    // A fire pushes the player one tile west; a run of 2 tiles or less to the next free tile fits in the free tick
    // before the next light, so the chain keeps 4 ticks a log.
    const burnPass = async (n: number) => {
        const b0 = now();
        burnPasses++;
        let lit = 0, cursor = -1, misses = 0, allBurning = 0;
        const trace = process.env.WC_BURN_TRACE === '1'
            ? (step: string) => { const q = pos(); console.log(`WC_BURN_TRACE t=${now()} ${step} at=${q?.worldX},${q?.worldZ} lit=${lit}/${n} misses=${misses} burnable=${burnable().length} fires=${burnTiles.filter(fireAt).map(key).join(';')}`); }
            : () => {};
        trace('pass');
        while (lit < n && burnLeft() && misses < 4 && !died && left() > 0) {
            const item = burnable()[0], tb = slotOf(TINDERBOX), p = pos();
            trace(`step item=${item?.id} tb=${tb}`);
            if (!item || tb === undefined || !p) break;
            const here = burnTiles.findIndex(t => t.x === p.worldX && t.z === p.worldZ);
            if (here < 0 || burnBlocked(burnTiles[here]!)) {
                // The next free tile in line order when it is a run of 2 tiles or less (one tick), else the nearest free
                // main tile, else a spare one. With every tile burning, wait for a fire to go out.
                let k = cursor >= 0 ? nextBurnTile(burnTiles, cursor, burnBlocked) : -1;
                if (k >= 0 && (cheb(burnTiles[k]!, p) > 2 || (burnTiles[k]!.spare && !burnTiles[cursor % burnTiles.length]!.spare))) k = -1;
                if (k < 0) k = burnStartTile(burnTiles, { x: p.worldX, z: p.worldZ }, burnBlocked);
                if (k < 0) {
                    if (++allBurning > 200) { lastFail = 'every burn line tile burns'; break; }
                    await waitTicks(s, 1);
                    continue;
                }
                cursor = k;
                await walkToTile(burnTiles[k]!);
                const q = pos();
                if (!q || q.worldX !== burnTiles[k]!.x || q.worldZ !== burnTiles[k]!.z) { misses++; burnRefused.set(key(burnTiles[k]!), now() + 50); }
                continue;
            }
            cursor = here;
            const msg0 = Math.max(0, ...(st()?.gameMessages ?? []).map((m: any) => m.observationId ?? 0));
            const fresh = (re: RegExp) => (st()?.gameMessages ?? []).some((m: any) => (m.observationId ?? 0) > msg0 && re.test(m.text));
            const x0 = fmxp(), n0 = heldId(item.id);
            let armed = false;
            if (lit === 0 && misses === 0 && typeof s.direct === 'function') {
                await reserveUserEvents(s, 3);
                armed = await preArmFiremakingKnife(s, componentId('skill_multi3:make1_a'), {
                    type: 'useItemOnItem',
                    sourceSlot: tb,
                    targetSlot: item.slot,
                    reason: 'SDK',
                });
            }
            if (!armed) await s.direct({ type: 'useItemOnItem', sourceSlot: tb, targetSlot: item.slot, reason: 'SDK' });
            let gain = 0;
            // A roll fails at low Firemaking (each try 4 ticks): wait up to 5 tries. Close any Firemaking level-up
            // dialog immediately so the server's queued p_opobj(4) resumes without waiting 6 ticks, and never send
            // interactGroundItem when the Ironman ground gate would refuse it.
            for (let k = 1; k <= 24 && !died; k++) {
                await waitTicks(s, 1);
                if (fmxp() > x0) { gain = fmxp() - x0; break; }
                if (fresh(/can't light a fire here/i)) break;
                if (s.sdk.getDialog()?.isOpen || st()?.modalOpen) {
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    modalCloses++;
                }
                if (k % 6 === 0) {
                    const g = (st()?.groundItems ?? []).find((i: any) => i.id === item.id && i.x === p.worldX && i.z === p.worldZ) as any;
                    if (heldId(item.id) < n0 && g) {
                        if (canSessionLootGroundItem(s, g)) {
                            const op = g.optionsWithIndex?.find((o: any) => /^light$/i.test(o.text))?.opIndex ?? 4;
                            await s.direct({ type: 'interactGroundItem', x: g.x, z: g.z, itemId: g.id, optionIndex: op, reason: 'SDK' });
                            burnRelights++;
                        } else if (fmlvl() >= 50) {
                            break;
                        }
                    } else if (heldId(item.id) >= n0) {
                        const t2 = slotOf(TINDERBOX), l2 = burnable()[0];
                        if (t2 !== undefined && l2) { await s.direct({ type: 'useItemOnItem', sourceSlot: t2, targetSlot: l2.slot, reason: 'SDK' }); burnRelights++; }
                    }
                }
            }
            if (gain <= 0) {
                burnRefusals++;
                misses++;
                burnRefused.set(key(burnTiles[here]!), now() + 200);
                lastFail = `burn at ${key(burnTiles[here]!)}: no XP`;
                continue;
            }
            burnXp.set(item.id, gain);
            if (saveAsh && ashTaken < QUEST_ASH_TARGET) recordQuestFire(questFires, previousFires, key(burnTiles[here]!), now());
            burnt++;
            lit++;
            misses = 0;
            cursor = here + 1;
            // The push sets p_delay(0): a message in the next tick is refused, so the next light waits one tick.
            await waitTicks(s, 1);
        }
        burnTicks += now() - b0;
    };
    const heldId = (id: number) => countById(((s.sdk.getInventory() ?? []) as any[]), id);
    const closeModals = async () => {
        if (!s.sdk.getDialog()?.isOpen && !st()?.modalOpen) return;
        await s.direct({ type: 'closeModal', reason: 'SDK' });
        modalCloses++;
        await waitTicks(s, 1);
    };
    const takeQuestAshes = async (packSize: number, from: 'burn' | 'trees'): Promise<boolean> => {
        const taken0 = ashTaken;
        while (shouldCollectQuestAsh({ saveAsh, ashTaken, burnNeed: burnNeed(), packSize })
            && questAshMoment({ afterBurn: from === 'burn', burnNeed: burnNeed(), packHeld: invLen() }) && !died && left() > 0) {
            const ground = s.sdk.getState()?.groundItems ?? [];
            const mayTake = (item: (typeof ground)[number]) => canSessionLootGroundItem(s, item);
            const ash = passAsh(ground, questFires, now(), mayTake) ?? passAsh(ground, previousFires, now(), mayTake);
            const before = heldId(592);
            if (!ash || !(await s.bot.pickupItem(ash)).success || heldId(592) <= before) break;
            const tile = key(ash);
            previousFires.delete(tile);
            if (now() - (questFires.get(tile) ?? now()) >= 100) questFires.delete(tile);
            ashTaken++;
            console.log(`WC_QUEST_ASH at=${ash.x},${ash.z} t=${now()} collected=${ashTaken} from=${from}`);
        }
        return ashTaken > taken0;
    };
    // Up to 5 attaches a tick (USER_EVENT_CAP), 15 items each, until a tick changes nothing twice.
    const attach = async (src: number, dst: number): Promise<number> => {
        let made = 0, stall = 0;
        while (stall < 2 && left() > 0 && !died) {
            await closeModals();
            const inv = (s.sdk.getInventory() ?? []) as any[];
            const a = inv.find(i => i.id === src), b = inv.find(i => i.id === dst);
            if (!a || !b) break;
            const before = Math.min(heldId(src), heldId(dst));
            for (let k = 0; k < Math.min(5, Math.ceil(before / 15)); k++) {
                await s.direct({ type: 'useItemOnItem', sourceSlot: a.slot, targetSlot: b.slot, reason: 'SDK' });
            }
            await waitTicks(s, 1);
            const after = Math.min(heldId(src), heldId(dst));
            if (after < before) { made += before - after; stall = 0; } else stall++;
        }
        return made;
    };
    // A full pack: Make X on the kept logs (the server cuts one each 2 ticks), then drop the bows or tip the shafts.
    // PRODUCTION_FAST_MENU=0 keeps the menu waits.
    let fastMenu = process.env.PRODUCTION_FAST_MENU !== '0';
    // Keep a log for the knife reset and cut as soon as the other logs cover the remaining XP.
    let shaftXpPerLog = 0;
    const normalHeld = () => ((s.sdk.getInventory() ?? []) as any[]).filter(i => NORMAL_LOGS.test(i.name)).length;
    const shaftLogsEnough = () => FLETCH === 'shafts' && fletchLeft() && lvl() >= TARGET && !prayerLeft() && !bankLogsLeft()
        && normalHeld() - KEEP_LOGS >= shaftLogsNeeded(fxp(), xpForLevel(FLETCH_TARGET), shaftXpPerLog);
    const willowLogsEnough = () => {
        if (FLETCH !== 'longbow' || !fletchLeft() || lvl() < TARGET || prayerLeft() || bankLogsLeft()) return false;
        if (FLETCH_USE_BANK_STRINGS) return betterHeld() > 0 && betterHeld() >= willowLogsNeeded();
        const lp = longbowPlan()!;
        const held = ((s.sdk.getInventory() ?? []) as any[]).filter(i => lp.logRe.test(i.name)).length - lp.keepLogs;
        const need = longbowLogsNeeded(fxp(), xpForLevel(FLETCH_TARGET), lp.xpPerLog);
        return held > 0 && need > 0 && held >= need;
    };
    const fletchPack = async () => {
        const f0 = now();
        fletchCalls++;
        const lp = longbowPlan();
        const isTarget = (i: any) => (lp ? lp.logRe.test(i.name) : NORMAL_LOGS.test(i.name));
        const keep = lp ? lp.keepLogs : KEEP_LOGS;
        const menu = lp ? lp.menu : 'skill_multi3';
        const slot = lp ? lp.slot : 'a';
        const count = () => ((s.sdk.getInventory() ?? []) as any[]).filter(isTarget).length;
        const fx0 = fxp(), n0 = count();
        const cutLimit = FLETCH === 'longbow' && FLETCH_USE_BANK_STRINGS ? willowLogsNeeded() : Infinity;
        const cutMenu = `${menu}:make1_${slot}`;
        let cutThisPack = 0;
        for (let r = 0; r < 12 && count() > keep && cutThisPack < cutLimit && left() > 0 && !died; r++) {
            const want = Math.min(count() - keep, cutLimit - cutThisPack);
            if (want <= 0) break;
            const opt = fastMenu
                ? twoTickMenuBatchOption(cutMenu, want, count(), canSendCountNow(s.client))
                : fletchLogMenuOption(menu, slot, want, count() - keep);
            const button = componentId(opt.component);
            const fast = fastMenu && (!opt.makeX || canSendCountNow(s.client));
            if (!fast && st()?.modalOpen) await closeModals();
            const knife = slotOf(/^knife$/i);
            const log = ((s.sdk.getInventory() ?? []) as any[]).find(isTarget);
            if (knife === undefined || !log) await end(false, 'fletch needs a knife and a log');
            if (fast) {
                // One tick (crafting-production.ts runInventoryBank): use the knife (the menu opens), click the button
                // (it resumes) and send the count (it resumes p_countdialog). Re-triggering on each cut tick keeps the
                // exact 2-tick %action_delay rhythm (cut_logs.rs2:80-109) and clears level-up banners in 0 extra ticks.
                await reserveUserEvents(s, opt.makeX ? 3 : 2);
                await s.direct({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: log.slot, reason: 'SDK' });
                await s.direct({ type: 'clickComponent', componentId: button, reason: 'SDK' });
                if (opt.makeX) sendCountNow(s.client, opt.count);
            } else {
            const hadDlg = Boolean(st()?.dialog?.isOpen);
            const openTick = now();
            await s.direct({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: log.slot, reason: 'SDK' });
            const opened = await waitUntil(s, () => died || Boolean((st()?.dialog?.isOpen && (!hadDlg || now() > openTick)) || st()?.interface?.isOpen), { timeoutTicks: 4 });
            if (!opened) continue;
            await s.direct({ type: 'clickComponent', componentId: button, reason: 'SDK' });
            }
            if (opt.makeX && !fast) {
                const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
                if (typeof c?.isChatBackInputOpen === 'function') await waitUntil(s, () => died || Boolean(c.isChatBackInputOpen?.()), { timeoutTicks: 4 });
                if (typeof s.sdk.sendCountDialog === 'function') await s.sdk.sendCountDialog(opt.count);
                else await s.direct({ type: 'submitCountDialog', value: opt.count, reason: 'SDK' });
            }
            // Re-send OpHeldU + IfButton immediately on each cut tick T so it runs on T+1 with sub(%action_delay, map_clock) = 1,
            // firing the next bow on T+2 (2.00t/log vs 3.00t/log auto-chain) and clearing any level-up dialog in 0 extra ticks.
            let prev = count(), idle = 0;
            while (count() > keep && cutThisPack < cutLimit && idle < 4 && left() > 0 && !died) {
                await waitTicks(s, 1);
                const n = count();
                if (n < prev) {
                    const d = prev - n;
                    logsCut += d;
                    cutThisPack += d;
                    prev = n;
                    idle = 0;
                    const remWant = Math.min(n - keep, cutLimit - cutThisPack);
                    if (fast && remWant > 0 && left() > 0 && !died && !st()?.player?.delayed) {
                        const reOpt = twoTickMenuBatchOption(cutMenu, remWant, n, canSendCountNow(s.client));
                        const reKnife = slotOf(/^knife$/i);
                        const reLog = ((s.sdk.getInventory() ?? []) as any[]).find(isTarget);
                        if (reKnife !== undefined && reLog && (!reOpt.makeX || canSendCountNow(s.client))) {
                            await reserveUserEvents(s, reOpt.makeX ? 3 : 2);
                            await s.direct({ type: 'useItemOnItem', sourceSlot: reKnife, targetSlot: reLog.slot, reason: 'SDK' });
                            await s.direct({ type: 'clickComponent', componentId: componentId(reOpt.component), reason: 'SDK' });
                            if (reOpt.makeX) sendCountNow(s.client, reOpt.count);
                            continue;
                        }
                    }
                } else {
                    idle++;
                }
                if (st()?.dialog?.isOpen) break;
            }
            if (fast) {
                clearCountFlag(s.client);
                // A one-tick start that cut nothing falls back to the menu waits for the rest of the run.
                if (count() - keep >= want) fastMenu = false;
            }
            if (process.env.FLETCH_TRACE === '1') console.log(`FLETCH_PASS r=${r} want=${want} left=${count() - keep} idle=${idle} fast=${fast} at=${now() - f0}`);
        }
        const bankBowsNow = shouldBankFletchedLongbows({
            fletchBank: FLETCH_BANK,
            useBankStrings: FLETCH_USE_BANK_STRINGS,
            bankRead: fletchBankRead,
            bankStrings: bankBowStrings,
            bankUnstrung: bankUnstrungLongbows,
        });
        if (FLETCH === 'longbow' && bankBowsNow && site.bank) {
            const held = ((s.sdk.getInventory() ?? []) as any[]).filter(i => BOWS.test(i.name)).length;
            await restock();
            bowsBanked += held - ((s.sdk.getInventory() ?? []) as any[]).filter(i => BOWS.test(i.name)).length;
        } else if (FLETCH === 'longbow') {
            const moreWork = lvl() < TARGET || prayerLeft() || fletchLeft() || bankLogsLeft() || burnLeft();
            if (moreWork) {
                // One burst of 5 bows frees the pack; each 3-tick cycle then drops one more bow at no cost.
                const slots = ((s.sdk.getInventory() ?? []) as any[]).filter(i => BOWS.test(i.name)).map(i => i.slot).slice(0, 5);
                await closeModals();
                bowsDropped += await dropSlotsBurst(a => s.direct(a), slots);
                await waitTicks(s, 1);
            }
        } else {
            headlessMade += await attach(FEATHER, SHAFT);
            for (const tip of ARROWHEADS) if (heldId(tip) > 0 && heldId(HEADLESS) > 0) arrowsMade += await attach(tip, HEADLESS);
        }
        if (FLETCH === 'shafts' && n0 > count() && fxp() > fx0) shaftXpPerLog = (fxp() - fx0) / (n0 - count());
        fletchTicks += now() - f0;
    };

    let cur: any = null, moved = false, lastLvl = lvl(), spot = 0;
    // A tree clicked in a deposit's tick (restock): the approach waits for it without a second click.
    let preApproach: any = null;
    const spots = [site.anchor, ...(site.more ?? [])];
    let lastXp = xp(), lastGain = now();
    for (let i = 0; i < 20000 && (lvl() < TARGET || prayerLeft() || fletchLeft() || bankLogsLeft() || burnLeft()) && !died && left() > 0; i++) {
        checkLevels();
        const x = xp();
        if (x > lastXp) { lastXp = x; lastGain = now(); }
        const failed = givers.find(g => g.failure);
        if (failed) await end(false, `giver ${failed.s.name}: ${failed.failure}`);
        if (givers.length && buryOn()) {
            for (const g of givers) if (!g.ready && !g.flight && !g.empty && bonesLeft() > 0) void stage(g, giverSite!, Math.min(packSlots(), bonesLeft()), s);
            if (boneCount() === 0) {
                const g = givers.find(g => g.ready);
                if (g && beside(g, s)) { await takeBones(g); lastGain = now(); continue; }
                if (g) refollow(g, s);
            }
        }
        if (!givers.length && buryOn() && boneCount() === 0 && canBank()) { await restock(); cur = null; lastGain = now(); continue; }
        // A full pack with bones to bury empties itself: each bury cycle takes a bone before its Chop. With one slot
        // free and no normal log yet, the plain chain fills that slot with the knife's log.
        const knifeAndLog = slotOf(/^knife$/i) !== undefined && slotOf(NORMAL_LOGS) !== undefined;
        const packCap = wcPackFullAt(knifeAndLog);
        // WC_BANK_LOGS banks the last part pack as soon as it makes up the target.
        // WC_BURN_TARGET burns first: the banked logs are the ones left after the Firemaking target.
        const lastLogs = bankLogsLeft() && !burnLeft() && betterHeld() > 0 && logsBanked + betterHeld() >= BANK_LOGS;
        const burnN = BURN_TARGET > 0 ? burnNow({ burnable: burnable().length, need: burnNeed(), packFull: invLen() >= packCap }) : 0;
        if ((invLen() >= packCap || lastLogs || burnN > 0 || shaftLogsEnough() || willowLogsEnough()) && !(buryOn() && boneCount() > 0 && (knifeAndLog || invLen() < 28))) {
            if (burnLeft() && burnN === 0 && betterHeld() > 0) await end(false, `Firemaking ${fmlvl()} burns none of the logs held`);
            // The bank when bones are wanted or held (past PRAYER_TARGET they go back in); else the logs go on the
            // ground, which takes fewer ticks than the walk to the bank.
            if (burnN > 0) {
                const before = burnt;
                await burnPass(burnN);
                if (burnt === before) await end(false, `burn pass lit no log: ${lastFail}`);
                await takeQuestAshes(Math.max(1, burnN), 'burn');
            } else if (FLETCH) await fletchPack();
            else if (BANK_LOGS > 0 && site.bank && spareLogs() > 0) await restock();
            else if (canBank() && (buryOn() || boneCount() > 0) && spareLogs() > 0) await restock(); else await dropLogs();
            const stillRunning = lvl() < TARGET || prayerLeft() || fletchLeft() || bankLogsLeft() || burnLeft();
            if (invLen() >= packCap && stillRunning) await end(false, 'pack full with no log to bank or drop');
            cur = null; continue;
        }
        if (cur && !standing(cur)) cur = null;
        if (await takeQuestAshes(1, 'trees')) { cur = null; continue; }
        // About 5 expected logs' worth of rolls (3 ticks each) with none: willow with an iron axe is 15% a roll, so a
        // fixed 30 ticks would leave a good tree one time in five.
        const stall = cur ? Math.max(30, Math.ceil(15 / chance(TREES.find(t => t.kind === cur.kind)!)) + 10) : 0;
        if (cur && now() - lastGain > stall) {
            // No log for that long: the tree is out of reach (or a bad pick). Leave it for 100 ticks.
            banned.set(key(cur), now() + 100);
            bans++;
            lastFail = `no xp in ${stall} ticks at ${cur.kind} ${key(cur)}`;
            cur = null;
        }
        if (!cur) {
            const early = preApproach && standing(preApproach) ? preApproach : null;
            preApproach = null;
            const t = early ?? choose();
            // Away from the main spot (either via spot switch or drifting toward secondary trees), a tree kind better
            // than the best in view sends the bot back to the main spot, which holds the site's best trees.
            const pAt = pos();
            const unlocked = Math.max(...TREES.filter(k => k.level <= lvl()).map(k => k.level));
            if (!early && (spot !== 0 || (pAt && cheb(site.anchor, pAt) > 14)) && t && (TREES.find(k => k.kind === t.kind)?.level ?? 0) < unlocked) {
                spot = 0;
                await walk(site.anchor.x, site.anchor.z, 2);
                continue;
            }
            if (!t) {
                // No tree in view: the next spot of the site (the trees respawn meanwhile), or a wait at a site of one.
                const p = pos(), a = spots[spot]!;
                if (!p || cheb(a, p) > 4) await walk(a.x, a.z, 2);
                else if (spots.length > 1) { spot = (spot + 1) % spots.length; await walk(spots[spot]!.x, spots[spot]!.z, 2); }
                else { await waitTicks(s, 1); noTreeTicks++; }
                continue;
            }
            // A tree 4 footprint-perimeter tiles or less away (while not inside an open bank modal): the next knife
            // cycle clicks it directly so the 2-tile/tick run arrives before the T+2 roll.
            const p = pos();
            if (!early && p && !st()?.bank?.isOpen && process.env.WC_QUICK !== '0' && edgeDist(t, p) <= 4 && process.env.WC_KNIFE !== '0' && slotOf(/^knife$/i) !== undefined && slotOf(NORMAL_LOGS) !== undefined) {
                cur = t;
                moved = true;
                quick++;
                kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
                lastGain = now();
                continue;
            }
            // Direct OPLOC1 clears any open chatbox dialog or bank modal synchronously (OpLocHandler.clearPendingAction);
            // break immediately when beside the true 2x2/3x3 footprint instead of waiting 1-2 stationary ticks.
            const a0 = now();
            if (!early) await s.direct({ type: 'interactLoc', x: t.x, z: t.z, locId: t.id, optionIndex: t.op, reason: 'SDK' });
            approaches++;
            let prev = pos();
            for (let k = 0; k < 25 && !died; k++) {
                await waitTicks(s, 1);
                const p = pos();
                if (p && besideTree(t, p)) break;
                if (!standing(t)) break;
                if (k >= 1 && p && prev && p.worldX === prev.worldX && p.worldZ === prev.worldZ) break;
                prev = p;
            }
            approachTicks += now() - a0;
            cur = t;
            kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
            lastGain = now();
            continue;
        }
        const knife = process.env.WC_KNIFE === '0' ? undefined : slotOf(/^knife$/i), log = slotOf(NORMAL_LOGS);
        // A Woodcutting level from the last roll queues its level-up dialog (levelup.rs2, engine queue). The queue runs
        // only when the player is not delayed and has no window open (Player.ts canAccess), so after a bury it runs in
        // tick A+1 and holds back the Prayer level-up of the same bury to tick A+2, after the Chop's input: the dialog
        // then blocks the roll. This cycle has no bury, and the dialog is closed in tick A+1 (CloseModal is read while
        // delayed and acted on before the interaction, Player.ts processQueues), so the roll in A+2 runs.
        const levelled = lvl() > lastLvl;
        lastLvl = lvl();
        const b = buryOn() && !moved && !levelled ? bone() : undefined;
        moved = false;
        // One spare log goes on the ground at the start of each cycle (drop.rs2 has no delay; OpHeld drops only the
        // interaction, which the cycle sets again), staying within USER_EVENT_CAP=5 (drop 1 + knife 1 + make1 1 + oploc 2).
        const inv = (s.sdk.getInventory() ?? []) as any[];
        // WC_FLETCH keeps the logs it cuts: longbow drops only spare normal logs, shafts only better logs.
        const spare = (FLETCH === 'longbow'
            ? (longbowPlan()?.treeKind === 'tree'
                ? inv.find(i => BOWS.test(i.name)) ?? inv.find(i => DROP_LOGS.test(i.name))
                : inv.find(i => BOWS.test(i.name)) ?? inv.filter(i => NORMAL_LOGS.test(i.name))[KEEP_LOGS])
            : FLETCH === 'shafts' ? inv.find(i => DROP_LOGS.test(i.name))
            : BANK_LOGS > 0 || burnLeft() ? inv.filter(i => NORMAL_LOGS.test(i.name))[KEEP_LOGS]
            : inv.find(i => DROP_LOGS.test(i.name)) ?? inv.filter(i => NORMAL_LOGS.test(i.name))[givers.length || BANK_BONES ? KEEP_LOGS : 4])?.slot as number | undefined;
        const k0 = now();
        if (tripStart >= 0 && knife !== undefined && log !== undefined) { tripTicks.push(k0 - tripStart); tripStart = -1; }
        if (spare !== undefined && knife !== undefined && log !== undefined) { await s.direct({ type: 'dropItem', slot: spare, reason: 'SDK' }); cycleDrops++; }
        if (knife === undefined || log === undefined) {
            // Click-once chain: click again only after a level-up dialog closed it.
            if (await closeDialog()) {
                await s.direct({ type: 'interactLoc', x: cur.x, z: cur.z, locId: cur.id, optionIndex: cur.op, reason: 'SDK' });
                plainClicks++;
            }
            await waitTicks(s, 1);
        } else if (b) {
            // The bury cycle: the bury drops the interaction and the fletch, the delay holds one tick, the Chop rolls.
            await s.direct({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log, reason: 'SDK' });
            await s.direct({ type: 'clickComponent', componentId: make1, reason: 'SDK' });
            await s.direct({ type: 'useInventoryItem', slot: b.slot, optionIndex: b.op, reason: 'SDK' });
            await waitTicks(s, 2);
            if (!standing(cur)) {
                const pNow = pos();
                const next = choose();
                if (next && pNow && besideTree(next, pNow)) {
                    cur = next;
                    kinds[cur.kind] = (kinds[cur.kind] ?? 0) + 1;
                    if (st()?.modalOpen) { await s.direct({ type: 'closeModal', reason: 'SDK' }); modalCloses++; }
                    await s.direct({ type: 'interactLoc', x: cur.x, z: cur.z, locId: cur.id, optionIndex: cur.op, reason: 'SDK' });
                    cycles++;
                    buryCycles++;
                    await waitTicks(s, 1);
                } else {
                    cur = null;
                    cycles++;
                    buryCycles++;
                }
            } else {
                if (st()?.modalOpen) { await s.direct({ type: 'closeModal', reason: 'SDK' }); modalCloses++; }
                await s.direct({ type: 'interactLoc', x: cur.x, z: cur.z, locId: cur.id, optionIndex: cur.op, reason: 'SDK' });
                cycles++;
                buryCycles++;
                await waitTicks(s, 1);
            }
        } else {
            // The knife-on-log also closes a level-up dialog.
            await s.direct({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log, reason: 'SDK' });
            await s.direct({ type: 'clickComponent', componentId: make1, reason: 'SDK' });
            await s.direct({ type: 'interactLoc', x: cur.x, z: cur.z, locId: cur.id, optionIndex: cur.op, reason: 'SDK' });
            // The server refuses the click on a tree that fell in this tick, and without the close the queued cut takes the log.
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            cycles++;
            await waitTicks(s, 1);
            // A level-up dialog that opened after the cycle's inputs blocks the tree until it closes.
            if (s.sdk.getDialog()?.isOpen) { await s.direct({ type: 'closeModal', reason: 'SDK' }); modalCloses++; }
            await waitTicks(s, 2);
        }
        chopTicks += now() - k0;
    }
    await closeDialog();
    checkLevels();
    const ok = lvl() >= TARGET && (PRAYER_TARGET <= 0 || plvl() >= PRAYER_TARGET) && !fletchLeft() && !bankLogsLeft() && !burnLeft() && !died;
    await end(ok, died ? 'died' : lvl() < TARGET ? `woodcutting ${lvl()} < ${TARGET}` : fletchLeft() ? `fletching ${flvl()} < ${FLETCH_TARGET}`
        : bankLogsLeft() ? `banked ${logsBanked} < ${BANK_LOGS} logs` : burnLeft() ? `firemaking ${fmlvl()} < ${BURN_TARGET}` : `prayer ${plvl()} < ${PRAYER_TARGET}`);
} catch (e) { await finish(sessions(), false, String(e)); }
