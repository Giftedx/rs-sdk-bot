// Plays one row of the planner's optimized order (plan-stages.ts) as a run-module.ts stage module:
//   bun scripts/ironman-live-run/run-module.ts --script scripts/ironman-live-run/plan-row-live.ts --account <name> --row <id>
// Adjacent steps inside a row run in-process through the host script rewriter (packages/core/src/host.ts) and share
// one continuous session via borrowSession(), avoiding per-step child spawns, logins, logouts, and re-bank ticks.
// STAGE_STATE is emitted from the final active session right before its own logout (no extra receipt login).
//
// Before each step the module reads the account's status file (packages/core/src/status.ts, written by every login).
// A step whose quest is complete, or whose trained skill is already at the step's level, is skipped: no stage trains a
// skill past its planner target or past 99. A row whose every step is skipped that way (or supplies only such rows,
// skipAtLevel) skips with no bank pass and no coin farm. A row that spends coins first farms only the shortfall, at the planner's
// knight rate, and only once Thieving is at 99 (thieve-knights). A gap row stops the run before any login.
// The live watcher's graceful-abort flag stops a running step too: the module writes the account's stop file, which
// every openBot login reads each 25 ticks and then settles and logs out (packages/core/src/bot/open.ts), and removes
// that stop file once the step exits. A stop file that was there before the step is the owner's and stays.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { inspect } from 'node:util';
import { executionContext, throwIfExecutionAborted } from '../../vendor/rs-sdk/sdk/execution-context';
import { stripSensitiveEnv } from '../../packages/core/src/base-env';
import { openBankOrChest, tryOpenBankerNpc } from '../../packages/core/src/bank-trip';
import {
    RELOG_LOGOUT, RELOG_REOPEN, accountOf, getWorld, bindHostedScope, currentHostedScope, finishHooks, ledgerOf, openBot, openHooks, rawConsole, relogLogout, serverFromEnv,
    BORROWED_FROM, borrowedFrom, deathRecordOf, deathRecoveryOf, forceOut, isForcedOut, isStopOverdue, setRelogHook, settle, settleTargets, type DeathRecord, type OpenBotOptions,
    tilesFromRespawn,
} from '../../packages/core/src/bot';
import { parseStep, type Step } from '../../packages/core/src/chain-step';
import { hostedOpenOptions, openingsEnd } from '../../packages/core/src/host';
import {
    BOT_LOAD_FILTER, BOT_Q, SCRIPT_FN_LOAD_FILTER, SCRIPT_FN_Q,
    botWrapper, hostedCallableSource,
} from '../../packages/core/src/host-rewrite';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { markRecords } from '../../packages/core/src/tick-record';
import type { Session } from '../../packages/core/src/inprocess';
import { endStepHold, holdForStepChange } from '../../packages/core/src/login-hold';
import { isLocalServer } from '../../packages/core/src/localserver';
import { packObserved } from '../../packages/core/src/container-observation';
import { readLogoutProof, type LogoutProof } from '../../packages/core/src/session-lifecycle';
import { optionalWrite } from '../../packages/core/src/log-rotate';
import { componentId } from '../../packages/core/src/logout';
import { isAnyWindowOpen } from '../../packages/core/src/windows';
import { liveStopFile, readStatusFile, resolveBotEnvPath, simStopFile, statusDirForServer } from '../../packages/core/src/practice-paths';
import { unwrapGuarded } from '../../packages/core/src/worker-execution';

