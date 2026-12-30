// Walking facade: route execution, click-ahead path stepper, session adapter, and goTo orchestration
// backed by cohesive acyclic submodules under ./walk/.
export type { WalkOptions, Walker } from './walk/legs';
export { FAR_WALK_TILES, walkRoute } from './walk/legs';
export { DECK_REACH, castAccount, leaveDeck, travelLeg, travelNpc } from './walk/travel';
export { stoneInputLocked } from './walk/karamja-stones';
export {
    MINE_JAIL_ROCKS, MINE_JAIL_WINDOW, inMineJail, leaveMineJail, mineJailRock, onMineJailCliff,
} from './walk/mine-jail';
export {
    IKOV_SECRET_DOOR, IKOV_SHACK_LADDER_DOWN, IKOV_SHINY_KEY_ID, IKOV_SHINY_KEY_TILE,
    inIkovArmadylPocket, inIkovShack, leaveIkovArmadyl, needsIkovShinyKeyExit,
} from './walk/ikov-exit';
export {
    KARAMJA_BANANA_ID, KARAMJA_CRATE, KARAMJA_FARE_WALK_TICKS, KARAMJA_GROVE_TILE, KARAMJA_JIMINUA_TILE, KARAMJA_LUTHAS_TILE, KARAMJA_SHIP_FARE,
    earnKaramjaFare, inKaramjaIsland, needsKaramjaFareEscape, pickDispensableKaramjaItems, runesToSell,
} from './walk/karamja-fare';
export {
    DETOUR_MARGIN, TELEPORT_JEWELRY_RE, applyWalkStockMask, canBankStop, clearRouteHarmCache, fareDetour, goTo, unreadJournalQuests, walkerServer, withoutJewelry, withoutSpells,
    withoutTeleports, surfaceRecovery,
} from './walk/goto';
export { EARLY_WALK_GRACE_MS, SPLICE_MARGIN, SPLICE_NEAR_TILES, nearPlanStart, settle, spliceWorth, unwrap, walkWhilePlanning } from './walk/early-walk';
export type { EarlyWalk, Settled } from './walk/early-walk';
export { FLOAT_BANK_TILES, FLOAT_WALK_TILES, fareFloatNeed, topUpFareFloat, unpaidFaresNear } from './walk/fare-float';
export type {
    PathDeps, PathLoc, PathOptions, PathPoint, PathResult, PathTile,
} from './walk/path';
export { DEFAULT_RUN_THRESHOLD, doorOutsideSafeOpLocBounds, expandPath, fareGateCrossed, walkPath, wildEscapeGoal } from './walk/path';
export { applyKnownDoorBlocks, sessionWalker } from './walk/session';
export type { RouteHarm } from './walk/harm';
export { eatBeforeWalk, foodToTake, REST_HP, restBeforeWalk, routeDangerText, routeHarm, stageFood, walkEat } from './walk/harm';
