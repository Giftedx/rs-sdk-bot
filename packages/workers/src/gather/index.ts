// Unified WorkerModule<GatherConfig> entrypoint and consolidated gather exports.
import type { Session } from '../../../core/src/inprocess';
import {
    type RunOutcome,
    type SessionCore,
    type WorkerAccountView,
    type WorkerModule,
    type WorkerWorldView,
} from '../contracts';
import { chainTick } from '../../../core/src/relog-chain';
import { watchWorkerStop } from '../stop';
import { emitRunOutcome } from '../shared/run-outcome';
import { runGather, runGatherCli } from './dispatch';
import { gatherEstimate, gatherPreflight, toWorkerOutcome } from './preflight';
import { type GatherConfig, normalizeGatherConfig } from './types';

export const gatherWorker: WorkerModule<GatherConfig, WorkerAccountView, WorkerWorldView, SessionCore> = {
    id: 'gather:unified',
    family: 'gather',
    kind: 'gather',
    trust: 'practice_passed',
    protectedAllowed: false,

    preflight(acct, cfg, world) {
        return gatherPreflight(acct, cfg, world);
    },

    estimate(acct, cfg, world) {
        return gatherEstimate(acct, cfg, world);
    },

    async run(session, cfg): Promise<RunOutcome> {
        const s = session as Session;
        const norm = normalizeGatherConfig(cfg);
        // chainTick follows a relog (core bot/relog.ts): the new session counts its ticks from 0.
        const startTick = chainTick(s);
        const { isStopped } = watchWorkerStop(s, (cfg as { stop?: () => boolean }).stop);
        await Promise.resolve();
        if (isStopped()) {
            return emitRunOutcome(toWorkerOutcome(
                { ok: false, kind: 'aborted', detail: 'stop or session end requested', delta: { elapsedTicks: 0 } },
                s.name ?? 'unknown',
                norm,
                0,
                { stopped: true },
            ));
        }
        try {
            const outcome = await runGather(s, norm, isStopped);
            const ticksElapsed = Math.max(0, chainTick(s) - startTick);
            return emitRunOutcome(toWorkerOutcome(outcome, s.name ?? 'unknown', norm, ticksElapsed, { stopped: isStopped() }));
        } catch (error) {
            await Promise.resolve();
            const detail = String(error);
            const ticksElapsed = Math.max(0, chainTick(s) - startTick);
            const stopped = isStopped();
            return emitRunOutcome(toWorkerOutcome(
                { ok: false, kind: stopped ? 'aborted' : 'failed', detail, delta: { elapsedTicks: ticksElapsed } },
                s.name ?? 'unknown',
                norm,
                ticksElapsed,
                { stopped },
            ));
        }
    },
};