const RAW_TARGET = Symbol.for('rsbot.workerExecution.rawTarget');
import { questFlags } from '../../packages/core/src/quest-status';
import { lastResult } from '../../packages/core/src/run-child';
import { isMixedReleaseError, loadedRelease, restoreGuardForStage, stageUsesQuest, stepReleaseHold, stepSpawnsChild } from './session-plan';
import { foodTotalHeal, restoreSessionEater } from '../../packages/core/src/sustain';
import { mealHeal, mealIds } from '../../packages/core/src/meals';
import { ENTRY_HP } from '../../packages/workers/src/quest/entry-check';
import { CAKE, CAKES } from '../route/stall-cakes';
import { cachedReleaseForAsync } from '../../packages/core/src/worker-release';
import { activePin, pinnedSource } from '../../packages/core/src/release-pin-load';
import { coldTripScope, type ColdTrip } from '../../packages/core/src/route-plan';
import { setLoginWait } from '../../packages/core/src/relog-chain';
import { LIVE_SERVER, isLiveWorld } from '../../packages/core/src/websocket-proxy';
import { REST_HP } from '../../packages/core/src/walk';
import { gateRerunLogin, parseSiteToken, RESOURCE_SITES, SITE_CLEARED_ENV } from '../../packages/core/src/site-census';
import { ownedAccounts } from '../../packages/core/src/tradeguard';
import { RETRY_REPEAT_FLAG } from '../../packages/core/src/ironman-accounts';
import { readLedger } from '../../packages/core/src/ledger';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { clearShelfWaits, contestedEnd, contestedProgress, type ContestedSpent, isContestedWait, OFFLINE_CONTESTED_MAX_RERUNS, offlineWaitMs, parseWaitOffline, practiceOfflineWait, SHELF_LOOKS, shelfWaitText, shouldWaitOffline, waitedShelf, waitOfflineText } from '../../packages/core/src/wait-offline';
import { isFleeStop } from '../../packages/practice/src/supervise';
import { emptyShelfOf, shopSlug } from '../../packages/core/src/shop-seen';
import { restockTicksAt } from '../../packages/core/src/shop-index';
import { siteOfStep, spotterWake } from '../../packages/workers/src/gather/runite-spot';
import { FAVOUR_QUEST_ITEMS, LAMPS_XP } from '../../packages/workers/src/quest/favour';
import { loadIronmanActivities, TUTAB_LAWS_MM_COINS } from '../../packages/planner/src/ironman-schedule';
import { mmBankMeals, GRAND_TREE_BANK, MM_GLIDER_TOLL, MM_MEAL_COINS, MM_VARROCK_CASTS, mmLumbridgeCasts, mmVarrockCasts, tutabCoins, tutabLawPlan } from '../../packages/workers/src/quest/mm-helpers';
import { startRuniteFeed } from '../../packages/workers/src/gather/runite-feed';
import { lostTool } from '../../packages/workers/src/gather/start-tools';
import { workerExecution } from '../../packages/core/src/worker-execution';
import { carryStep, errandStep, hostErrands, type StackedErrand } from './errand-stack';
import { BIG_BONES, BIG_BONE_XP, DRAGON_BONES, DRAGON_BONE_XP, prayerBonesTarget } from '../../packages/core/src/prayer-bones';
import { sumCounts } from '../../packages/core/src/inventory-count';
import { levelForXp, xpForLevel } from '../../packages/core/src/xp-curve';
import { QUEST_WEAPON_CHOICES } from '../../packages/workers/src/quest/sweep-plan';
import { spellRunes } from '../../packages/workers/src/quest/teleport-runes';
import type { RunnerContext } from './session-safety';
import { boardGapStep } from './board-gap';
import { deathAtLogin, afterStepDeath, deathBefore, deathReport, endStepDeath, isDeath, playRowEntry, recordOfLine, RowDeathAgain, stepDied, type DeathEnd, type LastSeen, type RowDeathRecord, type RowDeaths } from './row-death';
import { isStopFileEnd, ROW_DEATH_ENV } from './repeat-failure';
import { clearSiteWait, DEFER_SITE_ENV, leavesLostRace, readSiteWait, rowContestedError, writeSiteWait } from './contested-defer';
import { ARROWS_OWN_GOAL, BODY_TALISMAN_STEP, BOW_STRING_STEP, CURSE_KIT_THREAD, CUT_MAGIC_BOW_STEP, FIRE_MELEE_WEAPON_STEP, MAGIC_LOG_STEP, CURSE_TALISMAN_STEPS, FIRE_STAVES, FORGING_TELEPORT_AIRS, GLASS_GUILD_VISIT, GLASS_RUNES_STEP, HERO_LAW_STEP, LAMP_GUILD_STEP, LAMP_ROW_AIRS, LAMP_ROW_COINS, LAMP_ROW_EARTHS, IRON_ARROW_GOAL, IRON_BAR_QUESTS, IRON_BAR_STEP, IRON_ARROW_NEED, LAW_TOPUP_STEP, LEGENDS_PICK_XP, lundailRowBuy, PICKAXE_SALE_NATURES, RUNECRAFT_AIRS, RUNECRAFT_GUILD_STEP, RUNECRAFT_LAWS, RUNECRAFT_WATERS, SLAYER_SALE_RUNES, STEEL_NAILS, WATER_STAFF_COINS, assertStageProfile, legendsPrayerPickMinShortXp, planCuts, planHolds, planOrder, planRowInfo, planRowSpec, planRowTicks, planSchedule, planStageForRow, planStages, runeHolds, laterIronBars, shortBankHolds, stageProfile, telegrabAirMin, TELEGRAB_GLASS, type RowStep, SLAYER_LAW_STEP, TUTAB_QUEST_LAWS } from './plan-stages';
import { parseLateQuests, pendingQuestMagicXp, LAW_RUNE, LUNDAIL_SHELF, LUNDAIL_TOPUP_MIN, NATURE_RUNE, lundailAlchCasts, lundailPresetRunes, lundailSelfFundPlan, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { DRAGON_SCIMITAR, DRAGON_SCIMITAR_COINS } from '../../packages/workers/src/quest/mm-helpers';
import { PERSON_STEPS_ENV, personSteps, type PersonSteps, resumableQuestOf, MORYTANIA_EXIT_STEP, SCIMITAR_TRIP_LAWS, SLAYER_SCIMITAR_STEP, TREASURE_QUEST } from './plan-stages';
import QUEST_PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { heroResumeFares, heroResumeKitHeld, heroRowCoins } from '../../packages/workers/src/quest/hero-resume';
import { inLegendsJungle, legendsRowCoins, legendsRubySoldOut } from '../../packages/workers/src/quest/legends-helpers';
import { watchtowerPrepCoinCost } from '../../packages/workers/src/quest/watchtower-prep';
import { ingredientsLeft, readTreasure, TREASURE_VARPS } from '../../packages/workers/src/quest/treasure';
import { arenaLocked, arenaLockedNow, leavesFallsAfterQuest, QUEST_RESUME, questVitals, resumeStart, type QuestResume, type QuestResumeAt } from '../../packages/workers/src/quest/resume';
import { questSweepNeeds } from '../../packages/workers/src/quest/bank-needs';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { waitUntil } from '../../packages/core/src/ticks';
import { mostShopPrice, shopUnitPrice } from '../../packages/workers/src/market/shop-price';
import { DIAMOND_ID, diamondSaleCoins } from '../../packages/workers/src/gather/thieving';
import { BOW_FLOOR_COINS, spareBows, stockStaffWanted } from '../../packages/workers/src/market/stock-staff';
import { guildElementShelfOf, guildLawShelf, guildLawTicks, guildRunesCost, guildRunesOrder, guildCoinsTooFew, guildRunesShort, pickaxeSaleNear, spareAlchPlan, spareAlchStartCoins } from '../../packages/workers/src/market/spare-alch';
import { onCourse } from '../../packages/workers/src/agility/courses';
import { CAMP_START_ARROWS, COINS_AFTER_ARROWS, campArrowGoal, campArrowsPay, ironArrowSupplyCoins } from '../../packages/workers/src/market/iron-arrow-supply';
import { buysAtHickton, campArrowsAtArmourVisit, inBlueDragonRoom, startsAtSeers } from '../../packages/workers/src/combat/ranged-dragons';
import { envReserveCounts } from '../../packages/core/src/walk-leg';
import { alchBowReserve } from '../../packages/workers/src/market/lundail-shelf';
import { willowLogsForBankStrings } from '../../packages/workers/src/bank-artisan/fletching';
import { IRKSOL_RUBY_RING_STOCK, forgingRingsPlan, planSmithFurnaceLoop } from '../../packages/workers/src/bank-artisan/smithing';
import { isServerStall, XP_99 } from './stage-receipt';
import { isProvisionStep, loadProvision, provisionFileFor, provisionGain, provisionHeld, saveProvision, type ProvisionReceipt } from './provision-receipt';
import { stageSupply } from './stage-supply';

/** The account as its status file last saw it. */
export interface AccountView {
    skills: Record<string, number>;
    /** The hitpoints now and at full. */
    hp?: { now: number; max: number };
    completeQuests: Set<string>;
    /** Lower-cased names of the quests that the quest list shows as started. */
    startedQuests?: Set<string>;
    /** The journal stage of each started quest that this row read, by lower-cased name (questTook). */
    questStages?: ReadonlyMap<string, number>;
    /** Coins in the pack and in the last observed bank. */
    coins: number;
    bankObserved?: boolean;
    /** Lower-cased item names held in inventory, bank, or equipment. */
    ownedItems?: Set<string>;
    /** Item ids held in inventory, the last observed bank, or equipment. */
    ownedIds?: Set<number>;
    /** Counts by item id in inventory, the last observed bank, and equipment. */
    ownedCounts?: Map<number, number>;
    /** Pack slots in use in the status row (one inventory row a slot); absent when the row has no inventory list. */
    packUsed?: number;
    packIds?: ReadonlySet<number>;
    /** Law runes on the Magic Guild shelf by the last recorded visit; set for the glass row. */
    guildLaws?: number;
    /** The elemental runes on the Magic Guild shelf (guildElementShelf), for the rows that buy them there. */
    guildShelf?: Readonly<Record<number, number>>;
    /** True when the Ardougne Gem Merchant holds no ruby by the last recorded look; set for the legends-quest row. */
    rubySoldOut?: boolean;
    /** What Eblis still wants in the started Desert Treasure, by item id (treasure.ts ingredientsLeft); only a login shows it. */
    eblisWants?: ReadonlyMap<number, number>;
    /** The account's tile, for the boat fares of a coin quote. */
    pos?: { x: number; z: number; level: number };
    /** The last observed bank alone, for observedAccountView: a session view with no bank read adds its own pack. */
    bank?: { coins: number; items: ReadonlySet<string>; ids: ReadonlySet<number>; counts: ReadonlyMap<number, number> };
}

/** Coins a tick at the Ardougne knights (planner thieve-knights coins.perTick, research/goldfarm.md). */
export const KNIGHT_COINS_PER_TICK = 11.95;
/** The least coins of a knight trip. The trip takes about 160 ticks and 500 coins about 25, so a trip for 24 coins (live
 *  HaggisAgain plan-30) leaves the next small shortfall (93 to 346 coins, plan-34, plan-43, plan-50) paid as well. */
export const KNIGHT_TRIP_MIN_COINS = 500;
/** Small pre-99 coin shortfalls picked from Man/Woman NPCs without waiting for Thieving 99. */
export const EARLY_MEN_COIN_MAX = 90;
/**
 * The same for a step that has stopped for want of coins: without the farm the row ends. The 18 runes of Waterfall Quest cost
 * 432 coins at three shelves that other players have emptied to a half.
 */
export const REPAIR_MEN_COIN_MAX = 450;
export const MAN_COINS_PER_PICK = 3;
const COINS = 'coins';

export function parseStatusView(raw: unknown, account: string): AccountView | null {
    const row = raw as { name?: unknown; skills?: unknown; quests?: unknown; inventory?: unknown; bank?: unknown; equipment?: unknown; pos?: unknown } | null;
    if (!row || typeof row.name !== 'string' || row.name.toLowerCase() !== account.toLowerCase()) return null;
    const skills: Record<string, number> = {};
    let hp: AccountView['hp'];
    for (const k of Array.isArray(row.skills) ? row.skills : []) {
        const s = k as { name?: unknown; xp?: unknown; level?: unknown; currentLevel?: unknown };
        if (typeof s.name === 'string' && typeof s.xp === 'number') skills[s.name] = s.xp;
        if (s.name === 'Hitpoints' && typeof s.level === 'number' && typeof s.currentLevel === 'number') hp = { now: s.currentLevel, max: s.level };
    }
    const completeQuests = new Set<string>();
    const startedQuests = new Set<string>();
    for (const q of Array.isArray(row.quests) ? row.quests : []) {
        const f = q as { name?: unknown; state?: unknown };
        if (typeof f.name === 'string' && f.state === 'complete') completeQuests.add(f.name.toLowerCase());
        if (typeof f.name === 'string' && f.state === 'started') startedQuests.add(f.name.toLowerCase());
    }
    let coins = 0;
    const ownedItems = new Set<string>();
    const ownedIds = new Set<number>();
    const ownedCounts = new Map<number, number>();
    for (const list of [row.inventory, row.bank]) {
        for (const i of Array.isArray(list) ? list : []) {
            const it = i as { id?: number; name?: unknown; count?: unknown };
            if ((it.id === 995 || (typeof it.name === 'string' && it.name.toLowerCase() === COINS)) && typeof it.count === 'number') coins += it.count;
        }
    }
    for (const list of [row.inventory, row.bank, row.equipment]) {
        for (const i of Array.isArray(list) ? list : []) {
            const it = i as { id?: unknown; name?: unknown; count?: unknown };
            const held = it.count === undefined || (typeof it.count === 'number' && it.count > 0);
            if (typeof it.name === 'string' && it.name.length > 0 && held) ownedItems.add(it.name.toLowerCase());
            if (typeof it.id === 'number' && held) ownedIds.add(it.id);
            if (typeof it.id === 'number' && typeof it.count === 'number' && it.count > 0) ownedCounts.set(it.id, (ownedCounts.get(it.id) ?? 0) + it.count);
        }
    }
    const p = row.pos as { x?: unknown; z?: unknown; level?: unknown } | undefined;
    const pos = typeof p?.x === 'number' && typeof p.z === 'number' ? { x: p.x, z: p.z, level: typeof p.level === 'number' ? p.level : 0 } : undefined;
    let bank: AccountView['bank'];
    if (Array.isArray(row.bank)) {
        const b = { coins: 0, items: new Set<string>(), ids: new Set<number>(), counts: new Map<number, number>() };
        for (const i of row.bank) {
            const it = i as { id?: unknown; name?: unknown; count?: unknown };
            const held = it.count === undefined || (typeof it.count === 'number' && it.count > 0);
            if ((it.id === 995 || (typeof it.name === 'string' && it.name.toLowerCase() === COINS)) && typeof it.count === 'number') b.coins += it.count;
            if (typeof it.name === 'string' && it.name.length > 0 && held) b.items.add(it.name.toLowerCase());
            if (typeof it.id === 'number' && held) b.ids.add(it.id);
            if (typeof it.id === 'number' && typeof it.count === 'number' && it.count > 0) b.counts.set(it.id, (b.counts.get(it.id) ?? 0) + it.count);
        }
        bank = b;
    }
    return { skills, ...(hp ? { hp } : {}), completeQuests, startedQuests, coins, bankObserved: Array.isArray(row.bank), ownedItems, ownedIds, ownedCounts, ...(pos ? { pos } : {}), ...(Array.isArray(row.inventory) ? { packUsed: row.inventory.length, packIds: new Set(row.inventory.map((i: { id: number }) => i.id)) } : {}), ...(bank ? { bank } : {}) };
}

/** The meals of an account at or under a quarter of its hitpoints, before its row starts, or null: under that line the quest
 *  guard retreats at its first check (quest-lib.ts RETREAT_AT), and under half no quest fight starts. Bench:
 *  extra:row-after-pvp-death. The fight arena has no way to a bank, so its quest goes on first. */
export function healStep(view: AccountView | null, afterDeath = false): string | null {
    const hp = arenaLocked(view?.pos) ? undefined : view?.hp;
    // The next try after a death starts at full. A walk rests for the last REST_HP Hitpoints itself (core/src/walk/harm.ts).
    if (hp && afterDeath && hp.now < hp.max - REST_HP) return `scripts/eat-to-full.ts AT=${hp.max} BANK=1`;
    return hp && hp.now <= Math.max(5, Math.ceil(hp.max / 4)) ? `scripts/eat-to-full.ts AT=${Math.ceil(hp.max / 2)} BANK=1` : null;
}
/** An account that went on after a death with fewer Hitpoints than this would lose the next fight. */
const SAFE_HP = 20;
/** Draynor's bank is 129 tiles from the respawn tile, and the meal step looks there first. */
const CABBAGE = 1965, CABBAGE_REACH = 150;
/**
 * The steps that feed an account after a death whose own meals leave it under SAFE_HP or at the line of healStep, or null.
 * Fred's farm grows 78 cabbages 66 tiles from the respawn tile. Each heals 1 and takes no level, coin or guard, and a rest
 * takes 100 ticks for the same (login.rs2 health_regen). Far from there the next field is a walk of 200 ticks and more, so an
 * account that a later entry finds elsewhere gets none. The pack must have room: the worker would bank a full one. A bank that nobody read can hold meals: the step of healStep looks
 * there first. Bench: extra:row-after-pvp-death-no-food, extra:cabbages-after-death.
 */
export function cabbageSteps(view: AccountView | null): string[] | null {
    if (!view?.hp || !view.bankObserved || !view.pos || tilesFromRespawn(view.pos) > CABBAGE_REACH) return null;
    const { now, max } = view.hp, meals = mealHeal([...view.ownedCounts ?? []].map(([id, count]) => ({ id, count })));
    if (now + meals >= Math.min(max - REST_HP, Math.max(SAFE_HP, Math.ceil(max / 4) + REST_HP + 1))) return null;
    const count = Math.min(28 - (view.packUsed ?? 0), Math.max(Math.ceil(max / 2), Math.min(SAFE_HP, max)) - now);
    return count < 1 ? null : [`scripts/aio-skiller.ts foraging spawn ${CABBAGE} ${count} HOLD=1 TICKS=600`, `scripts/eat-to-full.ts AT=${now + count} EAT=${CABBAGE}`];
}

/** True when all target item names for a stage are already observed in inventory, bank, or equipment. */
export function rowItemsSatisfied(items: readonly string[] | undefined, view: AccountView | null): boolean {
    return !!view?.ownedItems && !!items?.length && items.every(name => view.ownedItems!.has(name.toLowerCase()));
}

/**
 * Whether a step's result passes. A step that trains a skill also passes when its worker refuses with the skill
 * already at the target: with no status row the step runs, and an earlier row can reach its level (wc-3t-draynor's burn
 * reaches Firemaking 99, and fm-willows then answered "refused: already at target" on all seeds, route run 47674117973).
 * The Agility worker answers "Error: already at target" when the quest of the step before gave the last XP and the status
 * file is older than its reward.
 */
export const stepResultOk = (step: Pick<RowStep, 'trains' | 'quest'> | null, result: string): boolean =>
    /^RESULT ok(?: |$)/.test(result)
    || (!!step?.trains && /^RESULT fail (?:.*refused:?|Error:) already at target/.test(result))
    || (!!step?.quest && /^RESULT fail .*refused:? .+ is complete\b/.test(result));

/** Dragon bones still short for Prayer 99 (core/src/prayer-bones.ts), from the account view; 0 with no bank observed. */
export function prayerBonesShort(view: AccountView): number {
    if (!view.ownedCounts) return 0;
    const target = prayerBonesTarget({ prayerXp: view.skills.Prayer ?? 0, pendingXp: 0, bigBones: view.ownedCounts.get(BIG_BONES) ?? 0 });
    return Math.max(0, target - (view.ownedCounts.get(DRAGON_BONES) ?? 0));
}

/**
 * The fourth Legends Quest reward pick (plan-stages.ts legendsPrayerPickMinShortXp): Prayer when the Prayer XP short of 99
 * after three Prayer picks and burying the owned dragon and big bones is above the threshold. pray-finish keeps one
 * dragon bone for Watch Tower until that quest is complete. Herblore with no bank observed, as the planner prices the row.
 */
export function legendsFourthPick(view: AccountView | null, minShortXp?: number): { pick: 'Prayer' | 'Herblore'; shortXp: number } {
    if (!view?.ownedCounts) return { pick: 'Herblore', shortXp: 0 };
    const kept = view.completeQuests.has('watch tower') ? 0 : 1;
    const dragon = Math.max(0, (view.ownedCounts.get(DRAGON_BONES) ?? 0) - kept);
    const remaining = Math.max(0, XP_99 - (view.skills.Prayer ?? 0) - 3 * LEGENDS_PICK_XP);
    const dragons = Math.min(dragon, Math.ceil(remaining / DRAGON_BONE_XP));
    const afterDragon = Math.max(0, remaining - dragons * DRAGON_BONE_XP);
    const big = Math.min(view.ownedCounts.get(BIG_BONES) ?? 0, Math.ceil(afterDragon / BIG_BONE_XP));
    const shortXp = Math.max(0, afterDragon - big * BIG_BONE_XP);
    const herbXp = Math.max(0, Math.min(LEGENDS_PICK_XP, XP_99 - (view.skills.Herblore ?? 0)));
    const limit = minShortXp ?? legendsPrayerPickMinShortXp(herbXp, dragons + big);
    return { pick: remaining > 0 && Math.min(shortXp, LEGENDS_PICK_XP) > limit ? 'Prayer' : 'Herblore', shortXp };
}

/** Closing the bank clears the session window. Keep the inspected stock from
 * bank-all while taking the latest skill XP and completed quests from the session. */
export function observedAccountView(current: AccountView | null, status: AccountView | null): AccountView | null {
    if (!current || current.bankObserved || !status?.bankObserved) return current ?? status;
    const merged: AccountView = {
        ...status,
        skills: { ...status.skills, ...current.skills },
        completeQuests: new Set([...status.completeQuests, ...current.completeQuests]),
        ...(current.pos ? { pos: current.pos } : {}),
        ...(current.hp ? { hp: current.hp } : {}),
        ...(current.eblisWants ? { eblisWants: current.eblisWants } : {}),
    };
    // The session's pack and worn items are newer than the status row's: a quest reward lands in the pack after the
    // last status (practice chain 50228336110: Doric's 180 coins, then waterfall saw only the 25 banked). Keep the
    // status row's bank and take the rest from the session, when the session read its pack.
    const bank = status.bank;
    if (!bank || current.packUsed === undefined) return merged;
    const counts = new Map(current.ownedCounts ?? []);
    for (const [id, n] of bank.counts) counts.set(id, (counts.get(id) ?? 0) + n);
    return {
        ...merged,
        coins: current.coins + bank.coins,
        ownedItems: new Set([...(current.ownedItems ?? []), ...bank.items]),
        ownedIds: new Set([...(current.ownedIds ?? []), ...bank.ids]),
        ownedCounts: counts,
        packUsed: current.packUsed,
        ...(current.packIds ? { packIds: current.packIds } : {}),
    };
}

/** Keep Toban's bone until the journal confirms Watch Tower, including on a resumed row. */
export function prayerBuryStep(step: RowStep, view: AccountView | null): RowStep {
    if (step.needsOwnedId !== DRAGON_BONES || !view?.completeQuests.has('watch tower')) return step;
    return { ...step, needsOwnedMin: 1, text: step.text.replace(/\bBONE_RESERVE=1\b/, 'BONE_RESERVE=0') };
}

/** A row that ran no step ends with no login, unless the caller needs a session after it (PlanRowRunOptions). */
export const rowSkipsOffline = (ran: number, needSession = false): boolean => ran === 0 && !needSession;

/**
 * True when the row loop would skip every step on this view (`decide`, by default stepDecision). A skipped step changes
 * nothing, so each later step sees the same view: the row then has no work and needs no bank pass and no coin farm,
 * also not for the coins of a later row (each later row prices its own need). With no status every step runs.
 */
export function rowIdle(
    steps: readonly RowStep[], view: AccountView | null,
    decide: (step: RowStep, index: number) => { run: boolean } = s => stepDecision(s, view),
): boolean {
    return !!view && steps.length > 0 && steps.every((s, i) => !decide(s, i).run);
}

/** The iron bars and arrowtips that the smith step of the Superheat row keeps in the plan's order. */
export function superheatReserve(): { bars: number; tips: number } {
    const spec = planRowSpec('smith-superheat-shop-99', planOrder(), planCuts());
    const step = spec && 'steps' in spec ? spec.steps.find(s => s.text.includes('smith-iron-furnace.ts')) : undefined;
    const parsed = step ? parseStep(step.text) : undefined;
    const bars = Number(parsed?.args[1] ?? NaN), tips = Number(parsed?.env.IRON_ARROW_TARGET ?? NaN);
    if (!Number.isSafeInteger(bars) || !Number.isSafeInteger(tips)) throw Error('smith-superheat-shop-99 has no smith step with a bar reserve and IRON_ARROW_TARGET');
    return { bars, tips };
}

/** The nature runes of smith-superheat-shop-99: one a bar its smith step still makes from the account's Smithing XP,
 *  bars, ores, tips and arrows (planSmithFurnaceLoop). HaggisIron at row 40 needs about 535 (practice) to 670 (live),
 *  not the bench's 794 from Smithing 83. */
export function superheatNatures(view: AccountView): number {
    const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
    const reserve = superheatReserve();
    return planSmithFurnaceLoop({
        xpNow: view.skills.Smithing ?? 0, barsHave: have(2351), oresHave: have(440), reserveIronBars: reserve.bars, superheat: true,
        ironArrowTarget: reserve.tips, ironTipsHave: have(40), ironArrowsHave: have(884),
    }).ironBarsToSmelt;
}

/** Ticks for one Lundail nature rune to restock (mage_arena.inv stock7=naturerune,250,300). */
export const LUNDAIL_NATURE_RESTOCK_TICKS = 300;

/**
 * The Lundail natures the Superheat row leaves on the shelf it finds: what the alch row needs beyond the restock before
 * it. The alch row buys lundailAlchCasts(Magic, its NATURES_TO_LEVEL) natures in one trip (at most the 250 of a full
 * shelf). The shelf restocks one a LUNDAIL_NATURE_RESTOCK_TICKS over the planned logged-in ticks of the rows between
 * (planRowTicks: logged-out time restocks too, so the restock is a lower bound). Magic XP now is below Magic at the alch
 * row (each Superheat gives 1,325), so the alch need is an upper bound. With no alch row after this one, none.
 */
export function superheatLundailLeave(magicXp: number, order: readonly string[], row: string, rowTicks: (id: string) => number | undefined): number {
    const at = order.indexOf(row), alch = order.indexOf('magic-alch-lundail');
    if (at < 0 || alch < at) return 0;
    let gap = 0;
    // smith-iron-furnace after the Superheat row finds Smithing 99 and ends at once: its planned ticks restock nothing.
    for (let i = at + 1; i < alch; i++) if (order[i] !== 'smith-iron-furnace') gap += rowTicks(order[i]!) ?? 0;
    const need = lundailAlchCasts(magicXp, alchLundailStep().toLevel);
    return Math.max(0, need - Math.floor(gap / LUNDAIL_NATURE_RESTOCK_TICKS));
}

/** superheatLundailLeave on the account's plan order. */
export function superheatLundailLeaveNow(view: AccountView): number {
    return superheatLundailLeave(view.skills.Magic ?? 0, planSchedule().order.map(s => s.id), 'smith-superheat-shop-99', planRowTicks);
}

/** Ring of Forging (2568) supply for furnace bars left after Lundail Superheat natures in smith-superheat-shop-99. */
export function forgingSupplyForRow(
    view: AccountView,
    leave: (view: AccountView) => number = superheatLundailLeaveNow,
): {
    use: boolean;
    ringsNeeded: number;
    shortRings: number;
    buyRubyRings: number;
    needCosmics: number;
    mandatoryFire: number;
    needFire: number;
    needEarth: number;
    needLaws: number;
    needAirs: number;
    irksolSpendCap: number;
    runeCoins: number;
} {
    const off = { use: false, ringsNeeded: 0, shortRings: 0, buyRubyRings: 0, needCosmics: 0, mandatoryFire: 0, needFire: 0, needEarth: 0, needLaws: 0, needAirs: 0, irksolSpendCap: 0, runeCoins: 0 };
    const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
    const totalBars = superheatNatures(view);
    const shortNatures = Math.max(0, totalBars - have(NATURE_RUNE));
    const room = Math.max(0, LUNDAIL_SHELF[NATURE_RUNE]!.base - leave(view));
    const boughtNatures = room >= LUNDAIL_TOPUP_MIN ? Math.min(shortNatures, room) : 0;
    const hasStaff = FIRE_STAVES.some(id => have(id) > 0) || have(NATURE_RUNE) + boughtNatures >= LUNDAIL_TOPUP_MIN;
    const magicLevel = levelForXp(view.skills.Magic ?? 0);
    const superheatBars = hasStaff && magicLevel >= 43 ? Math.min(totalBars, have(NATURE_RUNE) + boughtNatures) : 0;
    const furnaceBars = Math.max(0, totalBars - superheatBars);
    const base = forgingRingsPlan({
        barType: 'iron',
        ironBarsToSmelt: furnaceBars,
        members: true,
        lostCityDone: view.completeQuests.has('lost city'),
        magicLevel,
        forgingHave: have(2568),
        rubyRingsHave: have(1641),
        cosmicsHave: IRKSOL_RUBY_RING_STOCK,
        fireRunesHave: IRKSOL_RUBY_RING_STOCK * 5,
        hasFireStaff: hasStaff,
        dramenStaffHave: have(772),
        diamondsHave: have(1601),
        coinsHave: Number.MAX_SAFE_INTEGER,
    });
    if (!base.use) return off;
    const shortRings = base.enchantRings;
    const needCosmics = shortRings;
    const mandatoryFire = hasStaff ? 0 : shortRings * 5;
    // +1 fire rune for Varrock Teleport after smelting (even if a Fire staff is owned) and 1 earth rune for Lumbridge Teleport to Zanaris.
    const needFire = mandatoryFire + 1;
    const needEarth = base.buyRubyRings > 0 ? 1 : 0;
    // One law and 3 airs for each of these teleports (smithing.ts). The Grabs of craft-flax can leave none: live
    // NotHaggis had 2 airs, walked, and took 365 ticks more for the ring trip (408 against 169) and the way to the anvil
    // (153 against 27) than DeadHaggis with both teleports.
    const teleports = 1 + needEarth;
    const needLaws = teleports, needAirs = teleports * (FORGING_TELEPORT_AIRS / 2);
    const cosmicShort = Math.max(0, needCosmics - have(564));
    const mandatoryFireShort = Math.max(0, mandatoryFire - have(554));
    const fireShort = Math.max(0, needFire - have(554));
    const earthShort = Math.max(0, needEarth - have(557));
    // Only budget Lundail rune coins when Lundail will actually run (natures available or mandatory enchant runes short).
    const lundailWillRun = room >= LUNDAIL_TOPUP_MIN || cosmicShort > 0 || mandatoryFireShort > 0;
    const runeCoins = lundailWillRun
        ? (cosmicShort > 0 ? lundailShelfCost(564, cosmicShort) : 0) +
          (fireShort > 0 ? lundailShelfCost(554, fireShort) : 0) +
          (earthShort > 0 ? lundailShelfCost(557, earthShort) : 0) +
          lundailShelfCost(LAW_RUNE, Math.max(0, needLaws - have(LAW_RUNE))) +
          lundailShelfCost(556, Math.max(0, needAirs - have(556)))
        : 0;
    return {
        use: true,
        ringsNeeded: base.ringsNeeded,
        shortRings,
        buyRubyRings: base.buyRubyRings,
        needCosmics,
        mandatoryFire,
        needFire,
        needEarth,
        needLaws,
        needAirs,
        irksolSpendCap: base.irksolSpendCap,
        runeCoins,
    };
}

/**
 * The Superheat row's Lundail nature buy, sized from the bank (superheatNatures). The buy leaves `leave` on the shelf it
 * finds for the alch row. Without a bank read the step leaves the whole shelf and buys none.
 */
export function superheatNatureStep(row: string, step: RowStep, view: AccountView | null, leave: (view: AccountView) => number = superheatLundailLeaveNow): RowStep {
    if (row !== 'smith-superheat-shop-99' || !view?.bankObserved || !/\bNATURES_TOTAL=\d+/.test(step.text)) return step;
    const n = superheatNatures(view);
    const leaveNow = leave(view);
    const room = Math.max(0, LUNDAIL_SHELF[NATURE_RUNE]!.base - leaveNow);
    const forging = forgingSupplyForRow(view, leave);
    const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
    const needRunes: string[] = [];
    if (forging.use && forging.needCosmics > 0) needRunes.push(`564:${forging.needCosmics}`);
    if (forging.use && forging.needFire > 0) needRunes.push(`554:${forging.needFire}`);
    if (forging.use && forging.needEarth > 0) needRunes.push(`557:${forging.needEarth}`);
    if (forging.use) needRunes.push(`556:${forging.needAirs}`);
    // Never launch a ~326t Level-56 Wilderness Lundail trip solely for the optional teleport runes (law, air, earth, 1 fire):
    // smithing.ts falls back from Lumbridge to Varrock Teleport when Earth runes are 0, and to the walk with no laws or airs.
    const mandatoryRunesShort = forging.use && (have(564) < forging.needCosmics || have(554) < forging.mandatoryFire);
    const baseText = step.text.replace(/\bNATURES_TOTAL=\d+/, `NATURES_TOTAL=${n}`).replace(/\bNATURES_LEAVE=\d+/, `NATURES_LEAVE=${leaveNow}`)
        .replace(/(lundail-laws\.ts) 0\b/, `$1 ${forging.needLaws}`);
    const text = needRunes.length ? `${baseText} RUNES_HELD=${needRunes.join(',')}` : baseText;
    if (mandatoryRunesShort) return { ...step, text };
    return {
        ...step,
        text,
        skipIfOwnedIds: [NATURE_RUNE],
        skipIfOwnedMin: Math.max(2, n - LUNDAIL_TOPUP_MIN + 1),
        ...(room < LUNDAIL_TOPUP_MIN ? { skipReason: `Lundail shelf reserved (leave=${leaveNow}) and forging runes owned` } : {}),
    };
}

const BOW_STRING = 1777, UNSTRUNG_WILLOW_LONGBOW = 58;
/** Iron, steel, mithril, adamant and rune arrows. */
const CAMP_ARROW_IDS = [884, 886, 888, 890, 892];

/** The journal reader and the spent list of the quest that the quest list names `quest`. */
const questResumeOf = (quest: string): QuestResume | undefined => Object.values(QUEST_RESUME).find(r => r.title.test(quest));

/** The journal to read before the step runs: its quest is started and has taken an item of the step by its last stage. */
export function journalAsked(step: RowStep, view: AccountView | null): QuestResume | undefined {
    const quest = step.quest?.toLowerCase();
    if (!quest || !view?.startedQuests?.has(quest)) return undefined;
    const resume = questResumeOf(quest);
    return resume?.spent?.(resume.complete - 1, () => 1).some(id => step.skipIfOwnedIds?.includes(id)) ? resume : undefined;
}

/**
 * Why the step's quest needs its item no more: the quest took it before the stage that the journal shows (resume.ts
 * spent). One taken item is enough for a step that makes one of several; a kit (skipIfOwnedMin) needs each item taken.
 * With no stage read the answer is undefined and the step runs: a missing item costs more than a second prep.
 */
function questTook(step: RowStep, view: AccountView): string | undefined {
    const stage = step.quest ? view.questStages?.get(step.quest.toLowerCase()) : undefined;
    if (stage === undefined || !step.skipIfOwnedIds?.length) return undefined;
    const spent = questResumeOf(step.quest!)?.spent?.(stage, id => view.ownedCounts?.get(id) ?? 0) ?? [];
    const taken = step.skipIfOwnedIds.filter(id => spent.includes(id));
    if (!taken.length || ((step.skipIfOwnedMin ?? 1) > 1 && taken.length < step.skipIfOwnedIds.length)) return undefined;
    return `${step.quest} took item ${taken.join(',')} before journal stage ${stage}`;
}

// Quest rewards can unlock the Law altar before the first loop. A restart
// with the staff and air for another trip can go straight back to the altar.
// Below level 54 the first XP, the staff and most of the air runes show that the visit was made. A second one finds the shelf that sold
// too few laws, and the bank batches of the loop make up for them (rc-body-loop.ts).
function runecraftGuildLaws(view: AccountView): number | null {
    const xp = view.skills.Runecraft ?? 0, lamps = planCuts().includes('favour-runecraft');
    const airs = view.ownedCounts?.get(1383) ? view.ownedCounts.get(556) ?? 0 : 0;
    if (xp < xpForLevel(54)) return xp > 0 && airs >= (lamps ? LAMP_ROW_AIRS : RUNECRAFT_AIRS) / 2 ? null : RUNECRAFT_LAWS;
    if (xp >= XP_99 - (lamps ? LAMPS_XP : 0) || airs >= 3) return null;
    return 0;
}

export function runecraftGuildStep(step: RowStep, view: AccountView | null): RowStep {
    if ((step.text !== RUNECRAFT_GUILD_STEP && step.text !== LAMP_GUILD_STEP) || !view) return step;
    const laws = runecraftGuildLaws(view);
    if (laws === null) return { ...step, skipReason: 'Runecraft 99, or the loop has its staff of water and air runes' };
    if (laws !== 0) return step;
    return { ...step, text: step.text.replace(`LAWS=${RUNECRAFT_LAWS}`, 'LAWS=0'), trains: undefined };
}

/** The quest scripts that go on after their quest: the training of Monkey Madness, and the ways out of the tower of Rune Mysteries and of the pyramid of Desert Treasure. */
const PLAYS_ON: ReadonlySet<string> = new Set(['mm', 'runemysteries', 'treasure']);
/**
 * Whether a failed quest step has nothing left to play: its quest is complete, so a new entry of the row skips it. Most quest
 * scripts refuse a complete quest or play it from its start, and the row would stop on that after a death behind the reward.
 */
export const questOver = (step: RowStep | null, view: AccountView | null): boolean =>
    !!step?.quest && !!view?.completeQuests.has(step.quest.toLowerCase()) && !PLAYS_ON.has(resumableQuestOf(step.text) ?? '') && !stepDecision(step, view).run;

/** What the row does after failure number `attempt` of a step: only a step with `tries` runs again or, without `mustPass`, is left out. */
export const afterFailure = (step: RowStep | null, attempt: number): 'again' | 'on' | 'stop' =>
    step?.tries && attempt < step.tries ? 'again' : step?.tries && !step.mustPass ? 'on' : 'stop';
/**
 * The end of the row when `result` says that the connection went quiet, or null. The login is as quiet for the next step, so
 * no retry rule of the row plays on in it. The runner logs the account out and starts the row again (stage-receipt.ts
 * STALL_RERUNS). The message starts with no PLAN_ROW_STEP_FAILED, so no optional step takes it for its own failure.
 */
export const stalledRow = (stage: string, text: string, result: string): Error | null =>
    isServerStall(1, result) ? new Error(`PLAN_ROW_STALLED ${stage}: PLAN_ROW_STEP_FAILED ${stage}: ${text}: ${result.slice(0, 200)}`) : null;
/**
 * The end of the row when `result` says that a stop file ended the step, or null. A new try or the next step would log the
 * account in again: a relog, and ticks that it plays after the stop. As in stalledRow, no optional step takes the message
 * for its own failure.
 */
export const stoppedRow = (stage: string, text: string, result: string): Error | null =>
    isStopFileEnd(result) ? new Error(`PLAN_ROW_STOPPED ${stage}: PLAN_ROW_STEP_FAILED ${stage}: ${text}: ${result.slice(0, 200)}`) : null;
/** How often a step plays again for a shelf that nobody could buy from in between. */
export const SHELF_REPLAYS = 3;
/** The failure of a result without the readings that finish() adds. */
const whyOf = (result: string): string => result.split(/\s{2}xp=/)[0]!;
/**
 * A step that ended because a shelf held too few of an item it needs: the result with a logged-out wait for the restock, and
 * the step that buys the rest at the same counter. Null when the result asks for its own wait, names a lack of coins or a
 * death, or when the row goes on without the step: a useful item never waits. `looks` waits at most, then the result names
 * the shelf: SHELF_LOOKS for the cheap look at the counter, SHELF_REPLAYS for the whole step.
 */
export function shelfWait(account: string, step: RowStep | null, result: string, since: number, looks = SHELF_REPLAYS): { result: string; buy: string | null; key: string } | null {
    if (stepResultOk(step, result) || parseWaitOffline(result) !== null || afterFailure(step, Infinity) === 'on') return null;
    const why = whyOf(result);
    // "coins 10273" is a reading of the purse beside the empty shelf and not the cause.
    if (isDeath(result) || /\b995:\d|\bcoins?\b(?! \d)/i.test(why)) return null;
    const shelf = emptyShelfOf(account, why, since), every = shelf && restockTicksAt(shelf.shop, shelf.id, shopSlug);
    if (!shelf || !every) return null;
    const key = `${account.toLowerCase()}:${shelf.shop}:${shelf.id}`, wait = shelfWaitText(`${looks}:${key}`, { missing: shelf.missing - (shelf.left ?? 0), every }, looks);
    if (!wait) return { result: result.replace(/^RESULT fail /, `RESULT fail ${shelf.shop} had no ${shelf.name} on ${looks} looks: `), buy: null, key };
    return { result: `${result} ${wait}`, buy: `scripts/route/shelf-buy.ts SHELF_SHOP=${shelf.shop} SHELF_ITEM=${shelf.id} SHELF_COUNT=${shelf.missing}`, key };
}
/** The play of a step whose next play first buys what the last one found no units of, at the counter where it stopped. */
export function playWithShelf(o: { account: string; step: RowStep | null; play: () => Promise<string>; buy: (text: string) => Promise<string>; line: (buy: string | null) => void }): () => Promise<string> {
    let shelf: { buy: string; key: string } | null = null;
    const asked = (result: string, since: number, looks: number): string => {
        const wait = shelfWait(o.account, o.step, result, since, looks);
        shelf = wait?.buy ? { buy: wait.buy, key: wait.key } : null;
        if (wait) o.line(wait.buy);
        return wait?.result ?? result;
    };
    const clear = (key: string) => { for (const looks of [SHELF_LOOKS, SHELF_REPLAYS]) clearShelfWaits(`${looks}:${key}`); };
    let last: string | null = null;
    return async () => {
        if (shelf) {
            const { key, buy } = shelf, from = Date.now(), bought = await o.buy(buy);
            if (stepResultOk(null, bought)) { clear(key); shelf = null; }
            else {
                const short = asked(bought, from, SHELF_LOOKS);
                if (short !== bought) return short;
            }
        }
        const from = Date.now(), played = await o.play(), result = asked(played, from, SHELF_REPLAYS);
        if (last && stepResultOk(o.step, played)) clear(last);
        last = (shelf as { key: string } | null)?.key ?? last;
        return result;
    };
}
/** Why a row ends at a contested resource, with the way out for a person. */
export const contestedGiveUp = (stage: string, waits: number, spent: ContestedSpent): string => {
    const why = { day: 'the day of waits ended', online: `the later empty plays took ${spent.online} ticks online`, unknown: 'the ticks online of a play are not known' };
    return `other players held the resource for ${(offlineWaitMs(spent.waited) / 3_600_000).toFixed(1)} hours, ${waits} waits logged out, and ${why[contestedEnd(spent) ?? 'day']}. `
        + `When the site is free, give the job a new repair mark (${RETRY_REPEAT_FLAG} ${stage})`;
};
/**
 * Plays a step, and plays it again after each logged-out wait that its result asks for (core/src/wait-offline.ts). The same
 * result again ends the waits, but a shelf that is still short gets SHELF_REPLAYS plays. `rest` waits logged out and returns the end of its hold.
 * Contested waits end by ContestedSpent. `rested` counts the ticks that the rests really took: live, a spotter ends a rest early, and the
 * census of the site holds the login after it.
 * `meter` starts at each play, and its reading is the logged-in ticks of that play. `gaveUp` gets what the contested waits took.
 */
export async function playPastWaits(o: {
    account: string;
    play: () => Promise<string>;
    rest: (result: string, ticks: number, rerun: number) => Promise<() => void>;
    beforePlay?: () => Promise<void>;
    noProgress?: (rerun: number) => void;
    meter?: () => () => number | undefined;
    gaveUp?: (waits: number, spent: ContestedSpent) => void;
    rested?: () => number;
}): Promise<string> {
    const from = Date.now();
    let asked = 0;
    const rested = o.rested ?? (() => asked);
    let reruns = 0, since = rested(), online: number | undefined = 0, turned = false;
    const restart = () => { reruns = -1; since = rested(); online = 0; };
    const spent = (): ContestedSpent => ({ waited: Math.round(rested() - since), online });
    let result = await o.play(), previous: string | undefined;
    // Each shelf has its own count, and starts it once.
    const shelves = new Set([waitedShelf(result)]);
    const still = (reruns: number) => reruns < SHELF_REPLAYS && !!emptyShelfOf(o.account, whyOf(result), from);
    for (let wait = shouldWaitOffline(result, 0); wait !== null; reruns++, wait = shouldWaitOffline(result, reruns, still(reruns) ? undefined : previous, spent())) {
        const contested = isContestedWait(result);
        const endHold = await o.rest(result, wait, reruns + 1);
        asked += wait;
        // The day starts at the first contested wait.
        if (!contested) since = rested();
        previous = result;
        let ticks: number | undefined;
        try {
            await o.beforePlay?.();
            const read = o.meter?.();
            result = await o.play();
            ticks = read?.();
        } finally { endHold(); }
        if (ticks === undefined) online = undefined;
        else if (online !== undefined && reruns >= OFFLINE_CONTESTED_MAX_RERUNS) online += ticks;
        if (previous.trim() === result.trim()) o.noProgress?.(reruns + 1);
        const next = waitedShelf(result);
        // A plain wait after the contested ones has its own count, and starts it once.
        const turn: boolean = contested && !isContestedWait(result) && !turned;
        if (contestedProgress(result, previous) || (next !== undefined && !shelves.has(next)) || turn) restart();
        turned ||= turn;
        if (next !== undefined) shelves.add(next);
    }
    if (reruns > 0 && isContestedWait(result) && parseWaitOffline(result) !== null) o.gaveUp?.(reruns, spent());
    return result;
}
/** A death in the meal step of an account that a lost connection left alone: the row goes on from the respawn. */
export const mealDeath = (text: string, result: string): boolean => text.startsWith('scripts/eat-to-full.ts') && isDeath(result);
/** How often the walk to the meals at a bank, or to the cabbages, plays again after a flee: each login goes on from where the flee ended. */
const MEAL_FLEES = 3;
export const mealFlee = (text: string, result: string, attempt: number): boolean =>
    /^scripts\/(?:eat-to-full\.ts\b.*\bBANK=1\b|aio-skiller\.ts foraging spawn \d+ \d+ HOLD=1\b)/.test(text) && isFleeStop(result) && attempt <= MEAL_FLEES;

/** Slayer XP that one law serves in a whole row, the laws of the quests after the row, and the least laws short that a batch pays for. */
export const SLAYER_BATCH_LAW_XP = 7_300, AFTER_SLAYER_LAWS = 26, SLAYER_LAW_BATCH_MIN = 20;
const LAW_TALISMAN = 1458, PURE_ESSENCE = 1436;
/**
 * The law batch of the Slayer row with its count: the laws of the XP left and of the quests after the row. With essence in the
 * bank a stopped batch goes on, so each law short counts then.
 */
export function slayerLawStep(step: RowStep, view: AccountView | null): RowStep {
    if (step.text !== SLAYER_LAW_STEP) return step;
    const skip = (skipReason: string): RowStep => ({ ...step, skipReason });
    if (!view?.bankObserved || !view.ownedCounts) return skip('no bank read for the laws');
    if ((view.skills.Runecraft ?? 0) < xpForLevel(54)) return skip('the Law altar needs Runecraft 54');
    const have = (id: number) => view.ownedCounts!.get(id) ?? 0;
    if (!have(LAW_TALISMAN)) return skip('no law talisman');
    const stock = Math.ceil(Math.max(0, XP_99 - (view.skills.Slayer ?? 0)) / SLAYER_BATCH_LAW_XP) + AFTER_SLAYER_LAWS, short = stock - have(LAW_RUNE);
    if (short < (have(PURE_ESSENCE) ? 1 : SLAYER_LAW_BATCH_MIN)) return skip(`${have(LAW_RUNE)} laws owned of ${stock}`);
    return { ...step, text: step.text.replace('LAW_STOCK=0', `LAW_STOCK=${stock}`) };
}

/** The kit step with the runes that the account lacks of `runesNeeded`: Betty stands beside Gerrant. With enough it makes no detour. */
export function kitRunesStep(step: RowStep, view: AccountView | null): RowStep {
    if (!step.runesNeeded || !view?.bankObserved || !view.ownedCounts) return step;
    const short = Object.entries(step.runesNeeded).map(([id, n]) => [id, n - (view.ownedCounts!.get(Number(id)) ?? 0)] as const).filter(([, n]) => n > 0);
    return short.length ? { ...step, text: `${step.text} FISH_KIT_RUNES=${short.map(([id, n]) => `${id}:${n}`).join(',')}` } : step;
}

/** The units of a step's items that the account owns. */
export const countOwned = (step: RowStep, view: AccountView | null): number => (step.skipIfOwnedIds ?? []).reduce((n, id) => n + (view?.ownedCounts?.get(id) ?? 0), 0);
/** What a step that has run still lacks of its count (skipIfOwnedMin), or null. Null also with no bank read, and when skipIfOwnedCovers holds. */
export function stepShort(step: RowStep, view: AccountView | null): { have: number; of: number } | null {
    if (step.skipIfOwnedMin === undefined || !view?.bankObserved || !view.ownedCounts) return null;
    const have = countOwned(step, view), covers = step.skipIfOwnedCovers;
    if (covers && have >= (view.ownedCounts.get(covers.id) ?? 0) - covers.spare) return null;
    return have < step.skipIfOwnedMin ? { have, of: step.skipIfOwnedMin } : null;
}
/** What Eblis still wants, from the varps of a login. */
export function eblisWants(word: (varp: number) => number | undefined): ReadonlyMap<number, number> | undefined {
    const [main, a, b] = [word(TREASURE_VARPS.main), word(TREASURE_VARPS.bits), word(TREASURE_VARPS.bits2)];
    return main === undefined || a === undefined || b === undefined ? undefined : new Map(ingredientsLeft(readTreasure(main, a, b)).map(g => [g.id, g.count]));
}
/** The item of a step that makes all of one good for Eblis. */
export const eblisGood = (step: RowStep): number | undefined => (step.quest === TREASURE_QUEST && step.needsAll ? step.skipIfOwnedIds?.[0] : undefined);
/**
 * A goods step of Desert Treasure for what is still missing. In the started quest it makes only the rest that Eblis wants, and
 * the grove trip cuts no log that the bank already holds.
 */
export function eblisGoodsStep(step: RowStep, view: AccountView | null): RowStep {
    const id = eblisGood(step);
    if (id === undefined || !view) return step;
    const left = view.eblisWants?.get(id), { skipIfStarted: _, ...open } = step;
    // The nails trip counts two nails a bar.
    const goods: RowStep = left ? {
        ...open, skipIfOwnedMin: left,
        text: step.text.replace(/(steel-nails\.ts )\d+/, `$1${2 * left}`).replace(/(KEEP_MOLTEN_GLASS=)\d+/, `$1${left}`),
    } : step;
    const short = goods.skipIfOwnedMin! - (view.bank?.counts.get(id) ?? 0);
    return short > 0 ? { ...goods, text: goods.text.replace(/( woodcutting yews \d+ )\d+/, `$1${short}`) } : goods;
}

/** Whether a row step runs, from the account's last status. With no status (a new account) every step runs. */
export function stepDecision(step: RowStep, view: AccountView | null): { run: boolean; why: string } {
    if (step.skipReason) return { run: false, why: step.skipReason };
    if (step.onGnomeCourse) {
        const p = view?.pos, { skill, level } = step.trains!;
        if (!p || !onCourse('gnome', { worldX: p.x, worldZ: p.z, level: p.level })) return { run: false, why: 'not on the gnome course' };
        const short = (view.skills[skill] ?? 0) < xpForLevel(level);
        return short || p.level > 0 ? { run: true, why: `on the gnome course, map level ${p.level}` } : { run: false, why: `${skill} ${level} on the ground` };
    }
    if (step.legendsPick) {
        const { pick, shortXp } = legendsFourthPick(view);
        if (pick !== step.legendsPick) return { run: false, why: `Legends fourth pick is ${pick} (Prayer ${shortXp} XP short)` };
    }
    // A step that needs coins is an extra trip, and nobody knows the coins or the quests here.
    if (!view) return { run: step.needsCoins === undefined, why: 'no status row' };
    const doneQuest = [step.quest, step.skipIfQuest].find(q => q && view.completeQuests.has(q.toLowerCase()));
    if (doneQuest && leavesFallsAfterQuest(sweepQuestName(step.text) ?? '', true, view.pos)) return { run: true, why: `${doneQuest} complete, and the account stands inside the falls` };
    if (doneQuest) return { run: false, why: `${doneQuest} complete` };
    const open = step.needsQuests?.filter(q => !view.completeQuests.has(q.toLowerCase())) ?? [];
    if (open.length) return { run: false, why: `needs ${open.join(', ')}` };
    const took = questTook(step, view);
    if (took) return { run: false, why: took };
    if (step.skipIfQuestsDone?.length && step.skipIfQuestsDone.every(q => view.completeQuests.has(q.toLowerCase()))) {
        return { run: false, why: `every quest that uses the item is complete (${step.skipIfQuestsDone.join(', ')})` };
    }
    if (step.prayerBones) {
        const short = prayerBonesShort(view), min = step.prayerBonesMin ?? 1;
        if (short > 0 && short < min) return { run: false, why: `Prayer 99 needs ${short} more dragon bones, fewer than ${min}` };
        if (short > 0 && step.needsOwnedId !== undefined && !view.ownedCounts?.get(step.needsOwnedId)) return { run: false, why: `item ${step.needsOwnedId} not owned` };
        return short > 0 ? { run: true, why: `Prayer 99 needs ${short} more dragon bones` } : { run: false, why: 'Prayer 99 dragon bones owned' };
    }
    if (step.trains) {
        const xp = view.skills[step.trains.skill] ?? 0;
        const need = Math.min(xpForLevel(step.trains.level), XP_99);
        const atLevel = `${step.trains.skill} ${xp} XP >= level ${step.trains.level} (${need})`;
        if (xp >= need && !step.trainsOutputs?.length) return { run: false, why: atLevel };
        // Without a bank read the outputs are unknown and the step runs.
        if (xp >= need && view.bankObserved && view.ownedCounts) {
            const owned = (ids: readonly number[]) => ids.reduce((n, id) => n + (view.ownedCounts!.get(id) ?? 0), 0);
            if (step.trainsOutputs!.every(o => owned(o.ids) >= o.min)) {
                return { run: false, why: `${atLevel}; outputs owned: ${step.trainsOutputs!.map(o => `${o.ids.join('+')} ${owned(o.ids)} >= ${o.min}`).join(', ')}` };
            }
        }
    }
    if (step.campArrows && view.bankObserved && view.ownedCounts) {
        const owned = CAMP_ARROW_IDS.reduce((n, id) => n + (view.ownedCounts!.get(id) ?? 0), 0);
        // A dropped session at the camp goes on from its safespot (campResumeArrow). The way to Lowe and back takes about
        // 450 ticks, and a refill of the camp 106 to 547 only if the arrows run out.
        if (owned >= CAMP_START_ARROWS && view.pos && inBlueDragonRoom({ worldX: view.pos.x, worldZ: view.pos.z, level: view.pos.level })) {
            return { run: false, why: `at the camp with ${owned} arrows` };
        }
        const goal = campArrowGoal(view.skills.Ranged ?? 0, parseStep(step.text).env.CAMP_BONES === '0' ? 0 : prayerBonesShort(view));
        const visit = goal > campArrowGoal(view.skills.Ranged ?? 0, 0) ? 0 : visitArrows(view, step);
        if (visit > 0) return { run: false, why: `the armour visit of the camp buys ${visit} arrows` };
        const coins = view.coins + BOW_FLOOR_COINS * saleBows(view, step);
        if (!campArrowsPay(goal, owned, coins)) return { run: false, why: `${owned} camp arrows of ${goal}, ${coins} coins with the longbows` };
    }
    if (step.skipIfStringsCover && step.trains && view.bankObserved && view.ownedCounts) {
        const strings = (view.ownedCounts.get(BOW_STRING) ?? 0) - step.skipIfStringsCover.reserve, bows = view.ownedCounts.get(UNSTRUNG_WILLOW_LONGBOW) ?? 0;
        const need = Math.min(xpForLevel(step.trains.level), XP_99);
        if (willowLogsForBankStrings(view.skills[step.trains.skill] ?? 0, need, strings, bows) === 0) {
            return { run: false, why: `${bows} unstrung bows and ${strings} strings reach ${step.trains.skill} ${step.trains.level}` };
        }
    }
    if (step.skipAtLevel) {
        const xp = view.skills[step.skipAtLevel.skill] ?? 0;
        const need = Math.min(xpForLevel(step.skipAtLevel.level), XP_99);
        if (xp >= need) return { run: false, why: `${step.skipAtLevel.skill} ${xp} XP >= level ${step.skipAtLevel.level} (${need}): nothing left to supply` };
    }
    if (step.needsLevel) {
        const xp = view.skills[step.needsLevel.skill] ?? 0;
        const need = xpForLevel(step.needsLevel.level);
        if (xp < need) return { run: false, why: `${step.needsLevel.skill} ${xp} XP < level ${step.needsLevel.level} (${need})` };
    }
    if (step.needsCoins !== undefined && view.coins < step.needsCoins) return { run: false, why: `${view.coins} coins < ${step.needsCoins}` };
    if (step.skipIfCoins !== undefined && view.coins >= step.skipIfCoins) return { run: false, why: `${view.coins} coins >= ${step.skipIfCoins}` };
    // A bury step after its bones were spent (a rerun of a row that stopped part way) has nothing to do: BURY_HELD fails
    // on an empty stock, which would stop the row before its giant steps.
    if (step.needsOwnedId !== undefined && view.ownedCounts && !(step.orOwnedId && view.ownedCounts.get(step.orOwnedId))) {
        const have = view.ownedCounts.get(step.needsOwnedId) ?? 0;
        const min = step.needsOwnedMin ?? 1;
        if (have < min) return { run: false, why: have === 0 ? `item ${step.needsOwnedId} not owned` : `item ${step.needsOwnedId} owned ${have} < ${min}` };
    }
    if (step.skipIfStarted && view.startedQuests?.has(step.skipIfStarted.toLowerCase())) return { run: false, why: `${step.skipIfStarted} already started` };
    const ownedMin = step.skipIfOwnedMin ?? 1;
    if (step.skipIfOwnedCovers && view.bankObserved && view.ownedCounts) {
        const { id, spare } = step.skipIfOwnedCovers, partner = view.ownedCounts.get(id) ?? 0;
        const have = (step.skipIfOwnedIds ?? []).reduce((n, i) => n + (view.ownedCounts!.get(i) ?? 0), 0);
        if (have >= partner - spare) return { run: false, why: `items ${step.skipIfOwnedIds?.join(',')} owned ${have} cover ${partner} of item ${id} less ${spare}` };
    }
    if (step.skipIfOwnedIds?.length && ownedMin > 1) {
        const min = ownedMin;
        const have = view.ownedCounts ? step.skipIfOwnedIds.reduce((n, id) => n + (view.ownedCounts!.get(id) ?? 0), 0) : 0;
        const lost = step.casts && view.ownedCounts ? castsLost(step.casts, id => view.ownedCounts!.get(id) ?? 0) : 0;
        if (have >= min && lost * LATE_CAST_TICKS < LATE_VISIT_TICKS) return { run: false, why: `items ${step.skipIfOwnedIds.join(',')} owned ${have} >= ${min}` };
        if (have >= min) return { run: true, why: `${lost} of ${step.casts!.length} teleports lack a rune` };
    } else {
        const owned = step.skipIfOwnedIds?.find(id => view.ownedIds?.has(id));
        if (owned !== undefined) return { run: false, why: `item ${owned} already owned` };
    }
    if (step.skipIfGuildTooDear && view.bankObserved && view.ownedCounts) {
        const few = guildCoinsTooFew(guildRunesOrder(parseStep(step.text).env), { ...view, ownedCounts: view.ownedCounts });
        if (few) return { run: false, why: `${view.coins} coins buy ${few.buys} of ${few.short} laws at the Magic Guild, and there is nothing to cast` };
    }
    if (step.guildLaws && view.guildLaws !== undefined && view.ownedCounts) {
        const laws = view.ownedCounts.get(LAW_RUNE) ?? 0, airs = view.ownedCounts.get(556) ?? 0;
        const saves = Math.floor(guildLawTicks(step.guildLaws - laws, view.guildLaws, GLASS_GUILD_VISIT.perLaw));
        const costs = GLASS_GUILD_VISIT.ticks - (airs < telegrabAirMin(laws) ? GLASS_GUILD_VISIT.airStopTicks : 0);
        if (saves < costs) return { run: false, why: `${view.guildLaws} laws on the Guild shelf: ${step.guildLaws - laws} more save ${saves} ticks after their price, the visit takes ${costs}` };
    }
    const kept = step.skipIfPackHas?.find(id => view.packIds?.has(id));
    if (kept !== undefined) return { run: false, why: `the pack holds item ${kept} for a later step` };
    const packBlocked = step.needsPackClearOf?.some(id => view.packIds?.has(id)) ?? false;
    if (step.needsFreeSlots !== undefined && view.packUsed !== undefined && !packBlocked && 28 - view.packUsed >= step.needsFreeSlots) {
        return { run: false, why: `pack has ${28 - view.packUsed} free slots >= ${step.needsFreeSlots}` };
    }
    return { run: true, why: 'outputs not met' };
}

/** The walk that a teleport of the last quests saves, and the Magic Guild visit from the Seers bank (extra:guild-runes-glass). */
const LATE_CAST_TICKS = 90, LATE_VISIT_TICKS = 288;
/** The teleports of `casts`, in their order, that the owned runes do not pay. */
export function castsLost(casts: readonly string[], own: (id: number) => number): number {
    const spent = new Map<number, number>();
    return casts.filter(comp => {
        const runes = Object.entries(spellRunes(comp) ?? {}).map(([id, n]) => [Number(id), n] as const);
        if (runes.some(([id, n]) => own(id) - (spent.get(id) ?? 0) < n)) return true;
        for (const [id, n] of runes) spent.set(id, (spent.get(id) ?? 0) + n);
        return false;
    }).length;
}

/** Skips trailing ALCH_ALLOW_EMPTY=1 alch-train steps after cellar self-fund alching already spent all natures. */
export function shouldSkipPostSelfFundAlch(step: Pick<RowStep, 'text'>, selfFundCompleted: boolean, view: AccountView | null): boolean {
    if (!selfFundCompleted || !view?.bankObserved) return false;
    return /\balch-train\b/.test(step.text) && /\bALCH_ALLOW_EMPTY=1\b/.test(step.text) && (view.ownedCounts?.get(NATURE_RUNE) ?? 0) === 0;
}

/** Power, strength and the glories: with one of these the run makes no amulet of power. */
const POWER_AMULETS: readonly number[] = [1731, 1725, 1704, 1706, 1708, 1710, 1712];
/**
 * The spare cut diamonds that a knight farm sells first, no more than `short` needs. The rows after it use one each for
 * the Ring of Forging trip (forgingRingsPlan), the amulet of power before Temple of Ikov or the Slayer grind, and Legends' Quest or the emerald
 * of strict-fire.ts. Every finished run ended with 2 to 4 unused.
 */
export function diamondsForCoins(short: number, view: AccountView): number {
    const keep = 1 + Number((view.skills.Smithing ?? 0) < XP_99)
        + Number((!view.completeQuests.has('temple of ikov') || (view.skills.Slayer ?? 0) < XP_99) && !POWER_AMULETS.some(id => view.ownedIds?.has(id)));
    const spare = Math.max(0, (view.ownedCounts?.get(DIAMOND_ID) ?? 0) - keep);
    for (let n = 0; n < spare; n++) if (diamondSaleCoins(n) >= short) return n;
    return spare;
}

/**
 * Only farm a known shortfall with Thieving 99. Travel, banking and stuns count against the tick cap,
 * so leave room for them and stop on actual coins earned.
 */
export function coinFarmStep(cost: number, view: AccountView | null, menMax = EARLY_MEN_COIN_MAX): { text: string; short: number } | { error: string } | null {
    if (cost <= 0 || !view) return null;
    const short = cost - view.coins;
    if (short <= 0) return null;
    if ((view.skills.Thieving ?? 0) < XP_99) {
        if (short <= menMax) {
            const picks = Math.ceil(short / MAN_COINS_PER_PICK);
            const attempts = Math.max(20, picks * 5);
            // One pick in three fails and takes a Hitpoint. An early account has 10 and no food, so it rests between them.
            const cap = Math.max(400, 300 + picks * 40) + Math.max(0, Math.ceil(picks / 2) - 5) * 100;
            return { text: `scripts/aio-skiller.ts thieving pickpocket-at-site man ${picks} ${attempts} ${cap} MEMBERS=1 WALK=1 HP_FLOOR=3 EAT_AT=3 REST=1`, short };
        }
        return { error: `row needs ${short} more coins and Thieving is below 99` };
    }
    const target = Math.max(short, KNIGHT_TRIP_MIN_COINS);
    const cap = 1000 + Math.ceil(2 * target / KNIGHT_COINS_PER_TICK);
    const gems = diamondsForCoins(short, view);
    return { text: `scripts/aio-skiller.ts thieving knights TARGET_COINS=${target} TICKS=${cap}${gems ? ` SELL_DIAMONDS=${gems}` : ''}`, short };
}

/** A step after its coin farm. Another buyer can raise the prices again, and the row farms once: a Guild visit then takes what its coins pay.
 *  The runes of a fight (an order with chaos runes) still wait for an empty shelf. */
export const repeatedText = (text: string): string => text.replace(/ NEED_ALL=1\b/, /\bRUNES_HELD=\S*\b562:/.test(text) ? ' NEED_ALL=paid' : '');

/** The step of a priced farm, or null when no coins are short or the account cannot farm them. */
const farmText = (farm: ReturnType<typeof coinFarmStep>): string | null => farm && !('error' in farm) ? farm.text : null;
/** A coin farm that the runner adds to a row. `price` prices it again, so a new try after an escape earns only what is still short. */
interface CoinFarm extends RowStep { price: () => string | null }

/** The fares and antipoison of the rest of a Slayer row. The runner repairs a step once, so the farm covers all of them. */
export const SLAYER_REPAIR_COINS = 3_000;

/**
 * The farm step after a step that failed for want of coins. The row prices its shops before the first visit, and a shelf
 * that other players keep low costs more, so the last purchase of the row can find no coins. `rowFloor` is what the open
 * quests of the row still spend: one trip pays them all. Null for any other failure.
 */
/** With fewer coins than this an account buys nothing: a death took its purse. */
export const EMPTY_PURSE = 100;
export const emptyPurse = (view: AccountView | null): boolean => !!view?.bankObserved && view.coins < EMPTY_PURSE;
/** The purse that an account with none gets when the row names no price. */
const PURSE_REFILL = 1_000;
export function coinRepairStep(text: string, result: string, view: AccountView | null, rowFloor = 0): string | null {
    const need = coinRepairNeed(text, result, view, rowFloor);
    return need === null ? null : farmText(coinFarmStep(need, view, REPAIR_MEN_COIN_MAX));
}
/** The coins that the account must hold before it plays the failed step again, or null for a failure that is not for want of coins. */
function coinRepairNeed(text: string, result: string, view: AccountView | null, rowFloor: number): number | null {
    const missing = /\bmissing (?:\d+:\d+,\s*)*995:(\d+)/.exec(result)?.[1];
    const withdraw = /\bwithdraw short (?:\d+:\d+,\s*)*995:(\d+)/.exec(result)?.[1];
    const unpaid = /\bstop=(?:coin-reserve|bounded-purchase-unaffordable)\b/.test(result);
    // slayer-training.ts: a purchase that the coins of the pack do not pay, or a bank without the fares.
    const slayer = /\bSlayer stock, cash or pack space short for \d+: want (\d+) stock (\d+) price (\d+) coins (\d+)/.exec(result)?.slice(1).map(Number);
    const slayerUnpaid = /\bSlayer bank lacks fare and supply reserve\b/.test(result)
        || !!slayer && slayer[1]! >= slayer[0]! && slayer[2]! > 0 && slayer[0]! * slayer[2]! + 60 > slayer[3]!;
    const broke = /\bYou don't have enough coins\b/.test(result) && emptyPurse(view);
    if (!missing && !withdraw && !unpaid && !slayerUnpaid && !broke) return null;
    const env = parseStep(text).env;
    const need = slayerUnpaid ? SLAYER_REPAIR_COINS : missing ? Number(missing) : withdraw ? (view?.coins ?? 0) + Number(withdraw) : Number(env.MAX_SPEND ?? 0) + Number(env.COIN_RESERVE ?? 0);
    return missing || withdraw || broke ? Math.max(need, rowFloor, broke ? PURSE_REFILL : 0) : need;
}

/** A step can spend farmed coins and then lack a few, so it farms twice. A step that lacks coins a third time ends the row. */
export const COIN_FARMS = 2;
export const coinFarmAgain = (farms: number, text: string, result: string, view: AccountView | null, rowFloor = 0): string | null =>
    farms >= COIN_FARMS ? null : coinRepairStep(text, result, view, rowFloor);

function saleBows(view: AccountView, step: RowStep): number {
    const env = parseStep(step.text).env;
    return spareBows(view.ownedCounts?.get(847) ?? 0, env.KEEP_ALCH_BOWS === '1' ? {
        late: parseLateQuests(env.LATE_QUESTS),
        magicXp: view.skills.Magic ?? 0, plates: view.ownedCounts?.get(1115) ?? 0,
        done: name => view.completeQuests.has(name.toLowerCase()),
    } : undefined);
}

/** The arrows that the camp's armour visit buys (armourVisitArrows), read before a walk to a bank. The step asks the same there. */
function visitArrows(view: AccountView, step: RowStep): number {
    const stock: Record<number, number> = { ...Object.fromEntries(view.ownedCounts ?? []), 995: view.coins }, env = parseStep(step.text).env;
    if (view.pos && startsAtSeers(view.pos) && buysAtHickton(stock)) return 0;
    const xp = view.skills.Ranged ?? 0, level = (skill: string) => levelForXp(view.skills[skill] ?? 0);
    return campArrowsAtArmourVisit({
        stock, rangedLevel: levelForXp(xp), defenceLevel: level('Defence'), magicLevel: level('Magic'), reserve: envReserveCounts(),
        alchBows: env.KEEP_ALCH_BOWS === '1' ? alchBowReserve({
            late: parseLateQuests(env.LATE_QUESTS), magicXp: view.skills.Magic ?? 0, plates: stock[1115] ?? 0,
            done: name => view.completeQuests.has(name.toLowerCase()),
        }) : 0,
        targetXpShort: xpForLevel(99) - xp, home: 'falador', preferredArrow: 'iron_arrow',
    });
}

/** The coins arrows-own spends on Lowe's arrows for those the owned parts do not make (ironArrowSupplyCoins). Its own step names the goal. */
function arrowSupplyCoins(view: AccountView, planned: number, sellsBows = false): number {
    const spec = sellsBows ? planRowSpec('arrows-own', planOrder(), planCuts()) : undefined;
    const shop = spec && 'steps' in spec ? spec.steps.find(s => s.text.includes('arrows-own.ts')) : undefined;
    const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
    const goal = shop ? Number(parseStep(shop.text).args[0]) : planned;
    const need = shop ? Number(parseStep(shop.text).env.ARROWS_NEED ?? IRON_ARROW_NEED) : IRON_ARROW_NEED;
    const price = ironArrowSupplyCoins(goal, need, { arrows: have(884), tips: have(40), headless: have(53), feathers: have(314), shafts: have(52) }, view.coins,
        shop ? BOW_FLOOR_COINS * saleBows(view, shop) : 0);
    // When every arrow is needed the shop can spend the last coin before Hetty.
    return price > 0 && need === goal ? price + COINS_AFTER_ARROWS : price;
}

// The last of the two staves of fire in the Magic Guild store (magic_guild.inv stock12=staff_of_fire,2; staves.obj cost
// 1500; yanille.npc shop_sell_multiplier 1000, shop_delta 10).
export const FIRE_STAFF_PRICE = shopUnitPrice(1500, 1000, 10, 1, 2);
/** The last of the two staves of fire in Zaff's staff shop (varrock.inv staffshop stock6=staff_of_fire,2; shop_delta 20). */
export const ZAFF_FIRE_STAFF_PRICE = shopUnitPrice(1500, 1000, 20, 1, 2);
/** The Lundail step of magic-alch-lundail: the laws it holds, NATURES_TO_LEVEL, and its RUNES_HELD lines. Without
 *  RUNES_HELD the step buys the preset runes instead (lundail-laws.ts lundailTripRunes). */
export function alchLundailStep(): { laws: number; toLevel: number; held: Record<number, number> | undefined; late: ReadonlySet<string> } {
    const spec = planRowSpec('magic-alch-lundail', planOrder(), planCuts());
    const step = spec && 'steps' in spec ? spec.steps.find(s => s.text.includes('lundail-laws.ts')) : undefined;
    const parsed = step ? parseStep(step.text) : undefined;
    const toLevel = Number(parsed?.env.NATURES_TO_LEVEL ?? NaN);
    if (!parsed || !Number.isSafeInteger(toLevel)) throw Error('magic-alch-lundail has no Lundail step with NATURES_TO_LEVEL');
    const held = parsed.env.RUNES_HELD
        ? Object.fromEntries(parsed.env.RUNES_HELD.split(',').filter(Boolean).map(p => p.split(':').map(Number) as [number, number]))
        : undefined;
    return { laws: Number(parsed.args[0] ?? 0), toLevel, held, late: parseLateQuests(parsed.env.LATE_QUESTS) };
}
export const alchToLevel = (): number => alchLundailStep().toLevel;

const DRAGON_DAGGERS = [1215, 1231, 5698];
/** The coins with which slayer-training.ts keeps Chaeldar: the antipoison of one cave crawler task (CHAELDAR_MIN_COINS) and
 *  500 for the fares. A whole row buys 3,500 coins of antipoison more. Less than that sends the row to Vannaka. */
export const SLAYER_RESUME_COINS = 3_300, SLAYER_CRAWLER_COINS = 3_500;
/** Slayer XP a law rune serves (slayer-training.ts SLAYER_XP_PER_LAW). */
export const SLAYER_LAW_XP = 13_000;
/** Laws that a started row may lack with no farm: the trip leaves the camp of the task and walks back to it. */
export const SLAYER_RESUME_LAWS = 10;
/** The part of the Slayer cost that buys the dragon dagger (slayer-training.ts DRAGON_DAGGER_COINS), and the least XP left
 *  with which the worker buys it (chooseSlayerWeaponUpgrade). */
export const SLAYER_DAGGER_COINS = 30_500, SLAYER_DAGGER_XP = 150_000;
/** The coins of the 250 air runes that the grind buys when its stock runs low. The dagger leaves them; the scimitar row of seed 18
 *  (hosted run 52664235308) had none, and walked its altar trips from tick 50,000 on. */
export const SCIMITAR_AIR_COINS = 2_250;
/** The scimitar step of the row still runs once the coins are there. */
const scimitarPays = (view: AccountView): boolean => stepDecision(SLAYER_SCIMITAR_STEP, { ...view, coins: DRAGON_SCIMITAR_COINS }).run;
/** The coins a tick below which the farm for the scimitar does not pay. The scimitar saves 11,846 ticks of the grind and its trip takes
 *  401; at 10 coins a tick the farm of 78,650 more coins leaves 3,580, above twice the error of 1,562 (12 whole rows, run 52664235308).
 *  A bench case sets SCIMITAR_MIN_PACE to force the dagger. */
export const SCIMITAR_MIN_PACE = Number(process.env.SCIMITAR_MIN_PACE ?? 10);
/** A law rune from a Magic Guild shelf below half of its stock (six times the cost of 40). */
const EMPTY_SHELF_LAW_COINS = mostShopPrice(40);

/** The laws of the order cut tutab-laws that Monkey Madness buys, and their price. The quest keeps the meal coins and the tolls first. */
const tutabOrder = (row: string): number => (row === 'monkey-madness' && planCuts().includes('tutab-laws') ? TUTAB_QUEST_LAWS + RUNECRAFT_LAWS : 0);
const tutabOrderCoins = (want: number, laws: number): number => tutabLawPlan({ want, owned: laws, casts: MM_VARROCK_CASTS, coins: Infinity, meals: 0 }).coins;
const TUTAB_KEPT_COINS = MM_MEAL_COINS + MM_VARROCK_CASTS * MM_GLIDER_TOLL;

/**
 * The seed coins of a second Lundail trip, or null. A death there takes the purse, and the willow longbows that are left in the
 * bank pay for the trip only after the first nature runes. The practice route with run 52784710388 went back with 35 coins:
 * no cast, no law, and Magic 99 came 58,709 ticks later.
 */
function lundailSeedFarm(row: string, view: AccountView): string | null {
    const trip = row === 'magic-alch-lundail' ? lundailTrip(view) : null;
    const farm = trip?.selfFund.eligible ? coinFarmStep(trip.staff + trip.selfFund.seedCoins, view) : null;
    return farm && !('error' in farm) ? farm.text : null;
}

/**
 * The knight farm after a death in Monkey Madness or at Lundail, or null. The death takes the coins for Tutab's laws, and purchaseCost
 * prices no laws for a started quest. The milestones of the failed try say if his shop is still ahead (quest-mm.ts: 120 is
 * the sigil).
 */
export function deathLawFarm(row: string, result: string, view: AccountView | null): string | null {
    if (!view?.bankObserved || !view.ownedCounts) return null;
    const seed = lundailSeedFarm(row, view);
    if (seed) return seed;
    const want = tutabOrder(row);
    if (!want || /\bmilestones=[^=]*\b(?:120|past tutab|battle|140|150)\b/.test(result)) return null;
    const laws = tutabOrderCoins(want, view.ownedCounts.get(LAW_RUNE) ?? 0);
    const farm = laws ? coinFarmStep(TUTAB_KEPT_COINS + laws, view) : null;
    // The wool, the bananas and the laws of the quest need free slots.
    return farm && !('error' in farm) ? `${farm.text} MAX_FOOD=4` : null;
}

/** The coins of the Monkey Madness kit and meals. At the Grand Tree the bar, wool, three return teleports and food are already paid for. */
function mmKitCost(cost: number, view: AccountView | null): number {
    if (!view?.bankObserved || !view.ownedCounts || view.startedQuests?.has('monkey madness')) return cost;
    const have = (id: number) => view.ownedCounts!.get(id) ?? 0, magic = view.skills.Magic ?? 0;
    if (!have(2357) || !have(1759) || !((magic >= xpForLevel(25) && mmVarrockCasts(have) >= MM_VARROCK_CASTS)
        || (magic >= xpForLevel(31) && mmLumbridgeCasts(have) >= MM_VARROCK_CASTS))) return cost;
    const plan = mmBankMeals(levelForXp(view.skills.Hitpoints ?? 0), have);
    return plan ? Math.min(cost, plan.coins) : cost;
}

/** What the trip of the alchemy row costs: the staff, the self-fund plan of its casts, and the shelf price when they do not pay. */
function lundailTrip(view: AccountView) {
    const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
    // The Lundail step buys the same lines as lundail-laws.ts: natures, the Family Crest and Biohazard preset runes
    // (hosted run 50020056635 bought 228 of 250 natures when only the natures were priced), the laws short and the
    // 2 Ardougne Teleport laws the trip spends (legends-prep.ts lundailTravelLaws).
    const step = alchLundailStep();
    const staff = FIRE_STAVES.some(id => have(id) > 0) ? 0 : FIRE_STAFF_PRICE;
    const magicXp = (view.skills.Magic ?? 0) + pendingQuestMagicXp(q => view.completeQuests.has(q.toLowerCase()), step.late);
    const natures = Math.max(0, lundailAlchCasts(magicXp, step.toLevel) - have(NATURE_RUNE));
    const lines = step.held ? Object.entries(step.held).map(([id, n]) => [Number(id), n] as const) : [...lundailPresetRunes(QUEST_PRESETS as any)];
    const presets = lines.reduce((n, [id, want]) => n + lundailShelfCost(id, Math.max(0, want - have(id))), 0);
    const lawsShort = Math.max(0, step.laws - have(LAW_RUNE));
    const laws = lawsShort ? lundailShelfCost(LAW_RUNE, lawsShort + (have(LAW_RUNE) >= 2 && have(555) >= 2 ? 2 : 0)) : 0;
    const ownedRecord: Record<number, number> = {};
    for (const [id, count] of view.ownedCounts ?? []) ownedRecord[id] = count;
    const selfFund = lundailSelfFundPlan({
        magicXp,
        toLevel: step.toLevel,
        bank: ownedRecord,
        otherRunesCost: presets + laws,
        fireStaffOwned: true,
    });
    return { staff, selfFund, shelf: lundailShelfCost(NATURE_RUNE, natures) + presets + laws };
}

/** Reserve the same last-unit prices as the guarded buyer. Zaff sells two at a 2% stock delta.
 * The fancy dress shop's thread bound is three coins. The full-stock prices alone cannot authorize a buy. */
export function purchaseCost(row: string, cost: number, view: AccountView | null, scimitar = planCuts().includes('slayer-scimitar')): number {
    // The order cut tutab-laws: the row also buys laws at Tutab, on top of its kit and meals. A started quest can be past
    // the shop, so it gets no coins for them.
    const lawOrder = tutabOrder(row);
    if (lawOrder && view?.bankObserved && view.ownedCounts) {
        const kit = cost - TUTAB_LAWS_MM_COINS;
        const laws = tutabOrderCoins(lawOrder, view.ownedCounts.get(LAW_RUNE) ?? 0);
        const started = view.startedQuests?.has('monkey madness'), rest = mmKitCost(kit, view);
        // quest-mm.ts keeps MM_MEAL_COINS and the glider tolls before it buys a law.
        return started || !laws ? rest : Math.max(rest, TUTAB_KEPT_COINS) + laws;
    }
    if (row === 'monkey-madness') return mmKitCost(cost, view);
    if (row === 'smith-iron-furnace' && view?.bankObserved) {
        // Price only the arrows the owned parts do not make. Keep the arrows-own reserve
        // and the Shilo furnace fares separate from the later quest kit.
        const arrows = arrowSupplyCoins(view, IRON_ARROW_GOAL);
        return Math.max(cost, arrows ? arrows + 2000 : 0);
    }
    // arrows-own buys Lowe's iron arrows for those its owned parts do not make: no farm when the arrows or parts are owned.
    if (row === 'arrows-own' && view?.bankObserved) return arrowSupplyCoins(view, ARROWS_OWN_GOAL, true);
    if (row === 'slayer-99' && view) {
        const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
        // The dagger gives 1.22 times the Slayer XP a fight tick of an adamant sword (14 matched tasks, hosted run 51714785110,
        // cases extra:slayer-row-no-dagger and extra:slayer-row-no-dagger-own-weapon): about 10,000 ticks of a whole row for
        // 30,500 coins, which are 1,860 ticks of knights. A law saves about 180 ticks for 240 coins. The mirror shield gets no
        // farm: its 5,000 coins are 300 ticks and save less.
        const rest = Math.max(0, xpForLevel(99) - (view.skills.Slayer ?? 0)), started = rest < xpForLevel(99);
        const weapon = rest < SLAYER_DAGGER_XP || [DRAGON_SCIMITAR, ...DRAGON_DAGGERS].some(id => have(id) > 0) ? 0
            : scimitar && scimitarPays(view) ? DRAGON_SCIMITAR_COINS + SCIMITAR_AIR_COINS : SLAYER_DAGGER_COINS;
        const laws = Math.max(0, Math.ceil(rest / SLAYER_LAW_XP) - have(LAW_RUNE) - (started ? SLAYER_RESUME_LAWS : 0));
        // Tutab sells the rest of the laws on the scimitar trip, and one more for the way home.
        const tutab = weapon > SLAYER_DAGGER_COINS ? tutabCoins(LAW_RUNE, Math.max(0, SCIMITAR_TRIP_LAWS + 1 - have(LAW_RUNE) - laws)) : 0;
        const spec = planRowSpec(row, planOrder(), planCuts());
        const runes = [...((spec && 'steps' in spec && spec.spareAlch) || SLAYER_SALE_RUNES).matchAll(/\b(\d+):(\d+)/g)].map(([, id, n]) => ({ id: Number(id), short: Math.max(0, Number(n) - have(Number(id))) }));
        const start = started ? 0 : SLAYER_CRAWLER_COINS + guildRunesCost(runes, undefined, view.guildShelf);
        return Math.min(cost, weapon + tutab + SLAYER_RESUME_COINS + laws * EMPTY_SHELF_LAW_COINS + start);
    }
    // The Runecraft loop: the staff of water, the air runes, and the laws of the trips below level 54 from a shelf that others emptied.
    if (row === 'rc-fire-yanille' && view?.bankObserved) {
        const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
        const target = runecraftGuildLaws(view);
        if (target === null) return 0;
        const laws = Math.max(0, target - have(LAW_RUNE)), lamps = planCuts().includes('favour-runecraft');
        const rest = lamps ? [[556, LAMP_ROW_AIRS], [557, LAMP_ROW_EARTHS]] : [[556, RUNECRAFT_AIRS]];
        return (lamps ? LAMP_ROW_COINS : 0) + (have(1383) ? 0 : WATER_STAFF_COINS) + guildRunesCost([[555, RUNECRAFT_WATERS], ...rest, [NATURE_RUNE, PICKAXE_SALE_NATURES]].map(([id, n]) => ({ id: id!, short: Math.max(0, n! - have(id!)) })), undefined, view.guildShelf) + laws * EMPTY_SHELF_LAW_COINS;
    }
    if (row === 'lundail-runes' && view?.bankObserved) {
        // The trip buys the teleport float and the Telekinetic Grab runes of craft-flax (plan-stages.ts lundailRowBuy):
        // the laws short, the 2 Ardougne Teleport laws the trip spends (legends-prep.ts lundailTravelLaws) and the
        // runes short of RUNES_HELD, at the full-shelf price.
        const have = (id: number) => view.ownedCounts?.get(id) ?? 0, buy = lundailRowBuy();
        const lawsShort = Math.max(0, buy.law - have(LAW_RUNE));
        const laws = lawsShort ? lundailShelfCost(LAW_RUNE, lawsShort + (have(LAW_RUNE) >= 2 && have(555) >= 2 ? 2 : 0)) : 0;
        const runes = Object.entries(buy.held).reduce((n, [id, want]) => n + lundailShelfCost(Number(id), Math.max(0, want - have(Number(id)))), 0);
        return Math.max(cost, laws + runes);
    }
    if (row === 'smith-superheat-shop-99' && view?.bankObserved) {
        // Zaff's staff of fire, Lundail natures short (leaving what alch needs), and Ring of Forging supplies when active.
        const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
        const short = Math.max(0, superheatNatures(view) - have(NATURE_RUNE));
        const room = Math.max(0, LUNDAIL_SHELF[NATURE_RUNE]!.base - superheatLundailLeaveNow(view));
        const forging = forgingSupplyForRow(view);
        const natureCoins = lundailShelfCost(NATURE_RUNE, Math.min(short, room));
        if (forging.use) {
            const boughtNatures = room >= LUNDAIL_TOPUP_MIN ? Math.min(short, room) : 0;
            const staff = FIRE_STAVES.some(id => have(id) > 0) || have(NATURE_RUNE) + boughtNatures < LUNDAIL_TOPUP_MIN ? 0 : ZAFF_FIRE_STAFF_PRICE;
            return Math.max(cost, staff + natureCoins + forging.irksolSpendCap + forging.runeCoins + 100);
        }
        const staff = FIRE_STAVES.some(id => have(id) > 0) ? 0 : ZAFF_FIRE_STAFF_PRICE;
        return Math.max(cost, staff + natureCoins);
    }
    if (row === 'magic-alch-lundail' && view?.bankObserved) {
        // The planner pays this row's staff and natures from its own coin balance (coins.shelf), and its laws and held
        // runes as coins.cost; with the bank observed, this sum replaces both. HaggisIron reaches it with the rows before it farmed to their
        // own cost: the staff buy would wait offline, and the natures it cannot buy move Magic XP to a Curse row at a
        // third of the XP a tick (ironman-boards.json: 311 against 107).
        const { staff, selfFund, shelf } = lundailTrip(view);
        return staff + (selfFund.eligible ? selfFund.seedCoins : shelf);
    }
    // A rerun of the Heroes' row after quest-hero.ts stopped part way holds the prep's buys (hero-prep.ts skips its
    // bank pass then): only the ship fares are left. plan-39-heroes-quest stopped in the mansion with 161 coins against
    // the row's 7,934, and the knight farm would walk out of the mansion.
    if (row === 'heroes-quest' && view?.startedQuests?.has("hero's quest") && heroResumeKitHeld(id => view.ownedCounts?.get(id) ?? 0)) {
        return heroResumeFares(id => view.ownedCounts?.get(id) ?? 0);
    }
    if (row === 'heroes-quest' && view?.bankObserved) {
        const have = (id: number) => view.ownedCounts?.get(id) ?? 0;
        const started = !!view.startedQuests?.has("hero's quest");
        if (!stepDecision(HERO_LAW_STEP, view).run) return heroRowCoins(have, started);
        const order = guildRunesOrder(parseStep(HERO_LAW_STEP.text).env);
        return heroRowCoins(id => id === LAW_RUNE ? order.laws : have(id), started) + guildRunesCost(guildRunesShort(have, order), view.guildLaws);
    }
    if (row === 'legends-quest' && view?.bankObserved) {
        const owned: Record<number, number> = {};
        for (const [id, count] of view.ownedCounts ?? []) owned[id] = count;
        return legendsRowCoins(owned, !!view.startedQuests?.has('legends quest'), view.rubySoldOut);
    }
    // When Dragon bones (536) are already owned, Watch Tower skips the Catherby iron arrows / blue dragon steps,
    // leaving only watchtower-prep (Aemad/Jatix/Baker) and itwatchtower's 20 gp chasm toll.
    if (row === 'watchtower' && view?.bankObserved && (view.ownedCounts?.get(DRAGON_BONES) ?? 0) > 0) {
        const ownedRecord: Record<number, number> = {};
        for (const [id, count] of view.ownedCounts ?? []) ownedRecord[id] = count;
        return Math.min(cost, watchtowerPrepCoinCost(ownedRecord));
    }
    // The kit step of row imp-catcher (RIVER_KIT_STEP) buys the fly rod and the feathers of this row, one for each 1,440 XP
    // (fishing.ts lumbridgeKitLack). With both owned nothing is left to pay.
    if (row === 'fish-3t-shilo' && view?.ownedCounts?.get(309) && (view.ownedCounts.get(314) ?? 0) * 1440 >= XP_99 - (view.skills.Fishing ?? 0)) return 0;
    if (row === 'qp-mid-skilling' && view?.bankObserved && stepDecision(LAW_TOPUP_STEP, view).run) {
        return cost + guildRunesCost(guildRunesShort(id => view.ownedCounts?.get(id) ?? 0, guildRunesOrder(parseStep(LAW_TOPUP_STEP.text).env)), view.guildLaws) + 100;
    }
    // The glass row's coins only pay Betty's air runes (TELEGRAB_AIR_STEP), at 4.9 each for all 68 from a full shelf.
    if (row === 'craft-flax' && planCuts().includes('glass-relog')) return 0;
    if (row === 'craft-flax' && view?.bankObserved) {
        const airs = view.ownedCounts?.get(556) ?? 0;
        // The Guild visit (GLASS_RUNES_STEP) buys the laws and the airs.
        if (stepDecision(GLASS_RUNES_STEP, view).run) {
            return guildRunesCost(guildRunesShort(id => view.ownedCounts?.get(id) ?? 0, guildRunesOrder(parseStep(GLASS_RUNES_STEP.text).env)), view.guildLaws) + 100;
        }
        return airs >= telegrabAirMin(view.ownedCounts?.get(LAW_RUNE) ?? 0) ? 0 : Math.min(cost, 5 * (TELEGRAB_GLASS.air + FORGING_TELEPORT_AIRS - airs));
    }
    if (row !== 'curse-kit') return cost;
    // The planner's cost is the staff and the thread at 1 coin each (plan-row-needs.test.ts); the thread is priced below.
    const staff = view?.ownedItems?.has('staff of earth') ? 0 : Math.floor((cost - CURSE_KIT_THREAD) * 102 / 100);
    return staff + 3 * Math.max(0, CURSE_KIT_THREAD - (view?.ownedCounts?.get(1734) ?? 0));
}

/** The quests of a row's sweep steps that still run for this account view (stepDecision). */
export function openRowSweeps(steps: readonly RowStep[], view: AccountView | null): string[] {
    return steps.flatMap(s => {
        const q = sweepQuestName(s.text);
        return q && stepDecision(s, view).run ? [q] : [];
    });
}

/** The steps that the coins at the start of a row must pay: those before its own open farm for the rest (RowStep.fundsRest). */
export function stepsToFund(steps: readonly RowStep[], view: AccountView | null): readonly RowStep[] {
    const farm = steps.findIndex(s => s.fundsRest && stepDecision(s, view).run);
    return farm < 0 ? steps : steps.slice(0, farm);
}

/** The coins that the steps still to play pay beside the quest sweeps (RowStep.coins). */
export function openStepCoins(steps: readonly RowStep[], view: AccountView | null): number {
    return steps.reduce((sum, s) => sum + (s.coins && stepDecision(s, view).run ? s.coins : 0), 0);
}

/** The coins that `step` needs of its own (RowStep.ownCoins) or pays ahead (RowStep.coinsAhead). For the rune store it is the price of the runes still short and the coins that it keeps. */
export function stepOwnCoins(step: RowStep, view: AccountView | null): number {
    if (step.coinsAhead && view?.bankObserved && view.ownedCounts) {
        const { coins, laws, cast, until } = step.coinsAhead;
        if ((view.ownedCounts.get(until.id) ?? 0) >= until.count) return 0;
        return coins + tutabLawPlan({ want: laws, owned: (view.ownedCounts.get(LAW_RUNE) ?? 0) - cast, casts: MM_VARROCK_CASTS, coins: Infinity, meals: 0 }).coins;
    }
    if (!step.ownCoins) return 0;
    // The rune store of a quest that runs still buys what the rest of it needs. A quest that runs has paid most of its coins, and a lack of the rest is a coin repair.
    if (!step.text.includes('route/guild-runes.ts')) return step.quest && view?.startedQuests?.has(step.quest.toLowerCase()) ? 0 : step.ownCoins;
    if (!view?.bankObserved) return step.ownCoins;
    const env = parseStep(step.text).env;
    return Math.min(step.ownCoins, Number(env.KEEP_COINS ?? 0) + guildRunesCost(guildRunesShort(id => view.ownedCounts?.get(id) ?? 0, guildRunesOrder(env)), view.guildLaws));
}

/**
 * The knight farm before a row: for the larger of its coin cost and `supplyFloor`, the least coins its open quest
 * sweeps spend (stage-supply.ts). The row's coin cost already prices its quests' shop items and fees, so the two are
 * not added. The sweeps' part farms only with Thieving at 99; without it the row's cost decides alone, and the
 * STAGE_SUPPLY line names the shortfall.
 */
// The bank a row reads its coins at before it prices a purchase. A row with a coin cost that names none reads the
// nearest bank: a fresh session (a segment head in practice, every row after a relog or a release reload live) has
// seen only the pack, and with no bank read the row never ran the knight farm (route chain 50040810155 seed 9:
// heroes-quest reached hero-prep with 1,795 of 6,850 coins, "bank withdraw short on item 1125").
export function rowFundingBank(spec: { fundingBank?: readonly [number, number] | 'nearest' }, coinCost: number): readonly [number, number] | 'nearest' | undefined {
    return spec.fundingBank ?? (coinCost > 0 ? 'nearest' : undefined);
}

export function rowCoinFarm(cost: number, supplyFloor: number, view: AccountView | null, stage?: string): ReturnType<typeof coinFarmStep> {
    // A knight trip can spend two 30-coin fares after the bank quote.
    if ((stage === 'rune-pickaxe' || stage === 'curse-kit') && view && view.coins < cost
        && (view.skills.Thieving ?? 0) >= XP_99) cost += 60;
    const row = coinFarmStep(cost, view);
    if ((row && 'error' in row) || supplyFloor <= cost) return row;
    const all = coinFarmStep(supplyFloor, view);
    return all && 'error' in all ? row : all;
}

/**
 * The knight farm that waited for the end of a row (resumeBeforeFarm). Each step has run, so the coin cost of the row is
 * spent, and only the coins of the later quests that the row funds (`supplyFloor`) can be short.
 */
export const rowEndFarm = (supplyFloor: number, view: AccountView | null): ReturnType<typeof coinFarmStep> => rowCoinFarm(0, supplyFloor, view);

/** The short knight visit that pays the first nature rune of a gear sale, when the sale lacks only those coins. */
export function spareAlchFirstFarm(view: AccountView | null, farm: ReturnType<typeof coinFarmStep>): { text: string; short: number } | null {
    if (!view?.bankObserved || !farm || 'error' in farm) return null;
    const need = spareAlchStartCoins(id => view.ownedCounts?.get(id) ?? 0);
    if (view.coins >= need || !spareAlchPlan({ ...view, coins: need }, farm.short)) return null;
    const first = coinFarmStep(need, view);
    return first && !('error' in first) ? first : null;
}

/** The sweep of a started quest that QUEST_RESUME can read the stage of, when the row's first step to run is part of it. */
export function startedResumeSweep(steps: readonly RowStep[], view: AccountView | null): string | undefined {
    if (!view?.startedQuests?.size) return undefined;
    const first = steps.find(s => stepDecision(s, view).run);
    const quest = first?.quest?.toLowerCase();
    if (!quest || !view.startedQuests.has(quest)) return undefined;
    const sweep = steps.map(s => s.quest?.toLowerCase() === quest ? sweepQuestName(s.text) : undefined).find(Boolean);
    return sweep && QUEST_RESUME[sweep] ? sweep : undefined;
}

/** The started quest behind the row's supply step that can go on where the account stands, or undefined. */
export function inPlaceBehindPrep(steps: readonly RowStep[], view: AccountView | null): string | undefined {
    if (!view || !steps.find(s => stepDecision(s, view).run)?.afterInPlace) return undefined;
    const quest = startedResumeSweep(steps.filter(s => !s.afterInPlace), view);
    return quest && QUEST_RESUME[quest]?.inPlace ? quest : undefined;
}

/**
 * The order of a row's steps: an in-place resume runs its quest first and the supply steps before it next. The teleport
 * out of Morytania that follows the quest stays with it, since the supply steps look in a bank: from the mine that is a
 * walk of 272 ticks to Canifis, and the teleport lands beside a Varrock bank.
 */
export function inPlaceStepOrder(steps: readonly RowStep[], inPlaceIndex: number): number[] {
    const all = steps.map((_, i) => i);
    if (inPlaceIndex < 0) return all;
    const late = all.filter(i => i < inPlaceIndex && steps[i]!.afterInPlace);
    const last = steps[inPlaceIndex + 1]?.text === MORYTANIA_EXIT_STEP ? inPlaceIndex + 1 : inPlaceIndex;
    return [...all.filter(i => i <= last && !late.includes(i)), ...late, ...all.filter(i => i > last)];
}

/**
 * When a started quest can resume in place at the account's live tile (e.g. DeadHaggis inside Elvarg's lair),
 * returns the index of that quest's sweep step so earlier prep steps (which would try to walk to a bank) are skipped.
 */
export function inPlaceResumeStepIndex(
    steps: readonly RowStep[],
    quest: string | undefined,
    stage: number | undefined,
    at: QuestResumeAt | undefined,
): number {
    if (!quest || stage === undefined || !at) return -1;
    const r = QUEST_RESUME[quest];
    if (!r?.inPlace) return -1;
    const start = resumeStart(r, r.key, stage, at);
    if (start.kind !== 'resume' || !start.inPlace) return -1;
    return steps.findIndex((s) => sweepQuestName(s.text) === quest);
}

/**
 * The sweep step of a started quest that plays first when the row's coin farm found no way out of where the account
 * stands, or -1. A login can put the account in an area that only the quest's own exit opens (the Haunted Mine, the
 * Myreque caves), and the sweep takes that exit before its bank pass. A search that ran out of time is no such area.
 */
export function shutInQuestIndex(steps: readonly RowStep[], view: AccountView | null, failure: string): number {
    return /\bno route to \d/.test(failure) ? startedSweepIndex(steps, view) : -1;
}

/** The index of the first sweep step of a quest that the account has started, or -1. */
export function startedSweepIndex(steps: readonly RowStep[], view: AccountView | null): number {
    return steps.findIndex(s => !!s.quest && !!view?.startedQuests?.has(s.quest.toLowerCase()) && !!sweepQuestName(s.text) && stepDecision(s, view).run);
}

/**
 * Logs a login out after its hitpoint floor escaped and tells if it did. From the escape to the logout the floor refuses
 * each move of a script (packages/core/src/hp-floor.ts), so a step that starts on this login ends with `Stuck at`. A flee
 * that the step names latched the stop of its login (bot/open.ts): no guard works on that login any more.
 */
export async function endFledLogin(s: Session, logout: () => Promise<void>, floor = hpFloorOf, result = ''): Promise<boolean> {
    if (!floor(s)?.escaping() && !isFleeStop(result)) return false;
    await logout();
    return true;
}

/** The new tries of one row after its quest lost a fight and lived. */
export const FIGHT_TRIES = 2;
/** nezikchened.rs2 adds the demon at the totem pole for 500 ticks. */
const NEZIKCHENED_STAY = 500;
/**
 * A flee from Nezikchened in the Kharazi Jungle, by the flee guard or the hitpoint floor. No walk of a food step leads out of the jungle. The quest cuts its own way
 * through the belt, and its restock takes the meals and the prayer of the next fight (legends-prep.ts soloRestockE). The demon
 * stands on that way, so the account waits logged out until it is gone.
 */
export function fledFromJungleDemon(result: string): boolean {
    const m = /\b(?:flee_guard id=934|stop=hp-floor .*\bby=Nezikchened#934 .*?)\s*\bat=(\d+),(\d+)\b/.exec(result);
    return !!m && inLegendsJungle({ x: Number(m[1]), z: Number(m[2]) });
}
/**
 * How a quest step that lost a fight and lived plays again, or null when the failure ends the row. The hitpoint floor or
 * the flee guard took the account to a safe place, and the quest goes on from its journal. `escaping` is a floor that
 * still holds the login: the step then ends with any text, for example a walk that the floor refused. A Treus fight that
 * runs out of meals ends outside the boss room, or in Varrock after the flee guard. Its `prep` walks out of the mine and
 * fishes what the fight needs. A death is no such end: its login is over. A walk that fled goes on from where it stands:
 * `feed` false leaves out the meals of a fight, and `wait` is a logged-out wait before the next try.
 */
export function fightAgain(text: string, result: string, escaping: boolean, tries: number): { prep: string | null; feed?: boolean; wait?: number } | null {
    const walk = text.startsWith('scripts/aio-logistics.ts walk-to');
    if (tries >= FIGHT_TRIES || !(walk || text.startsWith('scripts/aio-quester.ts')) || isDeath(result)) return null;
    const fled = escaping || /\bstop=hp-floor\b|\bfled at low hitpoints\b|\bretreat during\b/.test(result);
    if (sweepQuestName(text) === 'hauntedmine') {
        return fled || /Treus healing reserve|quest corridor exhausted bounded retries|\bretreat\b|\bfood short: /.test(result) ? { prep: 'scripts/route/morytania-prep.ts fenk' } : null;
    }
    if (!walk && fledFromJungleDemon(result)) return { prep: null, feed: false, wait: NEZIKCHENED_STAY };
    // A quest fight counts its own meals, and a death can leave fewer than it asks for.
    const quest = sweepQuestName(text), meals = quest ? Number(new RegExp(`\\b${quest} food short: (\\d+) meals for the fight\\b`).exec(result)?.[1] ?? 0) : 0;
    if (!fled && meals) return { prep: `scripts/route/stall-cakes.ts ${meals}`, feed: false };
    return fled ? { prep: null, ...(walk ? { feed: false } : {}) } : null;
}
/** Steps that must not play twice, or that have their own new tries: shop purchases, a count of casts, the supervised child process, and what fightAgain decides on. */
const NO_ESCAPE_TRY = /^scripts\/(?:aio-market\.ts|route\/retry-safe-stop\.ts|aio-quester\.ts|aio-logistics\.ts walk-to|aio-skiller\.ts magic teleport)\b/;
/**
 * True when a step of the row plays once more because its login escaped at the hitpoint floor. From the escape on, the floor
 * refuses each move and click, so the step ends with any text. The account can also die after the last tick that the step
 * saw: then the next login finds the death, and the row goes on by its death rule. `escaped` and `first` belong to the row
 * entry, so no step gets a second such try, also not after a death. A result that asks for a logged-out wait keeps its wait,
 * and a player who hunts the account would still stand there. `from` is the attacker of an escape that still holds the login
 * (hp-floor.ts escapedFrom), and null without one: a refused click does not name the attacker.
 */
export function escapeAgain(step: RowStep | null, result: string, o: { from: string | null; attempt: number; partner: boolean; deaths: Pick<RowDeaths, 'first' | 'escaped'> }): boolean {
    if (!step || stepResultOk(step, result) || o.attempt > 1 || o.partner || NO_ESCAPE_TRY.test(step.text)) return false;
    if (isDeath(result) || parseWaitOffline(result) !== null || /\bplayer:/.test(o.from ?? '') || /\bby=\S*\bplayer:/.test(result) || o.deaths.first?.step === step.text || o.deaths.escaped?.has(step.text)) return false;
    return o.from !== null || /\bstop=hp-floor\b|\bhp floor: the session escapes\b/.test(result);
}
/**
 * The supply steps that a row plays again before the next try of a quest whose try ended in a death, or none: the death took
 * what they brought. Each plays by its own skip rule. The step of a quest that the row holds once more stays out. `died` is the
 * death that the login saw, because a walk can end before its result names one ("quest corridor stopped/deadline").
 */
export function deathSupplySteps(step: RowStep | null, result: string, steps: readonly RowStep[], died = isDeath(result)): RowStep[] {
    const quest = step?.quest, slug = step && resumableQuestOf(step.text);
    if (!quest || !slug || !died) return [];
    const at = steps.findIndex(s => s.quest === quest && resumableQuestOf(s.text) === slug);
    return at < 0 ? [] : steps.slice(0, at).filter(s => s.quest === quest && !resumableQuestOf(s.text));
}
/**
 * The steps that give the dragon camp a Magic shortbow again after deaths took the bow and the last string, or none
 * (ranged-dragons.ts ensureMagicShortbowOwned). Each makes only what is missing. The rows cut a new bow themselves, but the
 * strings come from the flax row alone. No level leaves a step out: the Watch Tower needs the bow at Ranged 99.
 */
export const lostBowSteps = (text: string, result: string): RowStep[] =>
    text.startsWith('scripts/route/ranged-dragons.ts ') && /\bmissing magic_shortbow \(861\) or unstrung_magic_shortbow \+ bow_string\b/.test(result)
        ? [...[MAGIC_LOG_STEP, CUT_MAGIC_BOW_STEP].map(({ text, skipIfOwnedIds }) => ({ text, skipIfOwnedIds })), BOW_STRING_STEP] : [];
/**
 * The step that buys the scimitar of Zeke for a Holy Grail sweep that lost every weapon it takes, or none (sweep-plan.ts
 * QUEST_WEAPON_CHOICES: the sweep then asks for the rune scimitar, which no shop of an Iron Man sells). Other weapons do
 * not count there, so the step has the list of the sweep and not its own.
 */
export const lostWeaponSteps = (text: string, result: string): RowStep[] =>
    sweepQuestName(text) === 'grail' && /\bmissing (?:\d+:\d+,\s*)*1333:\d/.test(result)
        ? [{ text: FIRE_MELEE_WEAPON_STEP.text, skipIfOwnedIds: [...QUEST_WEAPON_CHOICES.grail!, 1333] }] : [];
const STEEL_NAIL_SCRIPT = 'scripts/route/steel-nails.ts';
const IRON_BAR = 2351;
/**
 * The supply steps that a row plays again for a quest that lost its steel nails, or none. A sail to Crandor takes the 12
 * nails and wrecks the ship (dragonslayer_ned.rs2), so a lost Elvarg fight needs a second set, and no shop or spawn has
 * them. The other supply steps of the quest go with it, each by its own skip rule: the first fight took their food too.
 */
export function lostNailSteps(text: string, result: string, steps: readonly RowStep[]): RowStep[] {
    if (!sweepQuestName(text) || !new RegExp(`\\bmissing (?:\\d+:\\d+,\\s*)*${STEEL_NAILS}:\\d`).test(result)) return [];
    const at = steps.findIndex(s => sweepQuestName(s.text) === sweepQuestName(text)), quest = steps[at]?.quest;
    const supply = quest ? steps.slice(0, at).filter(s => s.quest === quest && !sweepQuestName(s.text)) : [];
    return supply.some(s => s.text.startsWith(STEEL_NAIL_SCRIPT)) ? supply : [];
}
/**
 * The preparation of Morytania that a row plays again when Nature Spirit or In Search of the Myreque misses the sickle or the
 * steel nails that a death took, or none. No shop sells a sickle. The preparation supplies more than one quest, so it carries
 * the name of none, and it goes by the failure: after a death that took nothing it would make a second sickle.
 */
export function lostSickleSteps(text: string, result: string, steps: readonly RowStep[]): RowStep[] {
    if (!['druidspirit', 'routequest'].includes(sweepQuestName(text) ?? '') || !/\bmissing (?:\d+:\d+,\s*)*(?:2961|2963|1539):\d/.test(result)) return [];
    return [steps.find(s => /^scripts\/route\/morytania-prep\.ts(?: fenk)?$/.test(s.text)) ?? { text: 'scripts/route/morytania-prep.ts' }];
}
/**
 * The step that gives the Runecraft loop (rc-body-loop.ts takeKit) or a Curse row (runecraft/altars.ts chooseRuneAltar) its
 * talisman again after a death took it, or none: no shop or spawn has one. The row buys the runes itself, because a death
 * starts it again from its first step. Bench cases extra:row-curse-lost-water-talisman and extra:row-curse-lost-body-talisman.
 */
export function lostTalismanSteps(text: string, result: string): RowStep[] {
    if (text.startsWith('scripts/route/rc-body-loop.ts 99 ') && /\bthe bank has no (?:pickaxe, |talisman 1438, )*talisman 1446\b/.test(result)) return [BODY_TALISMAN_STEP];
    const id = text.startsWith('scripts/aio-skiller.ts magic own-curse ') && /\bnext acquisition: \w+ talisman(\d+) required for requested altar\b/.exec(result)?.[1];
    const step = id && CURSE_TALISMAN_STEPS[id];
    return step ? [step] : [];
}
/**
 * The step that makes an iron bar before a quest that uses one up (IRON_BAR_QUESTS), or null. No shop sells a bar, so a
 * quest without one fails the same way on each try. Before the quest starts, the empty bank is enough. After a start the
 * quest may have used its bar, so then only `result`, a failure for want of the bar, asks for one. The Knight's Sword has
 * its two bars from the row before it, so it asks for them only after such a failure: a death leaves them on the ground.
 */
export function ironBarStep(text: string, view: AccountView | null | undefined, result?: string): string | null {
    const squire = sweepQuestName(text) === 'squire';
    if (squire && result === undefined) return null;
    const quest = squire ? "the knight's sword" : IRON_BAR_QUESTS.find(q => q.step.test(text))?.quest.toLowerCase();
    if (!quest || !view?.bankObserved || !view.ownedCounts || view.completeQuests.has(quest) || (view.ownedCounts.get(IRON_BAR) ?? 0) > (squire ? 1 : 0)) return null;
    if (result === undefined) return view.startedQuests?.has(quest) ? null : IRON_BAR_STEP;
    if (/\bmend the pillar\b/.test(result)) return `${IRON_BAR_STEP} PACK_KEEP=${FAVOUR_QUEST_ITEMS.map(id => `${id}:1`).join(',')}`;
    return new RegExp(`\\bmissing (?:\\d+:\\d+,\\s*)*${IRON_BAR}:\\d`).test(result) ? IRON_BAR_STEP : null;
}
/**
 * What the account lacks for the next try, in hitpoints: three quarters of its hitpoints (entry-check.ts ENTRY_HP) and
 * meals for half of them more. The meals of the bank count, because the feeding step takes them.
 */
export function fightFoodLack(view: Pick<AccountView, 'hp' | 'ownedCounts'> | null | undefined): number {
    if (!view?.hp) return 0;
    const { now, max } = view.hp, rows = [...view.ownedCounts ?? []].map(([id, count]) => ({ id, count }));
    return Math.max(0, Math.ceil(max * ENTRY_HP) + Math.ceil(max / 2) - now - mealHeal(rows));
}
/** True when the next try can start: three quarters of the hitpoints, and a meal in the pack itself. A meal in the bank feeds no fight. */
export const fightReady = (view: Pick<AccountView, 'hp' | 'packIds'> | null | undefined): boolean =>
    !view?.hp || (view.hp.now >= Math.ceil(view.hp.max * ENTRY_HP) && (!view.packIds || mealIds().some(id => view.packIds!.has(id))));
/** The step that eats to three quarters and takes meals for half of the hitpoints more from the nearest bank. */
export const fightFeedStep = (max: number): string => `scripts/eat-to-full.ts AT=${Math.ceil(max * ENTRY_HP)} CARRY=${Math.ceil(max / 2)} BANK=1`;

/**
 * The coin floor of a started quest's sweep at its journal stage: the sweep does not stage the preset items that the
 * quest takes before that stage (QUEST_RESUME spent, sweep.ts resume), so a stage that spent the coins (995) needs no
 * preset coins. An unknown stage keeps the whole floor.
 */
export function resumedSweepFloor(quest: string, stage: number | undefined, floor: number, level: (skill: string) => number): number {
    const spent = stage === undefined ? [] : QUEST_RESUME[quest]?.spent?.(stage) ?? [];
    return spent.includes(995) ? Math.max(0, floor - questSweepNeeds(quest, level).coins) : floor;
}

/**
 * The index of the first row step that the knight farm must precede, when the row's first steps to run resume a quest
 * that the account has started: those steps run first. The farm walks to Ardougne, so a farm before them leaves the
 * quest mid-way, and its price can be wrong in two ways. The floor counts the preset coins of a quest whose stage spent
 * them (resumedSweepFloor), and the status bank can miss coins that the quest itself banked: Peer the Seer deposits
 * the whole pack with no bank interface open (viking_peer.rs2:186-215). Live HaggisIron on Thorvald's balcony priced a
 * 5,482-coin farm from both. The quest's own sweep must need no more coins than the view holds (`sweepFloor`);
 * otherwise, and when the first step to run is not part of a started quest, the result is 0 and the farm runs first.
 */
export function resumeBeforeFarm(steps: readonly RowStep[], view: AccountView | null, sweepFloor: (quest: string) => number): number {
    if (!view?.startedQuests?.size) return 0;
    let quest: string | undefined;
    for (let i = 0; i < steps.length; i++) {
        const step = steps[i]!;
        if (!stepDecision(step, view).run) continue;
        const name = step.quest?.toLowerCase();
        if (quest === undefined) {
            if (!name || !view.startedQuests.has(name)) return 0;
            quest = name;
        }
        if (name !== quest) return i;
        if (name === 'legends quest' && view.coins < legendsRowCoins(Object.fromEntries(view.ownedCounts ?? []), true, view.rubySoldOut)) return 0;
        const sweep = sweepQuestName(step.text);
        if (sweep && sweepFloor(sweep) > view.coins) return 0;
        // A step without a price of its own (hero-prep.ts) walks from shop to shop with an empty purse.
        if (!sweep && view.coins < EMPTY_PURSE) return 0;
    }
    return quest === undefined ? 0 : steps.length;
}

type Spot = { x: number; z: number; level: number };
/**
 * Walks to the nearest bank. An account that stopped where no route starts, for example below the lighthouse of a quest,
 * first takes the way out, and the nearest bank is another one from there.
 */
export async function walkToFundingBank<B>(o: { here: () => Spot; bankOf: (at: Spot) => B | undefined;
    walk: (bank: B) => Promise<{ ok: boolean; detail?: string; reason?: string }>; wayOut: () => Promise<{ ok: boolean; detail?: string }> }): Promise<void> {
    const go = async () => {
        const bank = o.bankOf(o.here());
        if (!bank) throw Error('PLAN_ROW_BANK no reachable funding bank');
        return o.walk(bank);
    };
    let walked = await go();
    if (!walked.ok && /^no route\b/.test(walked.detail ?? '')) {
        const at = o.here(), left = await o.wayOut(), to = o.here();
        if (!left.ok) throw Error(`PLAN_ROW_BANK ${walked.detail}; ${left.detail}`);
        if (at.x !== to.x || at.z !== to.z || at.level !== to.level) walked = await go();
    }
    if (!walked.ok) throw Error(`PLAN_ROW_BANK ${walked.detail ?? walked.reason}`);
}

// A new session may only have seen the pack. Verify a shortfall at the bank the quest sweep would use
// before sending a maxed thief across the map. Keep equipment and the quest's inventory intact.
export async function inspectFundingBank(s: Session, snapshot?: () => AccountView | null): Promise<AccountView | null | void> {
    const { nearestBanks, behindKharidToll } = await import('../../packages/workers/src/quest/sweep-plan');
    const { atTile, walkFar, heckelIO, ascendGrandTree, descendGrandTree, leaveQuestGround } = await import('../../packages/workers/src/quest/sweep-travel');
    const here = atTile(s);
    // A fresh session beside Narnode has no bank observation. Return to the same floor for the next step.
    if (snapshot && here.level === 0 && here.z >= 3493 && here.z <= 3499 && Math.abs(here.x - 2466) <= 3) {
        const io = heckelIO(s, await getWorld());
        const up = await ascendGrandTree(io);
        if (!up.ok) throw Error(`PLAN_ROW_BANK ${up.detail}`);
        const near = await io.walk(GRAND_TREE_BANK, 2);
        const seen = near.ok && (await openBankOrChest(s)).success ? snapshot() : null;
        if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
        const down = await descendGrandTree(io);
        if (!down.ok) throw Error(`PLAN_ROW_BANK ${down.detail}`);
        if (seen?.bankObserved) return { ...seen, pos: atTile(s) };
    }
    const world = await getWorld();
    await walkToFundingBank({
        here: () => atTile(s),
        bankOf: at => nearestBanks(at, accountOf(s)).find(b => behindKharidToll(at) || !behindKharidToll(b)),
        walk: bank => walkFar(s, world, bank, 100),
        wayOut: () => leaveQuestGround(s),
    });
    const opened = await openBankOrChest(s);
    if (!opened.success || !s.bankObservation?.()) throw Error('PLAN_ROW_BANK funding balance unobserved');
}

/** The account's status file: the practice or the live folder, by the SERVER line of its bot.env (as openBot picks). */
const serverOf = (account: string): string | undefined => {
    try { return serverFromEnv(readFileSync(resolveBotEnvPath(account), 'utf8')); } catch { return undefined; }
};

/** The account's status file under `root` (default: this checkout). Tests give a temporary root. */
export function statusFileFor(account: string, root?: string): string {
    return resolve(statusDirForServer(serverOf(account) ?? '', root), `${account}.json`);
}

/** The stop files openBot reads for `account`: the practice or the live one, and both when no bot.env names a server. */
export function stopFilesFor(account: string): string[] {
    const server = serverOf(account);
    if (server === undefined) return [simStopFile(account), liveStopFile(account)];
    return [isLocalServer(server) ? simStopFile(account) : liveStopFile(account)];
}

/** Each login that settleForOfflineWait ended, as it was before the logout: a death in the logout moves the account. */
const beforeLogout = new WeakMap<Session, { seen: LastSeen | undefined; record: DeathRecord | undefined }>();
/** What a login holds in its last state. Undefined with no state, or for an account that is dead in it. */
function lastSeenOf(s: Session): LastSeen | undefined {
    const p = s.sdk?.getState?.()?.player, hp = s.sdk?.getSkill?.('Hitpoints');
    if (!p || p.isDead || !hp) return undefined;
    const carried = new Map<number, number>();
    for (const { id, count } of [...s.sdk.getInventory(), ...s.sdk.getEquipment()]) carried.set(id, (carried.get(id) ?? 0) + count);
    return { at: { x: p.worldX, z: p.worldZ, level: p.level }, hp: { now: hp.level, max: hp.baseLevel }, combat: p.combatLevel ?? 0, carried };
}
/** The end of a login: what the account held, and the death that the login itself saw in its logout. No step reported that one. */
interface Left { readonly seen: LastSeen | undefined; readonly record?: DeathRecord }
/** What the account held when the login `s` ended: before its logout, else in the last state of a lost connection. */
export const leftBy = (s: Session): Left => {
    const at = beforeLogout.get(s), record = deathRecordOf(s);
    return { seen: at?.seen ?? lastSeenOf(s), record: at && record !== at.record ? record : undefined };
};
/** The same from the status row of a login that another process lost. */
function leftByStatus(v: AccountView): LastSeen | undefined {
    if (!v.pos || !v.hp || !v.ownedCounts) return undefined;
    const carried = new Map([...v.ownedCounts].map(([id, n]) => [id, n - (v.bank?.counts.get(id) ?? 0)] as const).filter(([, n]) => n > 0));
    return { at: v.pos, hp: v.hp, combat: 0, carried };
}
/** The death of an account between `before` and the first state of the login `s`, with what it carries there. */
export async function diedBefore(s: Session, before: Left | undefined): Promise<{ record: RowDeathRecord; carried: LastSeen['carried'] } | undefined> {
    if (!before?.seen && !before?.record) return undefined;
    await waitUntil(s, st => packObserved(s.client, st?.inventory?.length ?? 0), { timeoutTicks: 10 });
    const now = packObserved(s.client, s.sdk.getInventory().length) ? lastSeenOf(s) : undefined;
    if (!now) return undefined;
    const record = before.record ? { ...before.record, tick: 0, respawnHp: before.record.respawnHp ?? now.hp.now, seen: 'at login' as const } : deathAtLogin(before.seen, now);
    return record && { record, carried: now.carried };
}

export async function settleForOfflineWait(ctx: Pick<RunnerContext, 'settle'>, session: Session, stage: string): Promise<void> {
    beforeLogout.set(session, { seen: lastSeenOf(session), record: deathRecordOf(session) });
    if (!await ctx.settle([session], true, `wait-offline logout (${stage})`)) {
        // The controller holds an overdue stop until a repair mark. The other name lets a new release start the row again.
        if (isForcedOut(session)) throw new Error(`PLAN_ROW_STOP_OVERDUE ${stage}: stop overdue: forced logout=${await forceOut(session, 'wait-offline')}`);
        throw new Error(`PLAN_ROW_WAIT_LOGOUT_UNCONFIRMED ${stage}`);
    }
}

/** Ticks in which the watch of a login (bot/open.ts) sees a death that a step reports. */
const DEATH_SEEN_TICKS = 10;
/**
 * Logs a login out after a death and tells if there was one. The watch of the login waits for the respawn, recovers the
 * items and then stops the session, so a step that starts on this login ends with `worker finished: died`.
 */
export async function endDeadLogin(s: Session, result: string, logout: () => Promise<void>, recovery = deathRecoveryOf): Promise<boolean> {
    if (!recovery(s) && !s.sdk.getState()?.player?.isDead && !isDeath(result)) return false;
    // A logout before the watch sees the death would skip the item recovery.
    await waitUntil(s, () => !!recovery(s), { timeoutTicks: DEATH_SEEN_TICKS }).catch(() => false);
    await logout();
    return true;
}

/** Waits logged out and checks for an abort each second. */
export async function sleepOffline(ms: number, aborted: () => boolean, stepMs = 1000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end && !aborted()) await Bun.sleep(Math.min(stepMs, end - Date.now()));
}

/** The longest quiet part of a logged-out wait. The supervisor ends a worker after STALL_MS (15 min) with no output and no
 *  status write (packages/practice/src/supervise.ts), and a camped site holds a login longer (site-census.ts waitSiteClear). */
export const OFFLINE_WAIT_LINE_MS = 5 * 60_000;
/** Runs the logged-out wait `wait` and calls `line` with the waited ms each `everyMs` until it ends. */
export async function withWaitLines<T>(line: (waitedMs: number) => void, wait: () => Promise<T>, everyMs = OFFLINE_WAIT_LINE_MS): Promise<T> {
    const start = Date.now(), timer = setInterval(() => line(Date.now() - start), everyMs);
    try { return await wait(); } finally { clearInterval(timer); }
}

/** The fleet claim before a login runs several Git calls to GitHub: 78 s live on a busy PC, with one timeout. */
export const CLAIM_LEAD_MS = 90_000;

/**
 * Waits logged out for a resource that comes back at a known time. It ends CLAIM_LEAD_MS early, and the login that follows
 * holds the rest of the wait between its claim and its dial (relog-chain.ts loginWaitOf). A slow claim then costs no part
 * of the respawn: live HaggisNew logged in 62 s after a runite rock came back, and the ore was gone. `due(earlyMs)` says
 * that the resource is up, or due back within `earlyMs` of the login lead. Call the result after the step.
 */
export async function restBeforeClaim(o: { account: string; ms: number; due: (earlyMs: number) => boolean; aborted: () => boolean }): Promise<() => void> {
    const end = Date.now() + o.ms;
    await sleepOffline(o.ms - CLAIM_LEAD_MS, () => o.aborted() || o.due(CLAIM_LEAD_MS));
    // A resource due within the claim lead holds the login until it is due, also when `end` is past.
    setLoginWait(o.account, () => sleepOffline(Math.max(end - Date.now(), o.due(CLAIM_LEAD_MS) ? CLAIM_LEAD_MS : 0), () => o.aborted() || o.due(0)));
    return () => setLoginWait(o.account, null);
}

/**
 * Watches `flag` while a step runs. When the flag appears, writes each stop file that is not there yet, so the
 * openBot login settles and logs out. `poll()` runs one check; `end()` stops the watch, removes only the stop
 * files the watch wrote, and says whether it wrote any.
 */
export function abortWatch(flag: string, stopFiles: readonly string[], reason: string, everyMs = 2000) {
    const wrote: string[] = [];
    const poll = () => {
        if (wrote.length || !existsSync(flag)) return;
        for (const f of stopFiles) {
            if (existsSync(f)) continue;
            mkdirSync(dirname(f), { recursive: true });
            writeFileSync(f, `${reason}\n`);
            wrote.push(f);
        }
        if (!wrote.length) wrote.push('');
    };
    const timer = everyMs > 0 ? setInterval(poll, everyMs) : undefined;
    return {
        poll,
        end(): boolean {
            if (timer) clearInterval(timer);
            for (const f of wrote) if (f) rmSync(f, { force: true });
            return wrote.length > 0;
        },
    };
}

const flag = (args: readonly string[], name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};

const ROOT = resolve(import.meta.dir, '..', '..');
import { abortFlagPath } from './live-flags';
const PROVISION_DIR = resolve(ROOT, '.practice', 'ironman-live-run', 'provision');

let cachedLogoutCompId: number | undefined;
function getLogoutComponentId(): number | undefined {
    if (cachedLogoutCompId !== undefined) return cachedLogoutCompId;
    try {
        cachedLogoutCompId = componentId('logout:try_logout');
        return cachedLogoutCompId;
    } catch {
        return undefined;
    }
}

type StopCallbacks = Pick<OpenBotOptions, 'onStop' | 'onSessionEnd'>;
interface StopRoute { current?: StopCallbacks; pending?: { end: boolean; s: Session; detail: string } }
const stopRoutes = new WeakMap<Session, StopRoute>();

/**
 * Opens a pooled session whose stop and session-end callbacks (bot/open.ts) reach the step that borrows it now
 * (adoptStopRoute), not the finished step that opened it. A stop while no step borrows it waits for the next one.
 */
export async function openRoutedSession(open: (o: OpenBotOptions) => Promise<Session>, openOpts: OpenBotOptions = {}): Promise<Session> {
    const route: StopRoute = {};
    const deliver = (end: boolean) => async (s: Session, detail: string) => {
        const cb = end ? route.current?.onSessionEnd : route.current?.onStop;
        if (cb) return cb(s, detail);
        route.pending ??= { end, s, detail };
    };
    const s = await open({ ...openOpts, stopLimit: true, onStop: deliver(false), onSessionEnd: deliver(true) });
    stopRoutes.set(s, route);
    fightOnInArena(s);
    return s;
}

/** A login on the floor of the fight arena fights on at each Hitpoints level: the flee guard would leave the fight before the
 *  quest starts, and the floor has no way out. The rule ends with the floor. Bench: extra:sweep-arena-low-prayer-floor. */
export function fightOnInArena(s: Session, floor: typeof hpFloorOf = hpFloorOf): boolean {
    if (!arenaLockedNow(s)) return false;
    floor(s)?.configure({ plannedLowHp: () => arenaLockedNow(s) });
    return true;
}

/**
 * The live login of a row, or the next one. A refused login leaves the old one ended: relogSession tries again, and a
 * try that finds the old login marked live gets a dead session (`session ended: logged-out`).
 */
export async function rowLogin(live: Session | null, open: () => Promise<Session>, hold: (s: Session) => void): Promise<Session> {
    if (live) return live;
    const next = await open();
    hold(next);
    return next;
}

/**
 * Closes the dialogue that the last step left open, before a step gets the login. A stop in between ends the opening: a wait
 * that starts in a stopped step never ends (ticks.ts), and the step would hold the login for the whole stop limit.
 */
export async function closeLentDialog(real: Session): Promise<void> {
    if (!real.sdk?.getDialog?.()?.isOpen) return;
    await real.bot?.dismissBlockingUI?.().catch(() => undefined);
    throwIfExecutionAborted();
    await waitUntil(real, () => !real.sdk?.getDialog?.()?.isOpen, { timeoutTicks: 5 });
}

/** Sends the stops of a session from openRoutedSession to `callbacks` until the returned release runs. */
export function adoptStopRoute(s: Session, callbacks: StopCallbacks = {}): () => void {
    const route = stopRoutes.get(s);
    if (!route) return () => {};
    route.current = callbacks;
    const pending = route.pending;
    route.pending = undefined;
    if (pending) void (pending.end ? callbacks.onSessionEnd : callbacks.onStop)?.(pending.s, pending.detail);
    return () => { if (route.current === callbacks) route.current = undefined; };
}

export interface BorrowedSessionHandle {
    session: Session;
    realEnded: () => boolean;
    cleanup: () => void;
}

// Logout clicks of a lent step that wait for its window to close. A window that stays open past them is left to the next step.
const LENT_CLOSE_CLICKS = 6;

/**
 * Wraps an active `Session` so one in-process step can call `onTick`, `direct`, `close`, `finish`, or `settle`
 * (including `workerExecution.bind()` property overrides) without logging out, closing, or mutating the real session.
 * With `restoreEater` the step starts with the eat guard on. A script that eats by itself switches the guard off, and that
 * script ended with its step: a coin farm of two bites left the fights of the next step to the HP floor (hp-floor.ts).
 */
export function borrowSession(real: Session, opts: { logoutComponentId?: number; restoreEater?: boolean } = {}): BorrowedSessionHandle {
    if (opts.restoreEater && real.sdk) restoreSessionEater(real.sdk);
    const tickUnsubs = new Set<() => void>();
    const localOverrides = new Map<PropertyKey, unknown>();
    let released = false;
    let realSessionEnded = false;
    let resolveBorrowedEnd!: (e: { reason: string }) => void;
    const borrowedEnded = new Promise<{ reason: string }>(r => { resolveBorrowedEnd = r; });

    void real.ended?.then(
        e => {
            realSessionEnded = true;
            if (!released) {
                released = true;
                resolveBorrowedEnd(e);
            }
        },
        () => {
            realSessionEnded = true;
            if (!released) {
                released = true;
                resolveBorrowedEnd({ reason: 'ended' });
            }
        },
    );

    const sdk = real.sdk as unknown as Record<string, unknown> | undefined;
    const origSendClickDialog = sdk?.sendClickDialog;
    const origClickDialogByText = sdk?.clickDialogByText;
    const origGetState = sdk?.getState;
    const hadOwnGetState = sdk ? Object.prototype.hasOwnProperty.call(sdk, 'getState') : false;
    const origWaitForCondition = sdk?.waitForCondition;
    const hadOwnWaitForCondition = sdk ? Object.prototype.hasOwnProperty.call(sdk, 'waitForCondition') : false;
    let wrappedSdkOnInstance = false;
    const client = real.client as Record<string, unknown> | undefined;
    const origIfMutable = client?.ifMutable;
    const ifaces = client?.interfaces as { release?: () => void } | undefined;
    const hadOwnIfacesRelease = ifaces ? Object.prototype.hasOwnProperty.call(ifaces, 'release') : false;
    const origIfacesRelease = ifaces?.release;

    const makeHistoryFilter = (
        initial: unknown,
        startTick: number,
        keyOf: (entry: Record<string, unknown>) => string,
    ) => {
        let maxObsId = 0;
        const baselineAtStart = new Map<string, number>();
        for (const raw of Array.isArray(initial) ? initial : []) {
            if (!raw || typeof raw !== 'object') continue;
            const entry = raw as Record<string, unknown>;
            if (typeof entry.observationId === 'number' && entry.observationId > maxObsId) {
                maxObsId = entry.observationId;
            }
            if (typeof entry.tick !== 'number' || entry.tick === startTick) {
                const k = keyOf(entry);
                baselineAtStart.set(k, (baselineAtStart.get(k) ?? 0) + 1);
            }
        }
        let lastIn: unknown = null;
        let lastLen = -1;
        let lastHead: unknown = null;
        let lastTail: unknown = null;
        let lastOut: unknown = null;
        const hasBaseline = baselineAtStart.size > 0;
        return (list: unknown): unknown => {
            if (!Array.isArray(list)) return list;
            const len = list.length;
            if (len === 0) return list;
            const head = list[0];
            const tail = list[len - 1];
            if (list === lastIn && len === lastLen && head === lastHead && tail === lastTail && lastOut !== null) {
                return lastOut;
            }
            let remaining: Map<string, number> | null = null;
            let out: unknown[] | null = null;
            for (let i = 0; i < len; i++) {
                const raw = list[i];
                let keep = true;
                if (raw && typeof raw === 'object') {
                    const entry = raw as Record<string, unknown>;
                    if (maxObsId > 0 && typeof entry.observationId === 'number' && entry.observationId > 0) {
                        keep = entry.observationId > maxObsId;
                    } else if (typeof entry.tick === 'number' && entry.tick < startTick) {
                        keep = false;
                    } else if (typeof entry.tick === 'number' && entry.tick > startTick) {
                        keep = true;
                    } else if (hasBaseline) {
                        if (remaining === null) remaining = new Map(baselineAtStart);
                        const k = keyOf(entry);
                        const n = remaining.get(k) ?? 0;
                        if (n > 0) {
                            remaining.set(k, n - 1);
                            keep = false;
                        }
                    }
                }
                if (!keep) {
                    if (out === null) out = list.slice(0, i);
                } else if (out !== null) {
                    out.push(raw);
                }
            }
            const res = out ?? list;
            lastIn = list;
            lastLen = len;
            lastHead = head;
            lastTail = tail;
            lastOut = res;
            return res;
        };
    };

    if (sdk && typeof sdk.getState === 'function') {
        const snap0 = (sdk.getState as () => Record<string, unknown> | null | undefined)();
        const startTick = typeof real.tick === 'function' ? real.tick() : (typeof snap0?.tick === 'number' ? snap0.tick : 0);
        const filterMsgs = makeHistoryFilter(
            snap0?.gameMessages,
            startTick,
            e => `${e.type ?? ''}|${e.sender ?? ''}|${e.text ?? ''}`,
        );
        const filterDialogs = makeHistoryFilter(
            snap0?.recentDialogs,
            startTick,
            e => `${e.interfaceId ?? ''}|${Array.isArray(e.text) ? e.text.join('\u0000') : ''}`,
        );
        // Preserve lazy property getters (nearbyLocs/Npcs/Players, bank, shop, trade) on sdk_state
        // instead of eager `{ ...st }` object spread, which forces StateCollector to scan the full scene on every readSnap() tick.
        let cachedRaw: Record<string, unknown> | null = null;
        let cachedTick: unknown;
        let cachedMsgs: unknown;
        let cachedMsgsLen = -1;
        let cachedDlgs: unknown;
        let cachedDlgsLen = -1;
        let cachedView: Record<string, unknown> | null = null;
        const viewOf = (raw: unknown): unknown => {
            if (!raw || typeof raw !== 'object' || (!('gameMessages' in raw) && !('recentDialogs' in raw))) return raw;
            const st = raw as Record<string, unknown>;
            const rawMsgs = st.gameMessages;
            const rawDlgs = st.recentDialogs;
            const msgsLen = Array.isArray(rawMsgs) ? rawMsgs.length : -1;
            const dlgsLen = Array.isArray(rawDlgs) ? rawDlgs.length : -1;
            if (
                cachedRaw === st &&
                cachedTick === st.tick &&
                cachedMsgs === rawMsgs &&
                cachedMsgsLen === msgsLen &&
                cachedDlgs === rawDlgs &&
                cachedDlgsLen === dlgsLen &&
                cachedView
            ) {
                return cachedView;
            }
            const hasMsgs = 'gameMessages' in st;
            const hasDlgs = 'recentDialogs' in st;
            const filteredMsgs = hasMsgs ? filterMsgs(rawMsgs) : rawMsgs;
            const filteredDlgs = hasDlgs ? filterDialogs(rawDlgs) : rawDlgs;
            let view: Record<string, unknown>;
            if (filteredMsgs === rawMsgs && filteredDlgs === rawDlgs) {
                view = st;
            } else {
                const descs = Object.getOwnPropertyDescriptors(st);
                if (hasMsgs && filteredMsgs !== rawMsgs) {
                    descs.gameMessages = { value: filteredMsgs, writable: true, enumerable: true, configurable: true };
                }
                if (hasDlgs && filteredDlgs !== rawDlgs) {
                    descs.recentDialogs = { value: filteredDlgs, writable: true, enumerable: true, configurable: true };
                }
                view = Object.defineProperties({}, descs);
            }
            cachedRaw = st;
            cachedTick = st.tick;
            cachedMsgs = rawMsgs;
            cachedMsgsLen = msgsLen;
            cachedDlgs = rawDlgs;
            cachedDlgsLen = dlgsLen;
            cachedView = view;
            return view;
        };
        const wrappedGetState = (...args: unknown[]) => viewOf((origGetState as (...a: unknown[]) => unknown).apply(sdk, args));
        // A wait must read the same messages as getState. The SDK takes its message mark from getState and then waits on
        // its own state: with the filtered list still empty the mark is 0, and an old "This door is locked." of an
        // earlier stage reads as the answer of the door that the walker just clicked (live HaggisAgain plan-58).
        const wrappedWaitForCondition = typeof origWaitForCondition === 'function'
            ? async (predicate: (state: unknown) => boolean, ...rest: unknown[]) => viewOf(
                await (origWaitForCondition as (...a: unknown[]) => Promise<unknown>).call(sdk, (st: unknown) => predicate(viewOf(st)), ...rest))
            : undefined;
        try {
            if (wrappedWaitForCondition) sdk.waitForCondition = wrappedWaitForCondition;
            // Keep real.sdk identity intact so WeakMap-keyed registries (e.g. prayer-guard hold via unwrapGuarded) still match.
            sdk.getState = wrappedGetState;
            wrappedSdkOnInstance = true;
        } catch {
            localOverrides.set('sdk', new Proxy(sdk, {
                get(target, prop) {
                    if (prop === 'getState') return wrappedGetState;
                    if (prop === 'waitForCondition' && wrappedWaitForCondition) return wrappedWaitForCondition;
                    const v = Reflect.get(target, prop, target);
                    return typeof v === 'function' ? v.bind(target) : v;
                },
                set(target, prop, value) {
                    return Reflect.set(target, prop, value, target);
                },
            }));
        }
    }

    const logoutId = () => opts.logoutComponentId ?? getLogoutComponentId();

    localOverrides.set('ended', borrowedEnded);
    localOverrides.set(BORROWED_FROM, real);
    localOverrides.set('lifecycle', undefined);
    // The borrower cannot log the real session out (its logout click is deferred above), so it cannot relog
    // (packages/core/src/bot/relog.ts) unless the lender sets both relog hooks on this proxy (run below does).
    localOverrides.set(RELOG_REOPEN, undefined);
    localOverrides.set(RELOG_LOGOUT, undefined);
    localOverrides.set('onTick', (cb: () => void) => {
        // Detach any earlier step's executionContext bound when real opened before applying the borrower's scope.
        const unsub = real.onTick(() => executionContext.exit(cb));
        tickUnsubs.add(unsub);
        return () => {
            tickUnsubs.delete(unsub);
            unsub();
        };
    });
    let closeClicks = 0;
    localOverrides.set('direct', (action: Parameters<Session['direct']>[0]) => {
        const a = action as { type?: string; componentId?: number } | null;
        const id = logoutId();
        if (a && a.type === 'clickComponent' && id !== undefined && a.componentId === id) {
            // The logout closes an open bank, and the close needs a server tick to show. The next step must not start
            // on the old view: it would deposit into a bank that the server has closed.
            if (!released && isAnyWindowOpen(real.sdk?.getState?.()) && ++closeClicks <= LENT_CLOSE_CLICKS)
                return Promise.resolve({ success: true, message: 'borrowed session waits for its window to close' });
            if (!released) {
                released = true;
                resolveBorrowedEnd({ reason: 'logged-out' });
            }
            return Promise.resolve({ success: true, message: 'borrowed session logout deferred' });
        }
        return real.direct(action);
    });
    localOverrides.set('close', () => {
        if (!released) {
            released = true;
            resolveBorrowedEnd({ reason: 'stopped' });
        }
        return Promise.resolve();
    });
    if (ifaces && typeof origIfacesRelease === 'function') {
        // Defer interface cleanup without wrapping client in a Proxy, so WeakMap<client> checks (equipmentObserved) match.
        try {
            ifaces.release = () => {};
        } catch { /* ignore non-writable mock */ }
    }

    const proxy = new Proxy(real as unknown as Record<PropertyKey, unknown>, {
        get(target, prop, receiver) {
            if (prop === RAW_TARGET) return target;
            if (localOverrides.has(prop)) return localOverrides.get(prop);
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
        },
        set(_target, prop, value) {
            localOverrides.set(prop, value);
            return true;
        },
        has(target, prop) {
            return localOverrides.has(prop) || Reflect.has(target, prop);
        },
        deleteProperty(target, prop) {
            if (localOverrides.has(prop)) return localOverrides.delete(prop);
            return Reflect.deleteProperty(target, prop);
        },
    }) as unknown as Session;

    const cleanup = () => {
        for (const unsub of [...tickUnsubs]) {
            tickUnsubs.delete(unsub);
            try { unsub(); } catch { /* ignore */ }
        }
        if (sdk) {
            if (wrappedSdkOnInstance && origGetState !== undefined) {
                if (hadOwnGetState) sdk.getState = origGetState;
                else delete sdk.getState;
                if (hadOwnWaitForCondition) sdk.waitForCondition = origWaitForCondition;
                else delete sdk.waitForCondition;
            }
            if (origSendClickDialog !== undefined && sdk.sendClickDialog !== origSendClickDialog) {
                sdk.sendClickDialog = origSendClickDialog;
            }
            if (origClickDialogByText !== undefined && sdk.clickDialogByText !== origClickDialogByText) {
                sdk.clickDialogByText = origClickDialogByText;
            }
        }
        if (ifaces && typeof origIfacesRelease === 'function') {
            if (hadOwnIfacesRelease) ifaces.release = origIfacesRelease;
            else delete ifaces.release;
        }
        if (client) {
            if (origIfMutable !== undefined && client.ifMutable !== origIfMutable) {
                client.ifMutable = origIfMutable;
            }
            if ('__burstPageSink' in client) client.__burstPageSink = undefined;
        }
        delete (real as { questReserved?: unknown }).questReserved;
        try {
            hpFloorOf(real)?.configure({ reserved: () => ({}), plannedLowHp: undefined });
        } catch { /* ignore */ }
    };

    return {
        session: proxy,
        realEnded: () => realSessionEnded,
        cleanup,
    };
}

/**
 * Lets the borrower of `real` relog (packages/core/src/bot/relog.ts): the relog logs `real` itself out, with its
 * LEDGER line, so the stage ledger keeps its ticks, and marks it ended so the borrower's next openBot opens a new
 * pooled session. The stop route goes first, so the planned logout reaches no step. Refused when `real` is no longer
 * the row's active session.
 */
export function lendRelog(
    handle: BorrowedSessionHandle,
    real: Session,
    o: { isActive: () => boolean; release: () => void; onLoggedOut: () => void; log?: (line: string) => void; logout?: typeof relogLogout },
): void {
    setRelogHook(handle.session, RELOG_LOGOUT, async () => {
        if (!o.isActive()) throw new Error('relog: the borrowed session is not the active session of the row');
        o.release();
        await (o.logout ?? relogLogout)(real, { log: o.log });
        o.onLoggedOut();
        handle.cleanup();
    });
}

/** Resolves dispatcher aliases (e.g. `aio-quester.ts arrav`) so every row step runs directly in-process. */
export async function resolveInProcessStep(text: string, alt?: string): Promise<Step> {
    const st = parseStep(text);
    let resolved: Step = st;
    if (st.script === 'scripts/aio-quester.ts' && st.args[0]) {
        const { QUESTER_MODES, resolveQuesterStep } = await import('../../packages/workers/src/quest/modes');
        const key = st.args[0].toLowerCase().replace(/^--mode=/, '').replace(/^--quest=/, '');
        const mode = QUESTER_MODES.find(m => m.mode === key);
        if (!mode || mode.script !== 'scripts/aio-quester.ts') {
            const target = resolveQuesterStep(st.args[0], st.args.slice(1));
            resolved = { script: target.script, args: target.args, env: { ...target.env, ...st.env } };
        }
    } else if (st.script === 'scripts/aio-skiller.ts' && st.args[0]) {
        const first = st.args[0].toLowerCase().replace(/^--skill=/, '');
        if (!['bank-job', 'gather', 'artisan', 'combat'].includes(first)) {
            const { resolveSkillerStep } = await import('../aio-skiller');
            const target = resolveSkillerStep(st.args[0], st.args[1], st.args.slice(2));
            if (target.script !== 'scripts/aio-skiller.ts') {
                resolved = { script: target.script, args: target.args, env: { ...target.env, ...st.env } };
            }
        }
    } else if (st.script === 'scripts/aio-fighter.ts' && st.args[0]) {
        const { resolveFighterStep } = await import('../aio-fighter');
        const target = resolveFighterStep(st.args[0], st.args.slice(1));
        if (target.script !== 'scripts/aio-fighter.ts') {
            resolved = { script: target.script, args: target.args, env: { ...target.env, ...st.env } };
        }
    }
    if (alt && partnerStep(resolved.script) && resolved.args.length === 0) {
        resolved = { ...resolved, args: [alt] };
    }
    return resolved;
}

class StepHostExit extends Error {
    constructor(readonly code: number) { super(`step host exit ${code}`); }
}

interface StepHostInstance {
    id: string;
    name: string;
    argv: string[];
    env: Record<string, string | undefined>;
    console: Record<'log' | 'error' | 'warn' | 'info', (...a: unknown[]) => void>;
    log(line: string): void;
    exit(code?: number): never;
    openBot(name: string, opts?: OpenBotOptions): Promise<Session>;
    isOnline(name: string): boolean;
    finish(sessions: Session[], ok: boolean, detail: Parameters<typeof settle>[2]): Promise<never>;
    sessions: Session[];
    result: string;
    done: Promise<number>;
    execution: ReturnType<typeof workerExecution>;
    openings: Set<Promise<Session>>;
}

const fmtStep = (args: unknown[]) => args.map(a => (typeof a === 'string' ? a : inspect(a, { depth: 4 }))).join(' ');
const RAW_PROCESS_ENV = process.env;
// The console before any host patched it (host-scope.ts rawConsole), even when host.ts patched it before this module loaded.
const RAW_CONSOLE = rawConsole;
let stepHostInstalled = false;
let activeStepInst: StepHostInstance | undefined;

function currentStepHostInstance(): StepHostInstance | undefined {
    const registry = (globalThis as { __rsBotHost?: Map<string, StepHostInstance> }).__rsBotHost;
    const log = executionContext.getStore()?.log;
    if (registry && log) {
        for (const inst of registry.values()) {
            if (inst.execution && (inst as { __execLog?: unknown }).__execLog === log) return inst;
        }
    }
    return activeStepInst;
}

function installStepHost(): Map<string, StepHostInstance> {
    const g = globalThis as {
        __rsBotHost?: Map<string, StepHostInstance>;
        __rsBotHostCurrent?: () => unknown;
    };
    const registry = (g.__rsBotHost ??= new Map<string, StepHostInstance>());
    if (!g.__rsBotHostCurrent) g.__rsBotHostCurrent = currentStepHostInstance;
    if (stepHostInstalled) return registry;
    stepHostInstalled = true;

    if (!(RAW_PROCESS_ENV as Record<symbol, unknown>)[Symbol.for('rsbot.stepEnvProxy')]) {
        const sym = Symbol.for('rsbot.stepEnvProxy');
        const baseSnapshot = { ...RAW_PROCESS_ENV };
        const proxy = new Proxy(baseSnapshot, {
            get(target, prop, receiver) {
                if (prop === sym) return true;
                if (typeof prop === 'string') {
                    const inst = currentStepHostInstance();
                    if (inst) return inst.env[prop];
                }
                return Reflect.get(target, prop, receiver);
            },
            has(target, prop) {
                if (typeof prop === 'string') {
                    const inst = currentStepHostInstance();
                    if (inst) return prop in inst.env;
                }
                return Reflect.has(target, prop);
            },
            ownKeys(target) {
                return Reflect.ownKeys(currentStepHostInstance()?.env ?? target);
            },
            getOwnPropertyDescriptor(target, prop) {
                if (typeof prop === 'string') {
                    const inst = currentStepHostInstance();
                    if (inst) return Object.getOwnPropertyDescriptor(inst.env, prop);
                }
                return Reflect.getOwnPropertyDescriptor(target, prop);
            },
            set(target, prop, value) {
                if (typeof prop === 'string') {
                    const inst = currentStepHostInstance();
                    if (inst) { inst.env[prop] = value === undefined ? undefined : String(value); return true; }
                }
                return Reflect.set(target, prop, value, target);
            },
            deleteProperty(target, prop) {
                if (typeof prop === 'string') {
                    const inst = currentStepHostInstance();
                    if (inst) { delete inst.env[prop]; return true; }
                }
                return Reflect.deleteProperty(target, prop);
            },
        });
        Object.defineProperty(process, 'env', { value: proxy, configurable: true, writable: true, enumerable: true });
    }

    Bun.plugin({
        name: 'rs-plan-step-host',
        setup(build) {
            // A step script of a pinned process comes from its release pin (release-pin-load.ts), not from the checkout.
            build.onLoad({ filter: SCRIPT_FN_LOAD_FILTER }, args => {
                const [file] = args.path.split('?') as [string, string];
                return { contents: hostedCallableSource(pinnedSource(file), dirname(file)), loader: 'js' };
            });
            build.onLoad({ filter: BOT_LOAD_FILTER }, args => {
                const id = new URLSearchParams(args.path.split('?')[1]).get(BOT_Q)!;
                return { contents: botWrapper(id), loader: 'js' };
            });
        },
    });

    for (const level of ['log', 'info', 'warn', 'error'] as const) {
        const original = RAW_CONSOLE[level];
        console[level] = (...a: unknown[]) => {
            const hosted = currentHostedScope() ?? activeStepInst;
            if (hosted) hosted.log(fmtStep(a));
            else original(...a);
        };
    }
    const origExit = process.exit.bind(process);
    process.exit = ((code?: number) => {
        const hosted = currentHostedScope() ?? activeStepInst;
        return hosted ? hosted.exit(code) : origExit(code);
    }) as typeof process.exit;

    return registry;
}

/** How long a step that stops on a quiet connection waits for its openings. The login stays online in that time, and no
 *  opening gets an answer, so the stop limit of 10 minutes (bot/settle.ts) is too long. The logout comes next. */
const STALL_OPENING_MS = 20_000;

export async function runStepInProcess(opts: {
    account: string;
    step: Step;
    profile?: ReturnType<typeof stageProfile>;
    open: typeof openBot;
    /** True when `open(name)` gives back a session that is online already (the row's pooled session). */
    online?: (name: string) => boolean;
    out?: (line: string) => void;
    cancel?: AbortSignal;
    root?: string;
    /** See STALL_OPENING_MS. */
    stallOpeningMs?: number;
}): Promise<{ code: number; result: string; output: string }> {
    const root = opts.root ?? ROOT;
    const registry = installStepHost();
    const out = opts.out ?? ((line: string) => RAW_CONSOLE.log(line));
    const env: Record<string, string | undefined> = { ...stripSensitiveEnv(process.env), ...opts.step.env };
    if (opts.profile) assertStageProfile(opts.profile, env, opts.step.script);
    const id = `${opts.account}-step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const scriptAbs = resolve(root, opts.step.script);
    const lines: string[] = [];

    let resolveDone!: (code: number) => void;
    const done = new Promise<number>(r => { resolveDone = r; });
    let finished = false;
    let emittingOut = false;
    const never = new Promise<never>(() => {});
    const execLog = (level: 'log' | 'warn' | 'error', a: unknown[]) => inst.console[level](...a);
    const execution = workerExecution(execLog);

    const inst: StepHostInstance & { __execLog: typeof execLog } = {
        id,
        name: opts.account,
        argv: [process.argv[0]!, scriptAbs, opts.account, ...opts.step.args],
        env,
        __execLog: execLog,
        console: {
            log: (...a) => inst.log(fmtStep(a)),
            info: (...a) => inst.log(fmtStep(a)),
            warn: (...a) => inst.log(fmtStep(a)),
            error: (...a) => inst.log(fmtStep(a)),
        },
        log(line) {
            if (emittingOut) {
                RAW_CONSOLE.log(line);
                return;
            }
            emittingOut = true;
            try {
                for (const l of line.split(/\r?\n/)) {
                    if (l.startsWith('RESULT ')) inst.result = l;
                    lines.push(l);
                    out(l);
                }
            } finally {
                emittingOut = false;
            }
        },
        exit(code = 0) {
            inst.execution.stop(new Error(`worker exited ${code}`));
            if (!finished) {
                finished = true;
                const pending = [...inst.openings];
                if (inst.sessions.length || pending.length) {
                    void inst.execution.cleanup(async () => {
                        await openingsEnd(pending);
                        return settle(inst.sessions, code === 0 && !pending.length, `script exit ${code}`, { log: l => inst.log(l) });
                    }).then(
                        ok => resolveDone(code || (ok ? 0 : 1)),
                        e => { inst.log(`WARN exit cleanup failed: ${fmtStep([e])}`); resolveDone(code || 1); },
                    );
                } else {
                    resolveDone(code);
                }
            }
            throw new StepHostExit(code);
        },
        async openBot(botName, o) {
            if (finished || inst.execution.signal.aborted || executionContext.getStore()?.signal.aborted) return never;
            endStepHold(opts.account);
            if (opts.profile) assertStageProfile(opts.profile, inst.env, opts.step.script);
            const runOpen = async () => {
                const s = await opts.open(botName, {
                    record: { script: scriptAbs, argv: inst.argv.slice(2), env: inst.env },
                    ...hostedOpenOptions(l => inst.log(l), (sess, detail) => inst.finish([sess], false, detail), o),
                });
                if (finished || inst.execution.signal.aborted) {
                    await inst.execution.cleanup(() => settle([s], false, 'session opened after worker stopped', { log: l => inst.log(l) }));
                    throw inst.execution.signal.reason ?? new Error('worker stopped during open');
                }
                inst.execution.bind(s);
                const bindStoreToResult = (res: unknown, store: ReturnType<typeof executionContext.getStore>) => {
                    if (!store || !res || typeof (res as PromiseLike<unknown>).then !== 'function') return res;
                    return new Promise((resolve, reject) => {
                        (res as PromiseLike<unknown>).then(
                            val => executionContext.run(store, () => resolve(val)),
                            err => executionContext.run(store, () => reject(err)),
                        );
                    });
                };
                const wrapAsyncFn = <F>(fn: F): F => ((...args: unknown[]) =>
                    bindStoreToResult((fn as unknown as (...a: unknown[]) => unknown)(...args), executionContext.getStore())
                ) as unknown as F;
                const wrapAsyncObj = <T extends object>(obj: T): T => new Proxy(obj, {
                    get(target, prop) {
                        if (prop === RAW_TARGET) return unwrapGuarded(target);
                        const v = Reflect.get(target, prop, target);
                        if (typeof v !== 'function') return v;
                        return (...args: unknown[]) =>
                            bindStoreToResult((v as (...a: unknown[]) => unknown).apply(target, args), executionContext.getStore());
                    },
                    set(target, prop, value) {
                        return Reflect.set(target, prop, value, target);
                    },
                });
                if (s.sdk && typeof s.sdk === 'object') s.sdk = wrapAsyncObj(s.sdk);
                if (s.bot && typeof s.bot === 'object') s.bot = wrapAsyncObj(s.bot);
                if (typeof s.direct === 'function') s.direct = wrapAsyncFn(s.direct);
                // A relog logs in again through this host, so the new session is tracked and bound like this one,
                // and the old one leaves the sessions this step settles.
                const hooks = s as unknown as Record<symbol, unknown>;
                if (typeof hooks[RELOG_REOPEN] === 'function' || typeof hooks[RELOG_LOGOUT] === 'function') {
                    setRelogHook(s, RELOG_REOPEN, () => {
                        const i = inst.sessions.indexOf(s);
                        if (i >= 0) inst.sessions.splice(i, 1);
                        return inst.openBot(botName, o);
                    });
                }
                inst.sessions.push(s);
                return s;
            };
            const opening = executionContext.getStore()?.log === execLog ? runOpen() : inst.execution.run(runOpen);
            inst.openings.add(opening);
            try { return await opening; } finally { inst.openings.delete(opening); }
        },
        async finish(sessions, ok, detail) {
            if (finished) return never;
            finished = true;
            holdForStepChange(opts.account);
            const pending = [...inst.openings];
            inst.execution.stop(new Error(`worker finished: ${detail}`));
            const final = await inst.execution.cleanup(async () => {
                await openingsEnd(pending, isServerStall(1, String(detail)) ? opts.stallOpeningMs ?? STALL_OPENING_MS : undefined);
                const targets = settleTargets([...sessions, ...inst.sessions]);
                const log = (line: string) => inst.log(line);
                // A stop from the physical session owns its escape and confirmed logout.
                // A worker ending its borrowed step only hands the connection back.
                if (!ok && inst.sessions.some(s => {
                    const owner = borrowedFrom(s);
                    return owner && targets.includes(owner);
                })) {
                    const { safeSettleSessions } = await import('./session-safety');
                    return safeSettleSessions(targets, false, detail, {
                        settleFn: (active, success, result, opts) => settle(active, success, result, { ...opts, log }),
                    });
                }
                return settle(targets, ok && !pending.length, detail, { log });
            }).catch(e => { inst.log(`WARN settle failed: ${fmtStep([e])}`); return false; });
            resolveDone(final ? 0 : 1);
            return never;
        },
        isOnline: name => opts.online?.(name) === true,
        sessions: [],
        result: '',
        done,
        execution,
        openings: new Set(),
    };
    bindHostedScope(execLog, inst);

    const onCancel = () => {
        void inst.finish(inst.sessions, false, typeof opts.cancel?.reason === 'string' && opts.cancel.reason ? opts.cancel.reason : 'graceful abort');
    };
    if (opts.cancel) {
        if (opts.cancel.aborted) onCancel();
        else opts.cancel.addEventListener('abort', onCancel, { once: true });
    }

    const accountKey = opts.account.toLowerCase();
    const origFinishSet = finishHooks.set.bind(finishHooks);
    finishHooks.set = ((key: string, cb: (ok: boolean, detail: Parameters<typeof settle>[2]) => void) => {
        if (key.toLowerCase() !== accountKey) return origFinishSet(key, cb);
        return origFinishSet(key, (ok, detail) => inst.execution.run(() => cb(ok, detail)));
    }) as typeof finishHooks.set;
    openHooks.set(accountKey, (name, o) => inst.openBot(name, o));
    registry.set(inst.id, inst);
    activeStepInst = inst;

    try {
        const url = `${scriptAbs.replace(/\\/g, '/')}?${SCRIPT_FN_Q}=1`;
        holdForStepChange(opts.account);
        void import(url)
            .then(mod => (mod as { __runHost: (host: StepHostInstance) => Promise<void> }).__runHost(inst))
            .then(
                () => {
                    if (finished) return;
                    if (/^RESULT ok(?: |$)/.test(inst.result)) {
                        finished = true;
                        resolveDone(0);
                    } else if (/^RESULT fail(?: |$)/.test(inst.result)) {
                        finished = true;
                        resolveDone(1);
                    } else {
                        void inst.finish(inst.sessions, false, 'script ended without finish');
                    }
                },
                async e => {
                    if (e instanceof StepHostExit) return;
                    inst.log(`ERROR script threw: ${fmtStep([e])}`);
                    await inst.finish(inst.sessions, false, `script threw: ${String(e).slice(0, 200)}`);
                },
            );
        const code = await inst.done;
        const output = lines.join('\n');
        const result = inst.result || lastResult(output);
        return { code, result, output };
    } finally {
        holdForStepChange(opts.account);
        if (activeStepInst === inst) activeStepInst = undefined;
        finishHooks.set = origFinishSet;
        if (opts.cancel) opts.cancel.removeEventListener('abort', onCancel);
        openHooks.delete(accountKey);
        finishHooks.delete(accountKey);
        registry.delete(inst.id);
        inst.sessions.length = 0;
        inst.openings.clear();
        inst.argv.length = 0;
        inst.env = {};
    }
}

async function waitForJournalIfNeeded(s: Session, maxTicks: number): Promise<void> {
    const ready = () => (questFlags((s as { client?: unknown }).client) ?? []).some(q => q.state !== 'unknown');
    if (ready()) return;
    await new Promise<void>(done => {
        let n = 0;
        let resolved = false;
        let off: () => void = () => {};
        const finishWait = () => {
            if (resolved) return;
            resolved = true;
            try { off(); } catch { /* ignore */ }
            done();
        };
        off = s.onTick(() => {
            if (ready() || ++n >= maxTicks) finishWait();
        });
        void s.ended?.then(finishWait, finishWait);
    });
}

// Bloated toads cannot enter the bank. After Big Chompy Bird Hunting the
// plan has no further use for them. opheld4 releases the whole pack at once.
export async function releaseSpentBait(s: Session) {
    const bait = s.sdk.getState()?.inventory?.find(item => item.id === 2875);
    if (!bait || !questFlags((s as { client?: unknown }).client)?.some(q => q.name === 'Big Chompy Bird Hunting' && q.state === 'complete')) return;
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    const sent = await s.direct({ type: 'useInventoryItem', slot: bait.slot, optionIndex: 4, reason: 'SDK' });
    if ((sent && typeof sent === 'object' && 'success' in sent && sent.success === false) ||
        !await waitUntil(s, () => s.sdk.getState()?.inventory?.some(item => item.id === 2875) === false, { timeoutTicks: 3 })) {
        throw Error('Bloated toad release unobserved');
    }
}

export function sweepQuestName(text: string): string | undefined {
    return text.trim().match(/^scripts\/aio-quester\.ts\s+sweep\s+(\S+)/)?.[1];
}

export function upcomingChainSweeps(steps: readonly { text: string }[], index: number): string[] {
    const out: string[] = [];
    for (let i = index + 1; i < steps.length; i++) {
        const q = sweepQuestName(steps[i]!.text);
        if (q) out.push(q);
    }
    return out;
}

const isQuestStep = (step: Step) =>
    step.script === 'scripts/aio-quester.ts' || /^scripts\/generated\/(?:quest-|dwarfcannon\.ts|waterfall\.ts)/.test(step.script);

export function releaseBeforeStep(script: string, helperReady: boolean): boolean {
    // Only login after Underground Pass starts the King's messenger timer. Run it during prep.
    return stepSpawnsChild(script) || script === 'scripts/route/regicide-prep.ts' ||
        (script === 'scripts/generated/quest-arrav.ts' && !helperReady);
}

// Only the steps that use a partner own a live handoff. A later solo sweep in
// the same row can prepare its route after the main session settles.
export function partnerStep(script: string): boolean {
    return script === 'scripts/generated/quest-arrav.ts' || script === 'scripts/generated/quest-hero.ts';
}

export async function withOfflineTrip(
    run: () => Promise<string>, logout: (trip: ColdTrip) => Promise<boolean>, emit: (line: string) => void,
    trainingXp?: () => number | undefined,
): Promise<string> {
    // Training visits the same bank repeatedly. A second preparation for that
    // leg needs a measured gain in this step's target skill, within the same cap.
    const tried = new Map<string, number | undefined>();
    let preparations = 0;
    let prepared: ColdTrip | undefined;
    for (;;) {
        const request: { trip?: ColdTrip; prepared?: ColdTrip; unsafe?: boolean } = { prepared };
        const result = await coldTripScope.run(request, run);
        const trip = request.trip;
        const routeFailure = /^RESULT fail .*(?:route-service timeout|ranged-train funded travel unavailable|route: no funded HP-safe route|quest corridor exhausted bounded retries|openBank failed: No banker NPC or bank booth found nearby|quest-sweep \S+ (?:gathered 0 of |nearest prayer altar recharge failed: no reachable safe prayer altar))/.test(result);
        if (!trip || request.unsafe || !routeFailure ||
            /died=true|died":true|wait_(?:offline|restock)=|stopped|aborted/.test(result) || preparations >= 5) return result;
        const xp = trainingXp?.(), previous = tried.get(trip.key);
        if (tried.has(trip.key) && !(previous !== undefined && xp !== undefined && xp > previous)) return result;
        if (!await logout(trip)) return result;
        tried.set(trip.key, xp);
        preparations++;
        const status = await trip.prepare();
        emit(`PLAN_ROW_OFFLINE_TRIP ${JSON.stringify({ key: trip.key, status, xp })}`);
        if (trip.gatherAlternatives && (status === 'no_route' || status === 'budget')) {
            // Give the resumed gather one ordinary search with another source first.
            prepared = { ...trip, preferOtherSource: true, take: undefined };
            continue;
        }
        if (status !== 'ok') return result;
        prepared = trip;
    }
}

export interface PlanRowRunOptions {
    row?: string;
    profile?: ReturnType<typeof stageProfile>;
    session?: Session | null;
    onLine?: (line: string) => void;
    /** The caller reads the session after the row (a practice save snapshot): a row that skips every step still logs in. */
    needSession?: boolean;
    /** The root of the status file (statusFileFor). Default: this checkout. */
    statusRoot?: string;
    /** How the account's last session ended. Default: its receipt (session-lifecycle.ts readLogoutProof). */
    lastLogout?: () => LogoutProof['state'];
}

export interface PlanRowRunResult {
    session: Session | null;
    usedQuest: boolean;
    /** Every step skipped with no session open: the receipt reads the account's status file, and no login is made. */
    offline?: boolean;
}

/** Ends the feed watch of the runite rocks (runite-feed.ts), or null when none runs. */
let endRuniteFeed: (() => void) | null = null;

/** Whether the account has the good of a step that a person asked for. */
export const personGoodHeld = (step: RowStep, view: AccountView | null): boolean => step.needsFreeSlots !== undefined
    ? view?.packUsed !== undefined && 28 - view.packUsed >= step.needsFreeSlots
    : countOwned(step, view) >= (step.skipIfOwnedMin ?? 1);

/**
 * Plays the steps that a person asked for before this row (plan-stages.ts personSteps). A step plays only while its good and the
 * goods of the steps after it are missing, so a new start goes on where a stop ended them. The record of the row keeps the
 * setting once the last good is there: a quest that takes the good gets no second one. True when the setting names this stage.
 */
export async function playPersonSteps(o: {
    asked: PersonSteps | null; stage: string; view: () => AccountView | null; provision: ProvisionReceipt;
    save: () => void; line: (text: string) => void; play: (step: RowStep) => Promise<void>;
}): Promise<boolean> {
    if (!o.asked || o.asked.stage !== o.stage) return false;
    const { setting, steps } = o.asked, key = `${PERSON_STEPS_ENV} ${setting}`, last = steps.at(-1)!;
    const say = (what: string, more: object) => o.line(`${what} ${JSON.stringify({ stage: o.stage, asked: 'by a person', ...more })}`);
    if (o.provision.steps[key]) { say(PERSON_STEPS_ENV, { run: false, why: `played before, at ${o.provision.steps[key]!.at}` }); return true; }
    for (const [i, step] of steps.entries()) {
        const held = steps.slice(i).find(s => personGoodHeld(s, o.view()));
        say(PERSON_STEPS_ENV, { step: step.text, run: !held, ...(held ? { why: 'the good of this step or of a later one is there' } : {}) });
        if (!held) await o.play(step);
    }
    if (!personGoodHeld(last, o.view())) {
        const good = last.needsFreeSlots === undefined ? `${last.skipIfOwnedIds}:${last.skipIfOwnedMin}` : `free:${last.needsFreeSlots}`;
        throw new Error(`PLAN_ROW_STEP_FAILED ${o.stage}: ${last.text}: RESULT fail ${good} still missing after the steps of a person`);
    }
    o.provision.steps[key] = { held: {}, at: new Date().toISOString() };
    o.save();
    say(`${PERSON_STEPS_ENV}_DONE`, { steps: steps.length });
    return true;
}

export async function run(ctx: RunnerContext, opts: PlanRowRunOptions = {}): Promise<PlanRowRunResult> {
    try {
        return await playRowEntry((deaths, again) => runRow(ctx, again ? { ...opts, session: null } : opts, deaths), deathBefore(process.env[ROW_DEATH_ENV]));
    } finally { endRuniteFeed?.(); endRuniteFeed = null; }
}

async function runRow(ctx: RunnerContext, opts: PlanRowRunOptions, deaths: RowDeaths): Promise<PlanRowRunResult> {
    const row = opts.row ?? flag(process.argv, '--row');
    if (!row) throw new Error('plan-row-live.ts needs --row <planner row id>');
    const stage = planStageForRow(row);
    const info = stage ? planRowInfo(stage.id) : undefined;
    if (!stage || !info) throw new Error(`PLAN_ROW_UNKNOWN ${row}: not a row of the planner's optimized order`);
    if ('gap' in info.spec) throw new Error(`PLAN_ROW_GAP ${stage.id}: ${info.spec.gap}`);
    const profile = opts.profile ?? (process.env.IRONMAN_LIVE_STAGE === '1' ? stageProfile(stage, process.env) : undefined);
    if (profile) assertStageProfile(profile, process.env, stage.id);
    let workers = 0;

    const emit = opts.onLine ?? ((line: string) => RAW_CONSOLE.log(line));
    const ABORT_FLAG = abortFlagPath(ctx.account);
    const statusPath = statusFileFor(ctx.account, opts.statusRoot);
    const provisionPath = provisionFileFor(PROVISION_DIR, ctx.account, stage.id);
    const provision = loadProvision(provisionPath, ctx.account, stage.id);
    const guildLaws = ['craft-flax', 'qp-mid-skilling', 'heroes-quest'].includes(row) ? guildLawShelf(ctx.account) : undefined;
    const guildShelf = row === 'rc-fire-yanille' || row === 'slayer-99' ? guildElementShelfOf(ctx.account) : undefined;
    const rubySoldOut = row === 'legends-quest' ? legendsRubySoldOut(ctx.account) : undefined;
    const withShelf = (v: AccountView | null) => (v && (guildLaws !== undefined || guildShelf || rubySoldOut) ? { ...v, guildLaws, guildShelf, rubySoldOut } : v);
    const view = (): AccountView | null => {
        try { return withShelf(parseStatusView(readStatusFile(statusPath), ctx.account)); } catch { return null; }
    };
    const abortIfFlagged = () => {
        if (existsSync(ABORT_FLAG)) throw new Error(`LIVE_ANOMALY_ABORT: ${readFileSync(ABORT_FLAG, 'utf8').trim() || 'graceful abort flag present'}`);
    };

    let activeSession: Session | null = opts.session ?? null;
    let activeEnded = false;
    let usedQuest = false;
    let selfFundAlchCompleted = false;
    const reportDeath = (end: DeathEnd, why?: string) => {
        if (!deaths.first || deaths.first.reported) return;
        deaths.first.reported = true;
        emit(deathReport(stage.id, deaths.first, end, observedView()?.ownedCounts ?? new Map(), why));
    };
    deaths.report = reportDeath;
    /** The last login of the row, and what the account held at its end until a step takes the next login. */
    let lastLogin: Session | null = null, left: Left | undefined;
    /** The death in a step whose result asks for a logged-out wait: the wait plays the step again, and no rule reads that result. */
    let diedAtWait: DeathRecord | undefined;
    /** The logins of the play that `meter` measures. */
    let playLogins: Session[] = [];
    const ticksOf = (logins: Session[]): number | undefined => logins.reduce<number | undefined>((sum, s) => {
        const ledger = ledgerOf(s);
        return sum === undefined || !ledger ? undefined : sum + readLedger(ledger).ticks;
    }, 0);
    const watchSessionEnd = (s: Session) => {
        if (!playLogins.includes(s)) playLogins.push(s);
        if (lastLogin && lastLogin !== s) {
            const end = leftBy(lastLogin);
            left = { ...end, record: end.record ?? diedAtWait };
            diedAtWait = undefined;
        }
        lastLogin = s;
        if (deaths.first && !deaths.first.logins.includes(s)) deaths.first.logins.push(s);
        void s.ended?.then(() => {
            if (activeSession === s) activeEnded = true;
        }, () => {
            if (activeSession === s) activeEnded = true;
        });
    };
    if (activeSession) watchSessionEnd(activeSession);
    const login = (open: () => Promise<Session>) => rowLogin(activeEnded ? null : activeSession, open, s => {
        activeSession = s;
        activeEnded = false;
        watchSessionEnd(s);
    });
    // A session carried from a quest stage still has its eat guard held: a quest worker holds it with no release. A
    // stage with no quest gets the guard back, as a new login would (session-plan.ts canShareLiveSession).
    if (restoreGuardForStage(stage, activeSession?.sdk, restoreSessionEater)) {
        emit(`PLAN_ROW_EAT_GUARD_RESTORED ${JSON.stringify({ stage: stage.id })}`);
    }

    // The release this process loaded (session-plan.ts loadedRelease), or in a stage child process the release of its
    // pin, else the release at its start. The runner checks it at each stage edge; each step and rerun checks it here,
    // before it loads its script. A process pinned to that release (release-pin-load.ts) imports the pinned code, so the
    // row goes on after a pull; it logs out and holds only when a data file of the release changed, and a process with
    // no pin holds on any move (session-plan.ts stepReleaseHold).
    const stageRelease = loadedRelease() ?? activePin()?.release ?? await cachedReleaseForAsync([], ROOT);
    let pinnedMove = '';
    const holdIfReleaseMoved = async () => {
        const pin = activePin(), drift = pin?.release === stageRelease ? pin.drift() : null;
        // A pinned row with no data drift goes on at once. The checkout release after a pull takes about 1.4 s to
        // compute, and the bot stands online while a step waits, so the move is logged when that check ends.
        if (drift && !drift.length) {
            void cachedReleaseForAsync([], ROOT).then(release => {
                if (release === stageRelease || pinnedMove === release) return;
                pinnedMove = release;
                emit(`PLAN_ROW_RELEASE_PINNED ${JSON.stringify({ stage: stage.id, pinned: stageRelease.slice(0, 12), checkout: release.slice(0, 12) })}`);
            }, () => {});
            return;
        }
        const release = await cachedReleaseForAsync([], ROOT);
        const hold = stepReleaseHold(stageRelease, release, drift);
        if (!hold) return;
        emit(`PLAN_ROW_RELEASE_MOVED ${JSON.stringify({ stage: stage.id, from: stageRelease.slice(0, 12), to: release.slice(0, 12), online: Boolean(activeSession && !activeEnded), ...(drift?.length ? { drift: drift.slice(0, 5) } : {}) })}`);
        if (activeSession && !activeEnded) {
            await settleForOfflineWait(ctx, activeSession, stage.id);
            activeSession = null;
            activeEnded = false;
        }
        throw new Error(hold);
    };
    // When already logged out in PLAN_ROW_WAIT_OFFLINE, reload onto a newly deployed release instead of looping on stale pinned code.
    // With the rock up, a reload takes about two minutes and another player takes the ore. The pinned code goes on, as in an
    // online step, and a later stage edge loads the new release.
    const holdIfOfflineReleaseMoved = async (rockUp = false) => {
        const release = await cachedReleaseForAsync([], ROOT);
        const pin = rockUp ? activePin() : null;
        const hold = stepReleaseHold(stageRelease, release, pin?.release === stageRelease ? pin.drift() : null);
        if (!hold) return;
        emit(`PLAN_ROW_RELEASE_MOVED ${JSON.stringify({ stage: stage.id, from: stageRelease.slice(0, 12), to: release.slice(0, 12), online: false })}`);
        throw new Error(hold);
    };

    const accountKey = ctx.account.toLowerCase();
    /** The death that a step in a child process reported. */
    let childDeath: RowDeathRecord | undefined;
    /** The death that the login of a step found, and the step that played before that login. */
    let deathAway: { record: RowDeathRecord; carried: LastSeen['carried']; step: string } | undefined, lastStep: string | undefined;
    const runOnce = async (text: string): Promise<string> => {
        childDeath = undefined;
        deathAway = undefined;
        const stepBefore = lastStep ?? text;
        lastStep = text;
        abortIfFlagged();
        await holdIfReleaseMoved();
        const step = await resolveInProcessStep(text, stage.needsAlt ? ctx.alt : undefined);
        const tripRequest = coldTripScope.getStore();
        if (tripRequest && partnerStep(step.script)) tripRequest.unsafe = true;
        // Arrav opens the main at the helper's rendezvous. A pooled login spends the helper's entire prep on the clock.
        if (releaseBeforeStep(step.script, process.env.ARRAV_HELPER_READY === '1') && activeSession && !activeEnded) {
            await settleForOfflineWait(ctx, activeSession, stage.id);
            activeSession = null;
            activeEnded = false;
        }
        if (isQuestStep(step)) usedQuest = true;
        const watch = abortWatch(ABORT_FLAG, stopFilesFor(ctx.account), `plan-row-live: graceful abort during ${stage.id}`);
        let borrowed: BorrowedSessionHandle | null = null;
        let releaseStopRoute = () => {};
        const callRealOpenBot = async (name: string, openOpts?: OpenBotOptions): Promise<Session> => {
            const key = name.toLowerCase();
            const hook = openHooks.get(key);
            if (hook) openHooks.delete(key);
            try {
                // Keep long-lived session I/O and tick listeners outside any single step's AbortController scope.
                return await executionContext.exit(() => ctx.openBot(name, { ...openOpts, stopLimit: true }));
            } finally {
                if (hook && !openHooks.has(key)) openHooks.set(key, hook);
            }
        };
        try {
            const pooledOpen: typeof openBot = async (name, openOpts) => {
                if (name.toLowerCase() !== accountKey) {
                    if (tripRequest) tripRequest.unsafe = true;
                    return callRealOpenBot(name, openOpts);
                }
                const real = await login(() => openRoutedSession(o => callRealOpenBot(name, o), openOpts));
                const release = adoptStopRoute(real, openOpts);
                const handle = borrowSession(real, { restoreEater: !stageUsesQuest(stage) });
                const prevRelease = releaseStopRoute;
                releaseStopRoute = () => { prevRelease(); release(); };
                borrowed = handle;
                lendRelog(handle, real, {
                    isActive: () => activeSession === real && !activeEnded,
                    release,
                    onLoggedOut: () => { activeEnded = true; },
                    log: emit,
                });
                // Without the death rule of endStepDeath the row goes on from the account that it finds.
                const before = planCuts().includes('quest-again') ? left : undefined;
                left = undefined;
                const death = await diedBefore(real, before);
                if (death) deathAway = { ...death, step: stepBefore };
                // A script that opens again after this error gets the same answer.
                if (deathAway) throw new Error('died before this login, seen at login');
                await releaseSpentBait(real);
                await closeLentDialog(real);
                return handle.session;
            };
            const res = await runStepInProcess({
                account: ctx.account,
                profile,
                step,
                open: pooledOpen,
                online: name => name.toLowerCase() === accountKey && activeSession !== null && !activeEnded,
                out: line => {
                    const scope = coldTripScope.getStore();
                    // The solo Legends entry starts at the guild. Replaying it after accepting
                    // the quest banks the map and loops on Radimus's progress dialogue.
                    if (scope && step.script.endsWith('/quest-legends.ts') && /^MILESTONE gate\b/.test(line)) scope.unsafe = true;
                    if (scope && /^(?:HP_FLOOR (?:escape|dead|stop)|EVENT flee_guard flee|WARN logout)/.test(line)) scope.unsafe = true;
                    if (/\/(lundail-laws|guild-runes)\.ts$/.test(step.script) && /^(LUNDAIL_SELF_FUND_ALCH|GUILD_RUNES)\b/.test(line)) selfFundAlchCompleted = true;
                    childDeath = recordOfLine(line) ?? childDeath;
                    emit(line);
                },
            });
            workers++;
            if (borrowed && (borrowed as BorrowedSessionHandle).realEnded()) {
                activeEnded = true;
            }
            return res.result;
        } finally {
            releaseStopRoute();
            (borrowed as BorrowedSessionHandle | null)?.cleanup();
            if (watch.end()) emit(`PLAN_ROW_ABORT ${JSON.stringify({ stage: stage.id, step: text })}`);
        }
    };

    const recoverTrip = (run: () => Promise<string>, trains?: RowStep['trains']) => withOfflineTrip(run, async trip => {
        abortIfFlagged();
        if (!activeSession || activeEnded) return false;
        const p = activeSession.sdk.getState()?.player;
        if (!p || p.isDead || !trip.key.startsWith(`${p.worldX},${p.worldZ},${p.level},`)) return false;
        await settleForOfflineWait(ctx, activeSession, stage.id);
        activeSession = null;
        activeEnded = false;
        return true;
    }, emit, () => {
        if (!trains || !activeSession || activeEnded) return undefined;
        const xp = activeSession.sdk.getSkillXp(trains.skill);
        if (xp == null || !Number.isFinite(xp) || xp < 0) return undefined;
        return Math.min(xp, xpForLevel(trains.level), XP_99);
    });
    /** Times the runite rocks from the world feed while this row plays, for the miner and for the logged-out wait. */
    const watchRunite = () => {
        const server = serverOf(ctx.account);
        if (endRuniteFeed || !isLiveWorld(server)) return;
        endRuniteFeed = startRuniteFeed({ ignore: new Set([ctx.account, ...ownedAccounts(server!), ...ownedAccounts(LIVE_SERVER)].map(n => n.toLowerCase())), line: emit });
    };
    /** Rests logged out for `ms`, then holds the login while another player stands at the site that `result` names. */
    const restOffline = (result: string, ms: number) => withWaitLines(
        waitedMs => emit(`PLAN_ROW_OFFLINE_WAITING ${JSON.stringify({ stage: stage.id, waitedMs })}`), () => restQuietly(result, ms));
    const restQuietly = async (result: string, ms: number) => {
        // A camped runite rock: wake when the spotter account sees a rock up or due back (gather/runite-spot.ts).
        const runite = isContestedWait(result) && /\brunite\b/.test(result);
        const aborted = () => existsSync(ABORT_FLAG);
        const due = (earlyMs: number) => runite && spotterWake(Date.now(), undefined, earlyMs);
        const stop = () => aborted() || due(CLAIM_LEAD_MS);
        let endHold = () => {};
        if (runite) watchRunite();
        if (runite) endHold = await restBeforeClaim({ account: ctx.account, ms, due, aborted });
        else await sleepOffline(ms, stop);
        if (runite) emit(`PLAN_ROW_SPOTTER_WAKE ${JSON.stringify({ stage: stage.id, woke: due(CLAIM_LEAD_MS) })}`);
        // A site that another player still stands at keeps the rerun logged out (core/src/site-census.ts).
        const gate = await gateRerunLogin({
            result, account: ctx.account, server: serverOf(ctx.account), owned: ownedAccounts, stop, sleep: ms => sleepOffline(ms, stop),
        });
        if (gate) emit(`PLAN_ROW_SITE_CENSUS ${JSON.stringify({ stage: stage.id, ...gate })}`);
        if (gate?.end === 'clear') process.env[SITE_CLEARED_ENV] = gate.site;
        else delete process.env[SITE_CLEARED_ENV];
        await holdIfOfflineReleaseMoved(due(CLAIM_LEAD_MS));
        abortIfFlagged();
        clearSiteWait(ctx.account);
        return endHold;
    };
    /** The coins that the open quests of the row still spend. The row prices them after its first look at the account. */
    let questFloor = () => 0;
    /** The coin farm of the row as a new entry would price it. */
    let rowFarm = (): ReturnType<typeof rowCoinFarm> => null;
    let fightTries = 0;
    let nailTries = 0, toolTries = 0, barTries = 0;
    /** Takes a login that ended with its step out of the sessions that the end of the row settles: its result is that of the step. */
    const dropEndedLogin = async (): Promise<void> => {
        if (!activeSession || !activeEnded) return;
        const settled = await ctx.settle([activeSession], false, `the login ended with its step (${stage.id})`);
        if (!settled && lastLogout() === 'held') throw new Error(`PLAN_ROW_WAIT_LOGOUT_UNCONFIRMED ${stage.id}`);
        activeSession = null;
        activeEnded = false;
    };
    /** Heals the account and takes meals before a lost fight starts again. With no food to be had, the row ends. */
    const feedForFight = async (): Promise<void> => {
        const before = observedView(), max = before?.hp?.max ?? 10;
        // The fight arena has no way to a bank, so its quest goes on with what it has.
        if (arenaLocked(before?.pos)) return;
        await runStep(fightFeedStep(max));
        const fed = observedView(), lack = fightFoodLack(fed);
        if (lack <= 0 && fightReady(fed)) return;
        const cakes = Math.ceil(lack / foodTotalHeal(CAKE)!) + CAKES.reduce((n, id) => n + (fed?.ownedCounts?.get(id) ?? 0), 0);
        const why = lack <= 0 ? ': no room for the meals of the bank' : await runStep(`scripts/route/stall-cakes.ts ${cakes}`).then(() => '', error => {
            if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
            return `: ${String(error).slice(0, 160)}`;
        });
        if (lack > 0) await runStep(fightFeedStep(max));
        const now = observedView();
        if (!fightReady(now)) throw new Error(`PLAN_ROW_NO_FOOD ${stage.id}: ${now?.hp?.now ?? '?'} of ${max} hitpoints and ${mealIds().some(id => now?.packIds?.has(id)) ? 'a meal' : 'no meal'} in the pack, so the next try would lose the fight again${why}`);
    };
    let lawsFarmed = false;
    /** Runs the step of healStep. After a death an account with too little food eats cabbages. With none to be had, the row goes on. */
    const heal = async (meals: string, afterDeath: boolean): Promise<void> => {
        let steps = afterDeath ? cabbageSteps(observedView()) : null;
        if (!steps) {
            await runStep(meals);
            steps = afterDeath ? cabbageSteps(observedView()) : null;
        }
        try {
            // Above 90 Hitpoints one pack of cabbages ends under the line of healStep.
            for (let round = 0; steps && round < 2; round++, steps = cabbageSteps(observedView())) for (const step of steps) await runStep(step);
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
            emit(`PLAN_ROW_NO_MEALS ${JSON.stringify({ stage: stage.id, hp: observedView()?.hp?.now, error: error.message.slice(0, 200) })}`);
        }
    };
    const runCoinFarm = (text: string, price: CoinFarm['price'], farms = 0): Promise<void> => runStep(text, { text, price } as CoinFarm, farms);
    const runStep = async (text: string, step: RowStep | CoinFarm | null = null, farms = 0, attempt = 1): Promise<void> => {
        markRecords(row, text.slice(0, 120));
        if (siteOfStep(text) === 'heroes-runite') watchRunite();
        const rest = async (result: string, wait: number, rerun: number): Promise<() => void> => {
            abortIfFlagged();
            // The result need not name the death, so the record of the login tells it.
            const record = activeSession ? deathRecordOf(activeSession) : undefined;
            if (record !== recordBefore) diedAtWait = record;
            if (activeSession && !activeEnded) {
                await settleForOfflineWait(ctx, activeSession, stage.id);
                activeSession = null;
                activeEnded = false;
            }
            // Another player keeps the resource, and the runner has a row that does not need it (contested-defer.ts).
            const lostSite = isContestedWait(result) ? parseSiteToken(result) : null;
            if (lostSite && leavesLostRace(process.env[DEFER_SITE_ENV], lostSite, rerun - 1)) throw rowContestedError(stage.id, lostSite);
            emit(`PLAN_ROW_WAIT_OFFLINE ${JSON.stringify({ stage: stage.id, step: text, ticks: wait, rerun })}`);
            const port = Number(process.env.BENCH_SNAPSHOT_PORT);
            if (process.env.SIM_LOCKSTEP === '1' && port && isLocalServer(serverOf(ctx.account) ?? '')) {
                const { start, tick } = await practiceOfflineWait(port, wait, fetch, lostSite ? RESOURCE_SITES[lostSite] : undefined);
                restedTicks += tick - start;
                emit(`PLAN_ROW_WORLD_WAIT ${start}..${tick}`);
                return () => {};
            } else {
                if (lostSite) optionalWrite(`site wait of ${ctx.account}`, () => writeSiteWait(ctx.account, { stage: stage.id, result, untilMs: Date.now() + offlineWaitMs(wait) }));
                // Reload onto a newly deployed release while already logged out instead of looping on stale pinned code.
                await holdIfOfflineReleaseMoved();
                const from = Date.now();
                const endHold = await restOffline(result, offlineWaitMs(wait));
                restedTicks += (Date.now() - from) / LIVE_TICK_MS;
                return endHold;
            }
        };
        /** Makes the iron bar of a quest that has none. When that fails, the result of the quest itself stands. */
        const makeBar = async (failed?: string): Promise<boolean> => {
            const make = barTries < FIGHT_TRIES ? ironBarStep(text, observedView(), failed) : null;
            if (!make) return false;
            barTries++;
            emit(`PLAN_ROW_IRON_BAR ${JSON.stringify({ stage: stage.id, step: text, try: barTries, make })}`);
            return runStep(make).then(() => true, error => {
                if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
                emit(`PLAN_ROW_IRON_BAR_FAILED ${JSON.stringify({ stage: stage.id, error: error.message.slice(0, 200) })}`);
                return false;
            });
        };
        await makeBar();
        const recordBefore = activeSession ? deathRecordOf(activeSession) : undefined;
        let gaveUp = '', restedTicks = 0;
        const result = await playPastWaits({
            account: ctx.account, rest,
            play: playWithShelf({
                account: ctx.account, step, buy: runOnce, play: () => recoverTrip(() => runOnce(text), step?.trains),
                line: buy => emit(`PLAN_ROW_SHELF_WAIT ${JSON.stringify({ stage: stage.id, step: text, buy })}`),
            }),
            // A hunter can kill the account before its logout: the step would retreat at each check with 1 hitpoint.
            beforePlay: async () => {
                const meals = healStep(view());
                if (meals) await runStep(meals);
            },
            noProgress: rerun => emit(`PLAN_ROW_WAIT_OFFLINE_NO_PROGRESS ${JSON.stringify({ stage: stage.id, step: text, rerun })}`),
            rested: () => restedTicks,
            meter: () => {
                const open = activeSession && !activeEnded ? activeSession : null;
                playLogins = open ? [open] : [];
                const before = open ? ticksOf([open]) : 0;
                return () => {
                    const after = before === undefined ? undefined : ticksOf(playLogins);
                    // No tick: the play had no login of this process.
                    return after === undefined ? undefined : after - before! || undefined;
                };
            },
            gaveUp: (waits, spent) => { gaveUp = contestedGiveUp(stage.id, waits, spent); emit(`PLAN_ROW_WAIT_OFFLINE_GAVE_UP ${JSON.stringify({ stage: stage.id, step: text, waits, why: gaveUp, ...spent })}`); },
        });
        abortIfFlagged();
        emit(`PLAN_ROW_STEP ${JSON.stringify({ stage: stage.id, step: text, result: result.slice(0, 200) })}`);
        // The account is logged out, and the cause is not known: no rule below plays this step or the next one.
        if (isStopOverdue(result)) throw new Error(`PLAN_ROW_STOP_OVERDUE ${stage.id}: ${text}: ${result.slice(0, 200)}`);
        const away = deathAway as { record: RowDeathRecord; carried: LastSeen['carried']; step: string } | undefined;
        if (!away && deaths.first && text === deaths.first.step && stepResultOk(step, result)) reportDeath('passed');
        const died = !!away || stepDied(result, { ok: stepResultOk(step, result), ending: !!activeSession && !activeEnded && !!deathRecoveryOf(activeSession), record: activeSession ? deathRecordOf(activeSession) : undefined, before: recordBefore, dead: activeSession?.sdk.getState()?.player?.isDead });
        const cut = planCuts().includes('quest-again');
        const stopped = stepResultOk(step, result) ? null : stoppedRow(stage.id, text, result);
        const follows = afterStepDeath({ cut, ok: stepResultOk(step, result), meal: !away && mealDeath(text, result), failure: afterFailure(step, attempt) });
        if (died && cut) {
            const login = activeSession;
            await endStepDeath({
                deaths, stage: stage.id, step: away?.step ?? text, result, login, emit,
                // The partner of Hero's Quest logs in again with each try (quest-hero.ts).
                partner: !!stage.needsAlt && row !== 'heroes-quest',
                logOut: async () => {
                    if (!login || activeEnded) return dropEndedLogin();
                    const logout = () => settleForOfflineWait(ctx, login, stage.id);
                    await (away ? logout() : endDeadLogin(login, 'died', logout));
                    activeSession = null;
                    activeEnded = false;
                },
                record: () => away?.record ?? (login ? deathRecordOf(login) : undefined) ?? childDeath,
                goods: () => {
                    const after = view(), owned = after?.ownedCounts ?? new Map<number, number>();
                    return { owned, carried: away?.carried ?? new Map([...owned].map(([id, n]) => [id, n - (after?.bank?.counts.get(id) ?? 0)] as const)) };
                },
                waitFree: async wait => {
                    (await rest(wait, parseWaitOffline(wait)!, 1))();
                    return !isLiveWorld(serverOf(ctx.account)) || process.env[SITE_CLEARED_ENV] === parseSiteToken(wait);
                },
            });
            // This death counts already, also when its record came in the logout.
            lastLogin = null;
            // The meals of a wait start on the login that finds the death of the step before them: that step decides.
            if (follows === 'row' && !stopped) {
                emit(`PLAN_ROW_DEATH_AGAIN ${JSON.stringify({ stage: stage.id, step: away?.step ?? text })}`);
                throw new RowDeathAgain(stage.id, away?.step ?? text);
            }
        } else if (died && follows === 'login') {
            // Without that cut the row goes on. The next step gets a new login, because the death ends this one.
            await settleForOfflineWait(ctx, activeSession!, stage.id);
            activeSession = null;
            activeEnded = false;
        }
        if (stopped) throw stopped;
        const stalled = stepResultOk(step, result) ? null : stalledRow(stage.id, text, result);
        if (stalled) throw stalled;
        // A missing export means the step loaded a newer module: hold for the release, not as a step failure.
        if (!stepResultOk(step, result) && isMixedReleaseError(result)) await holdIfReleaseMoved();
        const farm = stepResultOk(step, result) ? null : coinFarmAgain(farms, text, result, observedView(), questFloor());
        if (farm) {
            emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, step: farm, for: 'coins-short' })}`);
            // "withdraw short" counts from the coins of now, so the farm must not change this sum.
            const need = coinRepairNeed(text, result, observedView(), questFloor())!;
            await runCoinFarm(farm, () => farmText(coinFarmStep(need, observedView(), REPAIR_MEN_COIN_MAX)), COIN_FARMS);
            return runStep(repeatedText(text), step, farms + 1, attempt);
        }
        const nails = stepResultOk(step, result) || nailTries >= FIGHT_TRIES ? [] : [...lostNailSteps(text, result, 'steps' in info.spec ? info.spec.steps : []), ...lostSickleSteps(text, result, 'steps' in info.spec ? info.spec.steps : []), ...lostTalismanSteps(text, result), ...lostBowSteps(text, result), ...lostWeaponSteps(text, result)];
        if (nails.length) {
            nailTries++;
            emit(`PLAN_ROW_GOODS_AGAIN ${JSON.stringify({ stage: stage.id, step: text, retry: nailTries, steps: nails.map(s => s.text) })}`);
            for (const supply of nails) if (stepDecision(supply, observedView()).run) await runStep(supply.text, supply);
            return runStep(text, step, farms, attempt);
        }
        // A death took a tool of the start kit. When no source has a new one, the step's own failure stands.
        const tool = stepResultOk(step, result) || toolTries >= FIGHT_TRIES ? undefined : lostTool(result);
        if (tool) {
            toolTries++;
            const fetch = `scripts/route/start-tool.ts ${tool}`;
            emit(`PLAN_ROW_TOOL_AGAIN ${JSON.stringify({ stage: stage.id, step: text, retry: toolTries, tool })}`);
            const got = await runStep(fetch).then(() => true, error => {
                if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
                emit(`PLAN_ROW_TOOL_FAILED ${JSON.stringify({ stage: stage.id, tool, error: error.message.slice(0, 200) })}`);
                return false;
            });
            if (got) return runStep(text, step, farms, attempt);
        }
        if (!stepResultOk(step, result) && await makeBar(result)) return runStep(text, step, farms, attempt);
        const login = activeEnded ? null : activeSession;
        const retry = stepResultOk(step, result) ? null : fightAgain(text, result, !!(login && hpFloorOf(login)?.escaping()), fightTries);
        if (retry) {
            fightTries++;
            emit(`PLAN_ROW_FIGHT_AGAIN ${JSON.stringify({ stage: stage.id, step: text, retry: fightTries, ...retry })}`);
            if (login) {
                if (await endFledLogin(login, () => settleForOfflineWait(ctx, login, stage.id), hpFloorOf, result)) activeSession = null;
            } else await dropEndedLogin();
            if (retry.wait) (await rest(waitOfflineText(retry.wait), retry.wait, 1))();
            if (retry.prep) await runStep(retry.prep);
            const meals = retry.feed === false ? healStep(view()) : null;
            if (meals) await runStep(meals);
            if (retry.feed !== false) await feedForFight();
            return runStep(text, step, farms, attempt);
        }
        const rule = stepResultOk(step, result) ? 'ok' : mealDeath(text, result) ? 'on' : mealFlee(text, result, attempt) ? 'again' : afterFailure(step, attempt);
        const escaped = rule === 'stop' && !died && escapeAgain(step, result, { from: (activeSession && hpFloorOf(activeSession)?.escapedFrom()) ?? null, attempt, partner: !!stage.needsAlt, deaths });
        if (escaped) (deaths.escaped ??= new Set()).add(step!.text);
        const next = escaped ? 'again' : rule;
        if (next === 'again' || next === 'on') {
            emit(`PLAN_ROW_STEP_${next === 'again' ? 'AGAIN' : 'GIVEN_UP'} ${JSON.stringify({ stage: stage.id, step: text, attempt })}`);
            // The next try, or the next step, needs a new login after a death.
            const dead = activeEnded ? null : activeSession, logout = () => settleForOfflineWait(ctx, dead!, stage.id);
            if (!dead) await dropEndedLogin();
            else if (await endDeadLogin(dead, result, logout) || await endFledLogin(dead, logout, hpFloorOf, result)) {
                activeSession = null;
                activeEnded = false;
            }
            if (next === 'on') return;
            if (questOver(step, observedView())) {
                emit(`PLAN_ROW_QUEST_DONE ${JSON.stringify({ stage: stage.id, step: text })}`);
                if (deaths.first?.step === text) reportDeath('passed');
                return;
            }
            // The step can have its goods or its level already. A new entry would leave it out too.
            const again = escaped ? stepDecision(step!, observedView()) : null;
            if (again && !again.run) {
                emit(`PLAN_ROW_SKIP ${JSON.stringify({ stage: stage.id, step: text, why: again.why })}`);
                return;
            }
            // After a flee, the quest guard would retreat again at its first check.
            const meals = mealFlee(text, result, attempt) ? null : healStep(view(), died);
            if (meals) await heal(meals, died);
            if (escaped && 'price' in step!) {
                // The bank had no meal: cakes of the Ardougne stall feed the account, or the row ends.
                if (healStep(observedView())) await feedForFight();
                const left = step.price();
                emit(`PLAN_ROW_FARM_AGAIN ${JSON.stringify({ stage: stage.id, step: text, left })}`);
                return left ? runStep(left, { ...step, text: left }, farms, attempt + 1) : undefined;
            }
            const lawFarm = died && !lawsFarmed ? deathLawFarm(row, result, observedView()) : null;
            if (lawFarm) {
                emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, step: lawFarm, for: 'coins after a death' })}`);
                lawsFarmed = true;
                await runCoinFarm(lawFarm, () => deathLawFarm(row, result, observedView()), COIN_FARMS);
            }
            const lost = deathSupplySteps(step, result, 'steps' in info.spec ? info.spec.steps : [], died).filter(s => stepDecision(s, observedView()).run);
            if (lost.length) emit(`PLAN_ROW_SUPPLY_AGAIN ${JSON.stringify({ stage: stage.id, step: text, steps: lost.map(s => s.text) })}`);
            // A supply step buys too: steel-nails.ts stops without a coin for its hammer.
            const purse = lost.length && emptyPurse(observedView()) ? rowFarm() : null;
            if (purse && !('error' in purse)) {
                emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, step: purse.text, for: 'coins after a death' })}`);
                await runCoinFarm(purse.text, () => farmText(rowFarm()), COIN_FARMS);
            }
            for (const supply of lost) if (stepDecision(supply, observedView()).run) await runStep(supply.text, supply);
            return runStep(text, step, farms, attempt + 1);
        }
        if (!stepResultOk(step, result)) throw new Error(`PLAN_ROW_STEP_FAILED ${stage.id}: ${text}: ${result.slice(0, 200)}${gaveUp && `; ${gaveUp}`}`);
    };

    emit(`PLAN_ROW_START ${JSON.stringify({ stage: stage.id, row, evidence: info.spec.evidence, steps: info.spec.steps.length })}`);
    // The tick records of this process cut here (tick-record.ts markRecords): a carried session plays several rows.
    markRecords(row);
    const sessionView = (): AccountView | null => {
        const session = activeEnded ? null : activeSession;
        if (!session) return null;
        const bank = session.bankObservation?.();
        const seen = withShelf(parseStatusView({
            name: session.name, skills: session.sdk.getState()?.skills?.map(k => ({ name: k.name, xp: session.sdk.getSkillXp(k.name), level: k.baseLevel, currentLevel: k.level })),
            quests: questFlags((session as { client?: unknown }).client),
            inventory: session.sdk.getInventory(), equipment: session.sdk.getEquipment(), bank: bank?.items,
            pos: (p => p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined)(session.sdk.getState()?.player),
        }, ctx.account));
        const vars = (session as { client?: { var?: ArrayLike<number> } }).client?.var;
        const wants = seen?.startedQuests?.has(TREASURE_QUEST.toLowerCase()) ? eblisWants(varp => vars?.[varp]) : undefined;
        return seen && wants ? { ...seen, eblisWants: wants } : seen;
    };
    const observedView = () => observedAccountView(sessionView(), view());
    // A session with no confirmed logout stood alone in the world, where a death empties the pack, and the status row
    // still shows that pack. So read the account itself before the first decision. The first step keeps this login: it
    // adds a login only to a row that then has no step to run. A step that logs out first would pay for it twice.
    const lastLogout = opts.lastLogout ?? (() => readLogoutProof(ctx.account, serverOf(ctx.account) ?? '').state);
    const uncleanEnd = !activeSession && lastLogout() === 'held';
    const openAndRead = async (): Promise<void> => {
        abortIfFlagged();
        const status = lastLogin ? null : view();
        const s = activeSession = await openRoutedSession(o => ctx.openBot(ctx.account, o));
        activeEnded = false;
        watchSessionEnd(s);
        if (uncleanEnd && status) left = { seen: leftByStatus(status) };
        await waitUntil(s, st => packObserved(s.client, st?.inventory?.length ?? 0), { timeoutTicks: 10 });
    };
    // Each row sets or removes it, so it never carries into the next row (sweep.ts afterCrash).
    if (uncleanEnd) process.env.QUEST_SWEEP_AFTER_CRASH = '1';
    else delete process.env.QUEST_SWEEP_AFTER_CRASH;
    if (uncleanEnd) {
        const first = info.spec.steps.find(s => stepDecision(s, view()).run);
        const script = first && (await resolveInProcessStep(first.text, stage.needsAlt ? ctx.alt : undefined)).script;
        const opens = !script || !releaseBeforeStep(script, process.env.ARRAV_HELPER_READY === '1');
        emit(`PLAN_ROW_UNCLEAN_END ${JSON.stringify({ stage: stage.id, login: opens })}`);
        if (opens) await openAndRead();
    }
    await playPersonSteps({ asked: personSteps(process.env[PERSON_STEPS_ENV]), stage: stage.id, view: observedView, provision,
        save: () => saveProvision(provisionPath, provision), line: emit, play: async step => { await runStep(step.text, step); } });
    let curView = observedView();
    // Each row sets its own walk reserve, so a reserve never carries into the next row of a session chain.
    const order = planStages().map(s => String(s.args?.[1] ?? ''));
    const ownedLaws = curView?.bankObserved ? curView.ownedCounts?.get(LAW_RUNE) ?? 0 : undefined;
    const reserve = shortBankHolds(runeHolds(row, order, planHolds()), row, order, ownedLaws, planHolds());
    if (Object.keys(reserve).length) {
        process.env.WALK_RESERVE_COUNTS = Object.entries(reserve).map(([name, n]) => `${name}:${n}`).join(',');
        emit(`PLAN_ROW_RESERVE ${JSON.stringify({ stage: stage.id, reserve, ownedLaws })}`);
    } else delete process.env.WALK_RESERVE_COUNTS;
    // arrows-own.ts smiths arrowtips only from the bars that no later quest takes.
    process.env.KEEP_IRON_BARS = String(laterIronBars(row, order, planCuts(), curView?.completeQuests));
    const { prayerBank, stockBank, steps: rowSteps } = info.spec;
    // The last Legends reward can finish Prayer outright. Check XP before walking to the bank.
    // Look in the actual pack before sending the account back to Lumbridge for a second ball of wool.
    const checkWool = row === 'monkey-madness' && stepDecision(info.spec.steps[0]!, curView).run;
    /** The journal stage of a started quest, read in the live session. The step to come needs that session too. */
    const readJournalStage = async (r: QuestResume): Promise<{ s: Session; stage: number }> => {
        abortIfFlagged();
        if (!activeSession || activeEnded) {
            activeSession = await openRoutedSession(o => ctx.openBot(ctx.account, o));
            activeEnded = false;
            watchSessionEnd(activeSession);
        }
        const s = activeSession;
        if (s.sdk?.getDialog?.()?.isOpen) {
            await s.bot?.dismissBlockingUI?.().catch(() => undefined);
            await waitUntil(s, () => !s.sdk?.getDialog?.()?.isOpen, { timeoutTicks: 5 });
        }
        return { s, stage: await readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, r.key, r.title, r.stage) };
    };
    const questStages = new Map<string, number>();
    const journalsRead = new Set<string>();
    /** Reads the journal once a row before a step that makes an item for a started quest; true with a stage to decide on. */
    const learnQuestStage = async (step: RowStep, stepView: AccountView | null): Promise<boolean> => {
        const r = journalAsked(step, stepView);
        if (!r || journalsRead.has(r.key)) return false;
        journalsRead.add(r.key);
        try {
            const { stage: journalStage } = await readJournalStage(r);
            questStages.set(step.quest!.toLowerCase(), journalStage);
            emit(`PLAN_ROW_QUEST_STAGE ${JSON.stringify({ stage: stage.id, quest: step.quest, journalStage })}`);
            return true;
        } catch (error) {
            emit(`PLAN_ROW_QUEST_STAGE_UNREAD ${JSON.stringify({ stage: stage.id, quest: step.quest, error: (error as Error).message.slice(0, 120) })}`);
            return false;
        }
    };
    /** Whether the loop runs step i, with the step and the view it decides on: the same rules before the coin farm
     *  (rowIdle) and in the loop, so the two cannot disagree. Steps that check levels, training targets, owned items or coins of their own
     *  read the live session view: the status file of a practice world can lag by 1,000 ticks (core/src/status.ts) and
     *  miss progress from the carried row before it. */
    const decideStep = (i: number) => {
        const stepView = checkWool && i === 0 ? curView : uncleanEnd || prayerBank || stockBank || rowSteps[i]!.trains || rowSteps[i]!.skipAtLevel || rowSteps[i]!.skipIfStringsCover || rowSteps[i]!.needsLevel || rowSteps[i]!.skipIfOwnedIds?.length || rowSteps[i]!.needsOwnedId !== undefined || rowSteps[i]!.skipIfOwnedCovers || rowSteps[i]!.ownCoins || row === 'watchtower' || row === 'smith-superheat-shop-99' || row === 'magic-alch-lundail' || row === 'fletch-banked-willows' || row === 'rc-fire-yanille' ? observedView() : view();
        const step = row === 'rc-fire-yanille' ? runecraftGuildStep(rowSteps[i]!, stepView)
            : superheatNatureStep(row, prayerBuryStep(slayerLawStep(kitRunesStep(eblisGoodsStep(rowSteps[i]!, stepView), stepView), stepView), stepView), stepView);
        const skip = (why: string) => ({ step, stepView, run: false, why, provisioning: false });
        const skipQuests = [step.quest, step.skipIfQuest].filter((q): q is string => !!q).map(q => q.toLowerCase());
        if (skipQuests.length && activeSession && !activeEnded) {
            const liveComplete = questFlags((activeSession as { client?: unknown }).client)
                ?.find(q => q.state === 'complete' && skipQuests.includes(q.name.toLowerCase()));
            if (liveComplete) return skip(`${liveComplete.name} complete (live)`);
        }
        const d = stepDecision(step, stepView && questStages.size ? { ...stepView, questStages } : stepView);
        if (!d.run) return skip(d.why);
        if (shouldSkipPostSelfFundAlch(step, selfFundAlchCompleted, stepView)) return skip('self-fund alch spent all natures');
        const provisioning = isProvisionStep(step);
        if (provisioning) {
            const p = provisionHeld(provision.steps[step.text], id => stepView?.ownedCounts?.get(id) ?? 0);
            if (p.held) return skip(p.why);
        }
        return { step, stepView, run: true, why: d.why, provisioning };
    };
    /** Opens a login that shows what Eblis still wants, once a row. */
    let eblisAsked = false;
    const learnEblisWants = async (step: RowStep, stepView: AccountView | null): Promise<boolean> => {
        if (eblisAsked || eblisGood(step) === undefined || !stepView?.startedQuests?.has(TREASURE_QUEST.toLowerCase())) return false;
        eblisAsked = true;
        if (!activeSession || activeEnded) await openAndRead();
        emit(`PLAN_ROW_EBLIS_WANTS ${JSON.stringify({ stage: stage.id, left: [...(observedView()?.eblisWants ?? [])] })}`);
        return true;
    };
    /** Plays a needsAll step again while each run adds some, and ends the row at a run that adds none. Any other step that ends short is reported. */
    const finishCount = async (i: number, before: AccountView | null): Promise<void> => {
        if (!rowSteps[i]!.needsAll && rowSteps[i]!.skipIfOwnedMin !== undefined) {
            const { step, stepView } = decideStep(i), short = stepShort(step, stepView);
            if (short) emit(`PLAN_ROW_STEP_SHORT ${JSON.stringify({ stage: stage.id, step: step.text, ...short })}`);
        }
        for (let had = countOwned(rowSteps[i]!, before); rowSteps[i]!.needsAll && activeSession && !activeEnded;) {
            const next = decideStep(i), have = countOwned(next.step, next.stepView);
            if (!next.run || !next.stepView?.bankObserved) return;
            const line = JSON.stringify({ stage: stage.id, step: next.step.text, have, of: next.step.skipIfOwnedMin });
            if (have <= had) throw new Error(`PLAN_ROW_STEP_SHORT ${line}`);
            emit(`PLAN_ROW_STEP_SHORT ${line}`);
            had = have;
            await runStep(next.step.text, next.step);
        }
    };
    // A row whose every step skips on this view has no work: no bank pass, no coin farm (also none for a later row's
    // coins), and the loop reuses these decisions.
    const firstDecisions = info.spec.steps.map((_, i) => decideStep(i));
    const idle = rowIdle(info.spec.steps, curView, (_, i) => firstDecisions[i]!);
    if (idle) emit(`PLAN_ROW_IDLE ${JSON.stringify({ stage: stage.id, why: 'every step skips: no bank pass and no coin farm', steps: firstDecisions.map(d => d.why) })}`);
    // A process that ended in a logged-out wait at a contested site left the wait on record: go on with it before a login.
    const siteWait = idle || (activeSession && !activeEnded) ? null : readSiteWait(ctx.account, stage.id);
    if (siteWait) {
        const ms = Math.max(0, siteWait.untilMs - Date.now());
        emit(`PLAN_ROW_SITE_WAIT_RESUMED ${JSON.stringify({ stage: stage.id, site: parseSiteToken(siteWait.result), ms })}`);
        await restOffline(siteWait.result, ms);
    }
    const fundingBank = rowFundingBank(info.spec, info.coinCost);
    if (!idle && ((row === 'pray-finish' && !curView?.bankObserved) || checkWool)) {
        if (!activeSession || activeEnded) abortIfFlagged();
        await login(() => openRoutedSession(o => ctx.openBot(ctx.account, o)));
        curView = sessionView() ?? curView;
    }
    const checkBank = prayerBank ?? stockBank ?? fundingBank;
    // With no view yet (a fresh session and no status row), look in the pack before a walk to the nearest bank: coins
    // that the pack already holds need no bank read.
    if (checkBank === 'nearest' && !curView) {
        abortIfFlagged();
        await login(() => openRoutedSession(o => ctx.openBot(ctx.account, o)));
        curView = observedView();
    }
    const meals = idle ? null : healStep(curView, !!deaths.first);
    if (meals) {
        await heal(meals, !!deaths.first);
        // A death took this login and a part of the pack.
        if (uncleanEnd && !activeSession) await openAndRead();
        curView = observedView();
    }
    const needBank = idle ? false : prayerBank
        ? (curView?.skills.Prayer ?? 0) < XP_99 && (row !== 'legends-quest' || !curView?.completeQuests.has('legends quest'))
        : !curView || info.coinCost === 0 || curView.coins < purchaseCost(row, info.coinCost, curView);
    if (checkBank && checkBank !== 'nearest' && !curView?.bankObserved && needBank) {
        await runStep(`scripts/aio-logistics.ts bank-all ${checkBank.join(' ')} 0`);
        curView = observedView();
        if (!curView?.bankObserved) throw new Error(`PLAN_ROW_BANK ${stage.id}: no bank observation after deposit`);
    }
    const spec = info.spec;
    let scimitar = row === 'slayer-99' && planCuts().includes('slayer-scimitar');
    const price = (curView: AccountView | null) => {
        const cost = purchaseCost(row, info.coinCost, curView, scimitar);
        // Holding the four beads does not satisfy the coin gain required by the knight trip.
        const itemOnlySatisfied = row !== 'knight-coins' && (row !== 'curse-kit' || cost === 0)
            && spec.steps.every(s => !s.quest && !s.trains) && rowItemsSatisfied(spec.items, curView);
        const prepay = row === 'smith-iron-furnace' && cost > 0 && curView?.bankObserved;
        const west = prepay ? planRowInfo(planStageForRow('qp-frem-ikov-misc')!.id)!.spec : null;
        const sweeps = itemOnlySatisfied || !curView ? [] : openRowSweeps(west && 'steps' in west ? west.steps : stepsToFund(spec.steps, curView), curView);
        // Buy the next Varrock kit and fund the Family Crest sweep from the same knight visit.
        // The Fremennik quests can otherwise use the last coins before Zaff.
        const batch = (row === 'qp-frem-ikov-misc' || prepay) && sweeps.includes('viking');
        const funded = batch && !curView?.completeQuests.has('family crest') ? [...sweeps, 'crest'] : sweeps;
        const supply = funded.length && curView ? stageSupply(funded, curView.skills, id => curView.ownedCounts?.get(id) ?? 0, curView.coins, undefined, curView.pos) : null;
        if (batch && supply) supply.coins.floor += purchaseCost('curse-kit', planRowInfo(planStageForRow('curse-kit')!.id)!.coinCost, curView);
        if (prepay && supply) supply.coins.floor += cost;
        const stepCoins = openStepCoins(stepsToFund(spec.steps, curView), curView);
        if (supply) supply.coins.floor += stepCoins;
        const farm = itemOnlySatisfied ? null : rowCoinFarm(supply ? cost : cost + stepCoins, supply?.coins.floor ?? 0, curView, row);
        return { cost, itemOnlySatisfied, supply, farm, floor: supply?.coins.floor ?? stepCoins };
    };
    questFloor = () => price(observedView()).floor;
    rowFarm = () => price(observedView()).farm;
    let quote: ReturnType<typeof price> = idle ? { cost: 0, itemOnlySatisfied: false, supply: null, farm: null, floor: 0 } : price(curView);
    if (!curView?.bankObserved && ((checkBank === 'nearest' && needBank) || (quote.farm && !('error' in quote.farm)))) {
        let fundingView: AccountView | null | void = undefined;
        const inspected = await recoverTrip(async () => {
            abortIfFlagged();
            if (!activeSession || activeEnded) {
                activeSession = await openRoutedSession(o => ctx.openBot(ctx.account, o));
                activeEnded = false;
                watchSessionEnd(activeSession);
            }
            try {
                fundingView = await inspectFundingBank(activeSession, row === 'monkey-madness' ? sessionView : undefined);
                return 'RESULT ok';
            } catch (error) {
                if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_BANK route-service timeout')) throw error;
                return 'RESULT fail ' + error.message;
            }
        });
        if (inspected !== 'RESULT ok') throw Error(inspected.slice('RESULT fail '.length));
        curView = fundingView ?? sessionView();
        if (!curView?.bankObserved) throw Error(`PLAN_ROW_BANK ${stage.id}: missing funding observation`);
        quote = price(curView);
    }
    // Cut edge-gap: Magic a few casts short closes here when the row that trains it is far away (board-gap.ts). A quest under way
    // keeps its place.
    const underWay = info.spec.steps.some(s => s.quest && curView?.startedQuests?.has(s.quest.toLowerCase()));
    const gap = idle || underWay || arenaLocked(curView?.pos) || !planCuts().includes('edge-gap') ? null : boardGapStep(row, curView, {
        order, rowTicks: planRowTicks, activities: loadIronmanActivities(),
        heldLaws: runeHolds(row, order, planHolds().filter(h => h.until !== 'rc-fire-yanille')).lawrune ?? 0,
        delay: quote.farm && !('error' in quote.farm) ? quote.farm.short / KNIGHT_COINS_PER_TICK : 0,
    });
    if (gap) {
        const { text: step, ...why } = gap;
        emit(`PLAN_ROW_BOARD_GAP ${JSON.stringify({ stage: stage.id, ...why, step })}`);
        try {
            await runStep(step);
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
            emit(`PLAN_ROW_BOARD_GAP_FAILED ${JSON.stringify({ stage: stage.id, error: error.message.slice(0, 200) })}`);
        }
        curView = observedView() ?? curView;
        quote = price(curView);
    }
    // Spare gear pays before the knights do (market/spare-alch.ts). A failed sale leaves the whole shortfall to the farm.
    const planSale = () => spec.spareAlch !== undefined && curView?.bankObserved && quote.farm && !('error' in quote.farm) ? spareAlchPlan(curView, quote.farm.short) : null;
    // At the end of the Runecraft loop Nurmof is nearer than the store, and he takes the rune pickaxe for coins with no nature rune.
    let toNurmof = false;
    if (spec.spareAlch && !idle && curView?.bankObserved && quote.farm && !('error' in quote.farm) && pickaxeSaleNear(curView, curView.pos)) {
        const step = 'scripts/route/spare-alch.ts 1275 nurmof';
        emit(`PLAN_ROW_PICKAXE_SALE ${JSON.stringify({ stage: stage.id, short: quote.farm.short, step })}`);
        try {
            await runStep(step);
            toNurmof = true;
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
            emit(`PLAN_ROW_PICKAXE_SALE_FAILED ${JSON.stringify({ stage: stage.id, error: error.message.slice(0, 200) })}`);
        }
        curView = observedView() ?? curView;
        quote = price(curView);
    }
    let spare = planSale();
    const saleCoins = spare || spec.spareAlch === undefined ? null : spareAlchFirstFarm(curView, quote.farm);
    if (saleCoins) {
        emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, cost: quote.cost, supply: 0, short: saleCoins.short, step: saleCoins.text, for: 'spare-alch' })}`);
        await runCoinFarm(saleCoins.text, () => spareAlchFirstFarm(observedView(), price(observedView()).farm)?.text ?? null);
        curView = observedView() ?? curView;
        quote = price(curView);
        spare = planSale();
    }
    // The alch row's staff of fire: bows sold in Varrock pay for it at Zaff, on the way from the anvil.
    const here = curView?.pos;
    const staffFromStock = row === 'magic-alch-lundail' && !idle && !!here && !!curView?.bankObserved
        && stockStaffWanted({ pos: here, own: id => curView?.ownedCounts?.get(id) ?? 0, coins: quote.cost });
    // The store is worth a visit without casts only for laws: the Slayer worker buys its air runes from Aubury on its way.
    const runesOnly = toNurmof && !spare && guildRunesShort(id => curView?.ownedCounts?.get(id) ?? 0, guildRunesOrder(parseStep(`scripts/route/guild-runes.ts ${spec.spareAlch}`).env)).some(l => l.id === 563);
    const sale = runesOnly ? { step: `scripts/route/guild-runes.ts ${spec.spareAlch}` }
        : spare ? { step: `scripts/route/spare-alch.ts ${spare.items.join(' ')} ${spec.spareAlch}`.trim(), ...spare }
        : staffFromStock ? { step: `scripts/route/stock-staff.ts ${quote.cost}` } : null;
    if (sale) {
        const step = sale.step;
        emit(`PLAN_ROW_SPARE_ALCH ${JSON.stringify({ stage: stage.id, short: quote.farm && !('error' in quote.farm) ? quote.farm.short : 0, ...sale })}`);
        try {
            await runStep(step);
        } catch (error) {
            if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
            emit(`PLAN_ROW_SPARE_ALCH_FAILED ${JSON.stringify({ stage: stage.id, error: error.message.slice(0, 200) })}`);
        }
        curView = observedView() ?? curView;
        quote = price(curView);
    }
    const { cost, itemOnlySatisfied, supply, farm } = quote;
    if (supply) emit(`STAGE_SUPPLY ${JSON.stringify({ stage: stage.id, ...supply })}`);
    if (farm && 'error' in farm) throw new Error(`PLAN_ROW_COINS ${stage.id}: ${farm.error}`);
    const runFarm = async (q: typeof quote): Promise<void> => {
        if (!q.farm || 'error' in q.farm) return;
        const paced = (text: string) => scimitar && curView && scimitarPays(curView) ? `${text} MIN_PACE=${SCIMITAR_MIN_PACE}` : text;
        const step = paced(q.farm.text);
        emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, cost: q.cost, supply: q.supply?.coins.floor ?? 0, short: q.farm.short, step })}`);
        await runCoinFarm(step, () => {
            curView = observedView() ?? curView;
            const left = farmText(price(curView).farm);
            return left && paced(left);
        });
        if (step === q.farm.text) return;
        // A crowded market ends the farm for the scimitar early: the row then pays for the dagger.
        curView = observedView() ?? curView;
        if (!curView || curView.coins >= DRAGON_SCIMITAR_COINS) return;
        scimitar = false;
        await runFarm(price(curView));
    };
    // A started quest's own steps run before the farm (resumeBeforeFarm); the farm is priced again before the next step.
    // The quest's floor counts its preset coins until its journal stage shows them spent (resumedSweepFloor).
    const startView = curView;
    const candidateResume = !idle && !itemOnlySatisfied ? startedResumeSweep(info.spec.steps, startView) : undefined;
    const behindPrep = !idle && !itemOnlySatisfied && !candidateResume ? inPlaceBehindPrep(info.spec.steps, startView) : undefined;
    let resumeSweep = candidateResume && (farm || QUEST_RESUME[candidateResume]?.inPlace) ? candidateResume : behindPrep;
    let resumeStage: number | undefined;
    let liveAt: QuestResumeAt | undefined;
    if (resumeSweep) {
        try {
            const resume = QUEST_RESUME[resumeSweep]!;
            const { s, stage: journalStage } = await readJournalStage(resume);
            resumeStage = journalStage;
            const quest = info.spec.steps.find(x => sweepQuestName(x.text) === resumeSweep)?.quest;
            if (quest) questStages.set(quest.toLowerCase(), journalStage);
            journalsRead.add(resume.key);
            const p = s.sdk.getState()?.player;
            if (p) {
                const holds = [...(s.sdk.getInventory?.() ?? []), ...(s.sdk.getEquipment?.() ?? [])];
                liveAt = {
                    here: { x: p.worldX, z: p.worldZ, level: p.level },
                    held: (id: number) => holds.reduce((sum, it: any) => sum + (it?.id === id ? (it?.count ?? 1) : 0), 0),
                    vitals: questVitals(s.sdk.getState(), p),
                };
            }
        } catch (error) {
            emit(`PLAN_ROW_RESUME_STAGE_UNREAD ${JSON.stringify({ stage: stage.id, quest: resumeSweep, error: (error as Error).message.slice(0, 120) })}`);
        }
    }
    let inPlaceIndex = inPlaceResumeStepIndex(info.spec.steps, resumeSweep, resumeStage, liveAt);
    // Away from the quest's place the supply step comes first, as in any other start.
    if (behindPrep && inPlaceIndex < 0) resumeSweep = undefined;
    if (inPlaceIndex >= 0) {
        emit(`PLAN_ROW_INPLACE_RESUME ${JSON.stringify({ stage: stage.id, quest: resumeSweep, journalStage: resumeStage, stepIndex: inPlaceIndex })}`);
    }
    const baseFarmBefore = farm && startView
        ? resumeBeforeFarm(info.spec.steps, startView, q => {
            const floor = stageSupply([q], startView.skills, id => startView.ownedCounts?.get(id) ?? 0, startView.coins, undefined, startView.pos).coins.floor;
            return q === resumeSweep ? resumedSweepFloor(q, resumeStage, floor, k => levelForXp(startView.skills[k] ?? 0)) : floor;
        })
        : 0;
    let farmBefore = inPlaceIndex >= 0 ? Math.max(baseFarmBefore, inPlaceIndex + 1) : baseFarmBefore;
    if (resumeSweep) emit(`PLAN_ROW_RESUME_FIRST ${JSON.stringify({ stage: stage.id, quest: resumeSweep, journalStage: resumeStage ?? null, before: farmBefore ? info.spec.steps[farmBefore]?.text ?? 'row end' : null })}`);
    // The farm's walk out of the Haunted Mine can end at a cart, and the sweep has its own way out.
    if (farm && farmBefore === 0 && startView?.pos) {
        const { inHauntedMineGrid } = await import('../../packages/workers/src/quest/sweep-travel');
        const quest = inHauntedMineGrid({ worldX: startView.pos.x, worldZ: startView.pos.z, level: startView.pos.level }) ? startedSweepIndex(info.spec.steps, startView) : -1;
        if (quest >= 0 && sweepQuestName(info.spec.steps[quest]!.text) === 'hauntedmine') {
            inPlaceIndex = quest;
            farmBefore = quest + 1;
            resumeSweep = 'hauntedmine';
            emit(`PLAN_ROW_SHUT_IN ${JSON.stringify({ stage: stage.id, quest: resumeSweep, stepIndex: quest, at: startView.pos })}`);
        }
    }
    let farmDeferred = !!farm && farmBefore > 0;
    if (farmDeferred) emit(`PLAN_ROW_FARM_DEFER ${JSON.stringify({ stage: stage.id, short: farm && !('error' in farm) ? farm.short : 0, before: info.spec.steps[farmBefore]?.text ?? null })}`);
    else {
        try {
            await runFarm(quote);
        } catch (error) {
            const shutIn = shutInQuestIndex(info.spec.steps, startView, (error as Error).message);
            if (shutIn < 0) throw error;
            inPlaceIndex = shutIn;
            farmBefore = shutIn + 1;
            farmDeferred = true;
            resumeSweep = sweepQuestName(info.spec.steps[shutIn]!.text);
            emit(`PLAN_ROW_SHUT_IN ${JSON.stringify({ stage: stage.id, quest: resumeSweep, stepIndex: shutIn })}`);
        }
    }
    const deferredFarm = async (rowEnd = false) => {
        farmDeferred = false;
        curView = observedView() ?? curView;
        const priced = price(curView);
        const q = rowEnd ? { ...priced, farm: rowEndFarm(priced.supply?.coins.floor ?? 0, curView) } : priced;
        if (q.supply) emit(`STAGE_SUPPLY ${JSON.stringify({ stage: stage.id, ...q.supply })}`);
        if (q.farm && 'error' in q.farm) throw new Error(`PLAN_ROW_COINS ${stage.id}: ${q.farm.error}`);
        await runFarm(q);
    };
    let ran = 0, skipped = 0;
    if (itemOnlySatisfied) {
        const ownedReason = `items already owned: ${info.spec.items!.join(', ')}`;
        for (const step of info.spec.steps) {
            skipped++;
            emit(`PLAN_ROW_SKIP ${JSON.stringify({ stage: stage.id, step: step.text, why: ownedReason })}`);
        }
    } else {
        let errands: StackedErrand[] | undefined;
        for (const i of inPlaceStepOrder(info.spec.steps, inPlaceIndex)) {
            const late = inPlaceIndex >= 0 && i < inPlaceIndex && !!info.spec.steps[i]!.afterInPlace;
            if (inPlaceIndex >= 0 && i < inPlaceIndex && !late) {
                skipped++;
                emit(`PLAN_ROW_SKIP ${JSON.stringify({ stage: stage.id, step: info.spec.steps[i]!.text, why: `in-place resume of ${resumeSweep}` })}`);
                continue;
            }
            // An idle row's steps change nothing between them, so the decisions made before the farm stand.
            let decision = idle ? firstDecisions[i]! : decideStep(i);
            if (!idle && decision.run && await learnQuestStage(decision.step, decision.stepView)) decision = decideStep(i);
            if (!idle && !decision.run && await learnEblisWants(decision.step, decision.stepView)) decision = decideStep(i);
            const { step, stepView, run: runs, why, provisioning } = decision;
            if (!runs) {
                skipped++;
                emit(`PLAN_ROW_SKIP ${JSON.stringify({ stage: stage.id, step: step.text, why })}`);
                continue;
            }
            // The farm waits for the teleport out of Morytania that stays with the quest (inPlaceStepOrder).
            if (farmDeferred && (late || i >= farmBefore) && !(i === inPlaceIndex + 1 && info.spec.steps[i]!.text === MORYTANIA_EXIT_STEP)) await deferredFarm();
            const own = stepOwnCoins(step, stepView), ownFarm = coinFarmStep(own, stepView);
            if (ownFarm && 'error' in ownFarm) throw new Error(`PLAN_ROW_COINS ${stage.id}: ${ownFarm.error}`);
            if (ownFarm) {
                emit(`PLAN_ROW_FARM ${JSON.stringify({ stage: stage.id, cost: own, supply: 0, short: ownFarm.short, step: ownFarm.text, for: step.quest })}`);
                await runCoinFarm(ownFarm.text, () => farmText(coinFarmStep(own, observedView())));
            }
            // Ground errands of later rows whose source is near this step's place (errand-stack.ts). A failed errand
            // leaves the gather to the later row.
            errands ??= hostErrands(stage.id, stepView);
            // A host sweep that gathers the item at the same spawns takes the errand's units itself (carryStep).
            const carried: StackedErrand[] = [];
            for (const e of errands.filter(x => x.before === i)) {
                const es = errandStep(e);
                const ed = stepDecision(es, view());
                emit(`PLAN_ROW_ERRAND ${JSON.stringify({ stage: stage.id, step: es.text, run: ed.run, why: ed.why, source: e.source, hostTiles: e.hostTiles, for: e.for, ...(e.carry ? { carry: true } : {}) })}`);
                if (!ed.run) continue;
                if (e.carry) {
                    carried.push(e);
                    continue;
                }
                try {
                    await runStep(es.text, es);
                } catch (error) {
                    if (!(error instanceof Error) || !error.message.startsWith('PLAN_ROW_STEP_FAILED')) throw error;
                    emit(`PLAN_ROW_ERRAND_FAILED ${JSON.stringify({ stage: stage.id, step: es.text, error: error.message.slice(0, 200) })}`);
                }
            }
            ran++;
            const prevChainNext = process.env.QUEST_CHAIN_NEXT;
            if (sweepQuestName(step.text)) {
                const nextSweeps = upcomingChainSweeps(info.spec.steps, i);
                if (nextSweeps.length) process.env.QUEST_CHAIN_NEXT = nextSweeps.join(',');
                else delete process.env.QUEST_CHAIN_NEXT;
            }
            try {
                await runStep(carryStep(step.text, carried), step);
                await finishCount(i, stepView);
            } finally {
                if (prevChainNext === undefined) delete process.env.QUEST_CHAIN_NEXT;
                else process.env.QUEST_CHAIN_NEXT = prevChainNext;
            }
            if (provisioning) {
                const held = provisionGain(stepView?.ownedCounts, view()?.ownedCounts);
                provision.steps[step.text] = { held, at: new Date().toISOString() };
                saveProvision(provisionPath, provision);
                emit(`PLAN_ROW_PROVISIONED ${JSON.stringify({ stage: stage.id, step: step.text, held })}`);
            }
        }
        // The started quest's steps were the row's last: the farm still funds the batch (price above).
        if (farmDeferred) await deferredFarm(true);
    }
    reportDeath('passed');
    emit(`PLAN_ROW_DONE ${JSON.stringify({ stage: stage.id, ran, skipped, workers, profile })}`);
    // Reuse the active session from the final worker to emit STAGE_STATE right before logout. A row that skipped every
    // step with no session open logs in nothing: the skips read the status file, so the receipt reads it too
    // (run-module.ts stageStateFromStatus). A login there cost a relog for 2 idle ticks (IronKilt rows 33-38).
    if ((!activeSession || activeEnded) && rowSkipsOffline(ran, opts.needSession)) {
        emit(`PLAN_ROW_OFFLINE ${JSON.stringify({ stage: stage.id, skipped })}`);
        return { session: null, usedQuest, offline: true };
    }
    const last = await login(() => ctx.openBot(ctx.account));
    await waitForJournalIfNeeded(last, 25);
    return { session: last, usedQuest };
}

export default run;
