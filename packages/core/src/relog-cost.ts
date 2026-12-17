// The board price of a relog. Every hiscore board that is not complete counts each logged-in tick, and the server
// adds RELOG_PENALTY_TICKS to it for each login after the first (vendor/rs-sdk/server/engine/src/util/Playtime.ts
// chargedPlaytime). A relog also spends logged-in ticks: the login tick and the idle ticks before the first action.
// Both costs fall on every open board, so a choice between a relog and a logged-in wait compares ticks on one board:
// the relog wins only when the wait is longer than RELOG_PENALTY_TICKS plus the login ticks.

/** The ticks the server adds to each open board for one relog (Playtime.ts RELOG_PENALTY_TICKS). */
export const RELOG_PENALTY_TICKS = 6;

/**
 * The logged-in ticks of a login before its first action, measured from the LEDGER lines of the live Ironman logs
 * (.practice/swarm-logs/IronKilt.log and HaggisIron.log): 303 logins with a first stand of 20 ticks or less stood
 * 779 ticks (304 login ticks before the ledger, 475 after it), 2.57 ticks on average. Rounded up.
 */
export const RELOG_LOGIN_TICKS = 3;

/**
 * The logged-in ticks of a pickpocket stun relog before its next pick: 211 aio-skiller logins of the same logs stood
 * 364 ticks (211 + 153), 1.73 ticks on average. Rounded up.
 */
export const STUN_RELOG_LOGIN_TICKS = 2;

/** The ticks one relog costs each open board: the penalty plus the login's logged-in ticks. */
export function relogTicksPerBoard(loginTicks: number = RELOG_LOGIN_TICKS): number {
    if (!Number.isFinite(loginTicks) || loginTicks < 0) throw Error(`relog login ticks must be 0 or more: ${loginTicks}`);
    return RELOG_PENALTY_TICKS + loginTicks;
}

/** The board ticks one relog adds over all `openBoards` boards that are not complete. */
export function relogBoardTicks(openBoards: number, loginTicks: number = RELOG_LOGIN_TICKS): number {
    if (!Number.isSafeInteger(openBoards) || openBoards < 0) throw Error(`open boards must be a whole number: ${openBoards}`);
    return openBoards * relogTicksPerBoard(loginTicks);
}

/** True when a relog costs each open board fewer ticks than a logged-in wait of `waitTicks` with no XP. */
export function relogBeatsWait(waitTicks: number, loginTicks: number = RELOG_LOGIN_TICKS): boolean {
    return waitTicks > relogTicksPerBoard(loginTicks);
}