export { runGather, runGatherCli } from './dispatch';
export { gatherEstimate, gatherPreflight, toWorkerOutcome } from './preflight';
export * from './types';
export * from './knife-reset';
export * from './loot';
export * from './tools';
export {
    BANK_TILES_FALLBACK,
    defaultApproach,
    defaultNearestBanks,
    defaultWalkTargetPersist,
    walkGroundLeg,
} from './runtime';
export {
    MINING_SITES,
    contentSites,
    firstRoll,
    oreLag,
    pathSteps,
    respawnTicks,
    runRotationMining,
    siteRocks,
    siteTiles,
    standTiles,
    type MiningSite,
    type RotationOptions,
    type RotationResult,
    type Tile as MiningRotationTile,
} from './mining-rotation';
export * from './foraging';
export * from './woodcutting';
export * from './fishing';
export {
    BANK as ESCORT_BANK,
    CAMP as ESCORT_CAMP,
    STAGE as ESCORT_STAGE,
    RosterEvidence,
    alignAtBank,
    corridorThreat,
    dist,
    eligiblePickaxe,
    entryRosterReady,
    equipUsablePickaxeInPack,
    escortInterceptDecision,
    escortProvokedByThreat,
    essenceKnifeStand,
    essencePickWieldLevel,
    essenceRunSwapsWeapon,
    essenceBankTargetMet,
    essenceRockFootprintDist,
    essenceTeleportProblem,
    essenceTripGoal,
    findVarrockBankBooth,
    HEROES_RUNITE_ROCKS,
    inPerfectMine,
    incidentalMiningGems,
    isEssence,
    isEssenceKnifeSideTile,
    LAVA_MAZE_RUNITE_ROCKS,
    mineEssenceBatch,
    mineItem, mineRock,
    miningEffect,
    miningProfiles,
    mixedOreCombatProblem,
    oreDamageEvidence,
    oreStalled,
    planEssenceShopPickaxe,
    progressiveMiningProfile,
    readEscortRoute,
    reconcileOrePickaxeAtBank,
    retreatOrTeleportPlan,
    retreatOre,
    RUNITE_ROCK_IDS,
    runiteDepletionAction,
    runAtSiteMining,
    runDropMining,
    runEscortedOre,
    runEssenceGatherer,
    parseEssenceSite,
    ESSENCE_SITES,
    type EssenceSite,
    runMiningCli,
    runMiningSession,
    runProgressiveMining,
    selectActiveOrePickaxe,
    selectAvailableRuniteRock,
    selectInboundRecovery,
    selectMiningRock,
    selectRock,
    stageRelease,
    upgradeOwnedEssencePick,
    waitForRosterEntry,
    watchOreDamage,
    type MiningDropDriver,
    type MiningDropJob,
    type ProgressiveMiningJob,
    type RosterPlayer,
    type Tile as EscortTile,
} from './mining';
export {
    ARDOUGNE_RADIUS,
    ARRIVAL as BLOOD_ARRIVAL,
    BANK_FOOD,
    BANK_SPOT,
    BLOOD_BANK,
    BLOOD_RUNE,
    BLOOD_STAGE,
    CHEST,
    CHESTS,
    COINS_PER_LOOT,
    COINS_RE,
    COURIER_COOLDOWN,
    COURIER_WANT_BELOW,
    DMG,
    DOOR,
    EXIT_TICKS,
    FAR_RADIUS,
    FED_SHARE,
    FOOD_NAMES,
    FOOD_ORDER,
    FRAIL_FLOOR,
    FRAIL_HP,
    FRAIL_RESERVE,
    IDLE_LIMIT,
    KEEP_FREE,
    KNIGHT,
    KNIGHT_SPOT,
    LADDER_DOWN,
    LADDER_FOOT,
    LADDER_UP,
    LEAVE_SHARE,
    MEAL_LIMIT,
    NATURE_CHEST,
    NATURE_RUNE,
    PICK_LIMIT,
    RANGE,
    REFUGE_NONE,
    REFUGE_WINDOW,
    REGEN_TICKS,
    RESPAWN_TICKS,
    RUNES_PER_LOOT,
    THIEVING_COINS_ID,
    THIEVING_COINS_ID as COINS,
    THIEVING_LEVEL,
    TRAVEL_TICKS,
    WITHDRAW_FOOD,
    bloodChestEffect,
    bloodOptions,
    bloodRefusal,
    bloodZone,
    calcEatAt,
    canFreeEatBeforePick,
    hasLatePickAttempt,
    chestOptions,
    classifyPickpocketTick,
    courierCheckDue,
    courierFoodReady,
    createPickpocketTickTracker,
    failureResult,
    farmEatReceipt,
    farmErrorCheckpoint,
    farmFinishCheckpoint,
    farmPickCancellation,
    farmPickTarget,
    farmProgressTick,
    farmSettlePicks,
    farmStartProblem,
    farmWalk,
    foodBiteHeal,
    foodReserve,
    foodTripDue,
    thiefStarves,
    foodWaitLimit,
    guardHit,
    healOf,
    incomingCookedFood,
    isFoodItem,
    isSafePickpocketLowHp,
    natureChestEffect,
    noKnightReason,
    ownerSeesTile,
    pickFoodForLoss,
    pickpocketProfiles,
    pocketEffect,
    pocketOwnedActions,
    pocketTripStop,
    rankPickpocketSpawns,
    receiveFoodAtBank,
    refugeDue,
    replenishFarmFood,
    runBloodChest,
    runBloodChestSession,
    runGoldfarmKnights,
    runGoldfarmStableSession,
    runNatureChest,
    runPickpocketTrips,
    runPickpockets,
    runThievingCli,
    runThievingSession,
    selectFoodToEat,
    stallEffect,
    stallRecipes,
    stallSight,
    stallWatched,
    stealStall,
    validatePickpocketTrip,
    validatePocketOptions,
    waitPickpocketCombatClear,
    walkBloodDungeon,
    withStallSightBlocker,
    withStallSightBlockers,
    type BloodDeps,
    type BloodOptions,
    type BloodResult,
    type BloodStop,
    type BloodZone,
    type ChestOptions,
    type KnightView,
    type NoKnight,
    type PickpocketTrip,
    type PocketOptions,
    type PocketProfile,
    type PocketSnapshot,
    type StallRecipe,
    type StallSight,
    type Tile as GoldfarmTile,
} from './thieving';
