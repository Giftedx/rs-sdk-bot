// Facade for bot session lifecycle, login, settlement, and safety guards from ./bot/*.
export {
    assertServerAllowed,
    botWork,
    countItems,
    deathNeedsAlert,
    deathStep,
    errorNamesDeath,
    namesDeath,
    releaseLine,
    serverFromEnv,
    sessionDied,
    atRespawn, tilesFromRespawn, unseenDeath,
    stopReasonOf,
    watchUnexpectedEnd,
    type BotRecord,
    type OpenBotOptions,
    type SettlementOptions,
} from './bot/rules';
export {
    attachLedger,
    attachTickStallWatch,
    awaitBotReady,
    closeWithin,
    deathRecordOf,
    deathRecoveryOf,
    finishHooks,
    kittenBoxOpen,
    ledgerIdleByOf,
    ledgerOf,
    logoutAdapter,
    logoutSession,
    openHooks,
    randomEventsOf,
    releasePrayerGuard,
    setSessionLog,
} from './bot/monitors';
export type { DeathRecord } from './death-recovery';
export { closeTimeoutMs, finish, forceOut, isForcedOut, isStopOverdue, loggedOutBySettle, settle, STOP_LIMIT_TICKS, stopGuard, withinStopLimit } from './bot/settle';
export { accountOnline, bindHostedScope, currentHostedScope, rawConsole } from './bot/host-scope';
export { accountOf, getWorld, openBot, warmStaticBotTables } from './bot/open';
export { BORROWED_FROM, DROP_WINDOW_MS, RELOG_GATE, RELOG_GATE_WAIT, RELOG_LOGOUT, RELOG_REOPEN, borrowedFrom, canRelog, chainTick, gameHostAnswers, isRelogEnded, isRelogPending, latestSession, loginAfterDrop, relogAllowed, releaseCheckPauseMs, relogLogout, relogSession, setRelogHook, settleTargets } from './bot/relog';
